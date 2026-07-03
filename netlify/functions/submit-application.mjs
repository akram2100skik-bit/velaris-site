/* ============================================================
   VELARIS — POST /api/submit
   Secure intake for private-mandate applications.

   Defense layers:
   1. Method + Content-Type + payload-size enforcement
   2. Same-origin check (CSRF)
   3. Per-IP sliding-window rate limiting (Netlify Blobs)
   4. Honeypot + time-trap (bot rejection)
   5. Strict allowlist schema validation & sanitization
   6. Durable storage (Netlify Blobs) before notification
   7. HTML-escaped email notification (Resend)
   ============================================================ */
import { getStore } from "@netlify/blobs";
import { randomUUID } from "node:crypto";
import {
  json, clientIp, hashIp, checkOrigin, rateLimit,
  clean, escapeHtml, EMAIL_RE, PHONE_RE, isHttpUrl,
} from "../lib/security.mjs";

const MAX_BODY_BYTES = 24_000;
const MIN_FILL_MS = 3_000;            // humans don't finish this form in <3s
const RATE_LIMIT = { hits: 5, windowMs: 60 * 60 * 1000 };  // 5/hour/IP

const REVENUE_OPTIONS = ["$1M – $5M", "$5M – $20M", "$20M – $50M", "$50M – $100M", "$100M+"];
const MANDATE_OPTIONS = [
  "Brand Architecture Mandate",
  "Digital Architecture Mandate",
  "Authority Expansion Mandate",
  "Not sure — open to discussion",
];
const TIMELINE_OPTIONS = [
  "Immediate (next 30 days)",
  "1–2 months",
  "2–3 months",
  "Flexible — currently exploring",
];

const SCHEMA = {
  name:        { required: true,  max: 120 },
  title:       { required: true,  max: 120 },
  email:       { required: true,  max: 254, pattern: EMAIL_RE, label: "email address" },
  phone:       { required: false, max: 40,  pattern: PHONE_RE, label: "phone number" },
  company:     { required: true,  max: 160 },
  website:     { required: true,  max: 300, urlcheck: true },
  industry:    { required: true,  max: 160 },
  revenue:     { required: true,  enum: REVENUE_OPTIONS },
  objective:   { required: true,  max: 3000, multiline: true },
  mandate:     { required: true,  enum: MANDATE_OPTIONS },
  timeline:    { required: true,  enum: TIMELINE_OPTIONS },
  positioning: { required: false, max: 3000, multiline: true },
  referral:    { required: false, max: 300 },
  notes:       { required: false, max: 3000, multiline: true },
};
const META_FIELDS = new Set(["botField", "elapsedMs"]);

function validate(raw) {
  // Reject unknown fields outright (mass-assignment defense)
  for (const key of Object.keys(raw)) {
    if (!SCHEMA[key] && !META_FIELDS.has(key)) {
      return { error: "Unexpected field in submission." };
    }
  }
  const out = {};
  for (const [field, rule] of Object.entries(SCHEMA)) {
    const value = clean(raw[field] ?? "", { multiline: !!rule.multiline });
    if (rule.required && !value) return { error: `Missing required field: ${field}.` };
    if (!value) { out[field] = ""; continue; }
    if (value.length > rule.max) return { error: `Field too long: ${field}.` };
    if (rule.pattern && !rule.pattern.test(value)) {
      return { error: `Invalid ${rule.label || field}.` };
    }
    if (rule.urlcheck && !isHttpUrl(value)) return { error: "Invalid website URL." };
    if (rule.enum && !rule.enum.includes(value)) return { error: `Invalid value for ${field}.` };
    out[field] = value;
  }
  return { data: out };
}

async function notifyByEmail(record) {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.NOTIFY_EMAIL;
  if (!apiKey || !to) return "skipped";

  const e = escapeHtml;
  const row = (k, v) =>
    `<tr><td style="padding:6px 14px 6px 0;color:#8a867c;white-space:nowrap;vertical-align:top;">${k}</td><td style="padding:6px 0;color:#1a1a1a;">${e(v) || "—"}</td></tr>`;

  const html = `
    <div style="font-family:Georgia,serif;max-width:640px;">
      <h2 style="font-weight:400;">New Private Mandate Application</h2>
      <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;">
        ${row("Name", record.name)} ${row("Title", record.title)}
        ${row("Email", record.email)} ${row("Phone", record.phone)}
        ${row("Company", record.company)} ${row("Website", record.website)}
        ${row("Industry", record.industry)} ${row("Revenue", record.revenue)}
        ${row("Mandate", record.mandate)} ${row("Timeline", record.timeline)}
        ${row("Objective", record.objective)} ${row("Positioning", record.positioning)}
        ${row("Referral", record.referral)} ${row("Notes", record.notes)}
        ${row("Received", record.receivedAt)} ${row("Ref", record.id)}
      </table>
    </div>`;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.FROM_EMAIL || "VELARIS <onboarding@resend.dev>",
      to: [to],
      reply_to: record.email,
      subject: `Mandate application — ${record.company}`,
      html,
    }),
  });
  return res.ok ? "sent" : "failed";
}

export default async (req, context) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });

  if (!checkOrigin(req)) return json(403, { error: "Forbidden." });

  const ctype = req.headers.get("content-type") || "";
  if (!ctype.includes("application/json")) {
    return json(415, { error: "Unsupported content type." });
  }

  // Payload size guard
  const bodyText = await req.text();
  if (bodyText.length > MAX_BODY_BYTES) return json(413, { error: "Payload too large." });

  let raw;
  try {
    raw = JSON.parse(bodyText);
  } catch {
    return json(400, { error: "Malformed request." });
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return json(400, { error: "Malformed request." });
  }

  // Rate limiting per IP
  const ip = clientIp(req, context);
  const limiter = getStore("rate-limits");
  const allowed = await rateLimit(limiter, `submit/${ip}`, RATE_LIMIT.hits, RATE_LIMIT.windowMs);
  if (!allowed) {
    return json(429, { error: "Too many submissions. Please try again later." });
  }

  // Bot rejection: honeypot must be empty, fill-time must be human.
  // Respond 200 so bots learn nothing.
  const elapsed = Number(raw.elapsedMs);
  if ((raw.botField && String(raw.botField).trim() !== "") ||
      !Number.isFinite(elapsed) || elapsed < MIN_FILL_MS) {
    return json(200, { ok: true });
  }

  // Strict validation
  const { data, error } = validate(raw);
  if (error) return json(422, { error });

  // Persist first — storage is the source of truth
  const record = {
    id: randomUUID(),
    receivedAt: new Date().toISOString(),
    ipHash: hashIp(ip),
    userAgent: clean(req.headers.get("user-agent") || "").slice(0, 200),
    ...data,
  };
  const store = getStore("submissions");
  const key = `${record.receivedAt.replace(/[:.]/g, "-")}_${record.id}`;
  try {
    await store.setJSON(key, record);
  } catch {
    return json(500, { error: "Unable to store submission. Please try again." });
  }

  // Notify (failure is non-fatal — the record is already stored)
  let emailStatus = "skipped";
  try {
    emailStatus = await notifyByEmail(record);
  } catch {
    emailStatus = "failed";
  }

  return json(200, { ok: true, ref: record.id, email: emailStatus !== "failed" ? undefined : "delayed" });
};

export const config = { path: "/api/submit" };

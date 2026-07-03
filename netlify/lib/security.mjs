/* ============================================================
   VELARIS backend — shared security utilities
   ============================================================ */
import { createHash, timingSafeEqual } from "node:crypto";

/** JSON response helper with hardened defaults. */
export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Client IP (Netlify edge header, falls back to context). */
export function clientIp(req, context) {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    (context && context.ip) ||
    "unknown"
  );
}

/** Privacy-preserving IP fingerprint for stored records. */
export function hashIp(ip) {
  const salt = process.env.IP_HASH_SALT || "velaris-ip-salt-v1";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 24);
}

/**
 * Constant-time secret comparison.
 * Hashes both sides first so length differences leak nothing.
 */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Same-origin enforcement (CSRF defense).
 * Rejects requests whose Origin doesn't match the deployed site.
 */
export function checkOrigin(req) {
  const allowed = [process.env.URL, process.env.DEPLOY_PRIME_URL, process.env.DEPLOY_URL]
    .filter(Boolean)
    .map((u) => {
      try { return new URL(u).origin; } catch { return null; }
    })
    .filter(Boolean);
  const origin = req.headers.get("origin");
  // Non-browser clients may omit Origin; the admin API is token-protected anyway.
  if (!origin) return true;
  if (allowed.length === 0) return true; // local dev
  return allowed.includes(origin);
}

/**
 * Sliding-window rate limiter backed by Netlify Blobs.
 * Returns true if the request is allowed.
 */
export async function rateLimit(store, bucket, limit, windowMs) {
  const key = `rl/${bucket}`;
  const now = Date.now();
  let rec;
  try {
    rec = (await store.get(key, { type: "json" })) || { hits: [] };
  } catch {
    rec = { hits: [] };
  }
  rec.hits = (rec.hits || []).filter((t) => typeof t === "number" && now - t < windowMs);
  if (rec.hits.length >= limit) return false;
  rec.hits.push(now);
  try {
    await store.setJSON(key, rec);
  } catch {
    /* fail-open on storage hiccup; validation still applies */
  }
  return true;
}

/** Strip control characters, trim, enforce single-line where needed. */
export function clean(value, { multiline = false } = {}) {
  if (typeof value !== "string") return "";
  let v = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  if (!multiline) v = v.replace(/[\r\n]+/g, " ");
  return v.trim();
}

/** Escape for safe embedding in HTML (notification emails, admin UI). */
export function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,24}$/;
export const PHONE_RE = /^[+\d\s().\-]{5,40}$/;

export function isHttpUrl(s) {
  try {
    const u = new URL(s);
    return (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname.includes(".");
  } catch {
    return false;
  }
}

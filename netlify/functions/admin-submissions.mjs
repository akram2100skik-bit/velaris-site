/* ============================================================
   VELARIS — /api/admin/submissions
   Token-protected admin API.

   GET    → list submissions (newest first, max 100)
   DELETE → ?key=<storage-key> removes one record

   Security:
   - Bearer token, constant-time comparison
   - Brute-force lockout per IP (10 failures / 15 min)
   - Strict key format validation on delete (no traversal)
   - No-store responses
   ============================================================ */
import { getStore } from "@netlify/blobs";
import { json, clientIp, safeEqual, rateLimit } from "../lib/security.mjs";

const KEY_RE = /^[0-9TZ\-_]+_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function authenticate(req, context) {
  const configured = process.env.ADMIN_TOKEN;
  if (!configured || configured.length < 24) {
    return { ok: false, res: json(503, { error: "Admin API not configured." }) };
  }

  const ip = clientIp(req, context);
  const limiter = getStore("rate-limits");

  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  if (!safeEqual(token, configured)) {
    // Count the failure, then lock out aggressive guessing
    const allowed = await rateLimit(limiter, `admin-fail/${ip}`, 10, 15 * 60 * 1000);
    if (!allowed) return { ok: false, res: json(429, { error: "Locked out. Try later." }) };
    return { ok: false, res: json(401, { error: "Unauthorized." }) };
  }
  return { ok: true };
}

export default async (req, context) => {
  const auth = await authenticate(req, context);
  if (!auth.ok) return auth.res;

  const store = getStore("submissions");

  if (req.method === "GET") {
    const { blobs } = await store.list();
    // Keys start with an ISO timestamp → lexicographic sort = chronological
    const keys = blobs.map((b) => b.key).sort().reverse().slice(0, 100);
    const items = [];
    for (const key of keys) {
      try {
        const rec = await store.get(key, { type: "json" });
        if (rec) items.push({ key, ...rec });
      } catch { /* skip unreadable record */ }
    }
    return json(200, { count: items.length, items });
  }

  if (req.method === "DELETE") {
    const url = new URL(req.url);
    const key = url.searchParams.get("key") || "";
    if (!KEY_RE.test(key)) return json(400, { error: "Invalid key." });
    await store.delete(key);
    return json(200, { ok: true });
  }

  return json(405, { error: "Method not allowed." });
};

export const config = { path: "/api/admin/submissions" };

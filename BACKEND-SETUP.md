# VELARIS — Backend Setup & Security Guide

The site now ships with a serverless backend (Netlify Functions) handling the private-mandate application form, durable submission storage, email notifications, and a token-protected admin console.

## Architecture

```
Browser (contact.html + contact.js)
   │  POST /api/submit  (JSON, same-origin)
   ▼
submit-application.mjs
   ├── origin check (CSRF)
   ├── rate limit: 5 submissions / hour / IP        (Netlify Blobs)
   ├── honeypot + time-trap (silent bot rejection)
   ├── strict allowlist validation & sanitization
   ├── store record ──────────────────────────────► Netlify Blobs ("submissions")
   └── email notification ────────────────────────► Resend API

admin.html + admin.js
   │  GET/DELETE /api/admin/submissions  (Bearer token)
   ▼
admin-submissions.mjs
   ├── constant-time token comparison
   ├── lockout: 10 failed attempts / 15 min / IP
   └── list / delete stored submissions
```

## Setup (one time)

1. **Deploy via Git or Netlify CLI** — functions require a build step, so plain drag-and-drop of the folder will NOT deploy them.
   - Git: push this folder to GitHub and connect the repo in Netlify, or
   - CLI: `npm install`, then `npx netlify login`, `npx netlify link` (pick your velarisrpo site), then `npx netlify deploy --prod`.

2. **Set environment variables** in Netlify → Site settings → Environment variables (see `.env.example`):
   - `ADMIN_TOKEN` — required. Generate: `openssl rand -base64 36`. Minimum 24 chars enforced.
   - `RESEND_API_KEY` + `NOTIFY_EMAIL` — for email notifications. Free key at resend.com.
   - `FROM_EMAIL` — optional, after verifying your domain in Resend.
   - `IP_HASH_SALT` — optional random string.

3. **Admin console** — open `/admin.html` on the deployed site, paste your `ADMIN_TOKEN`. The token lives in page memory only; closing the tab locks the console.

4. **Local development** — `npm install` then `npm run dev` (Netlify Dev runs functions + blobs locally).

## Security measures implemented

| Layer | Measure |
|---|---|
| Transport | HSTS (2y, preload), `upgrade-insecure-requests` |
| Headers | Strict CSP (self + Google Fonts only), `X-Frame-Options: DENY`, `nosniff`, COOP/CORP, Referrer-Policy, Permissions-Policy |
| CSRF | Same-origin enforcement on the submit endpoint |
| Bots/spam | Hidden honeypot field + minimum fill-time trap; bots receive a silent fake success (they learn nothing) |
| Abuse | Sliding-window rate limits: 5 submissions/h per IP; 10 failed admin logins/15 min per IP |
| Input | Allowlist schema — unknown fields rejected; length caps; enum/email/URL/phone validation; control characters stripped; 24 KB payload cap; content-type enforcement |
| Injection | All user content HTML-escaped in notification emails; admin console renders via `textContent` only (no innerHTML) |
| Auth | Bearer token compared in constant time (SHA-256 + `timingSafeEqual`); never logged or stored client-side |
| Storage | Records persisted before notification (email failure loses nothing); delete keys strictly validated (no traversal) |
| Privacy | Raw IPs never stored — only salted SHA-256 fingerprints; minimal data retention under your control via admin console |
| Source leakage | `netlify/`, `package.json`, `.env*`, and this file are force-404'd in `netlify.toml`; `.gitignore` excludes secrets |
| Secrets | Zero secrets in code — environment variables only |

## Operational recommendations

- Rotate `ADMIN_TOKEN` periodically (just update the env var and redeploy).
- Keep email notifications on, but treat the Blobs store as the source of truth.
- If you later add a custom domain, no changes needed — origin checks use Netlify's URL env vars automatically.
- Review submissions regularly and delete records you no longer need (data minimization).

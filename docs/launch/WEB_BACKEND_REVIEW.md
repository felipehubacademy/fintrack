# Web & Backend Launch Readiness Review

Reviewed: 2026-12-01

---

## 1. Web App (packages/web/)

### Pages Inventory
- **Landing** (`index.jsx`, 218 lines): Clean, uses shared i18n and billing prices. Differentiators section, pricing, CTA to WhatsApp. Looks complete.
- **Login** (`login.jsx`): Full sign-in form with phone (WhatsApp OTP), email+password fallback. Country picker, resend timer. Well-structured.
- **Dashboard** (`dashboard/`): 10 sub-pages (index, transactions, cards, budgets, bills, goals, investments, bank-accounts, closing, config, insights). Full-featured web dashboard.
- **Auth callback** (`auth/callback.jsx`): Handles magic link (hash tokens) and PKCE code flow. Routes to dynamic dashboard URL after sign-in.
- **Legal**: Privacy, Terms in EN/PT/ES (6 pages). Account deletion pages in PT/EN/ES.
- **Offer/Subscribe pages**: Dynamic routes for subscription offers per organization.

### Auth Flow Assessment
- **Server-side**: `requireUser()` validates Bearer tokens via Supabase admin client, resolves users by auth ID, email, or phone. Solid implementation.
- **Auth callback**: Handles both hash-based and PKCE flows, with fallback to `/login`. Minor issue: uses emoji ❌ in error state (cosmetic).
- **Session handling**: Client-side Supabase client with SSR support. Standard pattern.

### Verdict: **Ready for launch** with minor cleanup needed.

---

## 2. API Routes Security Audit

### Authentication Coverage: **GOOD**
Every API route has auth or rate limiting:
| Route | Auth Method |
|-------|-----------|
| `/api/me` | `requireUser` (Bearer token) |
| `/api/account/*` | `requireUser` + `rateLimit` |
| `/api/billing/revenuecat-webhook` | `authorized()` (HMAC-like secret) |
| `/api/billing/status` | `requireUser` |
| `/api/notifications/check-*` | `requireCronSecret` (CRON_SECRET) |
| `/api/notifications/list,create,delete,mark-*` | `requireUser` |
| `/api/send-verification-code` | `requireUser` + `rateLimit` |
| `/api/verify-code` | `requireUser` + `rateLimit` |
| `/api/interested-users/create` | `rateLimit` only (public, intentional) |
| `/api/auth/check-duplicates` | `rateLimit` + limited data exposure |
| `/api/parse-transactions` | `requireUser` |
| `/api/zul-chat` | `requireUser` |

### Constant-Time Comparisons: **GOOD**
- `safeEqual()` in `apiAuth.js` uses `crypto.timingSafeEqual` with SHA-256 hashing to hide length differences.
- `cronAuthorized()` in trial-funnel uses the same pattern.
- RevenueCat webhook uses `safeEqual()` from `apiAuth.js`.

### Input Validation: **ADEQUATE**
- `isValidEmail()`, `isValidPhone()`, `isShortText()` validators in `apiAuth.js`.
- Public routes validate inputs before database calls.
- Account deletion derives IDs from token, never from request body (documented in comment).

### Rate Limiting: **PARTIAL**
- In-memory per-instance limiter (resets on cold start, not global across instances).
- Applied to public routes and sensitive operations.
- **Limitation**: Vercel serverless functions may run on different instances, so rate limits are per-instance. Acceptable for launch; consider Upstash Redis rate limiting later.

---

## 3. Security Issues

### CRITICAL: WhatsApp API Version Mismatch
**9 files** in `packages/web/pages/api/` still use `v18.0` while the main backend webhook uses `v21.0` (via `WHATSAPP_GRAPH_VERSION` env var):
- `send-verification-code.js` → hardcoded `v18.0`
- `verify-code.js` → hardcoded `v18.0`
- `notifications/check-bills.js` → hardcoded `v18.0`
- `notifications/check-budget-alerts.js` → hardcoded `v18.0`
- `notifications/check-daily-engagement.js` → hardcoded `v18.0`
- `notifications/check-investments.js` → hardcoded `v18.0`
- `notifications/check-bills-due-tomorrow.js` → hardcoded `v18.0`
- `notifications/send-weekly-report.js` → hardcoded `v18.0`
- `backend/services/smartConversation.js` → hardcoded `v18.0`

**Risk**: v18.0 may be deprecated by Meta at any time, breaking all these endpoints. The main webhook (`zul/whatsapp.js`) correctly reads from `process.env.WHATSAPP_GRAPH_VERSION` with `v21.0` as default.

**Fix**: Replace all hardcoded `v18.0` with `process.env.WHATSAPP_GRAPH_VERSION || 'v21.0'` or import a shared constant.

### HIGH: CORS Wildcard on Some Routes
- `notifications/check-bills-due-tomorrow.js` sets `Access-Control-Allow-Origin: '*'` — this is a cron-only endpoint that should not need CORS at all.
- `backend/index.js` uses `app.use(cors())` with no origin restriction (wildcard). The Express server appears unused (routes moved to Vercel), but if deployed it would allow any origin.
- `backend/api/organizations.js` sets CORS wildcard. If this endpoint is reachable, any website can call it.

**Fix**: Remove CORS headers from cron endpoints (they're server-to-server). Restrict CORS on `organizations.js` to your own domains.

### MEDIUM: Hardcoded Placeholder Data
`backend/api/organizations.js` lines 100-102 have hardcoded placeholder user data:
```js
name: 'Admin',           // TODO: Buscar nome do usuário
email: 'admin@example.com', // TODO: Buscar email do usuário
phone: '5511999999999'      // TODO: Buscar telefone do usuário
```
If this route creates organizations, it uses fake data for the admin user.

---

## 4. Backend (Zul Bot) Review

### Message Processing: **EXCELLENT**
- Stateless design: all state in Supabase, loaded/saved per message.
- Idempotent: `claimMessage()` prevents duplicate processing.
- Error handling: catch-all sends a generic error reply, saves state, and marks message as `error` in DB. Never crashes the webhook.
- Always returns 200 to Meta (documented: idempotent messages + retries would hit the same failure).

### Intent System: **SOLID**
- Local rules first (no model call for obvious cases), then Chat Completions with tool calling.
- 20+ intent types: expense, installments, income, bill, budget, query, summary, correction, language, etc.
- Language detection: "English"/"Español"/"Português" switches language.
- Correction flow: users can reply to a confirmation to fix category, amount, etc.

### Category Mapping: **COMPREHENSIVE**
- 189 lines, ~20 categories with multi-language keywords.
- Covers Brazilian, Latin American, and US merchants/stores by name.
- Macro categories (needs/wants/savings) for budget analysis.

### Audio/Image Processing: **GOOD**
- Audio → AI transcription → parsed as text.
- Image → AI receipt interpretation → expense intent.
- Graceful failures: `audio_failed` and `receipt_failed` error replies.

### Webhook Security: **GOOD**
- `X-Hub-Signature-256` verified with HMAC-SHA256 (`verifyMetaSignature`).
- `WHATSAPP_VERIFY_TOKEN` from env var for GET handshake.
- Body parser disabled, raw body preserved for signature verification.
- Warning logged (once) when `WHATSAPP_APP_SECRET` is not set.

### Trial Funnel: **WELL-DESIGNED**
- Cron-based daily job, processes candidates in bulk.
- Dry-run mode (env var or query param).
- Budget-aware: respects a 50-second deadline to stay under serverless limits.
- Proper auth: `CRON_SECRET` with constant-time comparison.

---

## 5. Shared Package

### Supabase Client: **FUNCTIONAL, MINOR ISSUE**
- Supports Next.js, Expo, and Node env var prefixes.
- Returns `null` with a `console.warn` when vars are missing (graceful degradation).
- **Issue**: The singleton `supabase` at module level calls `createSupabaseClient()` at import time. In SSR, this runs during build/startup when env vars may not be set, returning `null`. The `getSupabase()` lazy getter is safer but isn't used everywhere.

### Billing Logic: **SOLID**
- Clear state machine: `trial` → `active` or `expired`.
- 7-day trial, no card required.
- Multi-currency pricing (BRL, MXN, COP, USD).
- RevenueCat entitlement and Supabase columns are combined, so both store purchases and server-side grants work.

### i18n: **COMPLETE**
- Three languages: EN, PT, ES.
- Shared between web and mobile.
- Currency formatting per locale.

---

## 6. TODOs and Code Quality

### Outstanding TODOs (should fix before launch):
1. `privacy.jsx`: Missing CNPJ and legal entity name — **legally required for Brazil**.
2. `organizations.js`: Hardcoded placeholder user data (admin@example.com).
3. `CardInvoiceModal.js:430`: `// TODO: Mostrar erro` — error silently swallowed.
4. `notificationService.js:137`: `// TODO: Implementar navegação baseada no tipo de notificação` — tapping a notification does nothing.

### Console.logs in Production:
- **48 console.log statements** in mobile production code, mostly in financial modals (BankIncomeModal, CardInvoiceModal). These should be removed or replaced with Sentry breadcrumbs.

---

## 7. Summary & Launch Readiness

| Area | Grade | Notes |
|------|-------|-------|
| API Authentication | A | All routes protected, constant-time comparisons |
| Webhook Security | A | Signature verification, raw body handling |
| Zul Bot | A | Robust, idempotent, good error handling |
| Web Dashboard | B+ | Feature-complete, minor auth callback emoji |
| Billing | A | Clear model, multi-currency, RevenueCat integration |
| CORS | C | Wildcard on cron/backend routes — fix before launch |
| API Version | D | 9 files stuck on WhatsApp v18.0 — fix urgently |
| Code Cleanup | C+ | 48 console.logs, 4 meaningful TODOs |
| Legal Compliance | C | Missing CNPJ on privacy page |

### Must-Fix Before Submit:
1. **WhatsApp API v18.0 → v21.0** in 9 web API files (risk of breakage)
2. **Privacy page CNPJ** (legal requirement for Brazil)
3. **Remove CORS wildcard** from cron endpoints

### Should-Fix Soon:
4. Remove 48 console.logs from mobile production code
5. Fix hardcoded placeholder in organizations.js
6. Implement notification tap navigation

# Zul WhatsApp Bot — Comprehensive Review

**Reviewed:** 2026-12-01
**Verdict:** Zul is production-ready and impressively well-designed. The architecture is clean, the parsing is robust, and the UX is natural. A few improvements would polish it further.

---

## Intelligence Rating: 8/10

Zul is significantly smarter than most financial bots. It combines deterministic local parsing (fast, reliable, free) with an OpenAI fallback (gpt-4o-mini with tool calling) for ambiguous cases. This two-tier approach means 80%+ of messages never hit the model, keeping costs low and latency under 1 second for obvious inputs.

---

## 1. Message Processing Pipeline

**Flow:** WhatsApp Cloud API → webhook.js (signature check) → zul/index.js (handlePayload) → extractInput → route (intents.js) → execute → sendReplies → saveState

**Strengths:**
- **Idempotent by message ID** — `claimMessage()` deduplicates via unique insert on `zul_processed_messages`. Even if Meta retries, the message is processed once.
- **Stateless across instances** — conversation state is in Supabase (`zul_conversations`), so any serverless instance can answer.
- **Always returns 200** — per-message errors are caught and don't block other messages in the same payload. The error response is a friendly "try again" in the user's language.
- **Webhook signature verification** — `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET`, using `timingSafeEqual` to prevent timing attacks.

**Concerns:**
- **Sequential processing** — messages in the same payload are processed in sequence (`await handleMessage(message, contact)`). If one takes 10s (e.g., audio transcription), subsequent messages in the payload wait. For launch volume this is fine; at scale, parallelize with `Promise.allSettled`.
- **Console.error for bugs** — the top-level catch logs but doesn't report to Sentry. Add Sentry capture here.

---

## 2. Expense Parsing Intelligence

### Local Parser (parse.js) — Excellent

The local parser handles the most common patterns without any model call:

| Input | Parsed | Verdict |
|-------|--------|---------|
| `mercado 87,50` | ✅ R$ 87.50, Mercado, high confidence | Perfect |
| `uber 23 e almoço 45` | ✅ Split into 2 items via `splitItems()` | Perfect |
| `gastei 100` | ❌ Stripped as filler, no description left | Falls to model |
| `100 reais no uber` | ✅ R$ 100, Transporte (uber keyword) | Perfect |
| `café 5,50` | ✅ R$ 5.50, Restaurante (keyword match) | Perfect |
| `R$ 23.00` | ❌ No description | Falls to model |
| `23,00` | ❌ No description, no context | Falls to model |
| `tv 2400 em 10x no itaú` | ✅ Installments: 10x R$ 240, Itaú, Shopping | Perfect |
| `aluguel 2500 todo dia 5` | ✅ Recurring bill, day 5, R$ 2500, Casa | Perfect |

**Misspellings:** `mercdo 50` → falls to model (no keyword match). `ubr 20` → falls to model. The model (gpt-4o-mini) handles these well via fuzzy understanding.

**Amount parsing is excellent:**
- Handles Brazilian format (`87,50`), US format (`87.50`), thousands (`1.234,56` → 1234.56)
- Handles `2k`, `2 mil` → 2000
- Strips currency prefixes: `R$`, `US$`, `$`, `€`, `£`
- Correctly ignores `10x` (installment count), dates, times

### Model Fallback (ai.js) — Solid

When local parsing fails, OpenAI gpt-4o-mini with tool calling takes over. The system prompt is well-crafted:
- Clear role definition ("You ONLY handle personal finances")
- Off-topic guard ("anything else → off_topic")
- Amount format instructions
- Full category list with PT/ES/EN names
- Context-aware (knows today's date, user language, currency)
- `tool_choice: 'required'` — no free text responses

**Edge case: `50 reais`** (amount without category) — the model classifies it as `other` with `confidence: low` and suggests alternatives via buttons. Good UX.

---

## 3. Audio Processing

- **Service:** OpenAI Whisper (`whisper-1`)
- **Flow:** Download media from WhatsApp → pass buffer to `transcribe()` → parse the transcribed text normally
- **Language hint:** passes the user's current language to Whisper for better accuracy
- **File format handling:** detects mp3/m4a/ogg from MIME type, names the file accordingly
- **Error handling:** try/catch with fallback message "Não entendi o áudio. Pode repetir ou mandar por texto?"

**Concern:** No audio size limit check. Very long voice notes (5+ minutes) could be expensive. Consider adding a limit or warning above 60s.

---

## 4. Photo/Receipt Processing

- **Service:** OpenAI gpt-4o-mini vision (same model as text, with `detail: 'low'` to save tokens)
- **Flow:** Download image → base64 encode → send with system prompt → parse tool call
- **Caption shortcut:** If the photo has a caption that locally parses as an expense, it skips the model entirely. Smart optimization.
- **Error handling:** "Não consegui ler o recibo. Manda o valor e onde foi, tipo mercado 87,50."
- **Non-image documents:** Correctly rejected with "unsupported_media"

**Concern:** `detail: 'low'` may miss small text on receipts. Consider `detail: 'auto'` for better accuracy at the cost of more tokens.

---

## 5. Multi-language Support — Excellent

- **3 languages:** PT-BR, ES (Latin America), EN
- **97 message keys** per language, all in sync (verified by test)
- **Auto-detection:** Language is derived from the phone number's country code (+55 → pt, +52/+54/+57 → es, everything else → en)
- **User override:** "English", "Español", "Português" switches the language for all future messages
- **System prompt:** Tells the model the user's language, so responses are in the right language
- **Currency formatting:** `Intl.NumberFormat` with correct locale per country (pt-BR, es-MX, en-US, etc.)

**Coverage:** All 97 strings are translated. No hardcoded Portuguese in the core logic. Category names have translations in all 3 languages. Commands are recognized in all 3 languages.

---

## 6. Conversation Flow

| Message | Response | Assessment |
|---------|----------|------------|
| `oi` (new user) | Full intro: "Eu sou o Zul 💙 Anoto seus gastos..." | Great first impression |
| `oi` (known user) | "Oi, Felipe! Manda um gasto..." | Personalized, helpful |
| `resumo` | Monthly summary with categories, income, budgets | Comprehensive |
| `apagar` (after expense) | "🗑️ Apagado: R$ 87,50 Mercado" | Clear feedback |
| `convidar` | Sends a WhatsApp link the partner can tap to join | Smooth |
| `plano` | Shows trial status, pricing, download link | Informative |
| `ajuda` | Full menu of examples | Good but long |
| Random gibberish | "Não entendi 🤔 Tente algo como..." | Graceful |
| "What's the weather?" | "Eu só ajudo com suas finanças..." (off_topic) | Correct boundary |

**Onboarding milestones are clever:**
1. First expense → asks the user's name
2. Third expense → shows dashboard link + suggests inviting a partner
3. These only fire once (tracked in state)

**Pending questions expire after 24h** — if Zul asks "what's your name?" and the user ignores it, it doesn't repeat endlessly.

---

## 7. Error Handling & Edge Cases

| Scenario | Handling | Rating |
|----------|----------|--------|
| Supabase down | Throws, caught by handleMessage, sends "error" message | ⚠️ OK but no retry |
| OpenAI API fails | Falls back to local parsing; if that fails too, "not_understood" | ✅ Good |
| Unknown language | Defaults to English | ✅ Good |
| Rate limiting | No rate limiting implemented | ⚠️ **Missing** |
| Unregistered phone | Shows intro, creates account on first expense | ✅ Good |
| Concurrent messages | `claimMessage()` deduplication via unique insert | ✅ Good |
| Very long message | `parseLocal` skips messages >400 chars; model truncates to 2000 | ✅ Good |
| Emoji-only message | Treated as "thanks" | ✅ Clever |

**Missing:** No rate limiting. A user could send 1000 messages in a minute and each would be processed (each hitting OpenAI if ambiguous). Add a simple per-phone rate limiter (e.g., max 20 messages per minute).

---

## 8. Couple/Family Mode

- **Invite flow:** `convidar` → generates a WhatsApp link with `entrar CODE`
- **Join flow:** Partner sends `entrar ABC123` → joins the organization, sees shared expenses
- **Organization type:** Solo → Family on first partner join
- **Expense visibility:** All expenses are stored at the organization level, so both partners see everything
- **Cost centers:** Each user gets their own cost center for personal tracking
- **Account deletion:** Only deletes the user's data, not the partner's. Partner continues with their own data and the organization.

**Works well.** The invite code is a 6-character uppercase alphanumeric, generated from UUID. Simple and effective.

---

## 9. Code Quality

### Strengths
- **Pure functions everywhere** — `parseLocal`, `parseAmount`, `guessCategory`, `findAmounts` are all pure and synchronous, making them trivially testable
- **166 tests passing** — comprehensive coverage of parsing, intents, billing, corrections, language, webhooks
- **Clean separation of concerns** — parse.js (parsing), intents.js (routing), ai.js (model), db.js (data), reply.js (formatting), actions/*.js (business logic)
- **No hardcoded secrets** — everything from env vars
- **Graceful column handling** — `isMissingColumn()` allows the bot to work even before all DB migrations are applied. Excellent for iterative deployment.

### Concerns
- **No Sentry integration** in the backend — errors go to console.error only
- **`console.warn`/`console.error` throughout** — fine for Vercel logs but should also report to Sentry
- **Tests are ESM-only** — `node --test` works but `jest` doesn't (noted in the test runner). Not blocking but could confuse contributors.
- **No JSDoc types** — the code is well-named enough to follow, but TypeScript or JSDoc would help
- **Phone lookup uses `ilike %tail%`** — works but scans the whole users table. Add an index on the last 8 digits or use exact match on canonical phone.

---

## 10. Comparison with Ideal UX

### What Zul does well (feels natural)
- "mercado 87,50" → instant confirmation. No questions, no menus. Text and done.
- Corrections via reply: swipe a confirmation, type "foi 78" or "apagar". Intuitive.
- Multi-item: "uber 23 e almoço 45" → one message, two expenses. Natural.
- Audio: "uber vinte e três reais" → transcribed and parsed. Hands-free.
- Language follows the phone: a Brazilian user gets Portuguese automatically. Zero setup.

### What Zul doesn't handle (that users might expect)
1. **Date parsing in text:** "uber 23 ontem" works, but "uber 23 segunda-feira" or "uber 23 dia 25" doesn't — the model handles some but not consistently
2. **Photos of bank statements:** Only receipts. A photo of a Nubank notification won't be parsed.
3. **"Quanto tenho?"** (balance/net worth) — not implemented, only spending queries
4. **Recurring expense editing:** "muda o aluguel pra 2800" — not implemented
5. **Shared expense splitting:** "paguei 200 pro jantar com João, racha metade" — not implemented
6. **Financial advice:** "Devo parcelar ou pagar à vista?" → off_topic. Correct but could add simple rules (e.g., "se tem desconto à vista, paga à vista").

### What would make Zul 10x better
1. **Weekly spending digest** — proactive "Você gastou R$ 450 esta semana, 20% a mais que a semana passada"
2. **Smart alerts** — "Você já gastou 80% do limite de Restaurante"
3. **Photo of bank notification** — parse Nubank/Inter push notification screenshots
4. **Flexible dates** — "uber 23 na segunda" → parsed correctly
5. **Financial insights** — "Seus gastos com ifood cresceram 30% esse mês"

---

## Top 5 Improvements Before Launch

1. **Add rate limiting** — max 20 messages/minute per phone. Without it, a spam loop could rack up OpenAI costs. (Severity: High)

2. **Add Sentry error reporting** — the backend only logs to console. Crashes in production will be invisible unless someone checks Vercel logs. (Severity: High)

3. **Phone lookup optimization** — `ilike %tail%` on the users table will slow down as the user base grows. Use exact match on canonical phone with an index. (Severity: Medium, OK for launch)

4. **Audio size/duration guard** — add a check for voice notes >60 seconds to avoid expensive Whisper calls. Send a friendly "manda um áudio mais curto" message. (Severity: Medium)

5. **Weekly digest** — a proactive message once a week (e.g., Sunday evening) summarizing spending would dramatically increase engagement and make Zul feel alive, not just reactive. (Severity: Low for launch, High for retention)

---

## Security Assessment

| Check | Status |
|-------|--------|
| Webhook signature (X-Hub-Signature-256) | ✅ Verified with HMAC-SHA256 + timingSafeEqual |
| WHATSAPP_VERIFY_TOKEN from env | ✅ No longer hardcoded |
| Body parser disabled (raw body for signature) | ✅ Correct |
| Service role key for Supabase | ✅ From env, never exposed |
| OpenAI key from env | ✅ |
| No CORS headers on webhook | ✅ Removed (not needed) |
| Input truncation | ✅ Text capped at 2000 chars for model, 400 for local |
| Phone canonicalization | ✅ Handles BR 9th digit, MX legacy, AR mobile |

---

## Conclusion

Zul is a well-engineered WhatsApp finance bot. The two-tier parsing (local + model), multi-language support, installment handling, and couple mode are all production-quality. The 166-test suite and clean architecture show maturity. The main gaps are operational (rate limiting, error monitoring) rather than functional. For a first launch, Zul is ready.

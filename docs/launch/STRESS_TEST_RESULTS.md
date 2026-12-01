# Stress Test Results — MeuAzulão Mobile App

**Date**: 2026-12-01
**Scope**: Code-level analysis of all user flows, edge cases, and data integrity
**Build**: branch `claude/project-thread-ov5j5l` (pre-submit)

---

## Critical Issues (must fix before submit)

### C1. Apple Sign-In nonce implementation is broken
**File**: `packages/mobile/src/services/socialAuth.js:45-66`
**Bug**: The code generates a SHA256 hash of `timestamp-random` and passes the **same hash** as `nonce` to both `AppleAuthentication.signInAsync()` and `supabase.auth.signInWithIdToken()`. This is incorrect. Apple expects the **hashed** nonce, while Supabase expects the **raw** nonce (and hashes it internally to verify). The current code will cause Supabase to hash an already-hashed value → nonce mismatch → login always fails.
**Fix**: Generate a random raw string, pass `SHA256(raw)` to Apple, pass `raw` to Supabase:
```js
const rawNonce = `${Date.now()}-${Math.random()}`;
const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
// Apple gets the hash:
signInAsync({ ..., nonce: hashedNonce });
// Supabase gets the raw:
signInWithIdToken({ ..., nonce: rawNonce });
```

### C2. Social login allows new user creation, phone OTP does not
**File**: `packages/mobile/src/screens/LoginScreen.js:210`
**Bug**: Phone OTP uses `shouldCreateUser: false` (accounts are created on WhatsApp). But `signInWithIdToken` for Apple/Google does **not** set this — it defaults to creating new users. This breaks the product model: anyone with a Google account could create an account without going through WhatsApp/Zul. This may be intentional for social login, but if not, it creates users without an organization, which will cause crashes or empty dashboards.
**Decision needed**: Should social login create new users, or only sign in existing ones? If only existing, the error message needs to be clear ("Sign in with Zul on WhatsApp first").

### C3. Income categories query has no organization filter
**File**: `packages/mobile/src/screens/AddTransactionScreen.js:80-81`
**Bug**: When `type === 'income'`, the query `supabase.from('income_categories').select('id, name, color')` has **no** `organization_id` filter. If RLS (Row Level Security) is not configured on this table, it will return categories from ALL organizations. The expense query correctly filters by organization.
**Fix**: Add `.or(`organization_id.eq.${organization.id},organization_id.is.null`)` to the income categories query, same as expenses.

---

## High Issues (should fix before submit)

### H1. No URL scheme configured — deep links won't work
**File**: `packages/mobile/app.config.js`
**Issue**: There is no `scheme` property in the Expo config. This means:
- The "Download app" links from WhatsApp (Zul) can't open the app
- The "Register on WhatsApp" button from the dashboard can't return to the app
- Universal links / app links won't work
**Fix**: Add `scheme: 'meuazulao'` to the expo config.

### H2. Legal URL inconsistency between PaywallModal and accountApi
**Files**: `PaywallModal.js:23` vs `accountApi.js:9`
**Issue**: PaywallModal uses `https://www.meuazulao.com.br` while accountApi uses `https://meuazulao.com.br` (without www). If only one resolves, some legal links will 404 — an Apple review rejection risk (Apple checks Terms and Privacy links).
**Fix**: Use the same base URL in both places. Ensure the domain resolves with and without www.

### H3. `investments` feature flag is false — screen is hidden
**File**: `packages/shared/src/config/features.js:14`
**Issue**: The `investments` feature is disabled with comment "screen crashed before; hidden unless decided otherwise". The screen is registered in navigation but hidden from the More menu. If a user somehow navigates to it (deep link, cached state), it may still crash.
**Decision needed**: Remove the screen entirely from the navigation stack, or fix the crash.

### H4. 20+ `console.error` / `console.log` calls in production code
**Files**: Multiple hooks, services, and modals
**Issue**: Found in `supabase.js` (3 calls), `AddTransactionScreen.js`, `useOrganization.js`, `useMonthlyFinancials.js`, `notificationService.js`, `BudgetWizard.js`, `CardInvoiceModal.js`, and others. These leak internal state to the device console and may appear in Sentry breadcrumbs, increasing noise.
**Fix**: Replace with Sentry.captureException for real errors, remove for expected cases.

### H5. 3 TODO comments indicate unfinished work
- `CardBrandIcon.js:63` — "TODO: Descomente quando adicionar as imagens" (card brand images not implemented)
- `CardInvoiceModal.js:430` — "TODO: Mostrar erro" (error not shown to user on invoice action)
- `notificationService.js:137` — "TODO: Implementar navegação baseada no tipo de notificação" (notification tap does nothing)

### H6. Many catch blocks silently swallow errors
**Files**: `BankAccountDetailScreen.js` (4 occurrences), `CardDetailScreen.js` (4), `FinancesScreen.js`, `BillsScreen.js`
**Issue**: `catch (error) {}` with empty bodies. The user performs an action (delete a card, update an account) and nothing happens — no feedback, no error message, no retry option.
**Fix**: At minimum, show a toast with a generic error message.

---

## Medium Issues (fix post-launch is OK)

### M1. Google Sign-In cancel detection may miss some cases
**File**: `LoginScreen.js:277`
**Issue**: The code checks `err?.code !== '1001'` and `err?.message !== 'The user canceled the sign-in flow.'` to detect cancellation. The `@react-native-google-signin/google-signin` library uses `statusCodes.SIGN_IN_CANCELLED` which may differ across versions. A safer approach would be to check `err?.code === statusCodes.SIGN_IN_CANCELLED`.

### M2. No offline indicator or handling
**Issue**: The app makes no attempt to detect or communicate offline state. If the user is offline:
- Supabase calls fail silently (caught by empty catch blocks)
- Dashboard shows stale or empty data with no explanation
- Adding a transaction fails with a generic toast
**Recommendation**: Add a simple "No internet connection" banner using `@react-native-community/netinfo`.

### M3. Apple Sign-In SVG uses `fill="currentColor"` which won't work in react-native-svg
**File**: `LoginScreen.js:41`
**Issue**: The Apple logo SVG uses `fill="currentColor"`. SvgXml in React Native does not support CSS `currentColor`. The Apple logo will render with no fill (invisible or black fallback depending on defaults).
**Fix**: Use `fill="#FFFFFF"` for dark mode (black button) and `fill="#000000"` for light mode (white button), or pass the fill dynamically.

### M4. No haptic feedback on social login buttons
**Issue**: The phone login "Send code" button uses the `Button` component which likely has haptic feedback. The social login buttons are plain `TouchableOpacity` without haptics, creating an inconsistent feel.

### M5. Budget modal logic has race condition potential
**File**: `useDashboardData.js:99-145`
**Issue**: `checkBudgetExists` uses `setTimeout(1000)` to show the alert. If the user navigates away and back within 1 second, or if `organization` changes, the stale callback could fire with outdated references.

### M6. Session storage in AsyncStorage is not encrypted
**File**: `services/supabase.js`
**Issue**: The Supabase session (including access/refresh tokens) is stored in `AsyncStorage`, which is not encrypted on Android. Consider using `expo-secure-store` with chunked storage for sensitive tokens.

---

## Low Issues (nice to have)

### L1. Country picker sorts on every render via `useMemo([t])`
**File**: `LoginScreen.js:188`
**Issue**: The `sortedCountries` memo depends on `t` (the translation function). If `t` changes identity on every render (depends on i18n context implementation), this defeats the memo.

### L2. No loading skeleton on dashboard
**Issue**: When `orgLoading` is true, the dashboard shows a plain text "Loading...". Modern apps use skeleton placeholders for perceived performance.

### L3. Decimal separator edge case
**File**: `utils/amountInput.js`
**Issue**: The sanitizer handles comma and period swapping well, but doesn't prevent inputs like "1,2,3" from briefly appearing (the second comma is stripped after the first character, but the cursor position may jump).

### L4. `parseMoney` returns 0 for invalid input, not NaN
**Issue**: If `parseMoney("")` returns 0, then `amount <= 0` prevents saving. But `parseMoney("abc")` might also return 0, silently ignoring garbage input instead of showing a validation error.

---

## i18n Status

| Check | Result |
|-------|--------|
| Shared keys parity (EN/PT/ES) | **3273 keys each — perfect** |
| Mobile locale social auth keys | **4 keys each (or, apple, google, loading) — OK** |
| Hardcoded visible strings in screens | **None found** |
| Currency formatting | **BRL, MXN, COP, USD supported** |

---

## Summary

| Severity | Count |
|----------|-------|
| Critical | 3 |
| High     | 6 |
| Medium   | 6 |
| Low      | 4 |
| **Total**| **19** |

**Launch blockers**: C1 (Apple nonce), C2 (social login user creation policy), C3 (income categories leak)
**Should fix**: H1 (URL scheme), H2 (legal URLs), H4 (console logs), H5 (TODOs), H6 (silent errors)
**Can ship with**: All Medium and Low issues

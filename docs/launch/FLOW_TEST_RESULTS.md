# Flow Test Results — MeuAzulão Mobile

**Data:** 2026-12-01
**Método:** Code trace (leitura estática de todo o código fonte)
**Worktree:** `/Users/felipexavier/fintrack-launch/`

---

## Resumo

| # | Fluxo | Status | Bugs |
|---|-------|--------|------|
| 1 | Login phone → OTP → dashboard | OK | 0 |
| 2 | Login email → password → dashboard | OK | 0 |
| 3 | Social login Apple | OK | 0 |
| 4 | Social login Google | ATENÇÃO | 1 |
| 5 | Adicionar transação | ATENÇÃO | 2 |
| 6 | Dashboard carregando dados | ATENÇÃO | 2 |
| 7 | Billing: trial → paywall → purchase | OK | 0 |
| 8 | Settings → account deletion | ATENÇÃO | 1 |
| 9 | Navegação entre tabs | OK | 0 |
| 10 | Deep links | ATENÇÃO | 1 |

**Total de bugs encontrados: 7** (2 high, 3 medium, 2 low)

---

## Fluxo 1: Login Phone → OTP → Dashboard

**Arquivos:** `LoginScreen.js`, `phoneLogin.js`, `AppNavigator.js`

### Happy path ✅
1. Usuário digita telefone → `toE164()` normaliza para E.164
2. `supabase.auth.signInWithOtp({ phone, shouldCreateUser: false })` envia código
3. Código de 6 dígitos auto-submete via `onCodeChange` ao completar 6 chars
4. `supabase.auth.verifyOtp({ phone, token, type: 'sms' })` verifica
5. `AppNavigator.onAuthStateChange` detecta sessão → mostra `MainTabNavigator`
6. Onboarding modal checado via `checkOnboardingStatus()`

### Input inválido ✅
- Telefone inválido: `toE164()` retorna `null` → `showError('invalidPhone')`
- Código < 6 dígitos: botão desabilitado (`code.length !== 6`)
- Código errado: `authErrorKey()` mapeia para `'wrongCode'`
- Rate limit: detectado por status 429 e mensagens → `'rateLimited'`
- Conta inexistente: `shouldCreateUser: false` → erro `'noAccount'`

### Sem internet ✅
- `authErrorKey()` detecta `'network'`/`'fetch'` → mostra `'network'`

### Cancelamento ✅
- Botão "Trocar número" volta para modo `'phone'`
- Reenvio tem cooldown de 30s (`RESEND_SECONDS`)

### Bugs: Nenhum

---

## Fluxo 2: Login Email → Password → Dashboard

**Arquivos:** `LoginScreen.js`

### Happy path ✅
1. Usuário troca para modo email via link "Usar email"
2. `supabase.auth.signInWithPassword({ email, password })` autentica
3. `AppNavigator` detecta sessão como no fluxo 1

### Input inválido ✅
- Email/senha vazios: `showError('fillEmail')` antes de chamar API
- Credenciais erradas: `authErrorKey()` → `'invalidCredentials'`

### Bugs: Nenhum

---

## Fluxo 3: Social Login Apple

**Arquivos:** `socialAuth.js`, `LoginScreen.js`

### Happy path ✅
1. `isAppleAvailable()` checa `Platform.OS === 'ios'` + módulo + `isAvailableAsync`
2. Gera nonce via `expo-crypto`, chama `signInAsync` com scopes
3. `supabase.auth.signInWithIdToken({ provider: 'apple', token, nonce })`
4. `ensureUserHasOrganization()` verifica membership → se não, sign out + `NoAccountError`
5. LoginScreen exibe toast `'auth.social.noAccount'` em caso de NoAccountError

### Cancelamento ✅
- Usuário cancela o dialog Apple → `err.code === '1001'` → silencioso

### Bugs: Nenhum

---

## Fluxo 4: Social Login Google

**Arquivos:** `socialAuth.js`, `LoginScreen.js`

### Happy path ✅
1. `isGoogleAvailable()` checa `AuthSession` + `WebBrowser`
2. `AuthSession.AuthRequest` com `responseType: IdToken`, `usePKCE: false`
3. `result.params?.id_token` → `supabase.auth.signInWithIdToken({ provider: 'google' })`
4. `ensureUserHasOrganization()` como Apple

### Cancelamento ✅
- `result.type === 'cancel'` → erro com code `'1001'` → silencioso

### 🐛 BUG G-1 (Medium): Nonce do Google não é hasheado

**Arquivo:** `socialAuth.js:118`
```js
extraParams: { nonce: `${Date.now()}-${Math.random()}` },
```

O nonce enviado ao Google não é hasheado. Para Apple, o código faz hash SHA-256 e envia `rawNonce` ao Supabase e `hashedNonce` ao provider. Para Google, o nonce raw é enviado como `extraParams` mas **nenhum nonce é passado ao `signInWithIdToken()`**. Se o Supabase estiver configurado para validar nonce no Google login, a validação falhará silenciosamente ou será ignorada.

**Impacto:** Se Supabase não valida nonce para Google, funciona. Se valida, login falha com erro genérico.

**Fix:** Ou enviar `nonce` para `signInWithIdToken` como no Apple, ou remover o `extraParams.nonce` se Supabase não usa.

---

## Fluxo 5: Adicionar Transação

**Arquivos:** `AddTransactionScreen.js`, `MainTabNavigator.js`

### Happy path ✅
1. FAB (gold button) → `requireAccess()` checa billing → navega para `AddTransaction`
2. Toggle Despesa/Receita, input de valor com `sanitizeAmountInput()`
3. Category picker carrega de `budget_categories` ou `income_categories`
4. Payment method picker (6 opções) para despesas
5. Cost center picker (se > 1 centro de custo)
6. Save → insert em `expenses` ou `incomes` → `navigation.goBack()`
7. Paywall gate: se `gated`, redireciona para paywall imediatamente

### Input inválido ✅
- Valor = 0: botão Save desabilitado (`amount <= 0`)
- Sem organização: `if (!organization?.id) return` impede save

### 🐛 BUG T-1 (Medium): Categorias não recarregam ao trocar tipo despesa↔receita

**Arquivo:** `AddTransactionScreen.js:71-89`

```js
useEffect(() => {
  loadCategories();
}, [organization]);

// ...

useEffect(() => {
  loadCategories();
  setCategory('');
  setCategoryId(null);
}, [type]);
```

`loadCategories()` usa a variável `type` do closure, mas o primeiro `useEffect` (que roda em `[organization]`) captura o `type` inicial. Quando `organization` muda, ele carrega categorias do tipo errado se o usuário já trocou o toggle. Mais importante: `loadCategories` é definida inline e lê `type` e `organization` do closure — não está no dependency array dos effects, o que cria um stale closure.

**Impacto:** Se o usuário troca tipo antes de organization carregar, pode ver categorias do tipo errado temporariamente.

**Fix:** Mover `loadCategories` para dentro dos effects ou usar `useCallback` com deps corretas.

### 🐛 BUG T-2 (Low): Toast de erro genérico, sem feedback específico

**Arquivo:** `AddTransactionScreen.js:134-136`

```js
} catch (err) {
  console.error('Error saving transaction:', err);
  showToast(t('transactions.add.error'), 'error');
}
```

Erros de Supabase (ex: RLS policy violation, constraint violation, network) mostram sempre a mesma mensagem genérica. Sem distinção entre erro de rede e erro de validação do banco.

**Impacto:** Usuário não sabe o que deu errado. Baixa severidade porque o caso é raro na operação normal.

---

## Fluxo 6: Dashboard Carregando Dados

**Arquivos:** `useDashboardData.js`, `DashboardScreen.js`

### Happy path ✅
1. `useOrganization()` carrega org → `loadDashboardData()` dispara
2. Busca paralela: expenses, incomes, cards, bank_accounts, bills, budgets, goals
3. Calcula: stats, categoryData, paymentMethodData, ownerData, monthlyComparison
4. `computeDailyAllowance()` e `nextCardStatement()` para mês atual
5. Sheets (bottom sheets) para drill-down em categorias, despesas, receitas
6. Budget reminder modal com `checkBudgetExists()` (5+ expenses, sem budget do mês)
7. Pull-to-refresh via `onRefresh`
8. Month selector via `selectedMonth`

### 🐛 BUG D-1 (High): Erros silenciados sem feedback ao usuário

**Arquivo:** `useDashboardData.js:470-472`

```js
} catch (error) {
  // silently ignored
}
```

**Todo** `loadDashboardData()` está em um try/catch que engole qualquer erro. Se qualquer query falhar (network, Supabase pausado, RLS), o dashboard mostra dados zerados/vazios sem nenhuma indicação de erro. O usuário pensa que não tem dados, quando na verdade a carga falhou.

**Impacto:** Crítico para primeira experiência. Usuário com dados existentes vê tudo zerado se Supabase estiver pausado (provável após 10 meses de inatividade).

**Fix:** Adicionar estado de erro e mostrar mensagem/retry no DashboardScreen.

### 🐛 BUG D-2 (Medium): `loadMonthlyComparison` faz 6 queries sequenciais

**Arquivo:** `useDashboardData.js:477-527`

```js
for (let i = 5; i >= 0; i--) {
  // ...query para cada mês...
}
```

São 6 queries Supabase sequenciais (loop `for`), uma para cada mês. Em uma conexão lenta isso gera latência perceptível. Pior: nunca é chamado automaticamente — depende de quem consome o hook chamar `loadMonthlyComparison()` manualmente.

**Impacto:** Performance. Não é chamado no mount, então os dados de comparação mensal podem não aparecer.

---

## Fluxo 7: Billing (Trial → Expired → Paywall → Purchase)

**Arquivos:** `billing.js` (service), `billingController.js`, `BillingContext.js`, `shared/billing/index.js`

### Happy path ✅
1. **Trial:** `getBillingState()` checa `trial_ends_at` da org. Sem data = trial (legado). Trial ativo = `hasAccess: true`
2. **Expirado:** `trial_ends_at` no passado + sem `plus_until` = `status: 'expired'`, `gated: true`
3. **Paywall:** `gated` impede AddTransaction (redireciona), FAB checa via `requireAccess()`
4. **Purchase:** RevenueCat SDK → `purchasePackage()` → webhook atualiza `plus_until` no Supabase
5. **Winback:** Dia 8+, sem compra → offering `winback` com preço especial (R$0,99 primeiro mês)
6. **Restore:** `restorePurchases()` para quem já comprou em outro device

### Sem RevenueCat SDK ✅
- `isPurchasesAvailable()` retorna false → app usa apenas colunas do Supabase
- Paywall mostra preços do `PRICES` table

### Edge cases ✅
- `combineBillingState` merges Supabase + RevenueCat: se qualquer um diz Plus, dá acesso
- `addCustomerInfoListener` escuta renovações
- `AppState.change` → `refresh()` ao voltar ao foreground (trial pode ter expirado)
- `BillingProvider.useEffect` fecha paywall se `isPlus` muda para true

### Bugs: Nenhum
Arquitetura de billing é sólida e bem defensiva.

---

## Fluxo 8: Settings → Account Deletion

**Arquivos:** `SettingsScreen.js`, `accountApi.js`, `DeleteAccountModal.js`

### Happy path ✅
1. Settings → "Excluir conta" → `DeleteAccountModal` abre
2. Modal requer digitação de palavra de confirmação (`confirmationMatches()`)
3. `deleteMyAccount(supabase)` → pega access token → POST `/api/account/delete`
4. Server deleta dados + Auth user → app faz `signOut({ scope: 'local' })`
5. Toast de sucesso → `AppNavigator` detecta session null → volta para Login

### Sem internet ✅
- `requestAccountDeletion` catch → `AccountDeletionError('no_network', 0)`
- `SettingsScreen` mapeia `status === 0` → `'network'`

### Erros ✅
- 401/403 → `'session'` (sessão expirada)
- Outros → `'generic'`

### 🐛 BUG S-1 (High): URL de legal/deletion usa domínio expirado

**Arquivo:** `accountApi.js:9`

```js
export const DEFAULT_WEB_URL = 'https://meuazulao.com.br';
```

O domínio `meuazulao.com.br` é o default usado para:
- Links de Privacy Policy e Terms of Service (`legalUrl()`)
- Account deletion API (`requestAccountDeletion()`)

Se `EXPO_PUBLIC_API_URL` não estiver setado no build, o app usa este domínio. Se o domínio expirou ou não aponta para o servidor correto, **a deleção de conta falha silenciosamente** (mostra erro de rede) e os links legais dão 404.

**Impacto:** Crítico para compliance Apple (5.1.1(v) requer deleção funcional). Links de Termos/Privacidade quebrados na App Store Review = rejeição.

**Fix:** Garantir que `EXPO_PUBLIC_API_URL` está setado no build de produção, ou atualizar `DEFAULT_WEB_URL` para o domínio ativo.

---

## Fluxo 9: Navegação entre Tabs

**Arquivos:** `MainTabNavigator.js`, `MoreStackNavigator.js`, `routes.js`

### Happy path ✅
1. 5 tabs: Início (Dashboard), Transações, FAB (+), Orçamento, Mais
2. FAB é botão custom (gold, elevated) → `requireAccess()` → navega para modal `AddTransaction`
3. Tab "Mais" tem stack navigator próprio com sub-screens
4. Features desabilitadas (investments=false) não registram rotas
5. Cada tab mantém seu próprio stack state (padrão React Navigation)
6. Swipe-back habilitado em todas as screens (`gestureEnabled: true`)

### Estado persiste? ✅
- Sim: `createBottomTabNavigator` preserva estado por default
- Mudar de tab e voltar mantém scroll position e dados carregados

### Bugs: Nenhum

---

## Fluxo 10: Deep Links

**Arquivo:** `app.config.js`

### Configuração ✅
- `scheme: 'meuazulao'` está configurado no `app.config.js:72`
- Permite `meuazulao://` como deep link URL scheme

### 🐛 BUG DL-1 (Low): Sem configuração de linking no NavigationContainer

**Arquivo:** `AppNavigator.js:84`

```jsx
<NavigationContainer>
```

O `NavigationContainer` não tem prop `linking` configurada. Isso significa que:
- O scheme `meuazulao://` está registrado no OS (via Expo config)
- Mas o app não tem mapeamento de rotas para deep links
- Abrir `meuazulao://transactions` ou qualquer path não navega para lugar nenhum
- O app apenas abre na tela padrão (login ou dashboard)

**Impacto:** Deep links não funcionam como navegação. O app abre, mas ignora o path. Baixa severidade porque o app não promete deep links em nenhum lugar público (WhatsApp links usam `wa.me`, não o scheme do app).

**Fix:** Se deep links forem necessários, adicionar `linking` config ao `NavigationContainer`.

---

## Outros Achados (Não Bugs, mas Notas)

### N-1: Barrel export de Badge quebrado em `ui/index.js`

**Arquivo:** `components/ui/index.js:12`
```js
export { Badge } from './Badge'; // Badge.js usa export default
```

`Badge.js` usa `export default function Badge`. O barrel re-exporta como named. Qualquer código que importar `Badge` via `import { Badge } from '../components/ui'` recebe `undefined`. **InvestmentsScreen** importa direto do arquivo (`import Badge from '../components/ui/Badge'`), o que funciona. Mas o barrel está quebrado para quem usar.

**Status:** Investments está desabilitado (`investments: false` em features.js), então não impacta o launch.

### N-2: `loadMonthlyComparison` não é chamado automaticamente

Nunca é invocado em `useEffect`. O `DashboardScreen` precisa chamar manualmente. Se não chamar, o gráfico de comparação mensal fica vazio.

### N-3: Budget reminder aparece em toda abertura do app

`checkBudgetExists()` checa `AsyncStorage` para dismiss por mês, mas se o usuário nunca dismissar, aparece sempre. O dismiss salva para o mês corrente, então aparece novamente no próximo mês.

### N-4: Nonce fraco no Apple Sign-In

**Arquivo:** `socialAuth.js:69`
```js
rawNonce = `${Date.now()}-${Math.random()}`;
```

Usa `Date.now() + Math.random()` em vez de `crypto.getRandomValues()`. Aceitável para nonces de OAuth (proteção contra replay, não crypto-grade), mas poderia ser mais robusto com `expo-crypto.getRandomBytes()`.

### N-5: Domain `meuazulao.com` expirado (da memória do projeto)

O domínio `meuazulao.com` expirou em 2026-11-17. O domínio `.com.br` é o que o app usa como fallback. Verificar se `.com.br` está ativo e apontando para o servidor correto antes do launch.

---

## Prioridades para o Launch

### Must Fix (bloqueiam App Store Review)

| Bug | Severidade | Descrição |
|-----|-----------|-----------|
| S-1 | HIGH | URL de deleção/legal usa domínio que pode estar inativo |
| D-1 | HIGH | Erros do dashboard silenciados — usuário vê tela vazia sem feedback |

### Should Fix

| Bug | Severidade | Descrição |
|-----|-----------|-----------|
| G-1 | MEDIUM | Nonce do Google não passado ao signInWithIdToken |
| T-1 | MEDIUM | Stale closure no loadCategories do AddTransaction |
| D-2 | MEDIUM | 6 queries sequenciais no monthly comparison |

### Nice to Have

| Bug | Severidade | Descrição |
|-----|-----------|-----------|
| T-2 | LOW | Toast de erro genérico no save de transação |
| DL-1 | LOW | Deep links registrados mas sem mapeamento de rotas |

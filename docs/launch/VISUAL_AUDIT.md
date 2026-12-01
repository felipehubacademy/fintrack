# Auditoria Visual — MeuAzulão Mobile

**Data:** 2026-12-01
**Escopo:** Todas as telas em `packages/mobile/src/screens/` e componentes em `packages/mobile/src/components/`
**Foco:** Contraste, legibilidade, coerência visual, dark mode

---

## Resumo

| Severidade | Qtd | Descrição |
|---|---|---|
| Crítico | 2 | Componente Button ignora dark mode; MoreScreen bypassa theme system |
| Alto | 5 | Cores hardcoded em StyleSheet, text invisible on colored bg |
| Médio | 8 | Cores hardcoded que funcionam mas quebram coerência |
| Baixo | 4 | Ícones com cor fixa, inconsistências menores |

---

## CRÍTICO

### C1. Button.js — `getTextColor()` e `StyleSheet.create()` usam cores estáticas (light-mode always)

**Arquivo:** `components/ui/Button.js:3, 101-113, 134-158`

O componente importa `colors` do módulo estático (`../../theme`) na linha 3 E `useTheme` na linha 4. Dentro do componente, `useTheme()` é chamado, mas a variável do hook (`colors`) faz shadow da importação estática apenas dentro do corpo da função. Porém:

1. **`getTextColor()`** (linha 101) é uma função **fora** do componente — usa o `colors` estático (sempre light mode)
2. **`StyleSheet.create()`** (linha 134) é avaliado no **module scope** — `variant_primary`, `variant_secondary`, `variant_outline`, `variant_danger` todos usam cores estáticas

**Impacto:** No dark mode, todos os botões têm:
- Background do `variant_primary` = `#1F5BFF` (correto por coincidência, é a mesma cor)
- Background do `variant_secondary` = `colors.neutral[100]` = `#F5F5F5` (ERRADO no dark — botão branco em fundo escuro)
- `variant_outline` borderColor = sempre light brand primary
- Text colors para `primary`/`danger` retornam `colors.text.inverse` do light mode = `#FFFFFF` (OK por coincidência)
- Text color para disabled = `colors.text.tertiary` do light mode = `#737373` (pode não ter contraste no dark)

**Fix:**
```js
// Mover estilos dinâmicos para dentro do componente, usando colors do useTheme()
// OU converter getTextColor para receber colors como parâmetro:

function getTextColor(variant, disabled, themeColors) {
  if (variant === 'primary' || variant === 'danger') return themeColors.text.inverse;
  if (disabled) return themeColors.text.tertiary;
  switch (variant) {
    case 'outline':
    case 'ghost':
      return themeColors.brand.primary;
    case 'secondary':
      return themeColors.text.primary;
    default:
      return themeColors.text.primary;
  }
}

// Dentro do componente, usar useMemo para estilos dinâmicos:
const variantStyles = useMemo(() => ({
  variant_primary: { backgroundColor: colors.brand.primary },
  variant_secondary: { backgroundColor: colors.background.tertiary },
  variant_outline: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.brand.primary },
  variant_ghost: { backgroundColor: 'transparent' },
  variant_danger: { backgroundColor: colors.error.main },
}), [colors]);
```

---

### C2. MoreScreen.js — Cores hardcoded bypassing theme system inteiro

**Arquivo:** `screens/MoreScreen.js:90-94, 135`

```js
const bg = isDark ? '#0B0F17' : '#F5F7FB';
const cardBg = isDark ? '#141A24' : '#FFFFFF';
const borderColor = isDark ? '#232B38' : '#E5E8EF';
const textPrimary = isDark ? '#F4F6FA' : '#0B1220';
const textSecondary = isDark ? '#9AA3B2' : '#5B6475';
```

Embora os valores coincidam com os tokens atuais, isso **bypassa o theme system** e vai dessincronizar se os tokens mudarem. Também: ChevronRight na linha 135 usa cores hardcoded.

**Fix:** Substituir por `colors` do `useTheme()`:
```js
const bg = colors.background.primary;      // tokens.surface
const cardBg = colors.background.secondary; // tokens.surface2 (close, not exact)
const borderColor = colors.border.main;
const textPrimary = colors.text.primary;
const textSecondary = colors.text.secondary;
// linha 135:
<ChevronRight size={18} color={colors.text.tertiary} />
```

---

## ALTO

### A1. TransactionsScreen.js — Cores hardcoded no detail sheet (dark mode quebrado)

**Arquivo:** `screens/TransactionsScreen.js:630-632`

```js
detailHandle: { ...backgroundColor: '#C7C7CC'... },
detailHeader: { ...borderBottomColor: '#E5E5EA'... },
detailRow: { ...borderBottomColor: '#E5E5EA'... },
```

Essas cores são light-mode iOS system grays. No dark mode ficam visíveis demais (linhas claras em fundo escuro).

**Fix:**
```js
// Mover para estilos inline com cores do theme:
detailHandle: { ...backgroundColor: colors.border.main... },
detailHeader: { ...borderBottomColor: colors.border.light... },
detailRow: { ...borderBottomColor: colors.border.light... },
```

---

### A2. TransactionsScreen.js — bulkBar fallback hardcoded

**Arquivo:** `screens/TransactionsScreen.js:488`

```js
borderTopColor: themeColors.border?.light || '#E5E5EA'
```

O fallback `#E5E5EA` é light-mode only. Se `border.light` for undefined (não deveria), o fallback quebra no dark.

**Fix:** Remover fallback, o theme sempre fornece `border.light`:
```js
borderTopColor: themeColors.border.light
```

---

### A3. AddTransactionScreen.js — Botão save com `color: 'white'` hardcoded

**Arquivo:** `screens/AddTransactionScreen.js:461`

```js
saveBtnText: { color: 'white', fontSize: 16, fontWeight: '700' },
```

Embora funcione (botão azul com texto branco), deveria usar `colors.text.inverse` para consistência e potencial mudança futura do theme.

**Fix:**
```js
// Converter para estilo inline:
<Text style={[styles.saveBtnText, { color: colors.text.inverse }]}>
```

---

### A4. AddTransactionScreen.js — Type toggle text usa `color: 'white'` hardcoded

**Arquivo:** `screens/AddTransactionScreen.js:177, 186`

```js
isExpense && { color: 'white' }
!isExpense && { color: 'white' }
```

Texto branco no botão selecionado (error.main ou success.main background). Funciona, mas deveria usar `colors.text.inverse`.

**Fix:** `{ color: colors.text.inverse }`

---

### A5. BudgetsScreen.js — Usa mesmas variáveis hardcoded que MoreScreen

**Arquivo:** `screens/BudgetsScreen.js` (compartilha o padrão de `textPrimary`/`textSecondary` hardcoded similar ao MoreScreen)

Busca nos outputs confirmou que BudgetsScreen usa cores do theme via `colors` do `useTheme()` para a maioria dos elementos, mas o `MACRO_COLORS` na linha 32 é hardcoded:

```js
const MACRO_COLORS = { needs: '#1A6AFF', wants: '#A855F7', investments: '#10B981' };
```

Essas cores são usadas para barras de progresso e categorias macro. No dark mode, `#1A6AFF` sobre fundo escuro tem contraste OK, mas deveria usar `colors.brand.primary` para `needs`, pelo menos.

**Fix:** Aceitar como constantes de identidade visual (são cores semânticas de categoria, não text/bg), mas documentar que são fixas.

---

## MÉDIO

### M1. Ícones EmptyState com cor fixa `#AEAEB2`

**Arquivos:**
- `screens/BillsScreen.js:773, 779` — `color="#AEAEB2"`
- `screens/CardDetailScreen.js:449, 720` — `color="#AEAEB2"`
- `screens/ClosingScreen.js:1037` — `color="#AEAEB2"`
- `screens/InvestmentsScreen.js:347` — `color="#AEAEB2"`
- `screens/BankAccountDetailScreen.js:223, 439` — `color="#AEAEB2"`

`#AEAEB2` é iOS systemGray3 (light). No dark mode sobre `#0B0F17`, o contraste é 4.3:1 (passável), mas no light mode sobre `#F5F7FB` é apenas 2.5:1 (falha WCAG AA).

**Fix:** Usar `colors.text.tertiary` que se adapta ao tema:
```js
icon={<ClipboardList size={48} color={colors.text.tertiary} />}
```

---

### M2. GoalsScreen/InsightsScreen — `color="#F5A623"` hardcoded para star/accent

**Arquivos:**
- `screens/GoalsScreen.js:217` — `color="#F5A623"`
- `screens/InsightsScreen.js:361` — `color="#F5A623"`

Deveria usar `colors.brand.accent` que está definido no theme.

**Fix:** `color={colors.brand.accent}`

---

### M3. GoalsScreen/InsightsScreen — Texto branco hardcoded no gradient hero

**Arquivos:**
- `screens/GoalsScreen.js:206` — `{ color: '#FFFFFF' }`
- `screens/InsightsScreen.js:350` — `{ color: '#FFFFFF' }`

Texto branco sobre gradient brand. Funciona corretamente, mas deveria usar `colors.text.inverse` por consistência (LoginScreen já faz isso corretamente).

**Fix:** `{ color: colors.text.inverse }`

---

### M4. GoalsScreen/InsightsScreen — `rgba(255,255,255,0.8)` para subtexto no gradient

**Arquivos:**
- `screens/GoalsScreen.js:205, 209` — `color: 'rgba(255,255,255,0.8)'`
- `screens/InsightsScreen.js:349, 353` — `color: 'rgba(255,255,255,0.8)'`

Consistente com LoginScreen:314 que usa o mesmo padrão. Aceitável para texto sobre gradient, mas poderia ser um token.

**Fix (opcional):** Criar token `colors.text.inverseSubtle` ou aceitar como padrão de gradient hero.

---

### M5. HelpScreen.js — `color: '#FFFFFF'` hardcoded

**Arquivo:** `screens/HelpScreen.js:97`

```js
<Callout weight="semiBold" style={{ color: '#FFFFFF' }}>
```

**Fix:** `{ color: colors.text.inverse }`

---

### M6. Avatar.js — Default color hardcoded `#3B82F6`

**Arquivo:** `components/ui/Avatar.js:18, 52`

```js
color = '#3B82F6', // Azul primário padrão
const bgColor = color || '#3B82F6';
```

`#3B82F6` é Tailwind blue-500, NÃO é o brand primary (`#1F5BFF`). Inconsistência visual.

**Fix:** Usar o brand primary do design tokens:
```js
import { brand } from '@fintrack/shared/design-tokens';
// default color = brand.primary ou receber via theme
```

---

### M7. CategoryIcon.js — Tabela de cores hardcoded para categorias

**Arquivo:** `components/ui/CategoryIcon.js:41-67`

São ~27 categorias com cores hardcoded. Isso é **aceitável** — são cores semânticas fixas de categorias financeiras que não mudam com o tema. No entanto, algumas cores como `#EF4444` (red-500) e `#92400E` (amber-800) podem ter contraste insuficiente com certos backgrounds no dark mode.

**Fix:** Nenhuma ação necessária. As cores de categoria são usadas como ícone background, não como texto, e são consistentes com a identidade visual do app.

---

### M8. CardDetailScreen/FinancesScreen — CARD_COLOR_MAP com cores hardcoded

**Arquivos:**
- `screens/CardDetailScreen.js:37-48`
- `screens/FinancesScreen.js:57-62`

Mapa de cores de cartões de crédito. Aceitável — são cores de identidade do cartão.

**Fix:** Nenhuma ação necessária, mas o mapa está duplicado em dois arquivos. Extrair para módulo compartilhado.

---

## BAIXO

### B1. Badge.js — Export mismatch (já reportado no test-report)

**Arquivo:** `components/ui/Badge.js` usa `export default`, mas `InvestmentsScreen.js:14` importa como named export `{ Badge }`.

Já identificado e documentado no relatório do iOS Simulator. Causa crash no InvestmentsScreen.

**Fix:** Mudar Badge.js para `export function Badge(...)` (named export).

---

### B2. PaywallModal.js — `color="#FFFFFF"` em ActivityIndicator e textos de CTA

**Arquivo:** `components/billing/PaywallModal.js:1593, 1631, 1692, 1695`

Cores brancas hardcoded para texto sobre botões de CTA. Funciona (botões são coloridos), mas deveria usar `colors.text.inverse`.

---

### B3. WhatsAppButton.js — `color="#FFFFFF"` para ícone e texto

**Arquivo:** `components/ui/WhatsAppButton.js`

Texto e ícone brancos sobre fundo `#25D366`. O theme define `WHATSAPP_TEXT: '#0B1220'` (texto escuro) que teria melhor contraste (branco sobre #25D366 = 2.09:1 — **falha WCAG AA**; `#0B1220` sobre #25D366 = 7.56:1).

**Fix:** Usar `WHATSAPP_TEXT` do theme para texto sobre o botão WhatsApp:
```js
import { WHATSAPP_TEXT } from '../../theme/colors';
// <MessageCircle color={WHATSAPP_TEXT} />
// <Text style={{ color: WHATSAPP_TEXT }}>
```

Nota: LoginScreen.js:488 tem o mesmo problema — `color="#FFFFFF"` no ícone MessageCircle sobre fundo WhatsApp green.

---

### B4. LoginScreen.js — Logo SVG path com fill `#1A6AFF` hardcoded

**Arquivo:** `screens/LoginScreen.js:49`

O SVG inline tem `fill="#1A6AFF"` hardcoded, mas na renderização (linha 312) é corretamente substituído:
```js
logoSvg.replace('#1A6AFF', '#FFFFFF')
```

Funciona corretamente. O brand primary no SVG é a cor original que é swapped at render time.

**Fix:** Nenhum — funciona como esperado.

---

## Checklist de Conformidade por Tela

| Tela | Dark Mode | Contraste | Theme Tokens | Status |
|---|---|---|---|---|
| LoginScreen | OK | OK (fix anterior aplicado) | OK (hero usa inline white) | OK |
| DashboardScreen | OK | OK | OK (usa colors do theme) | OK |
| TransactionsScreen | ISSUE | ISSUE (detail sheet) | Parcial (hardcoded borders) | A1, A2 |
| AddTransactionScreen | OK* | OK | Parcial (white hardcoded) | A3, A4 |
| MoreScreen | ISSUE | OK | ERRADO (bypassa theme) | C2 |
| SettingsScreen | OK | OK | OK | OK |
| BillsScreen | OK | ISSUE (empty icon) | Parcial | M1 |
| BudgetsScreen | OK | OK | Parcial (macro colors) | A5 |
| GoalsScreen | OK | OK | Parcial (hero hardcoded) | M2, M3 |
| InvestmentsScreen | CRASH | N/A | N/A | B1 (Badge crash) |
| InsightsScreen | OK | OK | Parcial (hero hardcoded) | M2, M3 |
| FinancesScreen | OK | OK | Parcial (card colors) | M8 |
| ClosingScreen | OK | ISSUE (empty icon) | Parcial | M1 |
| CardDetailScreen | OK | ISSUE (empty icon) | Parcial | M1, M8 |
| BankAccountDetailScreen | OK | ISSUE (empty icon) | Parcial | M1 |
| HelpScreen | OK | OK | Parcial | M5 |
| SupportScreen | OK | OK | OK | OK |

### Componentes

| Componente | Dark Mode | Status |
|---|---|---|
| Button | BROKEN | C1 — variant_secondary branco no dark mode |
| Badge | CRASH | B1 — export mismatch |
| Avatar | OK (funciona) | M6 — cor default errada |
| WhatsAppButton | OK | B3 — contraste texto/bg insuficiente |
| EmptyState | OK | OK |
| Card | OK | OK |
| Input | OK | OK |
| Text | OK | OK |
| ScreenHeader | OK | OK |
| SpendPerDayHero | OK | OK |
| RecentTransactions | OK | OK |
| TransactionRow | OK | OK |
| BillingBanner | OK | OK |
| PaywallModal | OK | B2 — hardcoded whites |

---

## Prioridade de Fix para Launch

### Bloqueia lançamento:
1. **C1** — Button.js dark mode (afeta TODO o app)
2. **B1** — Badge crash no InvestmentsScreen

### Deve corrigir antes do launch:
3. **C2** — MoreScreen bypassa theme
4. **A1** — TransactionsScreen detail sheet
5. **B3** — WhatsApp button contraste (falha WCAG AA)

### Nice to have:
6. M1-M8, A2-A5, B2, B4 — Hardcoded colors que funcionam mas quebram coerência

# Zul Bot — Análise Profunda

> Gerado em 2026-12-01 por revisão de código de todo o diretório `packages/backend/zul/` e `packages/backend/api/webhook.js`.

---

## 1. Pipeline de Mensagens: Webhook → Parsing → Categorização → Resposta

### Fluxo completo

```
Meta Cloud API webhook (POST /api/webhook)
  ↓ readBody() → raw Buffer + parsed JSON
  ↓ checkSignature() → HMAC-SHA256 com WHATSAPP_APP_SECRET
  ↓ hasMessages() filtra status callbacks
  ↓ createZul().handlePayload(payload)
      ↓ para cada entry.changes[].value.messages[]
          ↓ handleMessage(message, contact)
              ↓ claimMessage() → idempotência por message_id (zul_processed_messages)
              ↓ findUserByPhone() → busca por variantes do número
              ↓ loadState() → zul_conversations (serverless-safe)
              ↓ markRead() (fire-and-forget)
              ↓ extractInput() → texto, áudio→transcrição, foto→OCR
              ↓ route() → intent (local parse primeiro, modelo depois)
              ↓ execute(intent) → action handler
              ↓ addOnboarding() → welcome, ask_name, third_record
              ↓ addTrialNotice() → aviso de fim do trial
              ↓ sendReplies() → WhatsApp Cloud API
              ↓ saveState() → persiste zul_conversations
              ↓ finishMessage() → marca como done/error
```

### Avaliação: **8/10**

**Pontos fortes:**
- Idempotência por message_id com claim/finish lifecycle
- Totalmente stateless — estado em Supabase, qualquer instância Vercel responde
- Tratamento sequencial de mensagens por payload (evita race conditions)
- Error handler robusto: sempre responde 200 ao Meta (evita retries infinitos)
- Fallback de erro manda mensagem genérica ao usuário
- DRY_RUN mode para testes

**Pontos fracos:**
- Mensagens no mesmo payload são processadas sequencialmente com `await` (não paralelas). Se um payload tiver 5 mensagens, o último espera todos os anteriores.
- Sem retry interno: se a API do WhatsApp falha ao enviar, o erro é logado mas a mensagem se perde (o catch em sendReplies tenta fallback de buttons→text, mas não re-enfileira).
- Sem dead-letter queue: mensagens com status 'error' ficam na tabela mas ninguém as reprocessa.

---

## 2. Parsing de Gastos

### Como funciona

O parser local (`parse.js`) opera em 3 camadas sem chamar modelo:

1. **parseCommand()** — comandos exatos (ajuda, resumo, painel, etc.) em PT/EN/ES
2. **Parsers estruturais** — query, budget, bill recorrente, parcelas, receita
3. **Expense split** — `splitItems()` divide por `\n`, `;`, ` + `, `e`/`y`/`and` e `,` seguido de não-dígito

### Exemplos

| Input | Resultado |
|---|---|
| `mercado 87,50` | expense: amount=87.5, desc="Mercado", cat=groceries (high) |
| `uber 23 e almoço 45` | split → 2 items: uber=23/transport, almoço=45/restaurants |
| `tv 2400 em 10x no itaú` | installments: amount=2400, count=10, card="Itaú" |
| `1.234,56` | parseAmount → 1234.56 (detecta separador de milhares) |
| `2k` ou `2 mil` | → 2000 |
| `R$ 87,50` | strip do prefixo de moeda → 87.5 |

### Categorização

`guessCategory()` usa keyword matching com longest-match (ex: "uber eats" ganha de "uber"). 14 categorias de despesa + 5 de receita, cada uma com keywords em PT/EN/ES (200+ keywords no total).

Quando confiança é "low", o bot mostra botões interativos com até 3 categorias alternativas.

### Avaliação: **9/10**

**Pontos fortes:**
- Parser extremamente robusto para formatos brasileiros (vírgula decimal, R$, "k", "mil")
- Split inteligente de múltiplos gastos em uma mensagem
- Keyword database abrangente (mercados brasileiros: Assaí, Carrefour, Pão de Açúcar; apps: iFood, Rappi)
- Descrição preserva a caixa original do usuário (`restoreWords`)
- Detecção de método de pagamento (Pix, débito, crédito) + nome do cartão
- Limite de 5 palavras na descrição evita false positives
- Mensagens com `?` no final não são parseadas como gasto (são queries)

**Ponto fraco:**
- Gastos sem descrição (só número) não são parseados localmente — caem no modelo, o que é correto mas poderia ter um prompt mais claro.

---

## 3. Áudio: Transcrição

### Implementação

```
message.type === 'audio' || 'voice'
  → wa.downloadMedia(audio.id)
  → ai.transcribe(buffer, mimeType, lang)
      → OpenAI whisper-1
      → texto transcrito → parseado como texto normal
```

### Avaliação: **7/10**

**Pontos fortes:**
- Detecta extensão correta (mp3/m4a/ogg) baseado no mimeType
- Passa o idioma do usuário pro Whisper (melhora acurácia)
- Fallback graceful: se transcrição falha, manda `audio_failed` com sugestão de texto

**Pontos fracos:**
- Sem limite de tamanho do áudio — arquivos grandes (5min+) vão consumir tokens desnecessários e podem exceder timeout do Vercel (10s serverless)
- Sem cache de transcrição — se o usuário reenviar o mesmo áudio (Meta retry), transcreve de novo
- Whisper-1 pode transcrever barulho como texto ("Obrigado" de um áudio com só ruído)

---

## 4. Fotos de Recibos: OCR e Extração

### Implementação

```
message.type === 'image' || 'document' (image/*)
  → se caption tem gasto parseable → usa o caption
  → senão: wa.downloadMedia(media.id)
  → ai.interpretImage(buffer, mimeType, caption, ctx)
      → Chat Completions com vision (gpt-4o-mini)
      → imagem como data URL base64
      → tool calling → mesmo schema que interpret()
```

### Avaliação: **7/10**

**Pontos fortes:**
- Caption tem prioridade: "mercado 87,50" na legenda da foto → não precisa OCR
- Usa o mesmo modelo e tools da interpretação de texto → consistência
- Se o modelo não reconhece, retorna `receipt_failed` com instruções claras

**Pontos fracos:**
- Sempre `detail: 'low'` — para recibos pequenos ou de baixa qualidade, `detail: 'high'` ou `detail: 'auto'` extrairia melhor
- Base64 inline (não URL) — recibos grandes (5MB+) geram payloads enormes
- Sem pré-processamento de imagem (rotação, contraste) antes do OCR
- Não extrai itens individuais do recibo — sempre um total só

---

## 5. Multi-idioma: PT/EN/ES

### Detecção e Troca

1. **Detecção automática** — pelo número de telefone (DDI):
   - +55 → pt, BRL, America/Sao_Paulo
   - +52/+54/+57/etc → es, moeda local
   - +1/+44/etc → en, USD/GBP
2. **Troca manual** — mandar "English", "Español" ou "Português"
3. **Persistência** — salvo em `zul_conversations.language` e `users.language`

### Cobertura

| Aspecto | PT | EN | ES |
|---|---|---|---|
| Mensagens (110+ keys) | ✅ | ✅ | ✅ |
| Pluralização (_one/_other) | ✅ | ✅ | ✅ |
| Formatação de moeda (Intl) | ✅ | ✅ | ✅ |
| Keywords de categoria | ✅ | ✅ | ✅ |
| Filler words | ✅ | ✅ | ✅ |
| Comandos | ✅ | ✅ | ✅ |
| System prompt p/ modelo | ✅ | ✅ | ✅ |
| Locale (data, moeda) | pt-BR | en-US/GB | es-{país} |

### Avaliação: **9/10**

**Pontos fortes:**
- Cobertura completa em 3 idiomas com localização por país
- 42 países com calling code mapeado
- Espanhol neutro ("tú") mas locale específico por país (es-MX, es-CO, etc.)
- Keywords de categoria incluem termos regionais (México: Bodega Aurrerá, Soriana; Colômbia: Éxito; Chile: Líder, Tottus)

**Ponto fraco:**
- Portugal tem lang='en' ao invés de 'pt' (DDI 351) — portugueses recebem o bot em inglês

---

## 6. Comandos

| Comando | Aliases | Comportamento |
|---|---|---|
| **ajuda** | help, ayuda, menu, ?, como funciona | Lista de exemplos completa |
| **resumo** | resumen, summary, meu resumo | Top 3 categorias, receitas, orçamentos |
| **painel** | dashboard, app, link, site | Link com login por telefone |
| **apagar** | delete it, borra, desfaz | Apaga o último registro (via reply ou recente) |
| **convidar** | invite, invitar | Link wa.me com código de convite |
| **plano** | plan, pricing, assinar, subscribe | Status do trial/Plus + link de assinatura |
| **cancelar** | cancel, unsubscribe | Instruções de cancelamento |
| **menos mensagens** | fewer, quiet mode | Desativa dicas e avisos |
| **idioma** | English, Español, Português | Troca de idioma |
| **moeda XXX** | currency XXX | Troca moeda (22 suportadas) |
| **entrar CÓDIGO** | join CODE | Entra na organização do parceiro |
| **apagar conta** | delete account, eliminar cuenta | Link para exclusão (nunca apaga direto) |

### Avaliação: **8/10**

**Ponto fraco:**
- Sem comando para listar gastos recentes (tipo "últimos 5 gastos")
- "ok", "certo", "perfeito" são tratados como `thanks` — pode ser confuso se o usuário responde "ok" a uma pergunta que esperava outra coisa

---

## 7. Edge Cases

| Cenário | Tratamento | Nota |
|---|---|---|
| **Mensagem vazia** | `not_understood` | ✅ |
| **Só emojis** | Tratado como `thanks` | ✅ Razoável |
| **Mensagem > 400 chars** | `parseLocal` retorna null → vai pro modelo | ✅ |
| **Reação** | `IGNORED_TYPES` → silêncio | ✅ |
| **System message** | `IGNORED_TYPES` → silêncio | ✅ |
| **Sticker/location/contact** | `unsupported_media` | ✅ |
| **Document não-imagem** | `unsupported_media` | ✅ |
| **Supabase down** | claimMessage retorna true (melhor responder 2x que 0x), catch geral manda erro genérico | ✅ Resiliente |
| **OpenAI down** | ai.available() retorna false → usa só parse local | ✅ Degradação graciosa |
| **WhatsApp API down** | Loga erro, tenta fallback buttons→text | ⚠️ Sem retry |
| **Duplicate message** | claimMessage com unique constraint | ✅ |
| **Valor 0 ou negativo** | parseAmount filtra (value <= 0) | ✅ |
| **Número enorme** | parseAmount aceita → Supabase limita | ⚠️ Sem validação de teto |
| **Spam/flood** | Sem rate limiting | ❌ **Risco** |
| **Número desconhecido** | Pode usar comandos OPEN_TO_STRANGERS, primeiro registro cria conta | ✅ |

### Avaliação: **7/10**

A maior lacuna é **sem rate limiting** — um número pode mandar 1000 mensagens/minuto e cada uma será processada (incluindo chamadas ao modelo).

---

## 8. Fluxo de Casal (Organizações)

### Convite

```
Usuário A: "convidar"
  → Zul gera link wa.me/{número}?text=entrar+{CÓDIGO}
  → Usuário B clica → WhatsApp abre conversa com Zul
  → B envia "entrar ABC123"
  → Zul cria conta de B na organização de A (role: member)
  → Organização muda de "solo" → "family"
  → Ambos registram gastos na mesma org, veem tudo junto
```

### Gastos compartilhados

- Cada usuário tem seu `cost_center` (centro de custo)
- Gastos são tagados com `owner` e `cost_center_id`
- Dashboard mostra gastos de todos da organização
- Sem split automático (50/50) — isso é só no dashboard

### Avaliação: **7/10**

**Pontos fortes:**
- Fluxo de convite simples e funcional via WhatsApp link
- Race condition de criação de conta tratada (unique violation → busca existente)
- Código de convite de 6 chars, case-insensitive

**Pontos fracos:**
- Sem confirmação do convidado ("você quer entrar na conta de X?") — entra direto
- Sem opção de sair da organização via WhatsApp
- Limite de 2 pessoas não é enforced — qualquer pessoa com o código entra
- Sem notificação ao admin quando alguém entra

---

## 9. Rate Limiting e Proteção Contra Abuso

### Estado atual

| Proteção | Status |
|---|---|
| Verificação de assinatura (HMAC-SHA256) | ✅ Implementado |
| Idempotência por message_id | ✅ Implementado |
| Rate limiting por número | ❌ **Ausente** |
| Rate limiting por org | ❌ **Ausente** |
| Bloqueio de números | ❌ **Ausente** |
| Limite de tamanho de mídia | ❌ **Ausente** |
| Throttle de chamadas ao modelo | ❌ **Ausente** |
| Timeout no processamento | ⚠️ Apenas no fetch da Graph API (15s/20s) |

### Avaliação: **4/10**

Este é o ponto mais fraco do sistema. Um atacante pode:
1. Enviar mensagens em rajada → cada uma chama o modelo ($)
2. Enviar áudios enormes → transcrição cara
3. Enviar imagens em loop → vision calls ($$$)
4. Criar contas em massa com números diferentes
5. Usar códigos de convite por força bruta (6 chars = 2.1M combinações)

---

## 10. Qualidade das Respostas

### Análise

**Tom:** Natural, amigável sem ser infantil. Usa 💙 como marca, sem exagero. "Oi, {{name}}!" ao invés de "Prezado usuário".

**Utilidade:**
- Confirmações são informativas: "✅ R$ 87,50 em Mercado (Pão de Açúcar), hoje."
- Budget tracking integrado: "Restam R$ 213,00 do limite de Restaurante este mês."
- Onboarding progressivo: welcome → ask_name → third_record com link pro dashboard
- Ajuda completa com exemplos reais

**Correções:**
- Sistema robusto: reply à confirmação ("foi 78", "é lazer", "apagar")
- Botões interativos quando categoria tem baixa confiança
- Suporte a correção de valor, categoria, data, método de pagamento e cartão

**Problemas encontrados:**
- Respostas de erro são genéricas demais ("Tive um probleminha")
- Sem confirmação explícita quando o modelo muda algo (ex: corrigiu categoria automaticamente)
- `off_topic` não tenta ajudar — só rejeita ("Eu só ajudo com finanças")

### Avaliação: **8/10**

---

## Avaliação Geral por Dimensão

| # | Dimensão | Nota | Justificativa |
|---|---|---|---|
| 1 | Pipeline de mensagens | **8/10** | Robusto, stateless, idempotente. Falta retry queue. |
| 2 | Parsing de gastos | **9/10** | Excelente para PT-BR e multi-idioma. Edge cases cobertos. |
| 3 | Áudio (Whisper) | **7/10** | Funcional mas sem limite de tamanho e sem cache. |
| 4 | Fotos de recibos | **7/10** | Funciona com gpt-4o-mini vision. Detail 'low' pode perder dados. |
| 5 | Multi-idioma | **9/10** | Completo em 3 idiomas com localização por país. |
| 6 | Comandos | **8/10** | Cobertura boa. Falta listar gastos recentes. |
| 7 | Edge cases | **7/10** | Resiliente para Supabase/OpenAI down. Sem rate limit. |
| 8 | Fluxo de casal | **7/10** | Funcional mas sem confirmação do convidado nem limite de membros. |
| 9 | Rate limiting | **4/10** | **Ausente.** Risco real de abuso e custo descontrolado. |
| 10 | Qualidade das respostas | **8/10** | Naturais, úteis, bom onboarding. |

### **Nota geral: 7.4/10**

---

## Top 5 Melhorias Necessárias

### 1. 🚨 Rate Limiting (Prioridade: CRÍTICA)

**Problema:** Sem nenhuma proteção contra flood. Cada mensagem pode gerar chamadas ao OpenAI ($$).

**Solução:**
```
- Tabela zul_rate_limits (phone, window_start, count)
- Limite: 30 msgs/min por número, 200/hora
- Para mídia: 10 áudios/hora, 10 imagens/hora
- Resposta quando bloqueado: "Muitas mensagens. Tente novamente em X minutos."
- Throttle no modelo: se >5 model calls/min para o mesmo número, usa só parse local
```

### 2. ⚡ Image Detail & Media Limits (Prioridade: ALTA)

**Problema:** `detail: 'low'` para todos os recibos + sem limite de tamanho de mídia.

**Solução:**
- Usar `detail: 'auto'` ou `detail: 'high'` para fotos de recibo
- Rejeitar áudios > 2MB (aprox. 2 minutos) com mensagem amigável
- Rejeitar imagens > 5MB
- Comprimir imagem antes de enviar ao modelo quando possível

### 3. 🔄 Retry/Dead Letter Queue (Prioridade: ALTA)

**Problema:** Se o envio do WhatsApp falha, a mensagem de resposta é perdida. O gasto foi salvo mas o usuário não sabe.

**Solução:**
- Tabela `zul_outbox` com retry (3 tentativas com backoff)
- Cron job Vercel a cada 5min processando outbox pendente
- Monitoramento de mensagens com status 'error' em zul_processed_messages

### 4. 🇵🇹 Portugal → Idioma pt (Prioridade: MÉDIA)

**Problema:** DDI 351 (Portugal) está mapeado para `lang: 'en'`. Portugueses recebem o bot em inglês.

**Solução:**
```js
// language.js, COUNTRIES
351: { country: 'PT', lang: 'pt', currency: 'EUR', tz: 'Europe/Lisbon' },
```
Nota: o copy em pt é "brasileiro" (PT-BR). Para Portugal seria ideal ter `pt-PT` ou pelo menos documentar que é PT-BR.

### 5. 📋 Comando "Últimos Gastos" (Prioridade: MÉDIA)

**Problema:** Não há como ver os gastos recentes no WhatsApp. O único jeito é "resumo" (agregado) ou ir ao dashboard.

**Solução:**
- Novo comando: "últimos" / "recientes" / "recent" / "últimos gastos"
- Mostra os últimos 5 gastos com data, valor, categoria
- Formato:
  ```
  📋 Últimos gastos:
  • Hoje: R$ 87,50 Mercado
  • Hoje: R$ 23,00 Uber
  • Ontem: R$ 45,00 Restaurante
  • 28 nov: R$ 150,00 Farmácia
  • 27 nov: R$ 29,90 Netflix
  ```

---

## Observações Adicionais

### Arquitetura — Pontos Positivos
- **Separação limpa**: parse.js (puro, testável) → intents.js (orquestração) → ai.js (modelo) → actions/ (efeitos)
- **DI completa**: createZul({db, ai, wa}) permite testes com fakes
- **Sem dependência de framework**: funciona em Vercel, Express, ou qualquer plataforma Node
- **Billing integrado**: paywall, trial funnel com templates WhatsApp, win-back automático

### Cobertura de Testes
- 1434 linhas de testes (9 arquivos)
- Cobertura de: parsing, intents, language, webhook, billing, funnel, flow
- Fakes completos para DB, AI e WhatsApp
- **Falta**: testes de rate limiting (não existe), testes de mídia grande, testes de concorrência

### Modelo AI
- Default: `gpt-4o-mini` (configurável via ZUL_MODEL)
- Temperature 0 (determinístico)
- Tool calling forçado (`tool_choice: 'required'`)
- System prompt conciso com contexto do usuário (idioma, moeda, data)
- Input truncado a 2000 chars (proteção contra payloads enormes)

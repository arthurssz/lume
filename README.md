# Lume

Demo: https://lume-souza.pages.dev/ — agente de atendimento demo para barbearia

> **Status honesto:** Etapa 1 construída **localmente**, ainda **não publicada** e ainda
> **não testada/aceita no Android pelo dono do projeto**. Código pronto ≠ publicado ≠ testado ≠ aceito.

## Português

O **Lume** é um projeto de portfólio: um agente de atendimento para uma barbearia
**fictícia (demo)**, pensado para mostrar como um atendimento automatizado pode ser
**fundamentado** (só afirma o que está na base de conhecimento), **transparente**
(mostra intenção, confiança e fonte) e **supervisionado** (agendamento e cancelamento
só valem após aprovação humana).

### Regras do projeto

- **100% gratuito** — sem serviços pagos, sem chaves de API nesta etapa.
- **Desenvolvido a partir de um Android** — o dono aprova direção e etapas pelo celular.
- **Sem dados reais** — negócio, preços, endereço e clientes são fictícios.
- **Sem segredos** — nenhum token/chave no código (há um `check:secrets` no lint).

### O que a Etapa 1 faz

- **Tela do cliente (chat)** mobile-first, com sugestões rápidas e metadados de cada
  resposta (intenção, confiança e fonte na base).
- **Painel do negócio** alternável no mobile: conversas, intenção/confiança/fonte,
  **ações pendentes de aprovação**, transferência humana (assumir/devolver),
  agendamentos aprovados e **base de conhecimento editável local**.
- **Motor de intenções PT-BR determinístico** (sem IA generativa, sem rede):
  preços, horários, agendamento, cancelamento, localização e pagamento.
  Fora da base, ele **não inventa** — oferece transferência humana.
- **Agendamento só após aprovação**: o chat registra a solicitação; a confirmação
  só acontece quando a equipe aprova no painel.
- **Persistência local** (`localStorage`), com **exportar JSON** e **apagar dados**.
- **PWA** instalável (manifest + service worker) e acessibilidade básica
  (rótulos, `aria-live`, foco visível, alvos de toque ≥ 44px, contraste no azul operacional).

### Como rodar

```bash
npm install
npm run dev        # desenvolvimento
npm test           # testes unitários (motor + persistência)
npm run lint       # typecheck + check de segredos
npm run build      # build de produção
npm run test:e2e   # build + smoke test leve do preview (shell/PWA)
```

### Segurança e privacidade (Etapa 1)

- Tudo roda **no aparelho**: sem backend, sem conta, sem envio de dados.
- A base editável e as conversas ficam no `localStorage`; exportar/apagar é do usuário.
- Estado local corrompido é rejeitado por validação e volta à demo inicial.
- Nenhuma variável de ambiente é necessária; `.env.example` documenta que
  variáveis `VITE_*` são públicas e **nunca** devem conter segredos.
- Limitação conhecida: `localStorage` não é cofre — por isso a demo proíbe dados reais.
  Etapas futuras com backend exigem autenticação, autorização por negócio e LGPD
  (consentimento, retenção, exclusão) antes de qualquer cliente real.

### Roadmap

| Etapa | Escopo | Status |
|---|---|---|
| 1 | Demo local: chat + painel, motor determinístico fundamentado, aprovação humana, PWA | Código pronto local; aguardando teste/aceite no Android |
| 2 | Publicação gratuita da demo (hosting free) + teste real no Android | Não iniciado — depende de aprovação |
| 3 | Agenda real demo: disponibilidade por dia/horário, conflitos, lembretes simulados | Planejado |
| 4 | Multi-negócio demo + papéis (dono/equipe) ainda sem dados reais | Planejado |
| 5 | Avaliação de IA generativa fundamentada (RAG na base) com guardrails e custo zero | Planejado — só se houver opção gratuita confiável |
| 6 | Backend/autenticação/LGPD para uso real | Fora de escopo até decisão explícita |

---

## English

**Lume** is a portfolio project: a support agent for a **fictional (demo) barbershop**,
built to show how automated support can be **grounded** (it only states what is in the
knowledge base), **transparent** (intent, confidence and source are shown) and
**supervised** (bookings/cancellations only take effect after human approval).

- **100% free** and **developed from an Android phone**; no real data, no secrets.
- Stage 1: mobile-first customer chat + switchable business panel, deterministic
  PT-BR intent engine (prices, hours, booking, cancellation, location, payment),
  human handoff fallback instead of hallucination, editable local knowledge base,
  local persistence with JSON export/erase, and an installable PWA.
- **Honest status:** built locally only — not published, not yet tested/accepted
  on Android by the project owner. Code-ready ≠ published ≠ tested ≠ accepted.

Run: `npm install && npm run dev` · Tests: `npm test` · Lint: `npm run lint` ·
Build: `npm run build` · Light E2E smoke: `npm run test:e2e`.

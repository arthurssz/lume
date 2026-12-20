# Lume

Demo publicada da Etapa 1: https://lume-souza.pages.dev/

> **Status honesto:** Etapa 2 (redesenho + agenda/operação) construída e testada
> **localmente**. Ainda **não publicada**, **não testada no Android** e **não
> aceita** pelo dono do projeto. A demo no link acima continua sendo a Etapa 1
> até uma publicação aprovada. Código pronto ≠ publicado ≠ testado ≠ aceito.

## Português

O **Lume** é um projeto de portfólio: um agente de atendimento para uma
barbearia **fictícia**, **fundamentado** (só afirma o que está na base de
conhecimento), **supervisionado** (agendar/cancelar/remarcar só valem após
aprovação humana) e **operacional** (o painel mostra pendências, agenda,
métricas e auditoria; metadados técnicos ficam só no painel, não para o cliente).

### Regras do projeto

- **100% gratuito** — sem serviços pagos, sem chaves de API, sem backend nesta etapa.
- **Desenvolvido a partir de um Android** — o dono aprova direção e etapas pelo celular.
- **Sem dados reais** — negócio, preços, endereço e clientes são fictícios.
- **Sem segredos** — nenhum token/chave no código (`check:secrets` no lint).

### O que a Etapa 2 faz

- **Chat em tela cheia** mobile-first: compositor fixo, sugestões recolhíveis,
  presença/estado do agente, indicador de digitação, horários das mensagens e
  banner de agente pausado quando a equipe assume ou está na fila.
- **Painel com pendências primeiro**: prioridade, cliente/telefone, tempo de
  espera e mensagem original; KPIs compactos depois.
- **Humano assume e responde** pelo painel, com respostas rápidas editáveis e
  devolução ao Lume. Transferência não é mais um “aprovar” ambíguo.
- **Agenda de verdade (demo local)**: disponibilidade por dia/horário de
  funcionamento, duração do serviço, conflito com agendamentos confirmados,
  sugestão de horários livres, cancelar e remarcar pelo chat (com aprovação)
  ou direto no painel (com validação e aviso ao cliente).
- **Contato capturado**: nome/telefone ditos no chat aparecem no painel e nas
  pendências.
- **Base completa e validada**: adicionar/remover serviço, duração, preço em
  R$ com máscara/validação, FAQ editável, horários por dia da semana,
  respostas rápidas, políticas, indicador de alterações não salvas e salvamento
  explícito.
- **Busca e filtros** de conversas (texto, status, intenção), **métricas**
  locais (confiança média, transferências, intenções, aprovações, valor
  agendado) e **auditoria** de respostas, decisões e edições. Preço é sempre
  `R$ 45,00` (com espaço) no chat, na base e nas métricas; textos antigos sem
  espaço são normalizados ao carregar. A fila humana é reconciliada: conversa
  aguardando sem ação pendente ganha transferência exposta em Pendências, e a
  métrica separa conversas aguardando de ações pendentes.
- **Migração segura v1 → v2**: conversas, ações, agendamentos e edições da
  Etapa 1 são preservados; estado corrompido é rejeitado e volta à demo.
  Rótulos antigos ("sábado às 10:00") viram data concreta quando dá para
  reconstruir; sem data/telefone recuperável, o painel mostra isso
  explicitamente ("data/telefone não informado") em vez de esconder.
- **Acessibilidade**: alvos ≥ 44px, rótulos, um único `aria-live` para avisos
  (toast em fluxo, expira sozinho e não cobre rótulos), barra de salvar com
  padding/scroll-margin para não cobrir campos, foco visível, autor/horário para leitor
  de tela e `prefers-reduced-motion`. Header/contato não truncam no mobile;
  horários livres mostram manhã, tarde e noite (todos expansíveis).
- **PWA** instalável (manifest + service worker `lume-v2`) e persistência
  local com exportar JSON/apagar dados.

### Limitações honestas

- Sem backend e sem canal real (WhatsApp/webchat incorporável) ainda: cliente e
  negócio são duas visões do mesmo aparelho/navegador.
- Agenda é de uma cadeira só, sem profissionais, lembretes, pagamento ou
  notificações. Conflito considera agendamentos confirmados locais.
  Agendamento migrado sem data reconstruível não bloqueia horário até ser
  remarcado pela equipe.
- Motor determinístico por intenções/FAQ, sem IA generativa: entende o escopo
  cadastrado e transfere o resto, em vez de inventar.
- `localStorage` não é cofre: proibido usar dados reais nesta etapa.

### Como rodar

```bash
npm install
npm run dev        # desenvolvimento
npm test           # unitários: motor, agenda, migração, métricas, validação
npm run lint       # typecheck + check de segredos
npm run build      # build de produção
npm run test:e2e   # build + smoke do preview (shell/PWA/marcadores Etapa 2)
```

### Segurança e privacidade

- Tudo roda **no aparelho**: sem conta, sem servidor, sem envio de dados.
- Nenhuma variável de ambiente é necessária; `.env.example` documenta que
  variáveis `VITE_*` são públicas e **nunca** devem conter segredos.
- Uso real exigiria backend com autenticação/autorização por negócio e LGPD
  (consentimento, retenção, exclusão, opt-out) antes de qualquer cliente real.

### Roadmap

| Etapa | Escopo | Status |
|---|---|---|
| 1 | Chat + painel, motor fundamentado, aprovação humana, PWA | Publicada na demo; visual/funcionalidades reprovados pelo dono |
| 2 | Redesenho azul operacional, agenda/conflitos, humano responde, base completa, busca/métricas/auditoria, migração v1→v2 | Código pronto e testado local; aguardando publicação aprovada, teste no Android e aceite |
| 3 | Memória/qualidade: avaliação de conversas, mais intenções e guardrails | Planejado |
| 4 | Modelo local opcional gratuito, só se confiável no aparelho | Planejado |
| 5 | Segurança, acessibilidade real (TalkBack/fonte grande) e portfólio | Planejado |
| 6 | Backend/canal real/LGPD para uso real | Fora de escopo até decisão explícita |

---

## English

**Lume** is a portfolio support agent for a **fictional barbershop**: grounded
(it only states what is in the knowledge base), supervised (booking/cancel/
reschedule need human approval) and operational (pending-first panel, schedule
with availability/conflicts, human replies with quick replies, editable
services/FAQ/per-weekday hours with validation, conversation search/filters,
local metrics and audit log, safe v1→v2 local migration).

- **100% free**, **developed from an Android phone**, no backend, no real
  channel, no real data, no secrets.
- **Honest status:** Stage 2 is built and tested locally only — not published
  (the live demo is still Stage 1), not tested on Android, not accepted yet.
  Code-ready ≠ published ≠ tested ≠ accepted.

Run: `npm install && npm run dev` · Tests: `npm test` · Lint: `npm run lint` ·
Build: `npm run build` · Light E2E smoke: `npm run test:e2e`.

import { useEffect, useMemo, useRef, useState } from 'react';
import { respond } from './lib/engine.ts';
import { formatBRL } from './lib/knowledge.ts';
import { clearState, exportState, loadState, saveState, seedState, uid } from './lib/store.ts';
import type { LumeState, Message, PendingAction } from './lib/types.ts';

type View = 'cliente' | 'negocio';

const SUGGESTIONS = [
  'Quanto custa o corte?',
  'Que horas abre no sábado?',
  'Onde fica?',
  'Aceita Pix?',
  'Quero agendar corte amanhã às 14h',
  'Quero falar com um atendente',
];

const STATUS_LABEL: Record<string, string> = {
  com_lume: 'Com o Lume',
  aguardando_humano: 'Aguardando humano',
  com_humano: 'Com humano',
  pendente: 'Pendente',
  aprovada: 'Aprovada',
  recusada: 'Recusada',
};

const INTENT_LABEL: Record<string, string> = {
  saudacao: 'Saudação', precos: 'Preços', horarios: 'Horários', agendamento: 'Agendamento',
  cancelamento: 'Cancelamento', localizacao: 'Localização', pagamento: 'Pagamento',
  humano: 'Humano', desconhecido: 'Desconhecido',
};

export default function App() {
  const [state, setState] = useState<LumeState>(() => loadState(localStorage));
  const [view, setView] = useState<View>('cliente');
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => { saveState(localStorage, state); }, [state]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [state.conversations, view]);

  const active = state.conversations.find((c) => c.id === state.activeConversationId) ?? state.conversations[0];
  const pending = state.actions.filter((a) => a.status === 'pendente');
  const lastAgentMsg = useMemo(
    () => [...active.messages].reverse().find((m) => m.role === 'lume'),
    [active.messages],
  );

  function pushMessages(convId: string, msgs: Message[], patch?: Partial<LumeState>) {
    setState((prev) => ({
      ...prev,
      ...patch,
      conversations: prev.conversations.map((c) =>
        c.id === convId ? { ...c, messages: [...c.messages, ...msgs], updatedAt: new Date().toISOString() } : c,
      ),
    }));
  }

  function send(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setDraft('');
    const at = new Date().toISOString();
    const customerMsg: Message = { id: uid(), role: 'cliente', text: clean, at };

    if (active.status === 'com_humano') {
      pushMessages(active.id, [
        customerMsg,
        { id: uid(), role: 'sistema', at, text: 'Conversa com humano: o Lume não responde automaticamente. Devolva ao Lume no painel para retomar o automático.' },
      ]);
      return;
    }

    const result = respond(clean, state.kb);
    const reply: Message = {
      id: uid(), role: 'lume', text: result.reply, at,
      intent: result.intent, confidence: result.confidence, source: result.source,
    };
    const newActions: PendingAction[] = result.pendingAction
      ? [{
          id: uid(), conversationId: active.id, kind: result.pendingAction.kind, status: 'pendente',
          summary: result.pendingAction.summary, serviceId: result.pendingAction.serviceId,
          whenLabel: result.pendingAction.whenLabel, createdAt: at,
        }]
      : [];

    setState((prev) => ({
      ...prev,
      actions: [...newActions, ...prev.actions],
      conversations: prev.conversations.map((c) =>
        c.id === active.id
          ? {
              ...c,
              status: result.handoff ? 'aguardando_humano' : c.status,
              messages: [...c.messages, customerMsg, reply],
              updatedAt: at,
            }
          : c,
      ),
    }));
  }

  function decide(action: PendingAction, approve: boolean) {
    const at = new Date().toISOString();
    let systemText = '';
    let appointments = state.appointments;
    let conversations = state.conversations;

    if (action.kind === 'agendamento' && approve) {
      const service = state.kb.services.find((s) => s.id === action.serviceId);
      appointments = [{
        id: uid(), conversationId: action.conversationId,
        serviceName: service?.name ?? action.summary, whenLabel: action.whenLabel ?? '', createdAt: at,
      }, ...appointments];
      systemText = `✅ Agendamento aprovado pela equipe: ${action.summary}. Agora sim, está confirmado.`;
    } else if (action.kind === 'agendamento') {
      systemText = `A equipe não conseguiu confirmar: ${action.summary}. Quer tentar outro dia/horário?`;
    } else if (action.kind === 'cancelamento') {
      systemText = approve
        ? `✅ Cancelamento confirmado pela equipe: ${action.summary}.`
        : `A equipe não confirmou o cancelamento: ${action.summary}. Uma pessoa pode ajudar por aqui.`;
    } else {
      systemText = approve
        ? '👋 Uma pessoa da equipe assumiu esta conversa.'
        : 'A transferência foi recusada e o Lume continua atendendo.';
      conversations = conversations.map((c) =>
        c.id === action.conversationId ? { ...c, status: approve ? 'com_humano' : 'com_lume' } : c,
      );
    }

    setState((prev) => ({
      ...prev,
      appointments,
      actions: prev.actions.map((a) =>
        a.id === action.id ? { ...a, status: approve ? 'aprovada' : 'recusada', decidedAt: at } : a,
      ),
      conversations: conversations.map((c) =>
        c.id === action.conversationId
          ? { ...c, messages: [...c.messages, { id: uid(), role: 'sistema' as const, text: systemText, at }], updatedAt: at }
          : c,
      ),
    }));
    setNotice(approve ? 'Ação aprovada.' : 'Ação recusada.');
  }

  function setConversationStatus(convId: string, status: 'com_humano' | 'com_lume') {
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) => (c.id === convId ? { ...c, status } : c)),
    }));
  }

  function newConversation() {
    const at = new Date().toISOString();
    const id = uid();
    setState((prev) => ({
      ...prev,
      activeConversationId: id,
      conversations: [{
        id, customerLabel: `Cliente demo ${prev.conversations.length + 1}`, status: 'com_lume', updatedAt: at,
        messages: [{ id: uid(), role: 'lume', at, text: 'Olá! Sou o Lume (demo). Como posso ajudar?', intent: 'saudacao', confidence: 0.95, source: 'Base: apresentação do negócio' }],
      }, ...prev.conversations],
    }));
    setView('cliente');
  }

  function updateKb(patch: Partial<LumeState['kb']>) {
    setState((prev) => ({ ...prev, kb: { ...prev.kb, ...patch } }));
  }

  function exportData() {
    const blob = new Blob([exportState(state)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lume-demo-dados.json';
    a.click();
    URL.revokeObjectURL(url);
    setNotice('Dados locais exportados em JSON.');
  }

  function eraseData() {
    if (!window.confirm('Apagar todos os dados locais do Lume neste aparelho e voltar à demo inicial?')) return;
    clearState(localStorage);
    setState(seedState());
    setNotice('Dados locais apagados. Demo restaurada.');
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true">L</span>
          <div>
            <h1>Lume</h1>
            <p>{state.kb.businessName} · demo fictícia</p>
          </div>
        </div>
        <span className="badge">Etapa 1 · local</span>
      </header>

      <nav className="view-switch" aria-label="Alternar entre cliente e negócio">
        <button type="button" aria-pressed={view === 'cliente'} className={view === 'cliente' ? 'on' : ''} onClick={() => setView('cliente')}>
          💬 Cliente
        </button>
        <button type="button" aria-pressed={view === 'negocio'} className={view === 'negocio' ? 'on' : ''} onClick={() => setView('negocio')}>
          🗂️ Negócio{pending.length > 0 ? ` (${pending.length})` : ''}
        </button>
      </nav>

      <p className="sr-only" role="status" aria-live="polite">{notice}</p>
      {notice && <p className="notice" aria-hidden="true">{notice}</p>}

      {view === 'cliente' ? (
        <main className="chat-wrap">
          <div className="chat-head">
            <div>
              <strong>{active.customerLabel}</strong>
              <span className={`chip chip-${active.status}`}>{STATUS_LABEL[active.status]}</span>
            </div>
            <button type="button" className="ghost" onClick={newConversation}>+ Nova conversa</button>
          </div>

          <section className="chat" aria-label="Conversa com o Lume" aria-live="polite">
            {active.messages.map((m) => (
              <article key={m.id} className={`msg msg-${m.role}`}>
                <p>{m.text}</p>
                {m.role === 'lume' && m.intent && (
                  <footer>
                    {INTENT_LABEL[m.intent]} · confiança {Math.round((m.confidence ?? 0) * 100)}% · {m.source}
                  </footer>
                )}
              </article>
            ))}
            <div ref={chatEndRef} />
          </section>

          <div className="suggestions" aria-label="Sugestões de mensagem">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => send(s)}>{s}</button>
            ))}
          </div>

          <form
            className="composer"
            onSubmit={(e) => { e.preventDefault(); send(draft); }}
          >
            <label className="sr-only" htmlFor="msg-input">Mensagem para o Lume</label>
            <input
              id="msg-input" value={draft} onChange={(e) => setDraft(e.target.value)}
              placeholder="Escreva como cliente…" autoComplete="off" maxLength={500}
            />
            <button type="submit" className="primary">Enviar</button>
          </form>
          <p className="hint">Demo: nenhum dado sai deste aparelho. Agendamentos só valem após aprovação no painel do negócio.</p>
        </main>
      ) : (
        <main className="panel">
          <section className="stats" aria-label="Resumo operacional">
            <div><strong>{state.conversations.length}</strong><span>conversas</span></div>
            <div><strong>{pending.length}</strong><span>ações pendentes</span></div>
            <div><strong>{state.appointments.length}</strong><span>agendamentos aprovados</span></div>
            <div><strong>{state.conversations.filter((c) => c.status !== 'com_lume').length}</strong><span>com humano / aguardando</span></div>
          </section>

          <section aria-labelledby="pendentes-h">
            <h2 id="pendentes-h">Ações pendentes de aprovação</h2>
            {pending.length === 0 && <p className="empty">Nada pendente. Peça um agendamento na tela do cliente para ver aqui.</p>}
            {pending.map((a) => (
              <article key={a.id} className="card action-card">
                <div>
                  <strong>{a.kind === 'agendamento' ? '📅 Agendamento' : a.kind === 'cancelamento' ? '✖️ Cancelamento' : '👋 Transferência humana'}</strong>
                  <p>{a.summary}</p>
                  <small>{state.conversations.find((c) => c.id === a.conversationId)?.customerLabel ?? 'Conversa'}</small>
                </div>
                <div className="row">
                  <button type="button" className="primary" onClick={() => decide(a, true)}>Aprovar</button>
                  <button type="button" className="danger-ghost" onClick={() => decide(a, false)}>Recusar</button>
                </div>
              </article>
            ))}
          </section>

          <section aria-labelledby="conversas-h">
            <h2 id="conversas-h">Conversas</h2>
            {state.conversations.map((c) => {
              const last = [...c.messages].reverse().find((m) => m.role === 'lume');
              return (
                <article key={c.id} className={`card ${c.id === active.id ? 'selected' : ''}`}>
                  <div className="row between">
                    <strong>{c.customerLabel}</strong>
                    <span className={`chip chip-${c.status}`}>{STATUS_LABEL[c.status]}</span>
                  </div>
                  {last?.intent && (
                    <p className="meta">
                      Última intenção: {INTENT_LABEL[last.intent]} · confiança {Math.round((last.confidence ?? 0) * 100)}%
                      <br />Fonte: {last.source}
                    </p>
                  )}
                  <div className="row">
                    <button type="button" className="ghost" onClick={() => { setState((p) => ({ ...p, activeConversationId: c.id })); setView('cliente'); }}>
                      Abrir chat
                    </button>
                    {c.status !== 'com_humano' ? (
                      <button type="button" className="ghost" onClick={() => setConversationStatus(c.id, 'com_humano')}>Assumir como humano</button>
                    ) : (
                      <button type="button" className="ghost" onClick={() => setConversationStatus(c.id, 'com_lume')}>Devolver ao Lume</button>
                    )}
                  </div>
                </article>
              );
            })}
            {lastAgentMsg?.intent && (
              <p className="meta">Conversa ativa — intenção atual: {INTENT_LABEL[lastAgentMsg.intent]} ({Math.round((lastAgentMsg.confidence ?? 0) * 100)}%) · {lastAgentMsg.source}</p>
            )}
          </section>

          <section aria-labelledby="agenda-h">
            <h2 id="agenda-h">Agendamentos aprovados</h2>
            {state.appointments.length === 0 && <p className="empty">Nenhum ainda — aprovação no painel é obrigatória.</p>}
            {state.appointments.map((a) => (
              <p key={a.id} className="card">📅 {a.serviceName} {a.whenLabel}</p>
            ))}
          </section>

          <section aria-labelledby="base-h">
            <h2 id="base-h">Base de conhecimento (editável, local)</h2>
            <p className="meta">O Lume só afirma o que estiver aqui. Edite e teste na tela do cliente.</p>
            <label>Nome do negócio
              <input value={state.kb.businessName} onChange={(e) => updateKb({ businessName: e.target.value })} />
            </label>
            <label>Endereço
              <input value={state.kb.address} onChange={(e) => updateKb({ address: e.target.value })} />
            </label>
            <label>Formas de pagamento (separadas por vírgula)
              <input
                value={state.kb.paymentMethods.join(', ')}
                onChange={(e) => updateKb({ paymentMethods: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
              />
            </label>
            <h3>Serviços e preços</h3>
            {state.kb.services.map((s) => (
              <div key={s.id} className="service-edit">
                <span>{s.name} <small>({s.durationMin} min)</small></span>
                <label className="sr-only" htmlFor={`price-${s.id}`}>Preço de {s.name} em reais</label>
                <input
                  id={`price-${s.id}`} type="number" min={0} step={1} value={s.priceBRL}
                  onChange={(e) => updateKb({
                    services: state.kb.services.map((x) => x.id === s.id ? { ...x, priceBRL: Number(e.target.value) || 0 } : x),
                  })}
                />
                <span aria-hidden="true">{formatBRL(s.priceBRL)}</span>
              </div>
            ))}
            <h3>Horários</h3>
            {state.kb.hours.map((h, i) => (
              <div key={h.day} className="service-edit">
                <span>{h.day}</span>
                <label className="sr-only" htmlFor={`hours-${i}`}>Horário de {h.day}</label>
                <input
                  id={`hours-${i}`} value={h.label}
                  onChange={(e) => updateKb({ hours: state.kb.hours.map((x, j) => j === i ? { ...x, label: e.target.value } : x) })}
                />
              </div>
            ))}
          </section>

          <section aria-labelledby="dados-h">
            <h2 id="dados-h">Dados locais</h2>
            <p className="meta">Tudo fica no localStorage deste aparelho. Sem conta, sem servidor, sem dados reais.</p>
            <div className="row">
              <button type="button" className="ghost" onClick={exportData}>Exportar JSON</button>
              <button type="button" className="danger-ghost" onClick={eraseData}>Apagar dados locais</button>
            </div>
          </section>
        </main>
      )}

      <footer className="foot">
        Lume · portfólio demo · 100% gratuito · desenvolvido a partir de Android · motor determinístico, sem IA generativa nesta etapa
      </footer>
    </div>
  );
}

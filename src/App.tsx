import { useEffect, useMemo, useRef, useState } from 'react';
import { extractContact, normalize, respond } from './lib/engine.ts';
import { formatBRL, parseBRL, validateKnowledgeBase } from './lib/knowledge.ts';
import { computeMetrics } from './lib/metrics.ts';
import { deleteProfileMemory, findProfile, makeSuggestion, maskPhone, summarizeConversation, summarizeProfile, upsertProfile } from './lib/memory.ts';
import { computeQuality, runEvaluation } from './lib/quality.ts';
import { checkSlot, formatDateTime, representativeSlots, slotsForDay } from './lib/schedule.ts';
import { auditEvent, clearState, exportState, loadState, saveState, seedState, uid } from './lib/store.ts';
import type { Appointment, Conversation, CustomerProfile, KnowledgeBase, LearningSuggestion, LumeState, Message, PendingAction } from './lib/types.ts';

type View = 'cliente' | 'negocio';
const SUGGESTIONS = [
  'Quanto custa o corte?', 'Tem horário livre amanhã?', 'Que horas abre no sábado?',
  'Onde fica?', 'Tem estacionamento?', 'Quero agendar corte amanhã às 14h',
  'Quero falar com um atendente', 'Prefiro combo com a Bia no sábado às 10h',
];
const STATUS_LABEL: Record<string, string> = {
  com_lume: 'Lume atendendo', aguardando_humano: 'Aguardando humano', com_humano: 'Equipe atendendo',
};
const INTENT_LABEL: Record<string, string> = {
  saudacao: 'Saudação', precos: 'Preços', horarios: 'Horários', agendamento: 'Agendamento',
  cancelamento: 'Cancelamento', remarcacao: 'Remarcação', localizacao: 'Localização',
  pagamento: 'Pagamento', faq: 'FAQ', contato: 'Contato', humano: 'Humano', memoria: 'Memória', preferencia: 'Preferência', desconhecido: 'Desconhecido',
};
const KIND_LABEL: Record<string, string> = {
  agendamento: 'Agendamento', cancelamento: 'Cancelamento', remarcacao: 'Remarcação', transferencia: 'Transferência humana',
};
const PRIORITY_ORDER = { alta: 0, media: 1, baixa: 2 } as const;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dateTimeOf = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function waitLabel(iso: string): string {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `há ${h}h` : `há ${Math.floor(h / 24)}d`;
}
const toLocalInput = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso); const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const contactLabel = (c?: Conversation, a?: PendingAction) =>
  [a?.customerName ?? c?.customerName, a?.customerPhone ?? c?.customerPhone].filter(Boolean).join(' · ')
  || c?.customerLabel || 'Cliente';
/** Painel nunca esconde ausência de telefone (comum em dado migrado). */
const contactWithPhone = (c?: Conversation, a?: PendingAction) => {
  const name = a?.customerName ?? c?.customerName ?? c?.customerLabel ?? 'Cliente';
  const phone = a?.customerPhone ?? c?.customerPhone;
  return `${name} · ${phone ?? 'telefone não informado'}`;
};
const DECISION_LABEL: Record<PendingAction['kind'], { yes: string; no: string }> = {
  agendamento: { yes: 'aprovado', no: 'recusado' },
  cancelamento: { yes: 'aprovado', no: 'recusado' },
  remarcacao: { yes: 'aprovada', no: 'recusada' },
  transferencia: { yes: 'assumida', no: 'devolvida ao Lume' },
};

export default function App() {
  const [state, setState] = useState<LumeState>(() => loadState(localStorage));
  const [view, setView] = useState<View>('cliente');
  const [draft, setDraft] = useState('');
  const [humanDraft, setHumanDraft] = useState('');
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  const [typing, setTyping] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('todas');
  const [intentFilter, setIntentFilter] = useState('todas');
  const [reschedule, setReschedule] = useState<Record<string, string>>({});
  const [kbEpoch, setKbEpoch] = useState(0);
  const [suggestionDrafts, setSuggestionDrafts] = useState<Record<string, { answer: string; keywords: string }>>({});
  const chatRef = useRef<HTMLDivElement>(null);
  const humanRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { saveState(localStorage, state); }, [state]);
  const showNotice = (text: string) => setNotice({ id: Date.now() + Math.random(), text });
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice((n) => (n?.id === notice.id ? null : n)), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const active = state.conversations.find((c) => c.id === state.activeConversationId) ?? state.conversations[0];
  const pending = useMemo(() => state.actions.filter((a) => a.status === 'pendente')
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.createdAt.localeCompare(b.createdAt)), [state.actions]);
  const metrics = useMemo(() => computeMetrics(state), [state]);
  const quality = useMemo(() => computeQuality(state), [state]);
  const evaluation = useMemo(() => runEvaluation(state.kb), [state.kb]);
  const activeProfile = state.profiles.find((p) => p.id === active.profileId) ?? findProfile(state.profiles, active.customerName, active.customerPhone);
  const paused = active.status !== 'com_lume';

  useEffect(() => {
    const el = chatRef.current;
    if (el && view === 'cliente') el.scrollTop = el.scrollHeight;
  }, [active.messages.length, typing, view]);

  function appendAudit(prev: LumeState, events: ReturnType<typeof auditEvent>[]): LumeState['audit'] {
    return [...events, ...prev.audit].slice(0, 300);
  }

  function send(text: string) {
    const clean = text.trim();
    if (!clean || typing) return;
    setDraft(''); setSuggestionsOpen(false);
    const at = new Date().toISOString();
    const conv = active;
    const customerMsg: Message = { id: uid(), role: 'cliente', text: clean, at };

    const isPrivacyCommand = /pode lembrar|lembrar de mim|nao quero memoria|apaga.*memoria|apagar.*memoria|esquece de mim|sem memoria/.test(normalize(clean));
    if (conv.status !== 'com_lume' && !isPrivacyCommand) {
      setState((prev) => ({
        ...prev,
        audit: appendAudit(prev, [auditEvent('cliente', 'mensagem_para_humano', `Mensagem recebida com agente pausado: “${clean.slice(0, 80)}”`, conv.id)]),
        conversations: prev.conversations.map((c) => c.id === conv.id
          ? { ...c, messages: [...c.messages, customerMsg], updatedAt: at } : c),
      }));
      showNotice('Mensagem enviada para a equipe. O Lume está pausado nesta conversa.');
      return;
    }

    const incomingContact = extractContact(clean);
    const matchedProfile = findProfile(state.profiles,
      incomingContact.customerName ?? conv.customerName, incomingContact.customerPhone ?? conv.customerPhone);
    const result = respond(clean, state.kb, {
      appointments: state.appointments, conversationId: conv.id,
      customerName: conv.customerName, customerPhone: conv.customerPhone,
      profile: matchedProfile,
    });
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) => c.id === conv.id
        ? { ...c, messages: [...c.messages, customerMsg], updatedAt: at } : c),
    }));
    setTyping(true);
    window.setTimeout(() => {
      const replyAt = new Date().toISOString();
      const reply: Message = {
        id: uid(), role: 'lume', text: result.reply, at: replyAt,
        intent: result.intent, confidence: result.confidence, source: result.source,
      };
      const name = result.contactPatch?.customerName ?? conv.customerName;
      const phone = result.contactPatch?.customerPhone ?? conv.customerPhone;
      const action: PendingAction | undefined = result.pendingAction ? {
        id: uid(), conversationId: conv.id, kind: result.pendingAction.kind, status: 'pendente',
        priority: result.pendingAction.priority, summary: result.pendingAction.summary,
        originalMessage: clean, serviceId: result.pendingAction.serviceId,
        appointmentId: result.pendingAction.appointmentId, startsAt: result.pendingAction.startsAt,
        whenLabel: result.pendingAction.whenLabel, customerName: name, customerPhone: phone,
        createdAt: replyAt,
      } : undefined;
      setState((prev) => {
        let profiles = prev.profiles;
        let conversations = prev.conversations.map((c) => c.id === conv.id ? {
          ...c, customerName: name, customerPhone: phone,
          customerLabel: name ?? c.customerLabel,
          status: result.handoff ? 'aguardando_humano' as const : c.status,
          messages: [...c.messages, reply], updatedAt: replyAt,
        } : c);
        const currentProfile = findProfile(profiles, name, phone)
          ?? profiles.find((x) => x.id === conv.profileId);
        let profileId: string | undefined = currentProfile?.id;
        if (result.memoryAction === 'apagar') {
          const deleted = deleteProfileMemory(profiles, conversations, currentProfile?.id);
          profiles = deleted.profiles; conversations = deleted.conversations; profileId = undefined;
        } else if (result.memoryAction === 'recusar' || result.memoryAction === 'conceder'
          || (result.preferencePatch && currentProfile?.consent === 'concedido')) {
          const upserted = upsertProfile(profiles, {
            name, phone, conversationId: conv.id,
            consent: result.memoryAction === 'recusar' ? 'recusado'
              : result.memoryAction === 'conceder' ? 'concedido' : undefined,
            preferences: result.preferencePatch,
          }, uid(), replyAt);
          profiles = upserted.profiles; profileId = upserted.profile?.id;
        }
        conversations = conversations.map((c) => c.id === conv.id
          ? { ...c, profileId, summary: summarizeConversation({ ...c, profileId }, prev.appointments) } : c);
        profiles = profiles.map((x) => ({ ...x, summary: summarizeProfile(x, conversations, prev.appointments, prev.kb) }));
        const learned = result.learningSuggestion
          ? makeSuggestion({ ...result.learningSuggestion, sourceConversationId: conv.id, sourceMessageId: reply.id },
              prev.suggestions, uid(), replyAt)
          : { suggestions: prev.suggestions, suggestion: undefined, duplicate: false };
        return {
          ...prev, profiles, conversations, suggestions: learned.suggestions,
          actions: [
            ...(action ? [action] : []),
            ...prev.actions.map((a) => a.conversationId === conv.id && a.status === 'pendente'
              ? { ...a, customerName: name ?? a.customerName, customerPhone: phone ?? a.customerPhone } : a),
          ],
          audit: appendAudit(prev, [
            auditEvent('lume', `resposta_${result.intent}`, `Lume respondeu (${INTENT_LABEL[result.intent]}, ${Math.round(result.confidence * 100)}%): ${result.source}`, conv.id),
            ...(action ? [auditEvent('lume', 'acao_criada', `${KIND_LABEL[action.kind]} pendente: ${action.summary}`, conv.id)] : []),
            ...(result.memoryAction ? [auditEvent('cliente', `memoria_${result.memoryAction}`,
              result.memoryAction === 'apagar' ? 'Cliente pediu exclusão da memória local.'
                : result.memoryAction === 'recusar' ? 'Cliente recusou memória (opt-out).'
                : 'Cliente autorizou memória local.', conv.id)] : []),
            ...(learned.suggestion ? [auditEvent('sistema', 'sugestao_aprendizado',
              `Sugestão de FAQ aguardando aprovação: “${learned.suggestion.question}”`, conv.id)] : []),
          ]),
        };
      });
      setTyping(false);
    }, 650);
  }

  function decide(action: PendingAction, approve: boolean) {
    const at = new Date().toISOString();
    const conv = state.conversations.find((c) => c.id === action.conversationId);
    let appointments = state.appointments;
    let status: Conversation['status'] | undefined;
    let systemText = '';

    if (approve && (action.kind === 'agendamento' || action.kind === 'remarcacao')) {
      const service = state.kb.services.find((s) => s.id === action.serviceId);
      if (!service || !action.startsAt) { showNotice('Ação sem serviço/horário válido. Recuse e peça nova solicitação.'); return; }
      const startsAt = new Date(action.startsAt);
      const check = checkSlot(state.kb, service, startsAt, appointments, new Date(), action.appointmentId);
      if (!check.ok || !check.endsAt) {
        showNotice(`Não aprovei: ${check.reason}. A ação continua pendente para remarcar/recusar.`);
        return;
      }
      if (action.kind === 'agendamento') {
        appointments = [{
          id: uid(), conversationId: action.conversationId, serviceId: service.id, serviceName: service.name,
          startsAt: startsAt.toISOString(), endsAt: check.endsAt.toISOString(),
          whenLabel: formatDateTime(startsAt), status: 'confirmado',
          customerName: action.customerName ?? conv?.customerName,
          customerPhone: action.customerPhone ?? conv?.customerPhone,
          createdAt: at, updatedAt: at,
        }, ...appointments];
        systemText = `Agendamento confirmado pela equipe: ${service.name}, ${formatDateTime(startsAt)}. Te esperamos!`;
      } else {
        appointments = appointments.map((a) => a.id === action.appointmentId
          ? { ...a, startsAt: startsAt.toISOString(), endsAt: check.endsAt!.toISOString(), whenLabel: formatDateTime(startsAt), status: 'confirmado' as const, updatedAt: at } : a);
        systemText = `Remarcação confirmada pela equipe: ${service.name}, ${formatDateTime(startsAt)}.`;
      }
    } else if (action.kind === 'cancelamento') {
      if (approve) {
        appointments = appointments.map((a) => a.id === action.appointmentId
          ? { ...a, status: 'cancelado' as const, updatedAt: at } : a);
        systemText = `Cancelamento confirmado pela equipe: ${action.summary.replace(/^Cancelar:\s*/, '')}.`;
      } else systemText = 'A equipe não confirmou o cancelamento. Uma pessoa pode ajudar por aqui.';
    } else if (action.kind === 'transferencia') {
      status = approve ? 'com_humano' : 'com_lume';
      systemText = approve ? 'Uma pessoa da equipe assumiu esta conversa.' : 'A equipe devolveu a conversa ao Lume.';
    } else {
      systemText = `A equipe não conseguiu confirmar: ${action.summary}. Quer tentar outro dia ou horário?`;
    }

    setState((prev) => ({
      ...prev, appointments,
      actions: prev.actions.map((a) => a.id === action.id
        ? { ...a, status: action.kind === 'transferencia'
            ? (approve ? 'assumida' as const : 'devolvida' as const)
            : (approve ? 'aprovada' as const : 'recusada' as const), decidedAt: at } : a),
      audit: appendAudit(prev, [auditEvent('equipe',
        action.kind === 'transferencia' ? (approve ? 'transferencia_assumida' : 'transferencia_devolvida')
          : (approve ? 'acao_aprovada' : 'acao_recusada'),
        `${KIND_LABEL[action.kind]} ${DECISION_LABEL[action.kind][approve ? 'yes' : 'no']}: ${action.summary}`, action.conversationId)]),
      conversations: prev.conversations.map((c) => c.id === action.conversationId ? {
        ...c, status: status ?? c.status, updatedAt: at,
        messages: [...c.messages, { id: uid(), role: 'sistema' as const, text: systemText, at }],
      } : c),
    }));
    showNotice(action.kind === 'transferencia'
      ? (approve ? 'Conversa assumida pela equipe.' : 'Conversa devolvida ao Lume.')
      : `${KIND_LABEL[action.kind]} ${DECISION_LABEL[action.kind][approve ? 'yes' : 'no']} e cliente avisado.`);
    if (approve && action.kind === 'transferencia') {
      setState((prev) => ({ ...prev, activeConversationId: action.conversationId }));
      window.setTimeout(() => humanRef.current?.focus(), 50);
    }
  }

  function setStatus(convId: string, status: Conversation['status'], announce = true) {
    const at = new Date().toISOString();
    const text = status === 'com_humano' ? 'Uma pessoa da equipe assumiu esta conversa.'
      : status === 'com_lume' ? 'A conversa voltou para o Lume.' : '';
    setState((prev) => ({
      ...prev,
      actions: prev.actions.map((a) => a.conversationId === convId && a.kind === 'transferencia' && a.status === 'pendente'
        ? { ...a, status: status === 'com_humano' ? 'assumida' as const : 'devolvida' as const, decidedAt: at } : a),
      audit: appendAudit(prev, [auditEvent('equipe', 'status_conversa', `Conversa marcada como ${STATUS_LABEL[status]}.`, convId)]),
      conversations: prev.conversations.map((c) => c.id === convId ? {
        ...c, status, updatedAt: at,
        messages: announce && text ? [...c.messages, { id: uid(), role: 'sistema' as const, text, at }] : c.messages,
      } : c),
    }));
  }

  function sendHuman() {
    const clean = humanDraft.trim();
    if (!clean) return;
    const at = new Date().toISOString(); const conv = active;
    setHumanDraft('');
    setState((prev) => ({
      ...prev,
      actions: prev.actions.map((a) => a.conversationId === conv.id && a.kind === 'transferencia' && a.status === 'pendente'
        ? { ...a, status: 'assumida' as const, decidedAt: at } : a),
      audit: appendAudit(prev, [auditEvent('equipe', 'resposta_humana', `Equipe respondeu: “${clean.slice(0, 80)}”`, conv.id)]),
      conversations: prev.conversations.map((c) => c.id === conv.id ? {
        ...c, status: 'com_humano', updatedAt: at,
        messages: [...c.messages, { id: uid(), role: 'humano' as const, text: clean, at }],
      } : c),
    }));
    showNotice('Resposta da equipe enviada. Lume pausado nesta conversa.');
  }

  function newConversation() {
    const at = new Date().toISOString(); const id = uid();
    setState((prev) => ({
      ...prev, activeConversationId: id,
      audit: appendAudit(prev, [auditEvent('sistema', 'conversa_criada', 'Nova conversa demo criada.', id)]),
      conversations: [{
        id, customerLabel: `Cliente ${prev.conversations.length + 1}`, status: 'com_lume',
        createdAt: at, updatedAt: at,
        messages: [{
          id: uid(), role: 'lume', at, intent: 'saudacao', confidence: .95,
          source: 'Base: apresentação do negócio',
          text: `Olá! Sou o Lume, atendimento da ${prev.kb.businessName}. Posso ajudar com preços, horários e agendamentos. Como posso ajudar?`,
        }],
      }, ...prev.conversations],
    }));
    setView('cliente'); setSuggestionsOpen(true);
  }

  function panelCancel(appt: Appointment) {
    if (!window.confirm(`Cancelar ${appt.serviceName} (${appt.whenLabel})?`)) return;
    const at = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((a) => a.id === appt.id ? { ...a, status: 'cancelado' as const, updatedAt: at } : a),
      audit: appendAudit(prev, [auditEvent('equipe', 'agendamento_cancelado', `Cancelado pela equipe: ${appt.serviceName} ${appt.whenLabel}`, appt.conversationId)]),
      conversations: prev.conversations.map((c) => c.id === appt.conversationId ? {
        ...c, updatedAt: at,
        messages: [...c.messages, { id: uid(), role: 'sistema' as const, at, text: `A equipe cancelou: ${appt.serviceName}, ${appt.whenLabel}. Quer remarcar?` }],
      } : c),
    }));
    showNotice('Agendamento cancelado e cliente avisado.');
  }

  function panelReschedule(appt: Appointment) {
    const raw = reschedule[appt.id];
    const service = state.kb.services.find((s) => s.id === appt.serviceId)
      ?? state.kb.services.find((s) => s.name === appt.serviceName);
    if (!raw || !service) { showNotice('Escolha a nova data/hora para remarcar.'); return; }
    const startsAt = new Date(raw);
    const check = checkSlot(state.kb, service, startsAt, state.appointments, new Date(), appt.id);
    if (!check.ok || !check.endsAt) { showNotice(`Não remarquei: ${check.reason}.`); return; }
    const at = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((a) => a.id === appt.id
        ? { ...a, startsAt: startsAt.toISOString(), endsAt: check.endsAt!.toISOString(), whenLabel: formatDateTime(startsAt), updatedAt: at } : a),
      audit: appendAudit(prev, [auditEvent('equipe', 'agendamento_remarcado', `Remarcado pela equipe: ${appt.serviceName} para ${formatDateTime(startsAt)}`, appt.conversationId)]),
      conversations: prev.conversations.map((c) => c.id === appt.conversationId ? {
        ...c, updatedAt: at,
        messages: [...c.messages, { id: uid(), role: 'sistema' as const, at, text: `A equipe remarcou: ${appt.serviceName}, ${formatDateTime(startsAt)}.` }],
      } : c),
    }));
    showNotice('Agendamento remarcado e cliente avisado.');
  }


  function giveFeedback(message: Message, feedback: 'util' | 'nao_util') {
    const at = new Date().toISOString(); const conv = active;
    const idx = conv.messages.findIndex((m) => m.id === message.id);
    const question = [...conv.messages.slice(0, idx)].reverse().find((m) => m.role === 'cliente')?.text ?? '';
    setState((prev) => {
      const learned = feedback === 'nao_util' && question
        ? makeSuggestion({
            question, proposedAnswer: message.text,
            reason: 'Cliente marcou a resposta como não útil; revisar antes de aprovar.',
            sourceConversationId: conv.id, sourceMessageId: message.id,
          }, prev.suggestions, uid(), at)
        : { suggestions: prev.suggestions, suggestion: undefined, duplicate: false };
      return {
        ...prev, suggestions: learned.suggestions,
        audit: appendAudit(prev, [
          auditEvent('cliente', `feedback_${feedback}`, `Resposta marcada como ${feedback === 'util' ? 'útil' : 'não útil'}.`, conv.id),
          ...(learned.suggestion ? [auditEvent('sistema', 'sugestao_aprendizado',
            `Sugestão de FAQ por feedback negativo aguardando aprovação: “${question}”`, conv.id)] : []),
        ]),
        conversations: prev.conversations.map((c) => c.id === conv.id ? {
          ...c, updatedAt: at,
          messages: c.messages.map((m) => m.id === message.id ? { ...m, feedback, feedbackAt: at } : m),
        } : c),
      };
    });
    showNotice(feedback === 'util' ? 'Obrigado pelo feedback.' : 'Obrigado. A equipe vai revisar essa resposta.');
  }

  function decideSuggestion(suggestion: LearningSuggestion, approve: boolean) {
    const draft = suggestionDrafts[suggestion.id];
    const answer = (draft?.answer ?? suggestion.proposedAnswer).trim();
    const keywords = (draft?.keywords ?? suggestion.keywords).trim();
    if (approve && (answer.length < 3 || /a definir pela equipe/i.test(answer) || !keywords)) {
      showNotice('Edite a resposta proposta e as palavras-chave antes de aprovar. Nada entra na base sem revisão.');
      return;
    }
    const at = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      kb: approve ? { ...prev.kb, faqs: [...prev.kb.faqs, {
        id: uid(), question: suggestion.question, answer, keywords,
      }] } : prev.kb,
      suggestions: prev.suggestions.map((x) => x.id === suggestion.id
        ? { ...x, proposedAnswer: answer, keywords, status: approve ? 'aprovada' as const : 'recusada' as const, decidedAt: at } : x),
      audit: appendAudit(prev, [auditEvent('equipe', approve ? 'sugestao_aprovada' : 'sugestao_recusada',
        approve ? `FAQ aprovada e adicionada à base: “${suggestion.question}”` : `Sugestão recusada: “${suggestion.question}”`,
        suggestion.sourceConversationId)]),
    }));
    if (approve) setKbEpoch((n) => n + 1);
    showNotice(approve ? 'Sugestão aprovada e FAQ adicionada à base.' : 'Sugestão recusada.');
  }

  function profileAction(profile: CustomerProfile, action: 'apagar' | 'optout') {
    const label = profile.name ?? 'cliente';
    if (!window.confirm(action === 'apagar'
      ? `Apagar a memória local de ${label} (perfil e preferências)?`
      : `Registrar opt-out de memória para ${label} e limpar preferências?`)) return;
    const at = new Date().toISOString();
    setState((prev) => {
      if (action === 'apagar') {
        const deleted = deleteProfileMemory(prev.profiles, prev.conversations, profile.id);
        return { ...prev, profiles: deleted.profiles, conversations: deleted.conversations,
          audit: appendAudit(prev, [auditEvent('equipe', 'memoria_apagada', `Memória local apagada para ${label}.`)]) };
      }
      const profiles = prev.profiles.map((x) => x.id === profile.id
        ? { ...x, consent: 'recusado' as const, preferences: {}, updatedAt: at } : x);
      return { ...prev, profiles,
        audit: appendAudit(prev, [auditEvent('equipe', 'memoria_optout', `Opt-out de memória registrado para ${label}.`)]) };
    });
    showNotice(action === 'apagar' ? 'Memória apagada.' : 'Opt-out registrado e preferências limpas.');
  }

  function exportData() {
    const blob = new Blob([exportState(state)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = 'lume-dados-locais.json'; a.click(); URL.revokeObjectURL(url);
    showNotice('Dados locais exportados em JSON.');
  }
  function eraseData() {
    if (!window.confirm('Apagar todos os dados locais do Lume neste aparelho e voltar à demo inicial?')) return;
    clearState(localStorage); setState(seedState()); setKbEpoch((n) => n + 1); setView('cliente');
    showNotice('Dados locais apagados. Demo restaurada.');
  }

  const filteredConversations = state.conversations.filter((c) => {
    const lastIntent = [...c.messages].reverse().find((m) => m.role === 'lume')?.intent;
    const haystack = normalizeSearch(`${c.customerLabel} ${c.customerName ?? ''} ${c.customerPhone ?? ''} ${c.messages.map((m) => m.text).join(' ')}`);
    return (!search || haystack.includes(normalizeSearch(search)))
      && (statusFilter === 'todas' || c.status === statusFilter)
      && (intentFilter === 'todas' || lastIntent === intentFilter);
  });
  const upcoming = state.appointments.filter((a) => a.status === 'confirmado')
    .sort((a, b) => String(a.startsAt ?? '').localeCompare(String(b.startsAt ?? '')));
  const todayService = state.kb.services[0];
  const todaySlots = todayService ? slotsForDay(state.kb, todayService, state.appointments, new Date()) : [];
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowSlots = todayService ? slotsForDay(state.kb, todayService, state.appointments, tomorrow) : [];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true">L</span>
          <div className="brand-text">
            <h1>{state.kb.businessName}</h1>
            <p><span className={`presence ${paused ? 'paused' : ''}`} aria-hidden="true" />
              {view === 'cliente' ? STATUS_LABEL[active.status] : 'Painel operacional'} · atendimento Lume</p>
          </div>
        </div>
        <nav className="view-switch" aria-label="Alternar entre cliente e negócio">
          <button type="button" aria-pressed={view === 'cliente'} className={view === 'cliente' ? 'on' : ''} onClick={() => setView('cliente')}>Cliente</button>
          <button type="button" aria-pressed={view === 'negocio'} className={view === 'negocio' ? 'on' : ''} onClick={() => setView('negocio')}>
            Negócio{pending.length > 0 && <span className="count" aria-label={`${pending.length} pendências`}>{pending.length}</span>}
          </button>
        </nav>
      </header>

      {notice && <div className="notice" key={notice.id} role="status" aria-live="polite"><span>{notice.text}</span>
        <button type="button" aria-label="Fechar aviso" onClick={() => setNotice(null)}>×</button></div>}

      {view === 'cliente' ? (
        <main className="chat-shell">
          <div className="chat-head">
            <div className="avatar" aria-hidden="true">{(active.customerName ?? active.customerLabel).slice(0, 1).toUpperCase()}</div>
            <div className="chat-head-text">
              <strong>{contactLabel(active)}</strong>
              <span>{paused ? 'Agente pausado · equipe responde' : 'Resposta imediata · aprovação humana p/ agendar'}</span>
            </div>
            <button type="button" className="ghost small" onClick={newConversation}>Nova conversa</button>
          </div>

          <details className="biz-info">
            <summary>Serviços, horários e endereço</summary>
            <div>
              <p>{state.kb.services.map((s) => `${s.name} ${formatBRL(s.priceBRL)}`).join(' · ')}</p>
              <p>{state.kb.address}</p>
              <p>{state.kb.hours.filter((h) => !h.closed).slice(0, 3).map((h) => `${h.label} ${h.open}–${h.close}`).join(' · ')}</p>
            </div>
          </details>

          <details className="biz-info privacy-box">
            <summary>Privacidade e memória</summary>
            <div>
              <p>{activeProfile?.consent === 'concedido'
                ? 'Memória autorizada neste aparelho: nome, telefone e preferências ajudam no retorno.'
                : activeProfile?.consent === 'recusado'
                  ? 'Memória recusada: não guardamos preferências suas.'
                  : 'Sem memória ativa. Só lembramos nome, telefone e preferências com seu consentimento.'}</p>
              <div className="row">
                <button type="button" className="ghost small" disabled={typing} onClick={() => send('Pode lembrar de mim')}>Pode lembrar</button>
                <button type="button" className="ghost small" disabled={typing} onClick={() => send('Não quero memória')}>Não quero memória</button>
                <button type="button" className="danger-ghost small" disabled={typing} onClick={() => send('Apaga minha memória')}>Apagar minha memória</button>
              </div>
            </div>
          </details>

          {paused && <p className="paused-banner" role="status">
            {active.status === 'aguardando_humano'
              ? 'Você está na fila da equipe. O Lume está pausado; pode continuar escrevendo.'
              : 'Uma pessoa da equipe está atendendo. O Lume está pausado nesta conversa.'}
          </p>}

          <section className="chat" ref={chatRef} aria-label="Conversa" aria-live="polite">
            {active.messages.map((m) => (
              <article key={m.id} className={`msg-row ${m.role}`}>
                {(m.role === 'lume' || m.role === 'humano') &&
                  <span className="msg-avatar" aria-hidden="true">{m.role === 'lume' ? 'L' : 'E'}</span>}
                <div className={`msg msg-${m.role}`}>
                  <span className="sr-only">{m.role === 'cliente' ? 'Você' : m.role === 'lume' ? 'Lume' : m.role === 'humano' ? 'Equipe' : 'Sistema'} às {timeOf(m.at)}: </span>
                  <p>{m.text}</p>
                  {m.role === 'lume' && <div className="feedback" aria-label="Avaliar resposta do Lume">
                    <span>Útil?</span>
                    <button type="button" aria-pressed={m.feedback === 'util'} aria-label="Resposta útil"
                      className={m.feedback === 'util' ? 'on' : ''} onClick={() => giveFeedback(m, 'util')}>Sim</button>
                    <button type="button" aria-pressed={m.feedback === 'nao_util'} aria-label="Resposta não útil"
                      className={m.feedback === 'nao_util' ? 'on' : ''} onClick={() => giveFeedback(m, 'nao_util')}>Não</button>
                    {m.feedback && <small>obrigado</small>}
                  </div>}
                  <time dateTime={m.at}>{timeOf(m.at)}</time>
                </div>
              </article>
            ))}
            {typing && <article className="msg-row lume" aria-label="Lume está digitando">
              <span className="msg-avatar" aria-hidden="true">L</span>
              <div className="msg msg-lume typing"><span /><span /><span /></div>
            </article>}
          </section>

          <div className="composer-zone">
            <button type="button" className="suggestions-toggle" aria-expanded={suggestionsOpen}
              onClick={() => setSuggestionsOpen((v) => !v)}>
              Sugestões {suggestionsOpen ? '▾' : '▸'}
            </button>
            {suggestionsOpen && <div className="suggestions" aria-label="Sugestões de mensagem">
              {SUGGESTIONS.map((s) => <button key={s} type="button" disabled={typing} onClick={() => send(s)}>{s}</button>)}
            </div>}
            <form className="composer" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
              <label className="sr-only" htmlFor="msg-input">Mensagem</label>
              <input id="msg-input" value={draft} onChange={(e) => setDraft(e.target.value)}
                placeholder={paused ? 'Escreva para a equipe…' : 'Escreva sua mensagem…'}
                autoComplete="off" maxLength={500} enterKeyHint="send" />
              <button type="submit" className="primary send" disabled={!draft.trim() || typing} aria-label="Enviar mensagem">➤</button>
            </form>
          </div>
        </main>
      ) : (
        <main className="panel">
          <section aria-labelledby="pendentes-h" className="panel-card urgent">
            <div className="section-head"><h2 id="pendentes-h">Pendências</h2><span className="pill">{pending.length}</span></div>
            {pending.length === 0 && <p className="empty">Nada aguardando decisão. Novas solicitações aparecem aqui primeiro.</p>}
            {pending.map((a) => {
              const conv = state.conversations.find((c) => c.id === a.conversationId);
              return (
                <article key={a.id} className={`action-card priority-${a.priority}`}>
                  <div className="row between">
                    <strong>{KIND_LABEL[a.kind]}</strong>
                    <span className={`priority priority-${a.priority}`}>{a.priority}</span>
                  </div>
                  <p className="action-summary">{a.summary}</p>
                  <dl className="action-meta">
                    <div><dt>Cliente</dt><dd>{contactWithPhone(conv, a)}</dd></div>
                    <div><dt>Espera</dt><dd>{waitLabel(a.createdAt)}</dd></div>
                    {a.originalMessage && a.originalMessage !== a.summary && <div><dt>Mensagem</dt><dd>“{a.originalMessage}”</dd></div>}
                  </dl>
                  <div className="row">
                    <button type="button" className="primary" onClick={() => decide(a, true)}>
                      {a.kind === 'transferencia' ? 'Assumir e responder' : 'Aprovar'}
                    </button>
                    <button type="button" className="danger-ghost" onClick={() => decide(a, false)}>
                      {a.kind === 'transferencia' ? 'Devolver ao Lume' : 'Recusar'}
                    </button>
                    <button type="button" className="ghost" onClick={() => setState((p) => ({ ...p, activeConversationId: a.conversationId }))}>Ver conversa</button>
                  </div>
                </article>
              );
            })}
          </section>

          <section className="kpis" aria-label="Indicadores rápidos">
            <div><strong>{metrics.pending}</strong><span>pendências</span></div>
            <div><strong>{metrics.waitingHuman}</strong><span>aguardando humano</span>
              <small>{metrics.waitingConversations} conversa(s) · {metrics.pendingTransfers} ação(ões)</small></div>
            <div><strong>{metrics.confirmedAppointments}</strong><span>agendados</span></div>
            <div><strong>{Math.round(metrics.avgConfidence * 100)}%</strong><span>confiança média</span></div>
          </section>

          <section aria-labelledby="agenda-h" className="panel-card">
            <div className="section-head"><h2 id="agenda-h">Agenda</h2><span className="pill">{upcoming.length}</span></div>
            {todayService && <div className="free-slots">
              {([['Hoje', todaySlots], ['Amanhã', tomorrowSlots]] as const).map(([label, slots]) => (
                <div key={label}>
                  <p className="meta"><strong>{label}</strong> · {slots.length} livre(s) p/ {todayService.name}
                    {slots.length ? `: ${representativeSlots(slots).map((d) => timeOf(d.toISOString())).join(' · ')}` : ''}</p>
                  {slots.length > 6 && <details><summary>Ver todos os {slots.length} horários de {label.toLowerCase()}</summary>
                    <p className="slot-chips">{slots.map((d) => <span key={d.toISOString()}>{timeOf(d.toISOString())}</span>)}</p></details>}
                </div>
              ))}
            </div>}
            {upcoming.length === 0 && <p className="empty">Nenhum agendamento confirmado. Aprove uma solicitação acima.</p>}
            {upcoming.map((a) => (
              <article key={a.id} className="agenda-item">
                <div>
                  <strong>{a.serviceName}</strong>
                  <p>{a.whenLabel} · {a.customerName ?? 'Cliente'} · {a.customerPhone ?? 'telefone não informado'}</p>
                  {!a.startsAt && <p className="missing-data">Data não informada no registro migrado — remarque para confirmar.</p>}
                </div>
                <div className="agenda-controls">
                  <label>Remarcar para
                    <input type="datetime-local" value={reschedule[a.id] ?? toLocalInput(a.startsAt)}
                      onChange={(e) => setReschedule((r) => ({ ...r, [a.id]: e.target.value }))} />
                  </label>
                  <button type="button" className="ghost" onClick={() => panelReschedule(a)}>Remarcar</button>
                  <button type="button" className="danger-ghost" onClick={() => panelCancel(a)}>Cancelar</button>
                </div>
              </article>
            ))}
            {state.appointments.some((a) => a.status === 'cancelado') &&
              <p className="meta">{state.appointments.filter((a) => a.status === 'cancelado').length} cancelado(s) no histórico local.</p>}
          </section>

          <section aria-labelledby="conversas-h" className="panel-card">
            <div className="section-head"><h2 id="conversas-h">Conversas</h2><span className="pill">{filteredConversations.length}</span></div>
            <div className="filters">
              <label>Buscar<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome, telefone ou texto" /></label>
              <label>Status<select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="todas">Todas</option><option value="com_lume">Com Lume</option>
                <option value="aguardando_humano">Aguardando humano</option><option value="com_humano">Com equipe</option>
              </select></label>
              <label>Intenção<select value={intentFilter} onChange={(e) => setIntentFilter(e.target.value)}>
                <option value="todas">Todas</option>
                {Object.entries(INTENT_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
            </div>
            {filteredConversations.length === 0 && <p className="empty">Nenhuma conversa com esses filtros.</p>}
            <div className="conversation-list">
              {filteredConversations.map((c) => {
                const last = c.messages[c.messages.length - 1];
                const lastAgent = [...c.messages].reverse().find((m) => m.role === 'lume');
                return (
                  <button key={c.id} type="button" aria-pressed={c.id === active.id}
                    className={`conversation-item ${c.id === active.id ? 'selected' : ''}`}
                    onClick={() => setState((p) => ({ ...p, activeConversationId: c.id }))}>
                    <span className="avatar" aria-hidden="true">{(c.customerName ?? c.customerLabel).slice(0, 1).toUpperCase()}</span>
                    <span className="conversation-text">
                      <strong>{contactLabel(c)}</strong>
                      <small>{last?.text}</small>
                      {lastAgent?.intent && <small className="tech">{INTENT_LABEL[lastAgent.intent]} · {Math.round((lastAgent.confidence ?? 0) * 100)}% · {lastAgent.source}</small>}
                    </span>
                    <span className={`chip chip-${c.status}`}>{STATUS_LABEL[c.status]}</span>
                  </button>
                );
              })}
            </div>

            <div className="human-box">
              <div className="row between">
                <h3>Responder como equipe</h3>
                <span className={`chip chip-${active.status}`}>{STATUS_LABEL[active.status]}</span>
              </div>
              <p className="meta">{contactWithPhone(active)} · última atividade {waitLabel(active.updatedAt)}</p>
              <p className="summary-box"><strong>Resumo:</strong> {summarizeConversation(active, state.appointments)}</p>
              <div className="thread-preview" aria-label="Últimas mensagens da conversa selecionada">
                {active.messages.slice(-6).map((m) => (
                  <p key={m.id} className={`preview ${m.role}`}>
                    <strong>{m.role === 'cliente' ? 'Cliente' : m.role === 'lume' ? 'Lume' : m.role === 'humano' ? 'Equipe' : 'Sistema'}</strong>
                    <span>{m.text}</span><time dateTime={m.at}>{timeOf(m.at)}</time>
                    {m.role === 'lume' && m.intent && <small>{INTENT_LABEL[m.intent]} · {Math.round((m.confidence ?? 0) * 100)}% · {m.source}</small>}
                  </p>
                ))}
              </div>
              <div className="quick-replies" aria-label="Respostas rápidas">
                {state.kb.quickReplies.map((q) => (
                  <button key={q.id} type="button" onClick={() => { setHumanDraft(q.text); humanRef.current?.focus(); }}>{q.label}</button>
                ))}
              </div>
              <label>Mensagem da equipe
                <textarea ref={humanRef} value={humanDraft} onChange={(e) => setHumanDraft(e.target.value)}
                  rows={3} maxLength={1000} placeholder="Escreva a resposta para o cliente…" />
              </label>
              <div className="row">
                <button type="button" className="primary" disabled={!humanDraft.trim()} onClick={sendHuman}>Enviar como equipe</button>
                {active.status !== 'com_humano'
                  ? <button type="button" className="ghost" onClick={() => setStatus(active.id, 'com_humano')}>Assumir conversa</button>
                  : <button type="button" className="ghost" onClick={() => setStatus(active.id, 'com_lume')}>Devolver ao Lume</button>}
                <button type="button" className="ghost" onClick={() => setView('cliente')}>Abrir visão do cliente</button>
              </div>
            </div>
          </section>


          <section aria-labelledby="memoria-h" className="panel-card">
            <div className="section-head"><h2 id="memoria-h">Memória de clientes</h2><span className="pill">{state.profiles.length}</span></div>
            <p className="meta">Perfil local por telefone/nome, só com consentimento. Telefone mascarado no painel; retorno reconhecido não expõe histórico ao cliente.</p>
            {state.profiles.length === 0 && <p className="empty">Nenhum perfil local. Perfis nascem quando o cliente autoriza “pode lembrar”.</p>}
            {state.profiles.map((profile) => {
              const service = state.kb.services.find((sv) => sv.id === profile.preferences.serviceId)?.name;
              const weekday = profile.preferences.weekday !== undefined
                ? ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][profile.preferences.weekday] : undefined;
              return (
                <article key={profile.id} className="profile-card">
                  <div className="row between">
                    <strong>{profile.name ?? 'Cliente sem nome'}</strong>
                    <span className={`chip ${profile.consent === 'concedido' ? 'chip-com_humano' : profile.consent === 'recusado' ? 'chip-aguardando_humano' : ''}`}>
                      {profile.consent === 'concedido' ? 'memória autorizada' : profile.consent === 'recusado' ? 'opt-out' : 'sem consentimento'}
                    </span>
                  </div>
                  <p className="meta">{maskPhone(profile.phone)} · última visita {waitLabel(profile.lastSeenAt)}</p>
                  <p className="summary-box">{summarizeProfile(profile, state.conversations, state.appointments, state.kb)}</p>
                  <p className="meta">Preferências: {[service, profile.preferences.professional, weekday, profile.preferences.time].filter(Boolean).join(' · ') || 'nenhuma'}</p>
                  <div className="row">
                    {profile.conversationIds.slice(0, 3).map((id) => (
                      <button key={id} type="button" className="ghost small"
                        onClick={() => setState((prev) => ({ ...prev, activeConversationId: id }))}>Ver conversa</button>
                    ))}
                    {profile.consent !== 'recusado' && <button type="button" className="ghost small" onClick={() => profileAction(profile, 'optout')}>Registrar opt-out</button>}
                    <button type="button" className="danger-ghost small" onClick={() => profileAction(profile, 'apagar')}>Apagar memória</button>
                  </div>
                </article>
              );
            })}
          </section>

          <section aria-labelledby="qualidade-h" className="panel-card quality-card">
            <div className="section-head"><h2 id="qualidade-h">Qualidade do agente</h2><span className="pill">{quality.pendingSuggestions}</span></div>
            <div className="metrics-grid">
              <div><strong>{Math.round(evaluation.accuracy * 100)}%</strong><span>acerto na suíte ({evaluation.passed}/{evaluation.total})</span></div>
              <div><strong>{Math.round(evaluation.fallbackRate * 100)}%</strong><span>fallback na suíte</span></div>
              <div><strong>{Math.round(evaluation.avgConfidence * 100)}%</strong><span>confiança média da suíte</span></div>
              <div><strong>{quality.feedbackTotal ? `${Math.round(quality.feedbackRate * 100)}%` : '—'}</strong><span>respostas úteis ({quality.feedbackUseful}/{quality.feedbackTotal})</span></div>
              <div><strong>{Math.round(quality.liveFallbackRate * 100)}%</strong><span>fallback nas conversas</span></div>
              <div><strong>{quality.consentedProfiles}/{quality.profiles}</strong><span>perfis com consentimento</span></div>
            </div>
            <h3>Acerto por intenção</h3>
            {evaluation.byIntent.map(({ intent, total, passed }) => (
              <div key={intent} className="bar-row">
                <span>{INTENT_LABEL[intent]}</span>
                <span className="bar"><span style={{ width: `${Math.max(6, passed / total * 100)}%` }} /></span>
                <strong>{passed}/{total}</strong>
              </div>
            ))}
            {evaluation.failures.length > 0 && <div className="errors" role="alert">
              <strong>Falhas da suíte:</strong>
              <ul>{evaluation.failures.map((f) => <li key={f.id}>“{f.input}” — esperado {f.expected}; obtido {f.got}</li>)}</ul>
            </div>}
            <h3>Sugestões de aprendizado</h3>
            <p className="meta">Nada entra na base sozinho: revise resposta e palavras-chave e aprove. Aprovadas viram FAQ; recusadas ficam no histórico.</p>
            {state.suggestions.filter((x) => x.status === 'pendente').length === 0
              && <p className="empty">Nenhuma sugestão aguardando aprovação.</p>}
            {state.suggestions.filter((x) => x.status === 'pendente').map((suggestion) => (
              <article key={suggestion.id} className="profile-card">
                <strong>“{suggestion.question}”</strong>
                <p className="meta">{suggestion.reason} · {waitLabel(suggestion.createdAt)}</p>
                <label>Resposta proposta
                  <textarea rows={3} value={suggestionDrafts[suggestion.id]?.answer ?? suggestion.proposedAnswer}
                    onChange={(e) => setSuggestionDrafts((d) => ({ ...d, [suggestion.id]: {
                      answer: e.target.value, keywords: d[suggestion.id]?.keywords ?? suggestion.keywords } }))} />
                </label>
                <label>Palavras-chave
                  <input value={suggestionDrafts[suggestion.id]?.keywords ?? suggestion.keywords}
                    onChange={(e) => setSuggestionDrafts((d) => ({ ...d, [suggestion.id]: {
                      answer: d[suggestion.id]?.answer ?? suggestion.proposedAnswer, keywords: e.target.value } }))} />
                </label>
                <div className="row">
                  <button type="button" className="primary" onClick={() => decideSuggestion(suggestion, true)}>Aprovar e adicionar à FAQ</button>
                  <button type="button" className="danger-ghost" onClick={() => decideSuggestion(suggestion, false)}>Recusar</button>
                </div>
              </article>
            ))}
            <p className="meta">{quality.approvedSuggestions} sugestão(ões) aprovada(s) · {quality.rejectedSuggestions} recusada(s) · {quality.optedOutProfiles} opt-out(s).</p>
          </section>

          <KbEditor key={kbEpoch} kb={state.kb} onSave={(kb) => {
            setState((prev) => ({
              ...prev, kb,
              audit: appendAudit(prev, [auditEvent('equipe', 'base_atualizada', 'Base de conhecimento atualizada e validada.')]),
            }));
            showNotice('Base salva neste aparelho.');
          }} />

          <section aria-labelledby="metricas-h" className="panel-card">
            <h2 id="metricas-h">Métricas locais</h2>
            <div className="metrics-grid">
              <div><strong>{metrics.conversations}</strong><span>conversas</span></div>
              <div><strong>{metrics.agentReplies}</strong><span>respostas do Lume</span></div>
              <div><strong>{Math.round(metrics.handoffRate * 100)}%</strong><span>transferências/respostas</span></div>
              <div><strong>{metrics.approvedActions}/{metrics.approvedActions + metrics.rejectedActions}</strong><span>ações aprovadas</span></div>
              <div><strong>{metrics.cancelledAppointments}</strong><span>cancelamentos</span></div>
              <div><strong>{metrics.handoffs}</strong><span>transferências</span></div>
              <div><strong>{formatBRL(metrics.confirmedValueBRL)}</strong><span>valor agendado</span></div>
            </div>
            <p className="meta">Fila humana reconciliada: {metrics.waitingHuman} no total = {metrics.waitingConversations} conversa(s) aguardando
              e {metrics.pendingTransfers} ação(ões) de transferência pendente(s)
              {metrics.orphanWaitingConversations > 0
                ? `; ${metrics.orphanWaitingConversations} conversa(s) sem ação correspondente são reconciliadas ao carregar.`
                : '; sem conversa órfã.'}</p>
            <h3>Intenções</h3>
            {metrics.intentCounts.length === 0 && <p className="empty">Sem respostas ainda.</p>}
            {metrics.intentCounts.map(({ intent, count }) => (
              <div key={intent} className="bar-row">
                <span>{INTENT_LABEL[intent]}</span>
                <span className="bar"><span style={{ width: `${Math.max(6, count / Math.max(1, metrics.agentReplies) * 100)}%` }} /></span>
                <strong>{count}</strong>
              </div>
            ))}
          </section>

          <section aria-labelledby="auditoria-h" className="panel-card">
            <h2 id="auditoria-h">Auditoria</h2>
            {state.audit.length === 0 && <p className="empty">Nenhum evento registrado.</p>}
            <ol className="audit-list">
              {state.audit.slice(0, 30).map((e) => (
                <li key={e.id}><time dateTime={e.at}>{dateTimeOf(e.at)}</time>
                  <span className={`actor actor-${e.actor}`}>{e.actor}</span><span>{e.summary}</span></li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="dados-h" className="panel-card">
            <h2 id="dados-h">Dados locais</h2>
            <p className="meta">Demo sem backend: conversas, agenda, base e auditoria ficam neste aparelho. Não use dados reais.</p>
            <div className="row">
              <button type="button" className="ghost" onClick={exportData}>Exportar JSON</button>
              <button type="button" className="danger-ghost" onClick={eraseData}>Apagar dados locais</button>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}

function normalizeSearch(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function KbEditor({ kb, onSave }: { kb: KnowledgeBase; onSave: (kb: KnowledgeBase) => void }) {
  const [draft, setDraft] = useState<KnowledgeBase>(() => structuredClone(kb));
  const [priceText, setPriceText] = useState<Record<string, string>>(() =>
    Object.fromEntries(kb.services.map((s) => [s.id, s.priceBRL.toFixed(2).replace('.', ',')])));
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const errors = validateKnowledgeBase(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(kb);
  const patch = (p: Partial<KnowledgeBase>) => setDraft((d) => ({ ...d, ...p }));

  function save() {
    setAttempted(true);
    if (errors.length) return;
    onSave(structuredClone(draft));
    setSavedAt(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
  }

  return (
    <section aria-labelledby="base-h" className="panel-card kb-editor">
      <div className="section-head"><h2 id="base-h">Base de conhecimento</h2>
        <span className={`save-state ${dirty ? 'dirty' : ''}`}>{dirty ? 'Alterações não salvas' : savedAt ? `Salvo às ${savedAt}` : 'Salvo'}</span></div>
      <p className="meta">O Lume só afirma o que estiver aqui. Valide e salve para aplicar no chat.</p>
      {attempted && errors.length > 0 && <div className="errors" role="alert">
        <strong>Corrija antes de salvar:</strong><ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}

      <label>Nome do negócio<input value={draft.businessName} onChange={(e) => patch({ businessName: e.target.value })} /></label>
      <label>Frase de apresentação<input value={draft.tagline} onChange={(e) => patch({ tagline: e.target.value })} /></label>
      <label>Endereço<textarea rows={2} value={draft.address} onChange={(e) => patch({ address: e.target.value })} /></label>
      <label>Referência<input value={draft.reference} onChange={(e) => patch({ reference: e.target.value })} /></label>
      <label>Pagamentos (separados por vírgula)
        <input value={draft.paymentMethods.join(', ')}
          onChange={(e) => patch({ paymentMethods: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} /></label>

      <label>Profissionais (separados por vírgula)
        <input value={draft.professionals.join(', ')}
          onChange={(e) => patch({ professionals: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
        <small>Preferência é anotada; agenda continua de uma cadeira nesta demo.</small></label>

      <div className="row between"><h3>Serviços</h3>
        <button type="button" className="ghost small" onClick={() => {
          const id = uid();
          patch({ services: [...draft.services, { id, name: 'Novo serviço', priceBRL: 0, durationMin: 30, description: '' }] });
          setPriceText((p) => ({ ...p, [id]: '0,00' }));
        }}>Adicionar serviço</button></div>
      {draft.services.map((s) => (
        <fieldset key={s.id} className="edit-card">
          <legend>{s.name || 'Serviço'}</legend>
          <label>Nome<input value={s.name} onChange={(e) => patch({ services: draft.services.map((x) => x.id === s.id ? { ...x, name: e.target.value } : x) })} /></label>
          <div className="two-col">
            <label>Preço (R$)<input inputMode="decimal" value={priceText[s.id] ?? ''}
              aria-invalid={parseBRL(priceText[s.id] ?? '') === null}
              onChange={(e) => {
                setPriceText((p) => ({ ...p, [s.id]: e.target.value }));
                const value = parseBRL(e.target.value);
                if (value !== null) patch({ services: draft.services.map((x) => x.id === s.id ? { ...x, priceBRL: value } : x) });
              }} />
              <small>{parseBRL(priceText[s.id] ?? '') === null ? 'Use ex.: 45,90' : formatBRL(s.priceBRL)}</small></label>
            <label>Duração (min)<input type="number" min={5} max={480} step={5} value={s.durationMin}
              onChange={(e) => patch({ services: draft.services.map((x) => x.id === s.id ? { ...x, durationMin: Number(e.target.value) } : x) })} /></label>
          </div>
          <label>Descrição<input value={s.description} onChange={(e) => patch({ services: draft.services.map((x) => x.id === s.id ? { ...x, description: e.target.value } : x) })} /></label>
          <button type="button" className="danger-ghost small" disabled={draft.services.length <= 1}
            onClick={() => patch({ services: draft.services.filter((x) => x.id !== s.id) })}>Remover serviço</button>
        </fieldset>
      ))}

      <h3>Horários por dia</h3>
      {[...draft.hours].sort((a, b) => a.weekday - b.weekday).map((h) => (
        <div key={h.weekday} className="hours-row">
          <strong>{h.label}</strong>
          <label className="check"><input type="checkbox" checked={h.closed}
            onChange={(e) => patch({ hours: draft.hours.map((x) => x.weekday === h.weekday ? { ...x, closed: e.target.checked } : x) })} /> Fechado</label>
          <label>Abre<input type="time" disabled={h.closed} value={h.open}
            onChange={(e) => patch({ hours: draft.hours.map((x) => x.weekday === h.weekday ? { ...x, open: e.target.value } : x) })} /></label>
          <label>Fecha<input type="time" disabled={h.closed} value={h.close}
            onChange={(e) => patch({ hours: draft.hours.map((x) => x.weekday === h.weekday ? { ...x, close: e.target.value } : x) })} /></label>
        </div>
      ))}

      <div className="row between"><h3>FAQ</h3>
        <button type="button" className="ghost small" onClick={() => patch({
          faqs: [...draft.faqs, { id: uid(), question: '', answer: '', keywords: '' }],
        })}>Adicionar FAQ</button></div>
      {draft.faqs.map((f) => (
        <fieldset key={f.id} className="edit-card"><legend>{f.question || 'Nova FAQ'}</legend>
          <label>Pergunta<input value={f.question} onChange={(e) => patch({ faqs: draft.faqs.map((x) => x.id === f.id ? { ...x, question: e.target.value } : x) })} /></label>
          <label>Resposta<textarea rows={2} value={f.answer} onChange={(e) => patch({ faqs: draft.faqs.map((x) => x.id === f.id ? { ...x, answer: e.target.value } : x) })} /></label>
          <label>Palavras-chave<input value={f.keywords} onChange={(e) => patch({ faqs: draft.faqs.map((x) => x.id === f.id ? { ...x, keywords: e.target.value } : x) })} /></label>
          <button type="button" className="danger-ghost small" onClick={() => patch({ faqs: draft.faqs.filter((x) => x.id !== f.id) })}>Remover FAQ</button>
        </fieldset>
      ))}

      <div className="row between"><h3>Respostas rápidas da equipe</h3>
        <button type="button" className="ghost small" onClick={() => patch({
          quickReplies: [...draft.quickReplies, { id: uid(), label: '', text: '' }],
        })}>Adicionar</button></div>
      {draft.quickReplies.map((q) => (
        <fieldset key={q.id} className="edit-card"><legend>{q.label || 'Resposta rápida'}</legend>
          <label>Rótulo<input value={q.label} onChange={(e) => patch({ quickReplies: draft.quickReplies.map((x) => x.id === q.id ? { ...x, label: e.target.value } : x) })} /></label>
          <label>Texto<textarea rows={2} value={q.text} onChange={(e) => patch({ quickReplies: draft.quickReplies.map((x) => x.id === q.id ? { ...x, text: e.target.value } : x) })} /></label>
          <button type="button" className="danger-ghost small" onClick={() => patch({ quickReplies: draft.quickReplies.filter((x) => x.id !== q.id) })}>Remover</button>
        </fieldset>
      ))}

      <label>Política de agendamento<textarea rows={2} value={draft.bookingPolicy} onChange={(e) => patch({ bookingPolicy: e.target.value })} /></label>
      <label>Política de cancelamento<textarea rows={2} value={draft.cancellationPolicy} onChange={(e) => patch({ cancellationPolicy: e.target.value })} /></label>
      <div className={`row save-bar ${dirty ? 'sticky-save dirty' : 'save-clean'}`}>
        <button type="button" className="primary" disabled={!dirty} aria-disabled={!dirty} onClick={save}>Salvar base</button>
        <button type="button" className="ghost" disabled={!dirty} onClick={() => {
          setDraft(structuredClone(kb));
          setPriceText(Object.fromEntries(kb.services.map((s) => [s.id, s.priceBRL.toFixed(2).replace('.', ',')])));
          setAttempted(false);
        }}>Descartar alterações</button>
      </div>
    </section>
  );
}

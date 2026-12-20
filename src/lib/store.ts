import { extractContact } from './engine.ts';
import { DEMO_KB, defaultHours, normalizeBRLText, validateKnowledgeBase } from './knowledge.ts';
import { addMinutes, formatDateTime } from './schedule.ts';
import { nameKey, phoneKey, summarizeConversation, summarizeProfile } from './memory.ts';
import type { Appointment, AuditEvent, Conversation, CustomerProfile, KnowledgeBase, LearningSuggestion, LumeState, PendingAction } from './types.ts';

export const STORAGE_KEY = 'lume:v3';
export const LEGACY_STORAGE_KEY = 'lume:v2';
export const OLDEST_STORAGE_KEY = 'lume:v1';

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
const now = () => new Date().toISOString();
export function auditEvent(
  actor: AuditEvent['actor'], type: string, summary: string, conversationId?: string,
): AuditEvent {
  return { id: uid(), at: now(), actor, type, summary, conversationId };
}

/** Estado inicial fictício. Nenhum dado real. */
export function seedState(): LumeState {
  const at = now(); const mainId = uid(); const otherId = uid();
  return {
    version: 3, kb: structuredClone(DEMO_KB), activeConversationId: mainId,
    conversations: [
      {
        id: mainId, customerLabel: 'Você (cliente)', status: 'com_lume', createdAt: at, updatedAt: at,
        messages: [{
          id: uid(), role: 'lume', at, intent: 'saudacao', confidence: .95,
          source: 'Base: apresentação do negócio',
          text: 'Olá! Sou o Lume, atendimento da Barbearia Lume. Posso mostrar preços e horários livres, ou registrar um agendamento para aprovação da equipe.',
        }],
      },
      {
        id: otherId, customerLabel: 'Cliente B', customerName: 'Cliente B', status: 'aguardando_humano',
        createdAt: at, updatedAt: at,
        messages: [
          { id: uid(), role: 'cliente', at, text: 'Vocês fazem coloração? Quanto custa?' },
          {
            id: uid(), role: 'lume', at, intent: 'precos', confidence: .4,
            source: 'Sem fonte na base — fallback humano',
            text: 'Esse serviço não está na nossa base de preços, então prefiro não inventar. Transferi você para uma pessoa da equipe.',
          },
        ],
      },
    ],
    actions: [{
      id: uid(), conversationId: otherId, kind: 'transferencia', status: 'pendente', priority: 'alta',
      summary: 'Cliente pediu algo fora da base de conhecimento.',
      originalMessage: 'Vocês fazem coloração? Quanto custa?', customerName: 'Cliente B', createdAt: at,
    }],
    appointments: [],
    audit: [auditEvent('sistema', 'demo_iniciada', 'Demo local iniciada com dados fictícios.')],
    profiles: [{
      id: 'perfil-demo-marina', name: 'Marina Exemplo', phone: '11 90000-0000',
      phoneKey: phoneKey('11 90000-0000'), nameKey: nameKey('Marina Exemplo'),
      consent: 'concedido', preferences: { serviceId: 'combo', professional: 'Bia', weekday: 6, time: '10:00' },
      summary: 'Perfil fictício com memória autorizada para demonstrar retorno reconhecido.',
      conversationIds: [], createdAt: at, updatedAt: at, lastSeenAt: at,
    }],
    suggestions: [{
      id: 'sugestao-demo-coloracao', kind: 'faq', question: 'Vocês fazem coloração? Quanto custa?',
      proposedAnswer: 'Resposta a definir pela equipe antes de aprovar.', keywords: 'coloracao pintar cabelo tinta',
      reason: 'Pergunta fora da base (fallback humano).', status: 'pendente',
      sourceConversationId: otherId, createdAt: at,
    }],
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const str = (v: unknown, fallback = '') => typeof v === 'string' ? v : fallback;
const num = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;

function sanitizeKb(raw: unknown): KnowledgeBase | null {
  if (!isRecord(raw) || !Array.isArray(raw.services)) return null;
  const kb: KnowledgeBase = {
    businessName: str(raw.businessName, DEMO_KB.businessName).replace(/\s*\(demo\)\s*$/i, ''),
    tagline: str(raw.tagline, DEMO_KB.tagline),
    address: str(raw.address, DEMO_KB.address),
    reference: str(raw.reference, DEMO_KB.reference),
    paymentMethods: Array.isArray(raw.paymentMethods) ? raw.paymentMethods.filter((x): x is string => typeof x === 'string') : [...DEMO_KB.paymentMethods],
    services: raw.services.filter(isRecord).map((s, i) => ({
      id: str(s.id, `servico-${i + 1}`), name: str(s.name), priceBRL: num(s.priceBRL),
      durationMin: num(s.durationMin, 30), description: str(s.description),
    })),
    hours: Array.isArray(raw.hours) && raw.hours.length === 7 && isRecord(raw.hours[0]) && 'weekday' in raw.hours[0]
      ? raw.hours.filter(isRecord).map((h) => ({
          weekday: num(h.weekday), label: str(h.label), closed: h.closed === true,
          open: str(h.open, '09:00'), close: str(h.close, '19:00'),
        }))
      : migrateLegacyHours(raw.hours),
    faqs: Array.isArray(raw.faqs) ? raw.faqs.filter(isRecord).map((f, i) => ({
      id: str(f.id, `faq-${i + 1}`), question: str(f.question), answer: str(f.answer), keywords: str(f.keywords),
    })) : structuredClone(DEMO_KB.faqs),
    professionals: Array.isArray(raw.professionals) ? raw.professionals.filter((x): x is string => typeof x === 'string') : [...DEMO_KB.professionals],
    quickReplies: Array.isArray(raw.quickReplies) ? raw.quickReplies.filter(isRecord).map((q, i) => ({
      id: str(q.id, `qr-${i + 1}`), label: str(q.label), text: str(q.text),
    })) : structuredClone(DEMO_KB.quickReplies),
    cancellationPolicy: str(raw.cancellationPolicy, DEMO_KB.cancellationPolicy),
    bookingPolicy: str(raw.bookingPolicy, DEMO_KB.bookingPolicy),
  };
  return validateKnowledgeBase(kb).length === 0 ? kb : null;
}

/** v1 guardava faixas ("Segunda a sexta"); v2 usa um registro por dia. */
function migrateLegacyHours(raw: unknown): KnowledgeBase['hours'] {
  const hours = defaultHours();
  if (!Array.isArray(raw)) return hours;
  for (const item of raw.filter(isRecord)) {
    const day = str(item.day).toLowerCase(); const label = str(item.label);
    const match = label.match(/(\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})/);
    const closed = /fechado/i.test(label);
    const apply = (weekday: number) => {
      const target = hours.find((h) => h.weekday === weekday);
      if (target) { target.closed = closed; if (match) { target.open = match[1]; target.close = match[2]; } }
    };
    if (day.includes('segunda a sexta')) [1, 2, 3, 4, 5].forEach(apply);
    else if (day.includes('sábado') || day.includes('sabado')) apply(6);
    else if (day.includes('domingo')) apply(0);
  }
  return hours;
}

function sanitizeConversations(raw: unknown): Conversation[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Conversation[] = [];
  for (const c of raw) {
    if (!isRecord(c) || typeof c.id !== 'string' || !Array.isArray(c.messages)) return null;
    const messages = c.messages.filter(isRecord).filter((m) => typeof m.text === 'string').map((m) => ({
      id: str(m.id, uid()),
      role: (['cliente', 'lume', 'humano', 'sistema'].includes(str(m.role)) ? m.role : 'sistema') as Conversation['messages'][number]['role'],
      text: normalizeBRLText(str(m.text)), at: str(m.at, now()),
      intent: typeof m.intent === 'string' ? m.intent as Conversation['messages'][number]['intent'] : undefined,
      confidence: typeof m.confidence === 'number' ? m.confidence : undefined,
      source: typeof m.source === 'string' ? m.source : undefined,
      feedback: (m.feedback === 'util' || m.feedback === 'nao_util' ? m.feedback : undefined) as 'util' | 'nao_util' | undefined,
      feedbackAt: typeof m.feedbackAt === 'string' ? m.feedbackAt : undefined,
    }));
    const fromMessages = messages.filter((m) => m.role === 'cliente')
      .reduce<{ customerName?: string; customerPhone?: string }>((acc, m) => {
        const found = extractContact(m.text);
        return { customerName: acc.customerName ?? found.customerName, customerPhone: acc.customerPhone ?? found.customerPhone };
      }, {});
    out.push({
      id: c.id,
      customerLabel: str(c.customerLabel, 'Cliente').replace(/cliente demo/i, 'Cliente'),
      customerName: typeof c.customerName === 'string' ? c.customerName : fromMessages.customerName,
      customerPhone: typeof c.customerPhone === 'string' ? c.customerPhone : fromMessages.customerPhone,
      status: (['com_lume', 'aguardando_humano', 'com_humano'].includes(str(c.status)) ? c.status : 'com_lume') as Conversation['status'],
      profileId: typeof c.profileId === 'string' ? c.profileId : undefined,
      summary: typeof c.summary === 'string' ? c.summary : undefined,
      messages, createdAt: str(c.createdAt, str(c.updatedAt, now())), updatedAt: str(c.updatedAt, now()),
    });
  }
  return out;
}


const WEEKDAY_NAMES: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
};
const unaccent = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Etapa 1 guardava só o rótulo ("sábado às 10:00", "amanhã às 14:00").
 * Reconstrói a data concreta a partir da criação; sem chute se não der.
 */
export function parseLegacyWhen(label: string | undefined, createdAt: string): string | undefined {
  if (!label) return undefined;
  const text = unaccent(label);
  const time = text.match(/\b([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)\b/);
  if (!time) return undefined;
  const base = new Date(createdAt);
  const anchor = Number.isNaN(base.getTime()) ? new Date() : base;
  const date = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(),
    Number(time[1]), Number(time[2] ?? time[3] ?? 0), 0, 0);
  const explicit = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (explicit) {
    const year = explicit[3] ? Number(explicit[3].length === 2 ? `20${explicit[3]}` : explicit[3]) : anchor.getFullYear();
    date.setFullYear(year, Number(explicit[2]) - 1, Number(explicit[1]));
    if (!explicit[3] && date < anchor) date.setFullYear(year + 1);
  } else if (/\bamanha\b/.test(text)) {
    date.setDate(date.getDate() + 1);
  } else if (/\bhoje\b/.test(text)) {
    // mesmo dia do registro
  } else {
    const name = Object.keys(WEEKDAY_NAMES).find((d) => new RegExp(`\\b${d}\\b`).test(text));
    if (!name) return undefined;
    let diff = (WEEKDAY_NAMES[name] - anchor.getDay() + 7) % 7;
    if (diff === 0 && date <= anchor) diff = 7;
    date.setDate(date.getDate() + diff);
  }
  return date.toISOString();
}

function normalizeAuditSummary(summary: string): string {
  return normalizeBRLText(summary)
    .replace(/^Agendamento aprovada:/, 'Agendamento aprovado:')
    .replace(/^Agendamento recusada:/, 'Agendamento recusado:')
    .replace(/^Cancelamento aprovada:/, 'Cancelamento aprovado:')
    .replace(/^Cancelamento recusada:/, 'Cancelamento recusado:')
    .replace(/^Transferência humana aprovada:/, 'Transferência humana assumida:')
    .replace(/^Transferência humana recusada:/, 'Transferência humana devolvida ao Lume:');
}

function sanitizeActions(raw: unknown, conversations: Conversation[], kb: KnowledgeBase): PendingAction[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).filter((a) => typeof a.id === 'string').map((a) => {
    const conv = conversations.find((c) => c.id === a.conversationId);
    const kind = (['agendamento', 'cancelamento', 'remarcacao', 'transferencia'].includes(str(a.kind)) ? a.kind : 'transferencia') as PendingAction['kind'];
    const createdAt = str(a.createdAt, now());
    const summary = normalizeBRLText(str(a.summary, 'Ação migrada'));
    const lastCustomer = [...(conv?.messages ?? [])].reverse().find((m) => m.role === 'cliente')?.text;
    let originalMessage = normalizeBRLText(str(a.originalMessage));
    // Cartão antigo repetia resumo = mensagem; usa a fala real ou omite.
    if (!originalMessage || originalMessage === summary) {
      originalMessage = lastCustomer && lastCustomer !== summary ? lastCustomer : '';
    }
    const rawStatus = str(a.status);
    const status = (kind === 'transferencia' && rawStatus === 'aprovada' ? 'assumida'
      : kind === 'transferencia' && rawStatus === 'recusada' ? 'devolvida'
      : ['pendente', 'aprovada', 'recusada', 'assumida', 'devolvida'].includes(rawStatus) ? rawStatus : 'pendente') as PendingAction['status'];
    const service = kb.services.find((sv) => sv.id === a.serviceId)
      ?? kb.services.find((sv) => unaccent(summary).includes(unaccent(sv.name)));
    const whenLabel = typeof a.whenLabel === 'string' ? a.whenLabel : undefined;
    const startsAt = typeof a.startsAt === 'string' ? a.startsAt
      : parseLegacyWhen(whenLabel ?? summary, createdAt);
    return {
      id: str(a.id), conversationId: str(a.conversationId), kind, status,
      priority: (['alta', 'media', 'baixa'].includes(str(a.priority)) ? a.priority : kind === 'agendamento' ? 'media' : 'alta') as PendingAction['priority'],
      summary, originalMessage,
      serviceId: service?.id,
      appointmentId: typeof a.appointmentId === 'string' ? a.appointmentId : undefined,
      startsAt,
      whenLabel: startsAt ? formatDateTime(new Date(startsAt)) : whenLabel,
      customerName: typeof a.customerName === 'string' ? a.customerName : conv?.customerName,
      customerPhone: typeof a.customerPhone === 'string' ? a.customerPhone : conv?.customerPhone,
      createdAt, decidedAt: typeof a.decidedAt === 'string' ? a.decidedAt : undefined,
    };
  });
}

/**
 * Aceita v2 e migra v1 (Etapa 1) sem perder conversas/ações/agendamentos.
 * Qualquer estrutura estranha/corrompida é rejeitada (null -> seed).
 */
export function parseState(raw: string | null): LumeState | null {
  if (!raw) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data) || (data.version !== 1 && data.version !== 2 && data.version !== 3)) return null;
    const kb = sanitizeKb(data.kb);
    const conversations = sanitizeConversations(data.conversations);
    if (!kb || !conversations || !Array.isArray(data.actions) || !Array.isArray(data.appointments)) return null;
    const actions = sanitizeActions(data.actions, conversations, kb);
    const appointments: Appointment[] = data.appointments.filter(isRecord).filter((a) => typeof a.id === 'string').map((a) => {
      const conv = conversations.find((c) => c.id === a.conversationId);
      const related = actions.find((x) => x.conversationId === a.conversationId && x.customerPhone);
      const serviceName = str(a.serviceName, 'Serviço');
      const service = kb.services.find((sv) => sv.id === a.serviceId)
        ?? kb.services.find((sv) => unaccent(sv.name) === unaccent(serviceName));
      const createdAt = str(a.createdAt, now());
      const startsAt = typeof a.startsAt === 'string' ? a.startsAt
        : parseLegacyWhen(str(a.whenLabel), createdAt);
      const endsAt = typeof a.endsAt === 'string' ? a.endsAt
        : startsAt && service ? addMinutes(new Date(startsAt), service.durationMin).toISOString() : undefined;
      return {
        id: str(a.id), conversationId: str(a.conversationId),
        serviceId: service?.id, serviceName,
        startsAt, endsAt,
        whenLabel: startsAt ? formatDateTime(new Date(startsAt))
          : `${str(a.whenLabel, 'Horário a confirmar')} · data não informada`,
        status: (a.status === 'cancelado' ? 'cancelado' : 'confirmado') as 'confirmado' | 'cancelado',
        customerName: typeof a.customerName === 'string' ? a.customerName : conv?.customerName ?? related?.customerName,
        customerPhone: typeof a.customerPhone === 'string' ? a.customerPhone : conv?.customerPhone ?? related?.customerPhone,
        createdAt, updatedAt: str(a.updatedAt, createdAt),
      };
    });
    const audit: AuditEvent[] = Array.isArray(data.audit)
      ? data.audit.filter(isRecord).filter((e) => typeof e.summary === 'string').map((e) => ({
          id: str(e.id, uid()), at: str(e.at, now()),
          actor: (['lume', 'equipe', 'cliente', 'sistema'].includes(str(e.actor)) ? e.actor : 'sistema') as AuditEvent['actor'],
          type: str(e.type, 'evento'), summary: normalizeAuditSummary(str(e.summary)),
          conversationId: typeof e.conversationId === 'string' ? e.conversationId : undefined,
        }))
      : [];
    if (data.version === 1) {
      audit.unshift(auditEvent('sistema', 'migracao_v1_v3', 'Dados da Etapa 1 migrados para a Etapa 3 sem perda de conversas.'));
    } else if (data.version === 2) {
      audit.unshift(auditEvent('sistema', 'migracao_v2_v3', 'Dados da Etapa 2 migrados para a Etapa 3; memória antiga sem consentimento registrado não foi ativada.'));
    }
    // Reconcilia a fila humana: conversa aguardando sem transferência pendente
    // (órfã de legado/divergência) ganha ação exposta em Pendências.
    const pendingTransferConversations = new Set(actions
      .filter((a) => a.kind === 'transferencia' && a.status === 'pendente')
      .map((a) => a.conversationId));
    for (const conv of conversations) {
      if (conv.status !== 'aguardando_humano' || pendingTransferConversations.has(conv.id)) continue;
      const lastCustomer = [...conv.messages].reverse().find((m) => m.role === 'cliente');
      actions.push({
        id: uid(), conversationId: conv.id, kind: 'transferencia', status: 'pendente', priority: 'alta',
        summary: 'Conversa aguardando humano sem ação pendente (reconciliada automaticamente).',
        originalMessage: lastCustomer?.text ?? '',
        customerName: conv.customerName, customerPhone: conv.customerPhone,
        createdAt: conv.updatedAt,
      });
      audit.splice(data.version === 3 ? 0 : 1, 0, auditEvent('sistema', 'reconciliacao_fila_humana',
        'Conversa aguardando humano ganhou ação de transferência pendente.', conv.id));
    }
    let profiles: CustomerProfile[] = Array.isArray(data.profiles)
      ? data.profiles.filter(isRecord).filter((x) => typeof x.id === 'string').map((x) => {
          const prefs = isRecord(x.preferences) ? x.preferences : {};
          const name = typeof x.name === 'string' ? x.name : undefined;
          const phone = typeof x.phone === 'string' ? x.phone : undefined;
          return {
            id: str(x.id), name, phone, phoneKey: phoneKey(phone), nameKey: nameKey(name),
            consent: (['concedido', 'recusado'].includes(str(x.consent)) ? x.consent : 'desconhecido') as CustomerProfile['consent'],
            preferences: {
              serviceId: typeof prefs.serviceId === 'string' ? prefs.serviceId : undefined,
              professional: typeof prefs.professional === 'string' ? prefs.professional : undefined,
              weekday: typeof prefs.weekday === 'number' && prefs.weekday >= 0 && prefs.weekday <= 6 ? prefs.weekday : undefined,
              time: typeof prefs.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(prefs.time) ? prefs.time : undefined,
            },
            summary: str(x.summary),
            conversationIds: Array.isArray(x.conversationIds) ? x.conversationIds.filter((v): v is string => typeof v === 'string') : [],
            createdAt: str(x.createdAt, now()), updatedAt: str(x.updatedAt, now()), lastSeenAt: str(x.lastSeenAt, str(x.updatedAt, now())),
          };
        }) : [];
    if (data.version !== 3) {
      // Legado vira perfil apenas como registro, com consentimento desconhecido:
      // não reconhece nem personaliza até o cliente autorizar.
      for (const conv of conversations) {
        const pk = phoneKey(conv.customerPhone); const nk = nameKey(conv.customerName);
        if (!pk && !nk) continue;
        let profile = profiles.find((x) => (pk && x.phoneKey === pk) || (!pk && x.nameKey === nk));
        if (!profile) {
          profile = {
            id: `perfil-migrado-${pk ?? nk}`, name: conv.customerName, phone: conv.customerPhone,
            phoneKey: pk, nameKey: nk, consent: 'desconhecido', preferences: {}, summary: '',
            conversationIds: [], createdAt: conv.createdAt, updatedAt: conv.updatedAt, lastSeenAt: conv.updatedAt,
          };
          profiles.push(profile);
        }
        if (!profile.conversationIds.includes(conv.id)) profile.conversationIds.push(conv.id);
        conv.profileId = profile.id;
      }
    }
    for (const conv of conversations) conv.summary = summarizeConversation(conv, appointments);
    for (const profile of profiles) profile.summary = summarizeProfile(profile, conversations, appointments, kb);
    const suggestions: LearningSuggestion[] = Array.isArray(data.suggestions)
      ? data.suggestions.filter(isRecord).filter((x) => typeof x.id === 'string' && typeof x.question === 'string').map((x) => ({
          id: str(x.id), kind: x.kind === 'base' ? 'base' : 'faq', question: str(x.question),
          proposedAnswer: str(x.proposedAnswer), keywords: str(x.keywords), reason: str(x.reason, 'Sugestão de aprendizado'),
          status: (['aprovada', 'recusada'].includes(str(x.status)) ? x.status : 'pendente') as LearningSuggestion['status'],
          sourceConversationId: typeof x.sourceConversationId === 'string' ? x.sourceConversationId : undefined,
          sourceMessageId: typeof x.sourceMessageId === 'string' ? x.sourceMessageId : undefined,
          createdAt: str(x.createdAt, now()), decidedAt: typeof x.decidedAt === 'string' ? x.decidedAt : undefined,
        })) : [];
    const activeConversationId = conversations.some((c) => c.id === data.activeConversationId)
      ? str(data.activeConversationId) : conversations[0].id;
    return {
      version: 3, kb, conversations, activeConversationId,
      actions, appointments, audit, profiles, suggestions,
    };
  } catch { return null; }
}

export function loadState(storage: Pick<Storage, 'getItem'>): LumeState {
  return parseState(storage.getItem(STORAGE_KEY))
    ?? parseState(storage.getItem(LEGACY_STORAGE_KEY))
    ?? parseState(storage.getItem(OLDEST_STORAGE_KEY))
    ?? seedState();
}
export function saveState(storage: Pick<Storage, 'setItem'>, state: LumeState): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}
export function exportState(state: LumeState): string {
  return JSON.stringify({ exportedAt: now(), app: 'lume-demo', ...state }, null, 2);
}
export function clearState(storage: Pick<Storage, 'removeItem'>): void {
  storage.removeItem(STORAGE_KEY);
  storage.removeItem(LEGACY_STORAGE_KEY);
  storage.removeItem(OLDEST_STORAGE_KEY);
}

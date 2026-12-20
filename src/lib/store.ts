import { DEMO_KB, defaultHours, validateKnowledgeBase } from './knowledge.ts';
import type { AuditEvent, Conversation, KnowledgeBase, LumeState, PendingAction } from './types.ts';

export const STORAGE_KEY = 'lume:v2';
export const LEGACY_STORAGE_KEY = 'lume:v1';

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
    version: 2, kb: structuredClone(DEMO_KB), activeConversationId: mainId,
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
      text: str(m.text), at: str(m.at, now()),
      intent: typeof m.intent === 'string' ? m.intent as Conversation['messages'][number]['intent'] : undefined,
      confidence: typeof m.confidence === 'number' ? m.confidence : undefined,
      source: typeof m.source === 'string' ? m.source : undefined,
    }));
    out.push({
      id: c.id,
      customerLabel: str(c.customerLabel, 'Cliente').replace(/cliente demo/i, 'Cliente'),
      customerName: typeof c.customerName === 'string' ? c.customerName : undefined,
      customerPhone: typeof c.customerPhone === 'string' ? c.customerPhone : undefined,
      status: (['com_lume', 'aguardando_humano', 'com_humano'].includes(str(c.status)) ? c.status : 'com_lume') as Conversation['status'],
      messages, createdAt: str(c.createdAt, str(c.updatedAt, now())), updatedAt: str(c.updatedAt, now()),
    });
  }
  return out;
}

function sanitizeActions(raw: unknown, conversations: Conversation[]): PendingAction[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).filter((a) => typeof a.id === 'string').map((a) => {
    const conv = conversations.find((c) => c.id === a.conversationId);
    const kind = (['agendamento', 'cancelamento', 'remarcacao', 'transferencia'].includes(str(a.kind)) ? a.kind : 'transferencia') as PendingAction['kind'];
    return {
      id: str(a.id), conversationId: str(a.conversationId), kind,
      status: (['pendente', 'aprovada', 'recusada'].includes(str(a.status)) ? a.status : 'pendente') as PendingAction['status'],
      priority: (['alta', 'media', 'baixa'].includes(str(a.priority)) ? a.priority : kind === 'agendamento' ? 'media' : 'alta') as PendingAction['priority'],
      summary: str(a.summary, 'Ação migrada'), originalMessage: str(a.originalMessage, str(a.summary)),
      serviceId: typeof a.serviceId === 'string' ? a.serviceId : undefined,
      appointmentId: typeof a.appointmentId === 'string' ? a.appointmentId : undefined,
      startsAt: typeof a.startsAt === 'string' ? a.startsAt : undefined,
      whenLabel: typeof a.whenLabel === 'string' ? a.whenLabel : undefined,
      customerName: typeof a.customerName === 'string' ? a.customerName : conv?.customerName,
      customerPhone: typeof a.customerPhone === 'string' ? a.customerPhone : conv?.customerPhone,
      createdAt: str(a.createdAt, now()), decidedAt: typeof a.decidedAt === 'string' ? a.decidedAt : undefined,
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
    if (!isRecord(data) || (data.version !== 1 && data.version !== 2)) return null;
    const kb = sanitizeKb(data.kb);
    const conversations = sanitizeConversations(data.conversations);
    if (!kb || !conversations || !Array.isArray(data.actions) || !Array.isArray(data.appointments)) return null;
    const appointments = data.appointments.filter(isRecord).filter((a) => typeof a.id === 'string').map((a) => ({
      id: str(a.id), conversationId: str(a.conversationId),
      serviceId: typeof a.serviceId === 'string' ? a.serviceId : undefined,
      serviceName: str(a.serviceName, 'Serviço'),
      startsAt: typeof a.startsAt === 'string' ? a.startsAt : undefined,
      endsAt: typeof a.endsAt === 'string' ? a.endsAt : undefined,
      whenLabel: str(a.whenLabel, 'Horário a confirmar'),
      status: (a.status === 'cancelado' ? 'cancelado' : 'confirmado') as 'confirmado' | 'cancelado',
      customerName: typeof a.customerName === 'string' ? a.customerName : undefined,
      customerPhone: typeof a.customerPhone === 'string' ? a.customerPhone : undefined,
      createdAt: str(a.createdAt, now()), updatedAt: str(a.updatedAt, str(a.createdAt, now())),
    }));
    const audit: AuditEvent[] = Array.isArray(data.audit)
      ? data.audit.filter(isRecord).filter((e) => typeof e.summary === 'string').map((e) => ({
          id: str(e.id, uid()), at: str(e.at, now()),
          actor: (['lume', 'equipe', 'cliente', 'sistema'].includes(str(e.actor)) ? e.actor : 'sistema') as AuditEvent['actor'],
          type: str(e.type, 'evento'), summary: str(e.summary),
          conversationId: typeof e.conversationId === 'string' ? e.conversationId : undefined,
        }))
      : [];
    if (data.version === 1) {
      audit.unshift(auditEvent('sistema', 'migracao_v1_v2', 'Dados da Etapa 1 migrados para a Etapa 2 sem perda de conversas.'));
    }
    const activeConversationId = conversations.some((c) => c.id === data.activeConversationId)
      ? str(data.activeConversationId) : conversations[0].id;
    return {
      version: 2, kb, conversations, activeConversationId,
      actions: sanitizeActions(data.actions, conversations), appointments, audit,
    };
  } catch { return null; }
}

export function loadState(storage: Pick<Storage, 'getItem'>): LumeState {
  return parseState(storage.getItem(STORAGE_KEY))
    ?? parseState(storage.getItem(LEGACY_STORAGE_KEY))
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
}

import { normalize } from './engine.ts';
import type {
  Appointment, Conversation, CustomerPreferences, CustomerProfile, KnowledgeBase, LearningSuggestion,
} from './types.ts';

export const phoneKey = (phone?: string) => {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return digits.length >= 10 ? digits : undefined;
};
export const nameKey = (name?: string) => {
  const key = normalize(name ?? '');
  return key.length >= 2 ? key : undefined;
};
export const maskPhone = (phone?: string) => {
  const key = phoneKey(phone);
  return key ? `•• •••••-${key.slice(-4)}` : 'telefone não informado';
};

/** Telefone manda; nome só identifica se for único (evita misturar homônimos). */
export function findProfile(
  profiles: CustomerProfile[], name?: string, phone?: string,
): CustomerProfile | undefined {
  const pk = phoneKey(phone);
  if (pk) return profiles.find((p) => p.phoneKey === pk);
  const nk = nameKey(name);
  if (!nk) return undefined;
  const matches = profiles.filter((p) => p.nameKey === nk);
  return matches.length === 1 ? matches[0] : undefined;
}

export function summarizeConversation(conv: Conversation, appointments: Appointment[] = []): string {
  const intents = [...new Set(conv.messages.filter((m) => m.role === 'lume' && m.intent)
    .map((m) => m.intent))].slice(0, 5);
  const mine = appointments.filter((a) => a.conversationId === conv.id);
  const confirmed = mine.filter((a) => a.status === 'confirmado');
  const lastCustomer = [...conv.messages].reverse().find((m) => m.role === 'cliente')?.text;
  const parts = [
    `${conv.messages.length} mensagem(ns)`,
    intents.length ? `assuntos: ${intents.join(', ')}` : 'sem assunto classificado',
    confirmed.length ? `${confirmed.length} agendamento(s) confirmado(s): ${confirmed.map((a) => `${a.serviceName} ${a.whenLabel}`).join('; ')}` : 'sem agendamento confirmado',
    conv.status === 'com_lume' ? 'com o Lume' : conv.status === 'com_humano' ? 'com a equipe' : 'aguardando humano',
  ];
  if (lastCustomer) parts.push(`último pedido: “${lastCustomer.slice(0, 90)}”`);
  return parts.join(' · ');
}

export function summarizeProfile(
  profile: CustomerProfile, conversations: Conversation[], appointments: Appointment[], kb?: KnowledgeBase,
): string {
  const mine = conversations.filter((c) => profile.conversationIds.includes(c.id)
    || (profile.phoneKey && phoneKey(c.customerPhone) === profile.phoneKey));
  const confirmed = appointments.filter((a) => a.status === 'confirmado'
    && (mine.some((c) => c.id === a.conversationId)
      || (profile.phoneKey && phoneKey(a.customerPhone) === profile.phoneKey)));
  const service = kb?.services.find((s) => s.id === profile.preferences.serviceId)?.name;
  const prefs = [service, profile.preferences.professional,
    profile.preferences.weekday !== undefined ? ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][profile.preferences.weekday] : undefined,
    profile.preferences.time].filter(Boolean);
  return [
    `${mine.length} conversa(s)`,
    `${confirmed.length} agendamento(s) confirmado(s)`,
    prefs.length ? `preferências: ${prefs.join(' · ')}` : 'sem preferências salvas',
    profile.consent === 'concedido' ? 'memória autorizada'
      : profile.consent === 'recusado' ? 'memória recusada' : 'consentimento não registrado',
  ].join(' · ');
}

export interface ProfilePatch {
  name?: string; phone?: string; consent?: CustomerProfile['consent'];
  preferences?: CustomerPreferences; conversationId?: string;
}

/**
 * Cria/atualiza perfil somente com consentimento concedido (novo ou já salvo).
 * Recusa/opt-out nunca grava preferência nova; apagar é tratado fora daqui.
 */
export function upsertProfile(
  profiles: CustomerProfile[], patch: ProfilePatch, id: string, at: string,
): { profiles: CustomerProfile[]; profile?: CustomerProfile; created: boolean } {
  const existing = findProfile(profiles, patch.name, patch.phone);
  const consent = patch.consent ?? existing?.consent ?? 'desconhecido';
  if (consent !== 'concedido') {
    // Sem consentimento: no máximo registra a recusa num perfil já existente.
    if (patch.consent === 'recusado' && (existing || patch.name || patch.phone)) {
      // Registro mínimo do opt-out, sem preferências, para respeitar a recusa.
      const updated: CustomerProfile = existing
        ? { ...existing, consent: 'recusado', preferences: {}, updatedAt: at }
        : { id, name: patch.name, phone: patch.phone, phoneKey: phoneKey(patch.phone),
            nameKey: nameKey(patch.name), consent: 'recusado', preferences: {}, summary: '',
            conversationIds: patch.conversationId ? [patch.conversationId] : [],
            createdAt: at, updatedAt: at, lastSeenAt: at };
      return { profiles: existing ? profiles.map((p) => p.id === existing.id ? updated : p) : [updated, ...profiles],
        profile: updated, created: !existing };
    }
    return { profiles, profile: existing, created: false };
  }
  const base: CustomerProfile = existing ?? {
    id, consent: 'concedido', preferences: {}, summary: '', conversationIds: [],
    createdAt: at, updatedAt: at, lastSeenAt: at,
  };
  const profile: CustomerProfile = {
    ...base,
    name: patch.name ?? base.name,
    phone: patch.phone ?? base.phone,
    phoneKey: phoneKey(patch.phone ?? base.phone),
    nameKey: nameKey(patch.name ?? base.name),
    consent: 'concedido',
    preferences: { ...base.preferences, ...patch.preferences },
    conversationIds: patch.conversationId && !base.conversationIds.includes(patch.conversationId)
      ? [...base.conversationIds, patch.conversationId] : base.conversationIds,
    updatedAt: at, lastSeenAt: at,
  };
  return {
    profiles: existing ? profiles.map((p) => p.id === existing.id ? profile : p) : [profile, ...profiles],
    profile, created: !existing,
  };
}

export function deleteProfileMemory(
  profiles: CustomerProfile[], conversations: Conversation[], profileId?: string,
): { profiles: CustomerProfile[]; conversations: Conversation[]; removed: boolean } {
  if (!profileId || !profiles.some((p) => p.id === profileId)) {
    return { profiles, conversations, removed: false };
  }
  return {
    profiles: profiles.filter((p) => p.id !== profileId),
    conversations: conversations.map((c) => c.profileId === profileId
      ? { ...c, profileId: undefined, summary: undefined } : c),
    removed: true,
  };
}

const STOP = new Set(['voces', 'para', 'como', 'qual', 'quais', 'quero', 'tenho', 'fazem', 'atendem', 'isso', 'esse', 'essa']);
export function keywordsFor(question: string): string {
  return [...new Set(normalize(question).split(' ').filter((w) => w.length > 3 && !STOP.has(w)))].slice(0, 6).join(' ');
}

/** Sugestão de aprendizado nunca entra na base sozinha: nasce pendente. */
export function makeSuggestion(
  input: { question: string; proposedAnswer: string; keywords?: string; reason: string;
    sourceConversationId?: string; sourceMessageId?: string },
  existing: LearningSuggestion[], id: string, at: string,
): { suggestions: LearningSuggestion[]; suggestion?: LearningSuggestion; duplicate: boolean } {
  const key = normalize(input.question);
  if (!key || existing.some((s) => s.status === 'pendente' && normalize(s.question) === key)) {
    return { suggestions: existing, duplicate: true };
  }
  const suggestion: LearningSuggestion = {
    id, kind: 'faq', question: input.question.trim(),
    proposedAnswer: input.proposedAnswer.trim(),
    keywords: input.keywords?.trim() || keywordsFor(input.question),
    reason: input.reason, status: 'pendente',
    sourceConversationId: input.sourceConversationId, sourceMessageId: input.sourceMessageId,
    createdAt: at,
  };
  return { suggestions: [suggestion, ...existing], suggestion, duplicate: false };
}

import type { Intent, LumeState } from './types.ts';

export interface Metrics {
  conversations: number; pending: number; waitingHuman: number;
  /** Conversas com status aguardando_humano. */
  waitingConversations: number;
  /** Ações de transferência ainda pendentes (o que aparece em Pendências). */
  pendingTransfers: number;
  /** Aguardando sem ação pendente correspondente (legado/divergência). */
  orphanWaitingConversations: number;
  /** Soma dos preços atuais dos serviços dos agendamentos confirmados. */
  confirmedValueBRL: number;
  confirmedAppointments: number; cancelledAppointments: number;
  agentReplies: number; handoffs: number; handoffRate: number;
  avgConfidence: number; approvedActions: number; rejectedActions: number;
  intentCounts: { intent: Intent; count: number }[];
}

export function computeMetrics(state: LumeState): Metrics {
  const replies = state.conversations.flatMap((c) => c.messages.filter((m) => m.role === 'lume'));
  const counts = new Map<Intent, number>();
  for (const m of replies) if (m.intent) counts.set(m.intent, (counts.get(m.intent) ?? 0) + 1);
  const handoffs = state.actions.filter((a) => a.kind === 'transferencia').length;
  // Fila humana = conversa aguardando OU transferência pendente (legado pode ter só um dos dois).
  const waitingConversationIds = new Set(
    state.conversations.filter((c) => c.status === 'aguardando_humano').map((c) => c.id));
  const pendingTransferIds = new Set(
    state.actions.filter((a) => a.kind === 'transferencia' && a.status === 'pendente')
      .map((a) => a.conversationId));
  // União reconciliada: conversa aguardando OU transferência pendente.
  // Os campos separados explicam qualquer diferença entre conversas e ações.
  const waitingIds = new Set([...waitingConversationIds, ...pendingTransferIds]);
  const priceByService = new Map(state.kb.services.map((s) => [s.id, s.priceBRL]));
  return {
    conversations: state.conversations.length,
    pending: state.actions.filter((a) => a.status === 'pendente').length,
    waitingHuman: waitingIds.size,
    waitingConversations: waitingConversationIds.size,
    pendingTransfers: state.actions.filter((a) => a.kind === 'transferencia' && a.status === 'pendente').length,
    orphanWaitingConversations: [...waitingConversationIds].filter((id) => !pendingTransferIds.has(id)).length,
    confirmedValueBRL: state.appointments
      .filter((a) => a.status === 'confirmado')
      .reduce((sum, a) => sum + (a.serviceId ? priceByService.get(a.serviceId) ?? 0 : 0), 0),
    confirmedAppointments: state.appointments.filter((a) => a.status === 'confirmado').length,
    cancelledAppointments: state.appointments.filter((a) => a.status === 'cancelado').length,
    agentReplies: replies.length,
    handoffs,
    handoffRate: replies.length ? handoffs / replies.length : 0,
    avgConfidence: replies.length
      ? replies.reduce((sum, m) => sum + (m.confidence ?? 0), 0) / replies.length : 0,
    approvedActions: state.actions.filter((a) => a.kind !== 'transferencia' && a.status === 'aprovada').length,
    rejectedActions: state.actions.filter((a) => a.kind !== 'transferencia' && a.status === 'recusada').length,
    intentCounts: [...counts.entries()].map(([intent, count]) => ({ intent, count }))
      .sort((a, b) => b.count - a.count),
  };
}

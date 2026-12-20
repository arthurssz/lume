import type { Intent, LumeState } from './types.ts';

export interface Metrics {
  conversations: number; pending: number; waitingHuman: number;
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
  return {
    conversations: state.conversations.length,
    pending: state.actions.filter((a) => a.status === 'pendente').length,
    waitingHuman: state.conversations.filter((c) => c.status === 'aguardando_humano').length,
    confirmedAppointments: state.appointments.filter((a) => a.status === 'confirmado').length,
    cancelledAppointments: state.appointments.filter((a) => a.status === 'cancelado').length,
    agentReplies: replies.length,
    handoffs,
    handoffRate: replies.length ? handoffs / replies.length : 0,
    avgConfidence: replies.length
      ? replies.reduce((sum, m) => sum + (m.confidence ?? 0), 0) / replies.length : 0,
    approvedActions: state.actions.filter((a) => a.status === 'aprovada').length,
    rejectedActions: state.actions.filter((a) => a.status === 'recusada').length,
    intentCounts: [...counts.entries()].map(([intent, count]) => ({ intent, count }))
      .sort((a, b) => b.count - a.count),
  };
}

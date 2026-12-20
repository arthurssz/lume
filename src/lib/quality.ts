import { respond } from './engine.ts';
import type { Intent, KnowledgeBase, LumeState } from './types.ts';

export interface EvalCase {
  id: string; input: string; intent: Intent; handoff: boolean;
  replyIncludes?: string; actionKind?: string;
}
export interface EvalResult {
  total: number; passed: number; accuracy: number; fallbackRate: number;
  avgConfidence: number;
  byIntent: { intent: Intent; total: number; passed: number }[];
  failures: { id: string; input: string; expected: string; got: string }[];
}

/** Suíte fixa de regressão: muda o motor, a taxa tem que continuar alta. */
export const EVAL_CASES: EvalCase[] = [
  { id: 'saudacao', input: 'Olá, tudo bem?', intent: 'saudacao', handoff: false },
  { id: 'preco-corte', input: 'Quanto custa o corte?', intent: 'precos', handoff: false, replyIncludes: 'R$ 45,00' },
  { id: 'preco-barba', input: 'Qual o valor da barba?', intent: 'precos', handoff: false, replyIncludes: 'R$ 35,00' },
  { id: 'preco-lista', input: 'Me passa a tabela de preços', intent: 'precos', handoff: false },
  { id: 'preco-desconhecido', input: 'Quanto custa a coloração?', intent: 'precos', handoff: true, actionKind: 'transferencia' },
  { id: 'horarios', input: 'Que horas abre no sábado?', intent: 'horarios', handoff: false },
  { id: 'localizacao', input: 'Onde fica a barbearia?', intent: 'localizacao', handoff: false },
  { id: 'pagamento', input: 'Vocês aceitam Pix?', intent: 'pagamento', handoff: false, replyIncludes: 'Pix' },
  { id: 'faq-estacionamento', input: 'Tem estacionamento?', intent: 'faq', handoff: false },
  { id: 'faq-crianca', input: 'Vocês atendem crianças?', intent: 'faq', handoff: false },
  { id: 'agendar-completo', input: 'Quero agendar corte amanhã às 14h', intent: 'agendamento', handoff: false, actionKind: 'agendamento' },
  { id: 'agendar-incompleto', input: 'Quero agendar um corte', intent: 'agendamento', handoff: false },
  { id: 'agendar-combo', input: 'Quero marcar combo sexta às 10h', intent: 'agendamento', handoff: false, actionKind: 'agendamento' },
  { id: 'cancelar', input: 'Preciso cancelar meu horário', intent: 'cancelamento', handoff: false, actionKind: 'cancelamento' },
  { id: 'remarcar', input: 'Quero remarcar para sábado às 10h', intent: 'remarcacao', handoff: false, actionKind: 'remarcacao' },
  { id: 'humano', input: 'Quero falar com um atendente', intent: 'humano', handoff: true, actionKind: 'transferencia' },
  { id: 'reclamacao', input: 'Tenho uma reclamação, quero o gerente', intent: 'humano', handoff: true },
  { id: 'contato', input: 'Meu nome é Ana Souza, meu telefone é 11 99999-0000', intent: 'contato', handoff: false },
  { id: 'consentimento', input: 'Pode lembrar de mim nas próximas vezes', intent: 'memoria', handoff: false },
  { id: 'opt-out', input: 'Não quero memória, apaga minha memória', intent: 'memoria', handoff: false },
  { id: 'preferencia-servico', input: 'Prefiro sempre o combo', intent: 'preferencia', handoff: false },
  { id: 'preferencia-profissional', input: 'Prefiro ser atendido pela Bia', intent: 'preferencia', handoff: false },
  { id: 'desconhecido', input: 'Vocês vendem bicicleta?', intent: 'desconhecido', handoff: true, actionKind: 'transferencia' },
  { id: 'desconhecido-2', input: 'Fazem massagem nos pés?', intent: 'desconhecido', handoff: true },
];

export function runEvaluation(kb: KnowledgeBase, now = new Date(2026, 11, 21, 10, 0)): EvalResult {
  const failures: EvalResult['failures'] = [];
  const byIntentMap = new Map<Intent, { total: number; passed: number }>();
  let passed = 0; let fallbacks = 0; let confidence = 0;
  for (const c of EVAL_CASES) {
    const r = respond(c.input, kb, { now });
    confidence += r.confidence;
    if (r.handoff) fallbacks++;
    const ok = r.intent === c.intent && r.handoff === c.handoff
      && (!c.replyIncludes || r.reply.includes(c.replyIncludes))
      && (!c.actionKind || r.pendingAction?.kind === c.actionKind);
    const bucket = byIntentMap.get(c.intent) ?? { total: 0, passed: 0 };
    bucket.total++; if (ok) { bucket.passed++; passed++; }
    byIntentMap.set(c.intent, bucket);
    if (!ok) failures.push({
      id: c.id, input: c.input,
      expected: `${c.intent}/handoff=${c.handoff}${c.actionKind ? `/${c.actionKind}` : ''}`,
      got: `${r.intent}/handoff=${r.handoff}/${r.pendingAction?.kind ?? 'sem ação'}: ${r.reply.slice(0, 80)}`,
    });
  }
  return {
    total: EVAL_CASES.length, passed,
    accuracy: EVAL_CASES.length ? passed / EVAL_CASES.length : 0,
    fallbackRate: EVAL_CASES.length ? fallbacks / EVAL_CASES.length : 0,
    avgConfidence: EVAL_CASES.length ? confidence / EVAL_CASES.length : 0,
    byIntent: [...byIntentMap.entries()].map(([intent, v]) => ({ intent, ...v }))
      .sort((a, b) => a.intent.localeCompare(b.intent)),
    failures,
  };
}

export interface QualityMetrics {
  feedbackTotal: number; feedbackUseful: number; feedbackRate: number;
  pendingSuggestions: number; approvedSuggestions: number; rejectedSuggestions: number;
  profiles: number; consentedProfiles: number; optedOutProfiles: number;
  liveFallbackRate: number; liveAvgConfidence: number;
}
export function computeQuality(state: LumeState): QualityMetrics {
  const replies = state.conversations.flatMap((c) => c.messages.filter((m) => m.role === 'lume'));
  const rated = replies.filter((m) => m.feedback);
  const useful = rated.filter((m) => m.feedback === 'util').length;
  return {
    feedbackTotal: rated.length, feedbackUseful: useful,
    feedbackRate: rated.length ? useful / rated.length : 0,
    pendingSuggestions: state.suggestions.filter((s) => s.status === 'pendente').length,
    approvedSuggestions: state.suggestions.filter((s) => s.status === 'aprovada').length,
    rejectedSuggestions: state.suggestions.filter((s) => s.status === 'recusada').length,
    profiles: state.profiles.length,
    consentedProfiles: state.profiles.filter((p) => p.consent === 'concedido').length,
    optedOutProfiles: state.profiles.filter((p) => p.consent === 'recusado').length,
    liveFallbackRate: replies.length
      ? replies.filter((m) => m.intent === 'desconhecido' || m.source?.includes('fallback')).length / replies.length : 0,
    liveAvgConfidence: replies.length
      ? replies.reduce((sum, m) => sum + (m.confidence ?? 0), 0) / replies.length : 0,
  };
}

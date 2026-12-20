import assert from 'node:assert/strict';
import test from 'node:test';
import { extractContact, respond } from './engine.ts';
import { DEMO_KB, formatBRL, parseBRL, validateKnowledgeBase } from './knowledge.ts';
import { computeMetrics } from './metrics.ts';
import type { Appointment } from './types.ts';

// Quarta-feira, 10h local.
const NOW = new Date(2026, 11, 23, 10, 0);
const ctx = { now: NOW, conversationId: 'c1' };

test('preço fundamentado com fonte/confiança, sem demo repetido', () => {
  const r = respond('Quanto custa o corte?', DEMO_KB, ctx);
  assert.equal(r.intent, 'precos'); assert.match(r.reply, /45/);
  assert.match(r.source, /serviços > Corte/); assert.ok(r.confidence > .5);
  assert.doesNotMatch(respond('Olá', DEMO_KB, ctx).reply, /demo/i);
});
test('FAQ da base responde; fora da base transfere sem inventar', () => {
  const faq = respond('Tem estacionamento?', DEMO_KB, ctx);
  assert.equal(faq.intent, 'faq'); assert.match(faq.reply, /conveniadas/);
  const unknown = respond('Quanto custa coloração?', DEMO_KB, ctx);
  assert.equal(unknown.handoff, true); assert.doesNotMatch(unknown.reply, /R\$/);
  assert.equal(unknown.pendingAction?.priority, 'alta');
});
test('horários por dia, localização e pagamento vêm da base', () => {
  assert.match(respond('Que horas abre no sábado?', DEMO_KB, ctx).reply, /Sábado: 09:00–17:00/);
  assert.match(respond('Onde fica?', DEMO_KB, ctx).reply, /Rua Exemplo, 123/);
  assert.match(respond('Aceita Pix?', DEMO_KB, ctx).reply, /Pix/);
});
test('agendamento livre vira pendente com data concreta e pede contato', () => {
  const r = respond('Quero agendar corte amanhã às 14h', DEMO_KB, ctx);
  assert.equal(r.pendingAction?.kind, 'agendamento');
  assert.equal(new Date(r.pendingAction!.startsAt!).getDate(), 24);
  assert.match(r.reply, /NÃO está confirmado/); assert.match(r.reply, /nome e telefone/);
});
test('conflito e fora do expediente não criam ação e sugerem livres', () => {
  const busy: Appointment = {
    id: 'a1', conversationId: 'outra', serviceId: 'corte', serviceName: 'Corte',
    startsAt: new Date(2026, 11, 24, 14, 0).toISOString(),
    endsAt: new Date(2026, 11, 24, 14, 40).toISOString(),
    whenLabel: 'qui 24/12 às 14:00', status: 'confirmado',
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  };
  const conflict = respond('Quero agendar corte amanhã às 14h', DEMO_KB, { ...ctx, appointments: [busy] });
  assert.equal(conflict.pendingAction, undefined); assert.match(conflict.reply, /já está ocupado/);
  assert.match(conflict.reply, /Horários livres/);
  const sunday = respond('Quero agendar corte domingo às 10h', DEMO_KB, ctx);
  assert.equal(sunday.pendingAction, undefined); assert.match(sunday.reply, /fechados/);
  const past = respond('Quero agendar corte hoje às 9h', DEMO_KB, ctx);
  assert.match(past.reply, /já passou/);
});
test('agendamento incompleto sugere horários livres', () => {
  const r = respond('Tem horário livre para corte?', DEMO_KB, ctx);
  assert.equal(r.pendingAction, undefined); assert.match(r.reply, /Horários livres/); assert.match(r.reply, /1[4-9]:\d\d/);
});
test('contato é extraído e reconhecido', () => {
  assert.deepEqual(extractContact('Meu nome é Ana Souza, telefone 11 99999-0000'),
    { customerName: 'Ana Souza', customerPhone: '11 99999-0000' });
  const r = respond('Meu nome é Ana, 11 99999-0000', DEMO_KB, ctx);
  assert.equal(r.intent, 'contato'); assert.equal(r.contactPatch?.customerName, 'Ana');
});
test('cancelar e remarcar miram o agendamento da conversa', () => {
  const appt: Appointment = {
    id: 'a9', conversationId: 'c1', serviceId: 'corte', serviceName: 'Corte',
    startsAt: new Date(2026, 11, 26, 10, 0).toISOString(),
    endsAt: new Date(2026, 11, 26, 10, 40).toISOString(),
    whenLabel: 'sáb 26/12 às 10:00', status: 'confirmado',
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  };
  const cancel = respond('Preciso cancelar meu corte', DEMO_KB, { ...ctx, appointments: [appt] });
  assert.equal(cancel.pendingAction?.appointmentId, 'a9');
  const move = respond('Quero remarcar para sábado às 11h', DEMO_KB, { ...ctx, appointments: [appt] });
  assert.equal(move.intent, 'remarcacao'); assert.equal(move.pendingAction?.appointmentId, 'a9');
  assert.equal(new Date(move.pendingAction!.startsAt!).getHours(), 11);
});
test('pedido de humano e desconhecido pausam com transferência alta', () => {
  assert.equal(respond('Quero falar com um atendente', DEMO_KB, ctx).pendingAction?.priority, 'alta');
  const r = respond('Vocês vendem bicicleta?', DEMO_KB, ctx);
  assert.equal(r.handoff, true); assert.match(r.reply, /pausado/);
});
test('preço BRL sempre com espaço após R$ em chat/base/métricas', () => {
  assert.equal(formatBRL(45), 'R$ 45,00');
  assert.equal(formatBRL(1234.56), 'R$ 1.234,56');
  assert.match(respond('Quanto custa o corte?', DEMO_KB, ctx).reply, /R\$ 45,00/);
  assert.doesNotMatch(respond('Quais os preços?', DEMO_KB, ctx).reply, /R\$\d/);
});
test('preço BRL e validação da base', () => {
  assert.equal(parseBRL('R$ 1.234,56'), 1234.56);
  assert.equal(parseBRL('45,90'), 45.9);
  assert.equal(parseBRL('abc'), null);
  assert.deepEqual(validateKnowledgeBase(DEMO_KB), []);
  const broken = structuredClone(DEMO_KB);
  broken.services[0].durationMin = 1; broken.hours[1].open = '20:00';
  assert.ok(validateKnowledgeBase(broken).length >= 2);
});
test('métricas resumem operação', () => {
  const metrics = computeMetrics({
    version: 3, kb: DEMO_KB, profiles: [], suggestions: [], activeConversationId: 'c1',
    conversations: [{ id: 'c1', customerLabel: 'Ana', status: 'aguardando_humano', createdAt: '', updatedAt: '',
      messages: [{ id: 'm1', role: 'lume', text: 'oi', at: '', intent: 'saudacao', confidence: .9 }] }],
    actions: [{ id: 'a', conversationId: 'c1', kind: 'transferencia', status: 'pendente', priority: 'alta', summary: '', originalMessage: '', createdAt: '' }],
    appointments: [], audit: [],
  });
  assert.equal(metrics.pending, 1); assert.equal(metrics.avgConfidence, .9);
  assert.equal(metrics.intentCounts[0].intent, 'saudacao');
});

test('métricas: fila humana consistente e assumir não conta como aprovação', () => {
  const base = {
    version: 3 as const, kb: DEMO_KB, profiles: [], suggestions: [], activeConversationId: 'c1', appointments: [], audit: [],
    conversations: [
      { id: 'c1', customerLabel: 'Ana', status: 'com_humano' as const, createdAt: '', updatedAt: '', messages: [] },
      { id: 'c2', customerLabel: 'Bia', status: 'aguardando_humano' as const, createdAt: '', updatedAt: '', messages: [] },
    ],
    actions: [
      { id: 't1', conversationId: 'c1', kind: 'transferencia' as const, status: 'pendente' as const, priority: 'alta' as const, summary: '', originalMessage: '', createdAt: '' },
      { id: 't2', conversationId: 'c2', kind: 'transferencia' as const, status: 'assumida' as const, priority: 'alta' as const, summary: '', originalMessage: '', createdAt: '' },
      { id: 'a1', conversationId: 'c1', kind: 'agendamento' as const, status: 'aprovada' as const, priority: 'media' as const, summary: '', originalMessage: '', createdAt: '' },
    ],
  };
  const m = computeMetrics(base);
  assert.equal(m.waitingHuman, 2); // união reconciliada conversas + ações
  assert.equal(m.waitingConversations, 1);
  assert.equal(m.pendingTransfers, 1);
  assert.equal(m.orphanWaitingConversations, 1); // c2 aguardando sem ação pendente
  assert.equal(m.approvedActions, 1); // só agendamento; transferência assumida fora
  assert.equal(m.rejectedActions, 0);
});

test('métricas: valor agendado usa preço atual do serviço', () => {
  const m = computeMetrics({
    version: 3, kb: DEMO_KB, profiles: [], suggestions: [], activeConversationId: 'c1', conversations: [], actions: [], audit: [],
    appointments: [
      { id: 'a1', conversationId: 'c1', serviceId: 'corte', serviceName: 'Corte', whenLabel: '', status: 'confirmado', createdAt: '', updatedAt: '' },
      { id: 'a2', conversationId: 'c1', serviceId: 'barba', serviceName: 'Barba', whenLabel: '', status: 'cancelado', createdAt: '', updatedAt: '' },
    ],
  });
  assert.equal(m.confirmedValueBRL, 45);
  assert.equal(formatBRL(m.confirmedValueBRL), 'R$ 45,00');
});

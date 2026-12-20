import assert from 'node:assert/strict';
import test from 'node:test';
import { respond } from './engine.ts';
import { DEMO_KB } from './knowledge.ts';

test('preço fundamentado na base, com fonte e confiança', () => {
  const r = respond('Quanto custa o corte?', DEMO_KB);
  assert.equal(r.intent, 'precos');
  assert.match(r.reply, /45/);
  assert.match(r.source, /serviços > Corte/);
  assert.ok(r.confidence > 0.5);
  assert.equal(r.handoff, false);
});

test('sem acentos também entende (PT-BR)', () => {
  const r = respond('qual o preco da barba', DEMO_KB);
  assert.equal(r.intent, 'precos');
  assert.match(r.reply, /35/);
});

test('serviço fora da base: não inventa preço e cai para humano', () => {
  const r = respond('Quanto custa coloração?', DEMO_KB);
  assert.equal(r.handoff, true);
  assert.doesNotMatch(r.reply, /R\$/);
  assert.equal(r.pendingAction?.kind, 'transferencia');
});

test('horários, localização e pagamento vêm da base', () => {
  assert.match(respond('Que horas abre no sábado?', DEMO_KB).reply, /09:00–17:00/);
  assert.match(respond('Onde fica a barbearia?', DEMO_KB).reply, /Rua Exemplo, 123/);
  assert.match(respond('Aceita Pix?', DEMO_KB).reply, /Pix/);
});

test('agendamento completo vira ação pendente, nunca confirmação', () => {
  const r = respond('Quero agendar corte amanhã às 14h', DEMO_KB);
  assert.equal(r.intent, 'agendamento');
  assert.equal(r.pendingAction?.kind, 'agendamento');
  assert.match(r.reply, /NÃO está confirmado/);
});

test('agendamento incompleto pede o que falta, sem criar ação', () => {
  const r = respond('Quero agendar', DEMO_KB);
  assert.equal(r.intent, 'agendamento');
  assert.equal(r.pendingAction, undefined);
  assert.match(r.reply, /preciso saber/);
});

test('cancelamento vira ação pendente com a política da base', () => {
  const r = respond('Preciso cancelar meu corte de sábado às 10h', DEMO_KB);
  assert.equal(r.intent, 'cancelamento');
  assert.equal(r.pendingAction?.kind, 'cancelamento');
  assert.match(r.reply, /após confirmação da equipe/);
});

test('pedido de humano transfere', () => {
  const r = respond('Quero falar com um atendente', DEMO_KB);
  assert.equal(r.intent, 'humano');
  assert.equal(r.handoff, true);
});

test('desconhecido: fallback humano sem inventar', () => {
  const r = respond('Vocês vendem pomada importada da marca X?', DEMO_KB);
  assert.equal(r.intent, 'desconhecido');
  assert.equal(r.handoff, true);
  assert.ok(r.confidence < 0.5);
});

test('combo corte + barba usa o preço do combo da base', () => {
  const r = respond('Quanto fica corte e barba?', DEMO_KB);
  assert.match(r.reply, /70/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { respond } from './engine.ts';
import { DEMO_KB } from './knowledge.ts';
import {
  deleteProfileMemory, findProfile, makeSuggestion, maskPhone, summarizeConversation, upsertProfile,
} from './memory.ts';
import { computeQuality, EVAL_CASES, runEvaluation } from './quality.ts';
import { seedState } from './store.ts';
import type { CustomerProfile } from './types.ts';

const at = '2026-12-21T10:00:00.000Z';
const granted: CustomerProfile = {
  id: 'p1', name: 'Marina Exemplo', phone: '11 90000-0000', phoneKey: '11900000000',
  nameKey: 'marina exemplo', consent: 'concedido',
  preferences: { serviceId: 'combo', professional: 'Bia', weekday: 6, time: '10:00' },
  summary: '', conversationIds: [], createdAt: at, updatedAt: at, lastSeenAt: at,
};

test('perfil por telefone vence nome; nome ambíguo não identifica', () => {
  const other = { ...granted, id: 'p2', phone: '11 91111-1111', phoneKey: '11911111111' };
  assert.equal(findProfile([granted, other], 'Marina Exemplo')?.id, undefined);
  assert.equal(findProfile([granted, other], undefined, '+55 (11) 90000-0000')?.id, 'p1');
  assert.equal(maskPhone('11 90000-0000'), '•• •••••-0000');
});

test('sem consentimento não grava preferência; opt-out limpa e apagar remove', () => {
  const noConsent = upsertProfile([], {
    name: 'Ana', phone: '11 99999-0000', preferences: { serviceId: 'corte' },
  }, 'p9', at);
  assert.equal(noConsent.profiles.length, 0);
  const optOut = upsertProfile([granted], { phone: granted.phone, consent: 'recusado' }, 'x', at);
  assert.equal(optOut.profile?.consent, 'recusado');
  assert.deepEqual(optOut.profile?.preferences, {});
  const deleted = deleteProfileMemory([granted], [{
    id: 'c1', customerLabel: 'Marina', profileId: 'p1', summary: 'resumo', status: 'com_lume',
    messages: [], createdAt: at, updatedAt: at,
  }], 'p1');
  assert.equal(deleted.removed, true);
  assert.equal(deleted.profiles.length, 0);
  assert.equal(deleted.conversations[0].profileId, undefined);
  assert.equal(deleted.conversations[0].summary, undefined);
});

test('consentimento, opt-out e exclusão são intenções de memória', () => {
  assert.equal(respond('Pode lembrar de mim', DEMO_KB).memoryAction, 'conceder');
  assert.equal(respond('Não quero memória', DEMO_KB).memoryAction, 'recusar');
  assert.equal(respond('Apaga minha memória', DEMO_KB).memoryAction, 'apagar');
  const contact = respond('Meu nome é Ana Souza, telefone 11 99999-0000', DEMO_KB);
  assert.match(contact.reply, /pode lembrar/i);
});

test('retorno reconhecido não expõe telefone nem histórico', () => {
  const r = respond('Meu telefone é 11 90000-0000', DEMO_KB, { profile: granted });
  assert.equal(r.recognized, true);
  assert.match(r.reply, /Marina/);
  assert.doesNotMatch(r.reply, /90000|combo|Bia|sábado/i);
});

test('preferências de serviço, profissional, dia e horário', () => {
  const r = respond('Prefiro combo com a Bia no sábado às 10h', DEMO_KB, { profile: granted });
  assert.equal(r.intent, 'preferencia');
  assert.deepEqual(r.preferencePatch, { serviceId: 'combo', professional: 'Bia', weekday: 6, time: '10:00' });
  const booking = respond('Quero agendar', DEMO_KB, {
    profile: granted, now: new Date(2026, 11, 21, 9, 0),
  });
  assert.equal(booking.pendingAction?.kind, 'agendamento');
  assert.match(booking.reply, /Combo corte \+ barba/);
});

test('fallback gera sugestão pendente deduplicada, sem entrar na base', () => {
  const r = respond('Vocês fazem coloração?', DEMO_KB);
  assert.equal(r.handoff, true);
  assert.equal(r.learningSuggestion?.question, 'Vocês fazem coloração?');
  const first = makeSuggestion({ ...r.learningSuggestion!, question: 'Vocês fazem coloração?' }, [], 's1', at);
  const second = makeSuggestion({ ...r.learningSuggestion!, question: 'voces fazem coloracao' }, first.suggestions, 's2', at);
  assert.equal(first.suggestion?.status, 'pendente');
  assert.equal(second.duplicate, true);
  assert.equal(DEMO_KB.faqs.some((f) => /colora/i.test(f.question)), false);
});

test('resumo de conversa é determinístico e útil ao painel', () => {
  const summary = summarizeConversation({
    id: 'c1', customerLabel: 'Ana', status: 'aguardando_humano', createdAt: at, updatedAt: at,
    messages: [
      { id: 'm1', role: 'cliente', text: 'Quero corte amanhã', at },
      { id: 'm2', role: 'lume', text: 'Registrado', at, intent: 'agendamento', confidence: .9 },
    ],
  }, []);
  assert.match(summary, /agendamento/);
  assert.match(summary, /aguardando humano/);
});

test('suíte de avaliação passa inteira e mede fallback/confiança', () => {
  const result = runEvaluation(DEMO_KB);
  assert.equal(result.total, EVAL_CASES.length);
  assert.equal(result.passed, result.total, JSON.stringify(result.failures));
  assert.equal(result.accuracy, 1);
  assert.ok(result.fallbackRate > 0 && result.fallbackRate < .35);
  assert.ok(result.avgConfidence > .7);
  assert.ok(result.byIntent.some((x) => x.intent === 'memoria' && x.passed === x.total));
});

test('qualidade agrega feedback, sugestões e consentimento', () => {
  const state = seedState();
  state.conversations[0].messages.push(
    { id: 'q1', role: 'lume', text: 'a', at, intent: 'precos', confidence: 1, feedback: 'util' },
    { id: 'q2', role: 'lume', text: 'b', at, intent: 'desconhecido', confidence: .25, feedback: 'nao_util' },
  );
  const q = computeQuality(state);
  assert.equal(q.feedbackTotal, 2);
  assert.equal(q.feedbackRate, .5);
  assert.equal(q.pendingSuggestions, 1);
  assert.equal(q.consentedProfiles, 1);
});

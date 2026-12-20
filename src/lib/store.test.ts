import assert from 'node:assert/strict';
import test from 'node:test';
import { clearState, exportState, LEGACY_STORAGE_KEY, loadState, parseLegacyWhen, parseState, saveState, seedState, STORAGE_KEY } from './store.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k), map,
  };
}
const legacyV1 = {
  version: 1,
  kb: {
    businessName: 'Barbearia Lume (demo)', tagline: 'demo', address: 'Rua Exemplo, 123',
    reference: 'Praça', paymentMethods: ['Pix'],
    services: [{ id: 'corte', name: 'Corte', priceBRL: 50, durationMin: 40, description: 'Editado' }],
    hours: [
      { day: 'Segunda a sexta', label: '08:00–18:00' },
      { day: 'Sábado', label: '09:00–17:00' },
      { day: 'Domingo', label: 'Fechado' },
    ],
    cancellationPolicy: 'c', bookingPolicy: 'b',
  },
  activeConversationId: 'c1',
  conversations: [{
    id: 'c1', customerLabel: 'Cliente demo (você)', status: 'aguardando_humano',
    updatedAt: '2026-12-20T12:00:00.000Z',
    messages: [{ id: 'm1', role: 'cliente', text: 'Oi', at: '2026-12-20T12:00:00.000Z' }],
  }],
  actions: [{
    id: 'a1', conversationId: 'c1', kind: 'agendamento', status: 'pendente',
    summary: 'Corte amanhã às 14:00', serviceId: 'corte', whenLabel: 'amanhã às 14:00',
    createdAt: '2026-12-20T12:00:00.000Z',
  }],
  appointments: [{
    id: 'ap1', conversationId: 'c1', serviceName: 'Corte', whenLabel: 'sábado às 10:00',
    createdAt: '2026-12-20T12:00:00.000Z',
  }],
};

test('seed v3 válido, com pendência e auditoria', () => {
  const s = seedState();
  assert.equal(s.version, 3); assert.equal(parseState(JSON.stringify(s))?.version, 3);
  assert.equal(s.actions.filter((a) => a.status === 'pendente').length, 1);
  assert.ok(s.audit.length >= 1); assert.equal(s.kb.hours.length, 7);
});
test('migração v1 preserva conversa, ação, agendamento e edições da base', () => {
  const migrated = parseState(JSON.stringify(legacyV1));
  assert.ok(migrated); assert.equal(migrated.version, 3);
  assert.equal(migrated.conversations[0].messages[0].text, 'Oi');
  assert.equal(migrated.actions[0].priority, 'media');
  assert.equal(migrated.actions[0].originalMessage, 'Oi');
  assert.equal(migrated.appointments[0].status, 'confirmado');
  assert.equal(migrated.kb.services[0].priceBRL, 50);
  assert.equal(migrated.kb.businessName, 'Barbearia Lume');
  assert.equal(migrated.kb.hours.find((h) => h.weekday === 1)?.open, '08:00');
  assert.equal(migrated.kb.hours.find((h) => h.weekday === 0)?.closed, true);
  assert.ok(migrated.kb.faqs.length > 0 && migrated.kb.quickReplies.length > 0);
  assert.match(migrated.audit[0].summary, /migrados/);
});
test('load lê chave legada e save grava v3', () => {
  const storage = memoryStorage();
  storage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(legacyV1));
  const loaded = loadState(storage);
  assert.equal(loaded.version, 3);
  saveState(storage, loaded);
  assert.ok(storage.getItem(STORAGE_KEY));
  assert.equal(loadState(storage).conversations.length, 1);
});
test('corrompido/inválido volta ao seed; exportar e apagar', () => {
  assert.equal(parseState('{quebrado'), null);
  assert.equal(parseState(JSON.stringify({ version: 99 })), null);
  assert.equal(parseState(JSON.stringify({ ...legacyV1, kb: { businessName: 3 } })), null);
  const storage = memoryStorage(); const s = seedState();
  saveState(storage, s); storage.setItem(LEGACY_STORAGE_KEY, '{}');
  assert.equal(JSON.parse(exportState(s)).version, 3);
  clearState(storage);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(storage.getItem(LEGACY_STORAGE_KEY), null);
});

test('migração reconstrói data/telefone do agendamento e não duplica resumo', () => {
  const legacy = structuredClone(legacyV1) as typeof legacyV1 & { audit?: unknown[] };
  legacy.conversations[0].messages = [
    { id: 'm1', role: 'cliente', text: 'Meu nome é Ana Souza, telefone 11 99999-0000', at: '2026-12-20T12:00:00.000Z' },
    { id: 'm2', role: 'cliente', text: 'Vocês fazem coloração?', at: '2026-12-20T12:01:00.000Z' },
  ] as never;
  legacy.actions = [{
    id: 'a2', conversationId: 'c1', kind: 'transferencia', status: 'aprovada',
    summary: 'Cliente pediu algo fora da base de conhecimento.',
    createdAt: '2026-12-20T12:01:00.000Z',
  }] as never;
  legacy.audit = [{
    id: 'e1', at: '2026-12-20T12:02:00.000Z', actor: 'equipe', type: 'acao_aprovada',
    summary: 'Agendamento aprovada: Corte · sábado às 10:00', conversationId: 'c1',
  }];
  const migrated = parseState(JSON.stringify(legacy));
  assert.ok(migrated);
  const appt = migrated.appointments[0];
  assert.equal(appt.serviceId, 'corte');
  assert.ok(appt.startsAt && appt.endsAt, 'data concreta reconstruída');
  assert.equal(new Date(appt.startsAt!).getDay(), 6);
  assert.equal(new Date(appt.startsAt!).getHours(), 10);
  assert.match(appt.whenLabel, /26\/12/);
  assert.equal(appt.customerName, 'Ana Souza');
  assert.equal(appt.customerPhone, '11 99999-0000');
  const transfer = migrated.actions[0];
  assert.equal(transfer.status, 'assumida'); // assumir não é aprovar
  assert.equal(transfer.originalMessage, 'Vocês fazem coloração?');
  assert.notEqual(transfer.originalMessage, transfer.summary);
  assert.match(migrated.audit.find((e) => e.id === 'e1')!.summary, /^Agendamento aprovado:/);
  assert.equal(parseLegacyWhen('amanhã às 14:00', '2026-12-20T12:00:00.000Z')?.slice(0, 10), '2026-12-21');
  assert.equal(parseLegacyWhen('quando der', '2026-12-20T12:00:00.000Z'), undefined);
});

test('conversa órfã aguardando humano ganha transferência pendente ao carregar', () => {
  const orphan = structuredClone(legacyV1) as typeof legacyV1;
  orphan.actions = [];
  orphan.conversations[0].messages = [
    { id: 'm1', role: 'cliente', text: 'Vocês fazem coloração?', at: '2026-12-20T12:00:00.000Z' },
    { id: 'm2', role: 'lume', text: 'Corte custa R$45,00.', at: '2026-12-20T12:01:00.000Z' },
  ] as never;
  const parsed = parseState(JSON.stringify(orphan));
  assert.ok(parsed);
  const transfers = parsed.actions.filter((a) => a.kind === 'transferencia' && a.status === 'pendente');
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].conversationId, 'c1');
  assert.equal(transfers[0].originalMessage, 'Vocês fazem coloração?');
  assert.match(transfers[0].summary, /reconciliada/);
  assert.ok(parsed.audit.some((e) => e.type === 'reconciliacao_fila_humana'));
  assert.equal(parsed.conversations[0].messages[1].text, 'Corte custa R$ 45,00.');
  const reparsed = parseState(JSON.stringify(parsed));
  assert.equal(reparsed?.actions.filter((a) => a.kind === 'transferencia' && a.status === 'pendente').length, 1);
});

test('migração v2 cria perfil sem consentimento e não ativa memória', () => {
  const v2 = structuredClone(seedState()) as unknown as Record<string, unknown>;
  v2.version = 2; delete v2.profiles; delete v2.suggestions;
  const convs = v2.conversations as Record<string, unknown>[];
  convs[0].customerName = 'Ana Souza'; convs[0].customerPhone = '11 99999-0000';
  const migrated = parseState(JSON.stringify(v2));
  assert.ok(migrated); assert.equal(migrated.version, 3);
  const profile = migrated.profiles.find((p) => p.name === 'Ana Souza');
  assert.ok(profile); assert.equal(profile.consent, 'desconhecido');
  assert.deepEqual(profile.preferences, {});
  assert.equal(migrated.conversations[0].profileId, profile.id);
  assert.match(migrated.conversations[0].summary ?? '', /mensagem/);
  assert.ok(migrated.audit.some((e) => e.type === 'migracao_v2_v3'));
});

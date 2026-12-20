import assert from 'node:assert/strict';
import test from 'node:test';
import { clearState, exportState, LEGACY_STORAGE_KEY, loadState, parseState, saveState, seedState, STORAGE_KEY } from './store.ts';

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

test('seed v2 válido, com pendência e auditoria', () => {
  const s = seedState();
  assert.equal(s.version, 2); assert.equal(parseState(JSON.stringify(s))?.version, 2);
  assert.equal(s.actions.filter((a) => a.status === 'pendente').length, 1);
  assert.ok(s.audit.length >= 1); assert.equal(s.kb.hours.length, 7);
});
test('migração v1 preserva conversa, ação, agendamento e edições da base', () => {
  const migrated = parseState(JSON.stringify(legacyV1));
  assert.ok(migrated); assert.equal(migrated.version, 2);
  assert.equal(migrated.conversations[0].messages[0].text, 'Oi');
  assert.equal(migrated.actions[0].priority, 'media');
  assert.equal(migrated.actions[0].originalMessage, 'Corte amanhã às 14:00');
  assert.equal(migrated.appointments[0].status, 'confirmado');
  assert.equal(migrated.kb.services[0].priceBRL, 50);
  assert.equal(migrated.kb.businessName, 'Barbearia Lume');
  assert.equal(migrated.kb.hours.find((h) => h.weekday === 1)?.open, '08:00');
  assert.equal(migrated.kb.hours.find((h) => h.weekday === 0)?.closed, true);
  assert.ok(migrated.kb.faqs.length > 0 && migrated.kb.quickReplies.length > 0);
  assert.match(migrated.audit[0].summary, /migrados/);
});
test('load lê chave legada e save grava v2', () => {
  const storage = memoryStorage();
  storage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(legacyV1));
  const loaded = loadState(storage);
  assert.equal(loaded.version, 2);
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
  assert.equal(JSON.parse(exportState(s)).version, 2);
  clearState(storage);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(storage.getItem(LEGACY_STORAGE_KEY), null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { DEMO_KB } from './knowledge.ts';
import { checkSlot, findAvailableSlots, slotsForDay } from './schedule.ts';
import type { Appointment } from './types.ts';

const corte = DEMO_KB.services[0];
const now = new Date(2026, 11, 23, 10, 0); // quarta
const busy: Appointment = {
  id: 'a1', conversationId: 'x', serviceId: 'corte', serviceName: 'Corte',
  startsAt: new Date(2026, 11, 24, 14, 0).toISOString(),
  endsAt: new Date(2026, 11, 24, 14, 40).toISOString(),
  whenLabel: '', status: 'confirmado', createdAt: '', updatedAt: '',
};

test('slot livre dentro do expediente', () => {
  assert.equal(checkSlot(DEMO_KB, corte, new Date(2026, 11, 24, 15, 0), [busy], now).ok, true);
});
test('conflito, fechado, passado e estouro do fechamento', () => {
  assert.match(checkSlot(DEMO_KB, corte, new Date(2026, 11, 24, 14, 30), [busy], now).reason!, /ocupado/);
  assert.match(checkSlot(DEMO_KB, corte, new Date(2026, 11, 27, 10, 0), [], now).reason!, /fechados/);
  assert.match(checkSlot(DEMO_KB, corte, new Date(2026, 11, 23, 9, 0), [], now).reason!, /passou/);
  assert.match(checkSlot(DEMO_KB, corte, new Date(2026, 11, 24, 18, 40), [], now).reason!, /caber/);
});
test('remarcar ignora o próprio agendamento; cancelado não bloqueia', () => {
  assert.equal(checkSlot(DEMO_KB, corte, new Date(2026, 11, 24, 14, 0), [busy], now, 'a1').ok, true);
  assert.equal(checkSlot(DEMO_KB, corte, new Date(2026, 11, 24, 14, 0),
    [{ ...busy, status: 'cancelado' }], now).ok, true);
});
test('próximos livres pulam conflito e domingo', () => {
  const slots = findAvailableSlots(DEMO_KB, corte, [busy], new Date(2026, 11, 24, 13, 30), now, 3);
  assert.ok(slots.every((d) => d.getHours() !== 14 || d.getMinutes() >= 40));
  assert.equal(slotsForDay(DEMO_KB, corte, [], new Date(2026, 11, 27), now).length, 0);
  assert.ok(slotsForDay(DEMO_KB, corte, [], new Date(2026, 11, 24), now).length > 10);
});

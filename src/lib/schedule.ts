import type { Appointment, KnowledgeBase, Service } from './types.ts';

export function atTime(date: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(date); d.setHours(h, m, 0, 0); return d;
}
export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60000);
}
export function formatDateTime(date: Date): string {
  const day = date.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${day} às ${time}`;
}
export function formatTime(date: Date): string {
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export interface SlotCheck { ok: boolean; reason?: string; endsAt?: Date; conflict?: Appointment; }

/** Disponibilidade real da demo: horário do dia, passado, duração e conflito. */
export function checkSlot(
  kb: KnowledgeBase, service: Service, startsAt: Date,
  appointments: Appointment[], now = new Date(), ignoreAppointmentId?: string,
): SlotCheck {
  const endsAt = addMinutes(startsAt, service.durationMin);
  if (startsAt.getTime() <= now.getTime()) return { ok: false, reason: 'esse horário já passou', endsAt };
  const day = kb.hours.find((h) => h.weekday === startsAt.getDay());
  if (!day || day.closed) return { ok: false, reason: `estamos fechados em ${day?.label ?? 'esse dia'}`, endsAt };
  if (startsAt < atTime(startsAt, day.open) || endsAt > atTime(startsAt, day.close)) {
    return { ok: false, reason: `o atendimento precisa caber entre ${day.open} e ${day.close}`, endsAt };
  }
  const conflict = appointments.find((a) => {
    if (a.status !== 'confirmado' || a.id === ignoreAppointmentId || !a.startsAt) return false;
    const aStart = new Date(a.startsAt).getTime();
    const aEnd = a.endsAt ? new Date(a.endsAt).getTime() : aStart + service.durationMin * 60000;
    return startsAt.getTime() < aEnd && endsAt.getTime() > aStart;
  });
  if (conflict) return { ok: false, reason: 'esse horário já está ocupado', endsAt, conflict };
  return { ok: true, endsAt };
}

/** Próximos horários livres em passos de 30 min, até 7 dias à frente. */
export function findAvailableSlots(
  kb: KnowledgeBase, service: Service, appointments: Appointment[],
  from: Date, now = new Date(), limit = 4,
): Date[] {
  const slots: Date[] = [];
  for (let offset = 0; offset < 8 && slots.length < limit; offset++) {
    const base = new Date(from); base.setDate(base.getDate() + offset);
    const day = kb.hours.find((h) => h.weekday === base.getDay());
    if (!day || day.closed) continue;
    let cursor = offset === 0 ? new Date(from) : atTime(base, day.open);
    if (cursor < atTime(base, day.open)) cursor = atTime(base, day.open);
    // Arredonda para o próximo múltiplo de 30 min.
    cursor.setSeconds(0, 0);
    const rem = cursor.getMinutes() % 30;
    if (rem) cursor = addMinutes(cursor, 30 - rem);
    while (cursor <= atTime(base, day.close) && slots.length < limit) {
      if (checkSlot(kb, service, cursor, appointments, now).ok) slots.push(new Date(cursor));
      cursor = addMinutes(cursor, 30);
    }
  }
  return slots;
}

export function slotsForDay(
  kb: KnowledgeBase, service: Service, appointments: Appointment[], date: Date, now = new Date(),
): Date[] {
  const day = kb.hours.find((h) => h.weekday === date.getDay());
  if (!day || day.closed) return [];
  const out: Date[] = [];
  let cursor = atTime(date, day.open);
  while (cursor <= atTime(date, day.close)) {
    if (checkSlot(kb, service, cursor, appointments, now).ok) out.push(new Date(cursor));
    cursor = addMinutes(cursor, 30);
  }
  return out;
}

/**
 * Amostra representativa do dia (manhã/tarde/noite), em vez dos primeiros
 * horários consecutivos — que mostravam só a manhã no painel e no chat.
 */
export function representativeSlots(slots: Date[], limit = 6): Date[] {
  if (slots.length <= limit) return slots;
  const picked: Date[] = [];
  for (let i = 0; i < limit; i++) {
    const slot = slots[Math.round(i * (slots.length - 1) / (limit - 1))];
    if (!picked.some((d) => d.getTime() === slot.getTime())) picked.push(slot);
  }
  return picked;
}

/** Sugestões para um dia (ou próximo dia aberto), espalhadas pelo expediente. */
export function suggestedSlots(
  kb: KnowledgeBase, service: Service, appointments: Appointment[],
  from: Date, now = new Date(), limit = 6,
): Date[] {
  for (let offset = 0; offset < 8; offset++) {
    const day = new Date(from); day.setDate(day.getDate() + offset);
    const slots = slotsForDay(kb, service, appointments, day, now)
      .filter((d) => offset > 0 || d.getTime() > Math.max(now.getTime(), from.getTime() - 1));
    if (slots.length) return representativeSlots(slots, limit);
  }
  return [];
}

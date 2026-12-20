import { formatBRL, formatHours } from './knowledge.ts';
import { checkSlot, findAvailableSlots, formatDateTime, formatTime, suggestedSlots } from './schedule.ts';
import type { Appointment, CustomerPreferences, EngineContext, EngineResult, Intent, KnowledgeBase, Service } from './types.ts';

/**
 * Motor determinístico PT-BR, sem IA generativa e sem rede.
 * Só afirma o que está na base; fora da base transfere para humano.
 * Agendar/cancelar/remarcar nunca confirma: vira ação pendente de aprovação.
 */
export function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9:/\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

const SIGNALS: Record<string, string[]> = {
  saudacao: ['ola', 'oi', 'bom dia', 'boa tarde', 'boa noite', 'eai', 'opa'],
  precos: ['quanto custa', 'quanto e', 'preco', 'valor', 'custa', 'tabela', 'quanto fica', 'quanto sai'],
  horarios: ['horario de funcionamento', 'que horas abre', 'que horas fecha', 'abre que horas', 'fecha que horas', 'funciona', 'aberto', 'abre domingo', 'abre sabado', 'horarios'],
  agendamento: ['agendar', 'agendamento', 'marcar', 'reservar', 'reserva', 'tem horario', 'tem vaga', 'horario disponivel', 'horarios disponiveis', 'quero um horario', 'marcar um', 'disponibilidade'],
  remarcacao: ['remarcar', 'reagendar', 'trocar meu horario', 'mudar meu horario', 'passar para'],
  cancelamento: ['cancelar', 'cancela', 'desmarcar', 'nao vou conseguir ir', 'cancelamento'],
  localizacao: ['onde fica', 'endereco', 'localizacao', 'como chego', 'onde e', 'fica onde', 'mapa'],
  pagamento: ['pagamento', 'pix', 'cartao', 'aceita', 'forma de pagar', 'pagar', 'parcela', 'dinheiro'],
  memoria: ['pode lembrar', 'lembrar de mim', 'nao quero memoria', 'apaga minha memoria', 'apagar minha memoria', 'esquece de mim', 'sem memoria', 'autorizo lembrar', 'pode guardar'],
  preferencia: ['prefiro', 'minha preferencia', 'sempre faco', 'de costume'],
  humano: ['humano', 'atendente', 'falar com pessoa', 'falar com alguem', 'gerente', 'reclamacao', 'reclamar', 'problema serio', 'responsavel'],
};
const SYNONYMS: Record<string, string[]> = {
  corte: ['corte', 'cabelo', 'cortar'], barba: ['barba', 'barbear'],
  combo: ['combo'], sobrancelha: ['sobrancelha'],
};
const WEEKDAYS: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
};

export function findService(normalized: string, kb: KnowledgeBase): Service | undefined {
  const corte = /\b(corte|cabelo|cortar)\b/.test(normalized);
  const barba = /\b(barba|barbear)\b/.test(normalized);
  if (/\bcombo\b/.test(normalized) || (corte && barba)) {
    const combo = kb.services.find((s) => s.id === 'combo');
    if (combo) return combo;
  }
  for (const service of kb.services) {
    const terms = SYNONYMS[service.id] ?? [normalize(service.name)];
    if (terms.some((t) => t && new RegExp(`\\b${t}\\b`).test(normalized))) return service;
  }
  return kb.services.find((s) => normalized.includes(normalize(s.name)));
}

export function extractContact(raw: string): { customerName?: string; customerPhone?: string } {
  const phoneMatch = raw.match(/(?:\+?55\s*)?\(?(\d{2})\)?\s*9?\d{4}[- ]?\d{4}/);
  const customerPhone = phoneMatch ? phoneMatch[0].replace(/\s+/g, ' ').trim() : undefined;
  const nameMatch = raw.match(/(?:meu nome (?:é|e)|me chamo|sou (?:o|a))\s+([A-Za-zÀ-ÿ]{2,}(?:\s+[A-Za-zÀ-ÿ]{2,}){0,2})/i);
  let customerName = nameMatch?.[1]?.trim();
  if (customerName) {
    customerName = customerName.replace(/\b(e|meu|telefone|celular|quero|para)\b.*$/i, '').trim();
    customerName = customerName.split(' ').map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    if (customerName.length < 2) customerName = undefined;
  }
  return { customerName, customerPhone };
}

/** Resolve dia/hora em data concreta: hoje, amanhã, dia da semana ou dd/mm. */
export function resolveWhen(normalized: string, now = new Date()): { date?: Date; hasDay: boolean; hasTime: boolean } {
  const timeMatch = normalized.match(/\b([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)\b/);
  const hour = timeMatch ? Number(timeMatch[1]) : undefined;
  const minute = timeMatch ? Number(timeMatch[2] ?? timeMatch[3] ?? 0) : 0;
  const dateMatch = normalized.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  let date: Date | undefined;
  if (dateMatch) {
    const year = dateMatch[3] ? Number(dateMatch[3].length === 2 ? `20${dateMatch[3]}` : dateMatch[3]) : now.getFullYear();
    date = new Date(year, Number(dateMatch[2]) - 1, Number(dateMatch[1]));
    if (!dateMatch[3] && date < new Date(now.getFullYear(), now.getMonth(), now.getDate())) date.setFullYear(year + 1);
  } else if (/\bhoje\b/.test(normalized)) {
    date = new Date(now);
  } else if (/\bamanha\b/.test(normalized)) {
    date = new Date(now); date.setDate(date.getDate() + 1);
  } else {
    const name = Object.keys(WEEKDAYS).find((d) => new RegExp(`\\b${d}\\b`).test(normalized));
    if (name) {
      date = new Date(now);
      let diff = (WEEKDAYS[name] - now.getDay() + 7) % 7;
      if (diff === 0) diff = 7; // "sábado" dito no sábado = próximo sábado
      date.setDate(date.getDate() + diff);
    }
  }
  if (date && hour !== undefined) date.setHours(hour, minute, 0, 0);
  else if (date) date.setHours(0, 0, 0, 0);
  return { date, hasDay: Boolean(date), hasTime: hour !== undefined };
}

export function extractWhen(normalized: string): { day?: string; time?: string; label?: string } {
  const { date, hasDay, hasTime } = resolveWhen(normalized);
  return {
    day: hasDay ? 'dia' : undefined,
    time: hasTime && date ? formatTime(date) : undefined,
    label: date && hasTime ? formatDateTime(date) : undefined,
  };
}

function scoreIntent(text: string): { intent: Intent; score: number } {
  let best: Intent = 'desconhecido'; let bestScore = 0;
  for (const [intent, phrases] of Object.entries(SIGNALS)) {
    let score = 0;
    for (const p of phrases) if (text.includes(p)) score += p.includes(' ') ? 2 : 1;
    const priority = intent === 'memoria' ? .9 : intent === 'preferencia' ? .7 : intent === 'humano' ? .6 : intent === 'remarcacao' ? .5
      : intent === 'cancelamento' ? .4 : intent === 'agendamento' ? .3 : 0;
    if (score > 0 && score + priority > bestScore) { bestScore = score + priority; best = intent as Intent; }
  }
  return { intent: best, score: bestScore };
}
const confidenceFor = (score: number) => score <= 0 ? .25 : Math.min(.96, .55 + score * .15);

function fallback(kb: KnowledgeBase, detail?: string): EngineResult {
  return {
    reply: `${detail ? `${detail} ` : ''}Não tenho essa informação na base da ${kb.businessName}, então prefiro não inventar. Transferi você para uma pessoa da equipe — o atendimento automático fica pausado até ela responder.`,
    intent: 'desconhecido', confidence: .25, source: 'Sem fonte na base — fallback humano', handoff: true,
    pendingAction: { kind: 'transferencia', summary: 'Cliente pediu algo fora da base de conhecimento.', priority: 'alta' },
    learningSuggestion: { question: '', proposedAnswer: 'Resposta a definir pela equipe antes de aprovar.', keywords: '', reason: 'Pergunta fora da base (fallback humano).' },
  };
}
function asksUnknownServicePrice(text: string): boolean {
  const m = text.match(/(?:quanto custa|quanto e|preco d[oa]|valor d[oa]|custa)\s+(.+)$/);
  if (!m) return false;
  return m[1].replace(/\b(o|a|os|as|de|do|da|servico|servicos|voces|ai|por favor)\b/g, ' ').trim().length > 2;
}
function matchFaq(text: string, kb: KnowledgeBase) {
  let best: { faq: KnowledgeBase['faqs'][number]; hits: number } | undefined;
  for (const faq of kb.faqs) {
    const stop = new Set(['voces', 'para', 'como', 'qual', 'quais', 'temos', 'fazem', 'atendem']);
    const count = (raw: string) => normalize(raw).split(' ').filter((w) => w.length > 3 && !stop.has(w))
      .filter((t) => new RegExp(`\\b${t}\\b`).test(text)).length;
    // Palavra-chave basta; só a pergunta exige 2 termos (evita "vocês vendem X?" cair na FAQ de produtos).
    const questionHits = count(faq.question);
    const hits = count(faq.keywords) * 2 + (questionHits >= 2 ? questionHits : 0);
    if (hits >= 2 && (!best || hits > best.hits)) best = { faq, hits };
  }
  return best?.faq;
}
function ownAppointment(ctx: EngineContext, service?: Service): Appointment | undefined {
  return (ctx.appointments ?? [])
    .filter((a) => a.status === 'confirmado' && (!ctx.conversationId || a.conversationId === ctx.conversationId)
      && (!service || a.serviceId === service.id || a.serviceName === service.name))
    .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)))[0];
}

export function extractPreferences(rawText: string, kb: KnowledgeBase): CustomerPreferences {
  const text = normalize(rawText);
  const service = findService(text, kb);
  const professional = kb.professionals.find((name) => new RegExp(`\\b${normalize(name)}\\b`).test(text));
  const weekdayName = Object.keys(WEEKDAYS).find((d) => new RegExp(`\\b${d}\\b`).test(text));
  const time = text.match(/\b([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)\b/);
  return {
    ...(service ? { serviceId: service.id } : {}),
    ...(professional ? { professional } : {}),
    ...(weekdayName ? { weekday: WEEKDAYS[weekdayName] } : {}),
    ...(time ? { time: `${String(Number(time[1])).padStart(2, '0')}:${time[2] ?? time[3] ?? '00'}` } : {}),
  };
}
const hasPreference = (p: CustomerPreferences) => Object.keys(p).length > 0;

export function respond(rawText: string, kb: KnowledgeBase, ctx: EngineContext = {}): EngineResult {
  const now = ctx.now ?? new Date();
  const text = normalize(rawText);
  const contact = extractContact(rawText);
  const contactPatch = (contact.customerName || contact.customerPhone) ? contact : undefined;
  if (!text) return { ...fallback(kb, 'Não entendi a mensagem.'), contactPatch };

  const { intent, score } = scoreIntent(text);
  const confidence = confidenceFor(score);
  const appointments = ctx.appointments ?? [];
  const profile = ctx.profile?.consent === 'concedido' ? ctx.profile : undefined;
  const preferencePatch = extractPreferences(rawText, kb);
  const consentPrompt = contactPatch && !profile && ctx.profile?.consent !== 'recusado'
    ? '\nPosso lembrar seu nome, telefone e preferências neste aparelho para facilitar o retorno? Responda “pode lembrar” ou “não quero memória”.' : '';
  const withConsent = (r: EngineResult): EngineResult => consentPrompt && !r.handoff
    ? { ...r, reply: r.reply + consentPrompt } : r;
  let service = findService(text, kb);
  let when = resolveWhen(text, now);
  if (intent === 'agendamento' && profile) {
    if (!service && profile.preferences.serviceId) service = kb.services.find((sv) => sv.id === profile.preferences.serviceId);
    if ((!when.hasDay || !when.hasTime) && (profile.preferences.weekday !== undefined || profile.preferences.time)) {
      const date = when.date ? new Date(when.date) : new Date(now);
      if (!when.hasDay && profile.preferences.weekday !== undefined) {
        let diff = (profile.preferences.weekday - now.getDay() + 7) % 7;
        if (diff === 0) diff = 7;
        date.setDate(now.getDate() + diff);
      }
      if (!when.hasTime && profile.preferences.time) {
        const [h, m] = profile.preferences.time.split(':').map(Number);
        date.setHours(h, m, 0, 0);
      } else if (when.hasTime && when.date) date.setHours(when.date.getHours(), when.date.getMinutes(), 0, 0);
      when = { date, hasDay: when.hasDay || profile.preferences.weekday !== undefined,
        hasTime: when.hasTime || Boolean(profile.preferences.time) };
    }
  }

  if (intent === 'memoria') {
    const apagar = /apaga|apagar|esquece|exclui|deleta/.test(text);
    const recusar = !apagar && /nao quero|sem memoria|nao pode|nao autoriza/.test(text);
    if (apagar) return {
      reply: 'Pronto: apaguei sua memória local (perfil e preferências) deste aparelho. A conversa atual continua visível para a equipe concluir o atendimento.',
      intent, confidence: .95, source: 'Privacidade: exclusão de memória a pedido do cliente', handoff: false,
      contactPatch, memoryAction: 'apagar',
    };
    if (recusar) return {
      reply: 'Entendido: não vou guardar memória nem preferências suas. Posso atender normalmente sem lembrar de você.',
      intent, confidence: .95, source: 'Privacidade: opt-out de memória', handoff: false,
      contactPatch, memoryAction: 'recusar',
    };
    const known = contact.customerName || contact.customerPhone || ctx.customerName || ctx.customerPhone;
    return {
      reply: known
        ? 'Obrigado! Vou lembrar nome, telefone e preferências só neste aparelho. Você pode pedir “apaga minha memória” quando quiser.'
        : 'Posso lembrar, sim. Para associar ao seu perfil, me diga nome e telefone (ex.: “meu nome é Ana, 11 99999-0000”).',
      intent, confidence: .95, source: 'Privacidade: consentimento de memória', handoff: false,
      contactPatch, memoryAction: 'conceder',
      preferencePatch: hasPreference(preferencePatch) ? preferencePatch : undefined,
    };
  }
  if (intent === 'preferencia') {
    const labels = [
      kb.services.find((sv) => sv.id === preferencePatch.serviceId)?.name,
      preferencePatch.professional,
      preferencePatch.weekday !== undefined ? Object.keys(WEEKDAYS).find((d) => WEEKDAYS[d] === preferencePatch.weekday) : undefined,
      preferencePatch.time,
    ].filter(Boolean).join(' · ');
    return withConsent({
      reply: labels
        ? profile
          ? `Anotei sua preferência: ${labels}. Uso como sugestão, sem confirmar nada sem sua aprovação.`
          : `Entendi sua preferência: ${labels}. Para eu guardar para o retorno, preciso do seu consentimento e nome/telefone.`
        : 'Qual preferência quer salvar: serviço, profissional, dia ou horário?',
      intent, confidence, source: 'Memória: preferência informada pelo cliente', handoff: false,
      contactPatch, preferencePatch: hasPreference(preferencePatch) ? preferencePatch : undefined,
    });
  }

  // Mensagem só de contato (ex.: resposta ao pedido de nome/telefone).
  if (intent === 'desconhecido' && contactPatch) {
    const parts = [contact.customerName, contact.customerPhone].filter(Boolean).join(' · ');
    return withConsent({
      reply: profile
        ? `Que bom te ver de novo${profile.name ? `, ${profile.name.split(' ')[0]}` : ''}! Reconheci seu retorno sem expor seus dados. Quer agendar ou ver preços e horários?`
        : `Perfeito, anotei: ${parts}. Se quiser, peça um agendamento com serviço, dia e horário.`,
      intent: 'contato', confidence: .9, source: profile ? 'Memória autorizada: cliente reconhecido' : 'Contato informado pelo cliente',
      handoff: false, contactPatch, recognized: Boolean(profile),
    });
  }

  switch (intent) {
    case 'saudacao':
      return { reply: profile ? `Olá de novo${profile.name ? `, ${profile.name.split(' ')[0]}` : ''}! Posso ajudar com preços, horários e agendamentos.` : `Olá! Sou o Lume, atendimento da ${kb.businessName}. Posso ajudar com preços, horários, endereço, pagamento e agendamentos.`, intent, confidence, source: profile ? 'Memória autorizada: cliente reconhecido' : 'Base: apresentação do negócio', handoff: false, contactPatch, recognized: Boolean(profile) };
    case 'humano':
      return {
        reply: 'Claro — transferi você para uma pessoa da equipe. O atendimento automático fica pausado e você pode continuar escrevendo por aqui.',
        intent, confidence, source: 'Regra: transferência humana a pedido do cliente', handoff: true, contactPatch,
        pendingAction: { kind: 'transferencia', summary: 'Cliente pediu atendimento humano.', priority: 'alta' },
      };
    case 'precos': {
      if (service) return { reply: `${service.name}: ${formatBRL(service.priceBRL)} (cerca de ${service.durationMin} min). ${service.description}`, intent, confidence, source: `Base: serviços > ${service.name}`, handoff: false, contactPatch };
      if (asksUnknownServicePrice(text)) { const fb = fallback(kb, 'Esse serviço não está na nossa base de preços.'); return { ...fb, intent: 'precos', confidence: .4, contactPatch, learningSuggestion: fb.learningSuggestion ? { ...fb.learningSuggestion, question: rawText.trim() } : undefined }; }
      return { reply: `Preços cadastrados:\n${kb.services.map((s) => `• ${s.name}: ${formatBRL(s.priceBRL)} (${s.durationMin} min)`).join('\n')}`, intent, confidence, source: 'Base: serviços (lista completa)', handoff: false, contactPatch };
    }
    case 'horarios':
      return { reply: `Horários de funcionamento:\n${formatHours(kb.hours)}`, intent, confidence, source: 'Base: horários por dia da semana', handoff: false, contactPatch };
    case 'localizacao':
      return { reply: `Estamos em ${kb.address}. ${kb.reference}`, intent, confidence, source: 'Base: endereço', handoff: false, contactPatch };
    case 'pagamento':
      return { reply: `Aceitamos: ${kb.paymentMethods.join(', ')}.`, intent, confidence, source: 'Base: formas de pagamento', handoff: false, contactPatch };

    case 'agendamento': {
      if (!service || !when.hasDay || !when.hasTime || !when.date) {
        const missing = [!service && 'qual serviço', !when.hasDay && 'qual dia', !when.hasTime && 'qual horário'].filter(Boolean).join(', ');
        let extra = '';
        if (service) {
          const from = when.date ?? now;
          const slots = suggestedSlots(kb, service, appointments, from, now, 6);
          if (slots.length) extra = `\nHorários livres para ${service.name} (manhã, tarde e noite): ${slots.map(formatDateTime).join(' · ')}.`;
        }
        return {
          reply: `Posso registrar o pedido. Ainda preciso saber: ${missing}. Serviços: ${kb.services.map((s) => s.name).join(', ')}.${extra}\nExemplo: “quero agendar corte amanhã às 14h”.`,
          intent, confidence, source: 'Base: serviços + agenda de disponibilidade', handoff: false, contactPatch,
        };
      }
      const check = checkSlot(kb, service, when.date, appointments, now);
      if (!check.ok) {
        const slots = findAvailableSlots(kb, service, appointments, when.date, now, 4);
        return {
          reply: `Não consigo registrar ${service.name} em ${formatDateTime(when.date)}: ${check.reason}.${slots.length ? `\nHorários livres próximos: ${slots.map(formatDateTime).join(' · ')}.` : ''}`,
          intent, confidence: .92, source: 'Agenda: disponibilidade e conflitos', handoff: false, contactPatch,
        };
      }
      const needsContact = !(ctx.customerName || contact.customerName) || !(ctx.customerPhone || contact.customerPhone);
      return {
        reply: `Pedido registrado: ${service.name}, ${formatDateTime(when.date)} (${formatBRL(service.priceBRL)}, ${service.durationMin} min). Ainda NÃO está confirmado — a equipe aprova no painel e você recebe a confirmação aqui.${needsContact ? '\nPara facilitar, me diga seu nome e telefone (ex.: “meu nome é Ana, 11 99999-0000”).' : ''}`,
        intent, confidence, source: `Base: serviços > ${service.name} + agenda`, handoff: false, contactPatch,
        preferencePatch: { serviceId: service.id, weekday: when.date.getDay(), time: formatTime(when.date) },
        pendingAction: {
          kind: 'agendamento', priority: 'media', serviceId: service.id,
          summary: `${service.name} · ${formatDateTime(when.date)}`,
          startsAt: when.date.toISOString(), whenLabel: formatDateTime(when.date),
        },
      };
    }

    case 'cancelamento': {
      const appt = ownAppointment(ctx, service);
      const detail = appt ? `${appt.serviceName} · ${appt.whenLabel}` : [service?.name, when.date && when.hasTime ? formatDateTime(when.date) : undefined].filter(Boolean).join(' · ');
      return {
        reply: `Pedido de cancelamento registrado${detail ? ` (${detail})` : ''}. Só vale após confirmação da equipe. ${kb.cancellationPolicy}`,
        intent, confidence, source: 'Base: política de cancelamento + agenda', handoff: false, contactPatch,
        pendingAction: {
          kind: 'cancelamento', priority: 'alta', serviceId: service?.id, appointmentId: appt?.id,
          summary: detail ? `Cancelar: ${detail}` : 'Cancelar agendamento (detalhes a confirmar)',
          whenLabel: appt?.whenLabel,
        },
      };
    }

    case 'remarcacao': {
      const appt = ownAppointment(ctx, service);
      const svc = service ?? kb.services.find((s) => s.id === appt?.serviceId);
      if (!when.hasDay || !when.hasTime || !when.date) {
        return {
          reply: `Posso pedir a remarcação${appt ? ` de ${appt.serviceName} (${appt.whenLabel})` : ''}. Para qual dia e horário? Exemplo: “remarcar para sábado às 10h”.`,
          intent, confidence, source: 'Agenda: remarcação', handoff: false, contactPatch,
        };
      }
      if (svc) {
        const check = checkSlot(kb, svc, when.date, appointments, now, appt?.id);
        if (!check.ok) {
          const slots = findAvailableSlots(kb, svc, appointments, when.date, now, 4);
          return {
            reply: `Não dá para remarcar para ${formatDateTime(when.date)}: ${check.reason}.${slots.length ? `\nLivres próximos: ${slots.map(formatDateTime).join(' · ')}.` : ''}`,
            intent, confidence: .92, source: 'Agenda: disponibilidade e conflitos', handoff: false, contactPatch,
          };
        }
      }
      return {
        reply: `Pedido de remarcação registrado${appt ? ` (${appt.serviceName}: ${appt.whenLabel} → ${formatDateTime(when.date)})` : ` para ${formatDateTime(when.date)}`}. Só vale após aprovação da equipe.`,
        intent, confidence, source: 'Agenda: remarcação com aprovação', handoff: false, contactPatch,
        pendingAction: {
          kind: 'remarcacao', priority: 'alta', serviceId: svc?.id, appointmentId: appt?.id,
          summary: `Remarcar${appt ? ` ${appt.serviceName}` : ''} para ${formatDateTime(when.date)}`,
          startsAt: when.date.toISOString(), whenLabel: formatDateTime(when.date),
        },
      };
    }

    default: {
      const faq = matchFaq(text, kb);
      if (faq) return { reply: faq.answer, intent: 'faq', confidence: .88, source: `Base: FAQ > ${faq.question}`, handoff: false, contactPatch };
      const fb = fallback(kb); return { ...fb, contactPatch, learningSuggestion: fb.learningSuggestion ? { ...fb.learningSuggestion, question: rawText.trim() } : undefined };
    }
  }
}

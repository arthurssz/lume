import { formatBRL } from './knowledge.ts';
import type { EngineResult, Intent, KnowledgeBase, Service } from './types.ts';

/**
 * Motor de intenções determinístico (PT-BR), sem IA generativa e sem rede.
 *
 * Regras de fundamentação:
 * - Só afirma preços, horários, endereço e pagamentos presentes na base.
 * - Serviço/informação fora da base => não inventa; oferece transferência humana.
 * - Agendamento/cancelamento NUNCA são confirmados aqui: viram ação pendente
 *   para aprovação no painel do negócio.
 */

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9:\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SIGNALS: Record<Exclude<Intent, 'desconhecido'>, string[]> = {
  saudacao: ['ola', 'oi', 'bom dia', 'boa tarde', 'boa noite', 'eai', 'opa'],
  precos: ['quanto custa', 'quanto e', 'preco', 'valor', 'custa', 'tabela', 'quanto fica', 'quanto sai'],
  horarios: [
    'horario de funcionamento', 'que horas abre', 'que horas fecha', 'abre que horas',
    'fecha que horas', 'funciona', 'aberto', 'abre domingo', 'abre sabado', 'horarios',
  ],
  agendamento: [
    'agendar', 'agendamento', 'marcar', 'reservar', 'reserva', 'tem horario',
    'tem vaga', 'horario disponivel', 'quero um horario', 'marcar um',
  ],
  cancelamento: ['cancelar', 'cancela', 'desmarcar', 'remarcar', 'nao vou conseguir ir', 'cancelamento'],
  localizacao: ['onde fica', 'endereco', 'localizacao', 'como chego', 'onde e', 'fica onde', 'mapa'],
  pagamento: ['pagamento', 'pix', 'cartao', 'aceita', 'forma de pagar', 'pagar', 'parcela', 'dinheiro'],
  humano: [
    'humano', 'atendente', 'falar com pessoa', 'falar com alguem', 'gerente',
    'reclamacao', 'reclamar', 'problema serio', 'responsavel',
  ],
};

const SERVICE_SYNONYMS: Record<string, string[]> = {
  corte: ['corte', 'cabelo', 'cortar'],
  barba: ['barba', 'barbear'],
  combo: ['combo'],
  sobrancelha: ['sobrancelha'],
};

const DAYS = ['hoje', 'amanha', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];

export function findService(normalized: string, kb: KnowledgeBase): Service | undefined {
  const wantsCorte = /\b(corte|cabelo|cortar)\b/.test(normalized);
  const wantsBarba = /\b(barba|barbear)\b/.test(normalized);
  if (/\bcombo\b/.test(normalized) || (wantsCorte && wantsBarba)) {
    return kb.services.find((s) => s.id === 'combo');
  }
  for (const service of kb.services) {
    const terms = SERVICE_SYNONYMS[service.id] ?? [normalize(service.name)];
    if (terms.some((t) => new RegExp(`\\b${t}\\b`).test(normalized))) return service;
  }
  // Serviços editados pelo negócio (fora do demo) casam pelo nome.
  return kb.services.find((s) => normalized.includes(normalize(s.name)));
}

export function extractWhen(normalized: string): { day?: string; time?: string; label?: string } {
  const day = DAYS.find((d) => new RegExp(`\\b${d}\\b`).test(normalized));
  const match = normalized.match(/\b([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)\b/);
  const time = match ? `${match[1].padStart(2, '0')}:${match[2] ?? match[3] ?? '00'}` : undefined;
  const dayLabel = day === 'amanha' ? 'amanhã' : day === 'terca' ? 'terça' : day === 'sabado' ? 'sábado' : day;
  const label = [dayLabel, time ? `às ${time}` : undefined].filter(Boolean).join(' ') || undefined;
  return { day, time, label };
}

function scoreIntents(normalized: string): { intent: Intent; score: number } {
  let best: Intent = 'desconhecido';
  let bestScore = 0;
  (Object.keys(SIGNALS) as (keyof typeof SIGNALS)[]).forEach((intent) => {
    let score = 0;
    for (const phrase of SIGNALS[intent]) {
      if (normalized.includes(phrase)) score += phrase.includes(' ') ? 2 : 1;
    }
    // Prioridade operacional: humano/cancelamento/agendamento vencem empates.
    const priority = intent === 'humano' ? 0.6 : intent === 'cancelamento' ? 0.4 : intent === 'agendamento' ? 0.3 : 0;
    if (score > 0 && score + priority > bestScore) {
      bestScore = score + priority;
      best = intent;
    }
  });
  return { intent: best, score: bestScore };
}

function confidenceFor(score: number): number {
  if (score <= 0) return 0.25;
  return Math.min(0.95, 0.55 + score * 0.15);
}

const FALLBACK_SOURCE = 'Sem fonte na base — fallback humano';

function fallback(kb: KnowledgeBase, detail?: string): EngineResult {
  return {
    reply:
      `${detail ? `${detail} ` : ''}Não tenho essa informação na base da ${kb.businessName}, ` +
      'então prefiro não inventar. Posso transferir você para uma pessoa da equipe — é só confirmar por aqui ou aguardar no painel.',
    intent: 'desconhecido',
    confidence: 0.25,
    source: FALLBACK_SOURCE,
    handoff: true,
    pendingAction: { kind: 'transferencia', summary: 'Cliente pediu algo fora da base de conhecimento.' },
  };
}

/** Detecta "quanto custa <algo fora da base>" para não inventar preço. */
function asksUnknownServicePrice(normalized: string): boolean {
  const m = normalized.match(/(?:quanto custa|quanto e|preco d[oa]|valor d[oa]|custa)\s+(.+)$/);
  if (!m) return false;
  const rest = m[1].replace(/\b(o|a|os|as|de|do|da|servico|servicos|voces|ai|por favor)\b/g, ' ').trim();
  return rest.length > 2;
}

export function respond(rawText: string, kb: KnowledgeBase): EngineResult {
  const text = normalize(rawText);
  if (!text) return fallback(kb, 'Não entendi a mensagem.');

  const { intent, score } = scoreIntents(text);
  const confidence = confidenceFor(score);
  const service = findService(text, kb);
  const when = extractWhen(text);

  switch (intent) {
    case 'saudacao':
      return {
        reply: `Olá! Sou o Lume, atendimento demo da ${kb.businessName}. Posso ajudar com preços, horários, localização, pagamento e pedidos de agendamento (confirmados pela equipe).`,
        intent, confidence, source: 'Base: apresentação do negócio', handoff: false,
      };

    case 'humano':
      return {
        reply: 'Claro — vou transferir você para uma pessoa da equipe. A conversa fica marcada como “aguardando humano” no painel.',
        intent, confidence, source: 'Regra: transferência humana a pedido do cliente', handoff: true,
        pendingAction: { kind: 'transferencia', summary: 'Cliente pediu atendimento humano.' },
      };

    case 'precos': {
      if (service) {
        return {
          reply: `${service.name}: ${formatBRL(service.priceBRL)} (cerca de ${service.durationMin} min). ${service.description}`,
          intent, confidence, source: `Base: serviços > ${service.name}`, handoff: false,
        };
      }
      if (asksUnknownServicePrice(text)) {
        return { ...fallback(kb, 'Esse serviço não está na nossa base de preços.'), intent: 'precos', confidence: 0.4 };
      }
      const list = kb.services.map((s) => `• ${s.name}: ${formatBRL(s.priceBRL)}`).join('\n');
      return {
        reply: `Estes são os preços cadastrados:\n${list}`,
        intent, confidence, source: 'Base: serviços (lista completa)', handoff: false,
      };
    }

    case 'horarios': {
      const list = kb.hours.map((h) => `• ${h.day}: ${h.label}`).join('\n');
      return {
        reply: `Horários de funcionamento:\n${list}`,
        intent, confidence, source: 'Base: horários de funcionamento', handoff: false,
      };
    }

    case 'localizacao':
      return {
        reply: `Estamos em ${kb.address}. ${kb.reference}`,
        intent, confidence, source: 'Base: endereço', handoff: false,
      };

    case 'pagamento':
      return {
        reply: `Aceitamos: ${kb.paymentMethods.join(', ')}.`,
        intent, confidence, source: 'Base: formas de pagamento', handoff: false,
      };

    case 'agendamento': {
      if (!service || !when.day || !when.time) {
        const missing = [
          !service ? 'qual serviço' : null,
          !when.day ? 'qual dia' : null,
          !when.time ? 'qual horário' : null,
        ].filter(Boolean).join(', ');
        const options = kb.services.map((s) => s.name).join(', ');
        return {
          reply: `Posso registrar o pedido de agendamento. Ainda preciso saber: ${missing}. Serviços cadastrados: ${options}. Exemplo: “quero agendar corte amanhã às 14h”.`,
          intent, confidence, source: 'Base: serviços + política de agendamento', handoff: false,
        };
      }
      return {
        reply:
          `Pedido registrado: ${service.name} ${when.label}. Importante: ainda NÃO está confirmado — ` +
          'a equipe precisa aprovar no painel. Você recebe a confirmação aqui assim que aprovarem.',
        intent, confidence, source: `Base: serviços > ${service.name} + política de agendamento`, handoff: false,
        pendingAction: {
          kind: 'agendamento',
          summary: `${service.name} ${when.label}`,
          serviceId: service.id,
          whenLabel: when.label,
        },
      };
    }

    case 'cancelamento': {
      const detail = [service?.name, when.label].filter(Boolean).join(' ');
      return {
        reply:
          `Pedido de cancelamento registrado${detail ? ` (${detail})` : ''}. Ele só vale após confirmação da equipe. ${kb.cancellationPolicy}`,
        intent, confidence, source: 'Base: política de cancelamento', handoff: false,
        pendingAction: {
          kind: 'cancelamento',
          summary: detail ? `Cancelar: ${detail}` : 'Cancelar agendamento (detalhes a confirmar)',
          serviceId: service?.id,
          whenLabel: when.label,
        },
      };
    }

    default:
      return fallback(kb);
  }
}

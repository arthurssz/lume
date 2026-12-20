import type { DaySchedule, KnowledgeBase } from './types.ts';

export const WEEKDAY_LABELS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export function defaultHours(): DaySchedule[] {
  return WEEKDAY_LABELS.map((label, weekday) => ({
    weekday, label,
    closed: weekday === 0,
    open: '09:00',
    close: weekday === 6 ? '17:00' : '19:00',
  }));
}

/** Base DEMO fictícia. O motor só afirma o que estiver aqui ou for editado localmente. */
export const DEMO_KB: KnowledgeBase = {
  businessName: 'Barbearia Lume',
  tagline: 'Corte, barba e atendimento sem espera no telefone.',
  address: 'Rua Exemplo, 123 — Bairro Demo, Cidade Exemplo/SP',
  reference: 'Ao lado da Praça Exemplo.',
  paymentMethods: ['Pix', 'Cartão de débito', 'Cartão de crédito', 'Dinheiro'],
  services: [
    { id: 'corte', name: 'Corte', priceBRL: 45, durationMin: 40, description: 'Corte clássico ou degradê, com acabamento.' },
    { id: 'barba', name: 'Barba', priceBRL: 35, durationMin: 30, description: 'Barba desenhada com toalha quente.' },
    { id: 'combo', name: 'Combo corte + barba', priceBRL: 70, durationMin: 70, description: 'Corte e barba na mesma visita.' },
    { id: 'sobrancelha', name: 'Sobrancelha', priceBRL: 20, durationMin: 15, description: 'Design e limpeza da sobrancelha.' },
  ],
  hours: defaultHours(),
  faqs: [
    { id: 'faq-estacionamento', question: 'Tem estacionamento?', answer: 'Temos vagas conveniadas na Rua Exemplo, 200, a dois minutos a pé.', keywords: 'estacionamento vaga carro estacionar' },
    { id: 'faq-criancas', question: 'Atendem crianças?', answer: 'Atendemos crianças a partir de 6 anos, acompanhadas de um responsável.', keywords: 'crianca criancas filho idade infantil' },
    { id: 'faq-atraso', question: 'E se eu atrasar?', answer: 'Seguramos o horário por até 10 minutos. Depois disso, a equipe tenta encaixar ou remarcar.', keywords: 'atraso atrasar tolerancia cheguei tarde' },
    { id: 'faq-produtos', question: 'Vocês vendem produtos?', answer: 'Vendemos pomada e óleo de barba no balcão. Preços e estoque são confirmados pela equipe.', keywords: 'produto pomada oleo comprar venda' },
  ],
  professionals: ['Rafa', 'Bia', 'Leo'],
  quickReplies: [
    { id: 'qr-ola', label: 'Saudação', text: 'Olá! Sou da equipe da Barbearia Lume. Como posso ajudar?' },
    { id: 'qr-confirmado', label: 'Confirmado', text: 'Seu horário está confirmado. Chegue com 5 minutos de antecedência, por favor.' },
    { id: 'qr-remarcar', label: 'Remarcar', text: 'Consigo remarcar para você. Qual dia e horário funcionam melhor?' },
    { id: 'qr-aguardar', label: 'Aguardar', text: 'Só um instante, estou verificando isso para você.' },
  ],
  cancellationPolicy: 'Cancelamentos pelo chat só valem após confirmação da equipe. Pedimos aviso com pelo menos 2 horas de antecedência.',
  bookingPolicy: 'Agendamentos pelo chat só são confirmados após aprovação da equipe no painel. Até lá, é uma solicitação.',
};

export function formatBRL(value: number): string {
  // Padrão único em chat, base e métricas: sempre "R$ 45,00" (com espaço).
  const [reais, centavos] = Math.abs(value).toFixed(2).split('.');
  const grouped = reais.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${value < 0 ? '-' : ''}R$ ${grouped},${centavos}`;
}

/** Normaliza preços antigos gravados sem espaço ("R$45,00" -> "R$ 45,00"). */
export function normalizeBRLText(text: string): string {
  return text.replace(/R\$(?=\d)/g, 'R$ ');
}

/** Aceita "45", "45,90", "R$ 1.234,56". Retorna null se inválido. */
export function parseBRL(raw: string): number | null {
  const clean = raw.replace(/r\$/i, '').trim().replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const value = Number(clean);
  return Number.isFinite(value) && value >= 0 && value <= 100000 ? value : null;
}

export function formatHours(hours: DaySchedule[]): string {
  return [...hours].sort((a, b) => a.weekday - b.weekday)
    .map((h) => `• ${h.label}: ${h.closed ? 'Fechado' : `${h.open}–${h.close}`}`).join('\n');
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateKnowledgeBase(kb: KnowledgeBase): string[] {
  const errors: string[] = [];
  if (kb.businessName.trim().length < 2) errors.push('Nome do negócio é obrigatório.');
  if (kb.address.trim().length < 5) errors.push('Endereço é obrigatório.');
  if (kb.professionals.some((p) => !p.trim())) errors.push('Profissional sem nome na base.');
  if (new Set(kb.professionals.map((p) => p.trim().toLowerCase())).size !== kb.professionals.length) errors.push('Profissional duplicado na base.');
  if (kb.paymentMethods.length === 0) errors.push('Informe ao menos uma forma de pagamento.');
  if (kb.services.length === 0) errors.push('Cadastre ao menos um serviço.');
  const names = new Set<string>();
  for (const s of kb.services) {
    if (!s.name.trim()) errors.push('Todo serviço precisa de nome.');
    if (names.has(s.name.trim().toLowerCase())) errors.push(`Serviço duplicado: ${s.name}.`);
    names.add(s.name.trim().toLowerCase());
    if (!(s.priceBRL >= 0)) errors.push(`Preço inválido em ${s.name || 'serviço'}.`);
    if (!(s.durationMin >= 5 && s.durationMin <= 480)) errors.push(`Duração de ${s.name || 'serviço'} deve ficar entre 5 e 480 min.`);
  }
  if (kb.hours.length !== 7) errors.push('Horários precisam cobrir os 7 dias da semana.');
  for (const h of kb.hours) {
    if (!h.closed && (!TIME_RE.test(h.open) || !TIME_RE.test(h.close) || h.open >= h.close)) {
      errors.push(`Horário inválido em ${h.label}: abertura deve ser antes do fechamento.`);
    }
  }
  for (const f of kb.faqs) {
    if (!f.question.trim() || !f.answer.trim()) errors.push('Toda FAQ precisa de pergunta e resposta.');
  }
  for (const q of kb.quickReplies) {
    if (!q.label.trim() || !q.text.trim()) errors.push('Toda resposta rápida precisa de rótulo e texto.');
  }
  return [...new Set(errors)];
}

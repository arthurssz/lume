import type { KnowledgeBase } from './types.ts';

/**
 * Base de conhecimento DEMO — todos os dados são fictícios.
 * O motor só pode afirmar o que estiver aqui (ou o que o negócio editar
 * localmente no painel). Fora da base, a resposta é fallback humano.
 */
export const DEMO_KB: KnowledgeBase = {
  businessName: 'Barbearia Lume (demo)',
  tagline: 'Atendimento demo — dados fictícios, sem clientes reais.',
  address: 'Rua Exemplo, 123 — Bairro Demo, Cidade Exemplo/SP',
  reference: 'Ao lado da Praça Exemplo (referência fictícia).',
  paymentMethods: ['Pix', 'Cartão de débito', 'Cartão de crédito', 'Dinheiro'],
  services: [
    { id: 'corte', name: 'Corte', priceBRL: 45, durationMin: 40, description: 'Corte clássico ou degradê.' },
    { id: 'barba', name: 'Barba', priceBRL: 35, durationMin: 30, description: 'Barba desenhada com toalha quente.' },
    { id: 'combo', name: 'Combo corte + barba', priceBRL: 70, durationMin: 70, description: 'Corte e barba na mesma visita.' },
    { id: 'sobrancelha', name: 'Sobrancelha', priceBRL: 20, durationMin: 15, description: 'Design e limpeza da sobrancelha.' },
  ],
  hours: [
    { day: 'Segunda a sexta', label: '09:00–19:00' },
    { day: 'Sábado', label: '09:00–17:00' },
    { day: 'Domingo', label: 'Fechado' },
  ],
  cancellationPolicy:
    'Cancelamentos podem ser pedidos pelo chat e só valem após confirmação da equipe. Pedimos aviso com pelo menos 2 horas de antecedência.',
  bookingPolicy:
    'Agendamentos pedidos pelo chat só são confirmados após aprovação da equipe no painel. Até lá, é apenas uma solicitação.',
};

export function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

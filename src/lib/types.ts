export type Intent =
  | 'saudacao'
  | 'precos'
  | 'horarios'
  | 'agendamento'
  | 'cancelamento'
  | 'localizacao'
  | 'pagamento'
  | 'humano'
  | 'desconhecido';

export type ConversationStatus = 'com_lume' | 'aguardando_humano' | 'com_humano';
export type ActionKind = 'agendamento' | 'cancelamento' | 'transferencia';
export type ActionStatus = 'pendente' | 'aprovada' | 'recusada';

export interface Service {
  id: string;
  name: string;
  priceBRL: number;
  durationMin: number;
  description: string;
}

export interface DayHours {
  day: string;
  label: string; // ex.: "09:00–19:00" ou "Fechado"
}

export interface KnowledgeBase {
  businessName: string;
  tagline: string;
  address: string;
  reference: string;
  paymentMethods: string[];
  services: Service[];
  hours: DayHours[];
  cancellationPolicy: string;
  bookingPolicy: string;
}

export interface Message {
  id: string;
  role: 'cliente' | 'lume' | 'humano' | 'sistema';
  text: string;
  at: string; // ISO
  intent?: Intent;
  confidence?: number; // 0..1
  source?: string; // fonte na base de conhecimento
}

export interface Conversation {
  id: string;
  customerLabel: string; // rótulo fictício de demo, nunca dado real
  status: ConversationStatus;
  messages: Message[];
  updatedAt: string;
}

export interface PendingAction {
  id: string;
  conversationId: string;
  kind: ActionKind;
  status: ActionStatus;
  summary: string;
  serviceId?: string;
  whenLabel?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface Appointment {
  id: string;
  conversationId: string;
  serviceName: string;
  whenLabel: string;
  createdAt: string;
}

export interface LumeState {
  version: 1;
  kb: KnowledgeBase;
  conversations: Conversation[];
  activeConversationId: string;
  actions: PendingAction[];
  appointments: Appointment[];
}

export interface EngineResult {
  reply: string;
  intent: Intent;
  confidence: number;
  source: string;
  /** Ação que exige aprovação humana; nunca é executada pelo motor. */
  pendingAction?: {
    kind: ActionKind;
    summary: string;
    serviceId?: string;
    whenLabel?: string;
  };
  handoff: boolean;
}

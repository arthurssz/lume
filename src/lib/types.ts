export type Intent =
  | 'saudacao' | 'precos' | 'horarios' | 'agendamento' | 'cancelamento'
  | 'remarcacao' | 'localizacao' | 'pagamento' | 'faq' | 'contato'
  | 'humano' | 'desconhecido';
export type ConversationStatus = 'com_lume' | 'aguardando_humano' | 'com_humano';
export type ActionKind = 'agendamento' | 'cancelamento' | 'remarcacao' | 'transferencia';
export type ActionStatus = 'pendente' | 'aprovada' | 'recusada' | 'assumida' | 'devolvida';
export type Priority = 'alta' | 'media' | 'baixa';
export type AppointmentStatus = 'confirmado' | 'cancelado';
export interface Service { id: string; name: string; priceBRL: number; durationMin: number; description: string; }
export interface DaySchedule { weekday: number; label: string; closed: boolean; open: string; close: string; }
export interface Faq { id: string; question: string; answer: string; keywords: string; }
export interface QuickReply { id: string; label: string; text: string; }
export interface KnowledgeBase {
  businessName: string; tagline: string; address: string; reference: string;
  paymentMethods: string[]; services: Service[]; hours: DaySchedule[];
  faqs: Faq[]; quickReplies: QuickReply[]; cancellationPolicy: string; bookingPolicy: string;
}
export interface Message {
  id: string; role: 'cliente' | 'lume' | 'humano' | 'sistema'; text: string; at: string;
  intent?: Intent; confidence?: number; source?: string;
}
export interface Conversation {
  id: string; customerLabel: string; customerName?: string; customerPhone?: string;
  status: ConversationStatus; messages: Message[]; createdAt: string; updatedAt: string;
}
export interface PendingAction {
  id: string; conversationId: string; kind: ActionKind; status: ActionStatus;
  priority: Priority; summary: string; originalMessage: string;
  serviceId?: string; appointmentId?: string; startsAt?: string; whenLabel?: string;
  customerName?: string; customerPhone?: string; createdAt: string; decidedAt?: string;
}
export interface Appointment {
  id: string; conversationId: string; serviceId?: string; serviceName: string;
  startsAt?: string; endsAt?: string; whenLabel: string; status: AppointmentStatus;
  customerName?: string; customerPhone?: string; createdAt: string; updatedAt: string;
}
export interface AuditEvent {
  id: string; at: string; actor: 'lume' | 'equipe' | 'cliente' | 'sistema';
  type: string; summary: string; conversationId?: string;
}
export interface LumeState {
  version: 2; kb: KnowledgeBase; conversations: Conversation[];
  activeConversationId: string; actions: PendingAction[];
  appointments: Appointment[]; audit: AuditEvent[];
}
export interface EngineContext {
  now?: Date; appointments?: Appointment[]; conversationId?: string;
  customerName?: string; customerPhone?: string;
}
export interface EngineResult {
  reply: string; intent: Intent; confidence: number; source: string; handoff: boolean;
  contactPatch?: { customerName?: string; customerPhone?: string };
  pendingAction?: {
    kind: ActionKind; summary: string; priority: Priority; serviceId?: string;
    appointmentId?: string; startsAt?: string; whenLabel?: string;
  };
}

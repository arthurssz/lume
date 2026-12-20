import { DEMO_KB } from './knowledge.ts';
import type { LumeState } from './types.ts';

export const STORAGE_KEY = 'lume:v1';

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function now(): string {
  return new Date().toISOString();
}

/** Estado inicial 100% fictício (demo). Nenhum dado real. */
export function seedState(): LumeState {
  const at = now();
  const mainId = uid();
  return {
    version: 1,
    kb: structuredClone(DEMO_KB),
    activeConversationId: mainId,
    conversations: [
      {
        id: mainId,
        customerLabel: 'Cliente demo (você)',
        status: 'com_lume',
        updatedAt: at,
        messages: [
          {
            id: uid(), role: 'lume', at,
            text: 'Olá! Sou o Lume (demo). Pergunte sobre preços, horários, endereço ou pagamento — ou peça um agendamento, por exemplo: “quero agendar corte amanhã às 14h”.',
            intent: 'saudacao', confidence: 0.95, source: 'Base: apresentação do negócio',
          },
        ],
      },
      {
        id: uid(),
        customerLabel: 'Cliente demo B',
        status: 'aguardando_humano',
        updatedAt: at,
        messages: [
          { id: uid(), role: 'cliente', at, text: 'Vocês fazem coloração? Quanto custa?' },
          {
            id: uid(), role: 'lume', at,
            text: 'Esse serviço não está na nossa base de preços. Não tenho essa informação na base, então prefiro não inventar. Posso transferir você para uma pessoa da equipe.',
            intent: 'precos', confidence: 0.4, source: 'Sem fonte na base — fallback humano',
          },
        ],
      },
    ],
    actions: [],
    appointments: [],
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validação defensiva: estado corrompido/estranho nunca é aceito. */
export function parseState(raw: string | null): LumeState | null {
  if (!raw) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data) || data.version !== 1) return null;
    if (!isRecord(data.kb) || typeof data.kb.businessName !== 'string') return null;
    if (!Array.isArray(data.kb.services) || !Array.isArray(data.kb.hours)) return null;
    if (!Array.isArray(data.conversations) || data.conversations.length === 0) return null;
    if (!Array.isArray(data.actions) || !Array.isArray(data.appointments)) return null;
    for (const c of data.conversations) {
      if (!isRecord(c) || typeof c.id !== 'string' || !Array.isArray(c.messages)) return null;
    }
    const state = data as unknown as LumeState;
    if (!state.conversations.some((c) => c.id === state.activeConversationId)) {
      state.activeConversationId = state.conversations[0].id;
    }
    return state;
  } catch {
    return null;
  }
}

export function loadState(storage: Pick<Storage, 'getItem'>): LumeState {
  return parseState(storage.getItem(STORAGE_KEY)) ?? seedState();
}

export function saveState(storage: Pick<Storage, 'setItem'>, state: LumeState): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/** Exportação local (JSON) — o usuário decide onde guardar o arquivo. */
export function exportState(state: LumeState): string {
  return JSON.stringify({ exportedAt: now(), app: 'lume-demo', ...state }, null, 2);
}

export function clearState(storage: Pick<Storage, 'removeItem'>): void {
  storage.removeItem(STORAGE_KEY);
}

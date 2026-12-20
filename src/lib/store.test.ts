import assert from 'node:assert/strict';
import test from 'node:test';
import { clearState, exportState, loadState, parseState, saveState, seedState, STORAGE_KEY } from './store.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

test('seed é demo fictício e válido', () => {
  const s = seedState();
  assert.match(s.kb.businessName, /demo/i);
  assert.ok(s.conversations.length >= 2);
  assert.equal(parseState(JSON.stringify(s))?.version, 1);
});

test('persistência local: salvar e recarregar', () => {
  const storage = memoryStorage();
  const s = seedState();
  s.kb.businessName = 'Barbearia Editada (demo)';
  saveState(storage, s);
  assert.equal(loadState(storage).kb.businessName, 'Barbearia Editada (demo)');
});

test('estado corrompido é rejeitado e volta ao seed', () => {
  assert.equal(parseState('{quebrado'), null);
  assert.equal(parseState(JSON.stringify({ version: 99 })), null);
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, 'lixo');
  assert.equal(loadState(storage).version, 1);
});

test('exportar gera JSON e apagar remove a chave', () => {
  const storage = memoryStorage();
  const s = seedState();
  saveState(storage, s);
  const exported = JSON.parse(exportState(s)) as { app: string };
  assert.equal(exported.app, 'lume-demo');
  clearState(storage);
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

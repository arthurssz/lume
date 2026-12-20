import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

test('toast: um único live region, expira sozinho e não sobrepõe (em fluxo)', () => {
  assert.equal(app.match(/className="notice"/g)?.length, 1);
  assert.doesNotMatch(app, /sr-only" role="status"/);
  assert.match(app, /setTimeout\(\(\) => setNotice/);
  assert.doesNotMatch(css, /\.notice\{[^}]*position:(fixed|absolute)/);
});

test('header mobile não trunca marca, status nem contato', () => {
  assert.doesNotMatch(css, /\.brand-text (h1|p)\{[^}]*ellipsis/);
  assert.doesNotMatch(css, /\.chat-head-text strong\{[^}]*ellipsis/);
  assert.match(css, /@media \(max-width:640px\)\{\s*\.topbar\{display:grid/);
});

test('barra salvar só fica sticky com alterações e desabilitada não parece clicável', () => {
  assert.match(app, /save-bar \$\{dirty \? 'sticky-save dirty' : 'save-clean'\}/);
  assert.match(css, /\.save-bar button:disabled\{box-shadow:none/);
  assert.doesNotMatch(css, /^\.sticky-save\{/m);
});

test('saudação de nova conversa não lista serviços (não cresce com a base)', () => {
  const greeting = app.match(/text: `Olá! Sou o Lume, atendimento da \$\{prev\.kb\.businessName\}[^`]*`/)?.[0] ?? '';
  assert.ok(greeting);
  assert.doesNotMatch(greeting, /services\.map/);
});

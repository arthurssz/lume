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

test('toast em fluxo não oculta rótulo: static, texto quebra e fechar não encolhe', () => {
  assert.match(css, /\.notice\{position:static/);
  assert.match(css, /\.notice span\{min-width:0;overflow-wrap:anywhere\}/);
  assert.match(css, /\.notice button\{flex:none/);
  assert.doesNotMatch(css, /\.notice\{[^}]*z-index/);
});

test('barra salvar não cobre conteúdo: padding e scroll-margin reservados', () => {
  assert.match(app, /panel-card kb-editor/);
  assert.match(css, /\.kb-editor\{padding-bottom:calc\(118px/);
  assert.match(css, /\.kb-editor label,[^}]*scroll-margin-bottom:calc\(132px/);
  assert.match(css, /\.panel\{[^}]*scroll-padding-bottom:calc\(132px/);
});

test('preço com espaço e fila humana explicada na UI', () => {
  assert.match(app, /formatBRL\(metrics\.confirmedValueBRL\)/);
  assert.match(app, /valor agendado/);
  assert.match(app, /waitingConversations.*conversa\(s\).*pendingTransfers.*ação\(ões\)/s);
  assert.match(app, /Fila humana reconciliada/);
});

test('Etapa 3: memória, feedback e qualidade acessíveis na UI', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  for (const marker of ['Privacidade e memória', 'Pode lembrar', 'Não quero memória',
    'Apagar minha memória', 'Avaliar resposta do Lume', 'aria-pressed={m.feedback',
    'Memória de clientes', 'Qualidade do agente', 'Sugestões de aprendizado',
    'Aprovar e adicionar à FAQ', 'acerto na suíte', 'Resumo:']) {
    assert.ok(app.includes(marker), marker);
  }
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.feedback button\{[^}]*min-height:44px/);
});

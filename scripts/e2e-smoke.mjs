/**
 * E2E leve (sem navegador): sobe o preview do build e confere o shell,
 * o manifest PWA e o service worker respondendo com o conteúdo esperado.
 * Não substitui teste manual no Android — ver README (status honesto).
 */
import { spawn } from 'node:child_process';

const PORT = 4179;
const base = `http://127.0.0.1:${PORT}`;
const root = new URL('..', import.meta.url).pathname;
const server = spawn(root + 'node_modules/.bin/vite', ['preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: root,
  stdio: 'ignore',
  detached: true,
});

async function waitReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(base + '/');
      if (res.ok) return res;
    } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('preview não respondeu');
}

try {
  const index = await (await waitReady()).text();
  if (!index.includes('Lume')) throw new Error('index sem título Lume');
  if (!index.includes('manifest.webmanifest')) throw new Error('index sem manifest');

  const manifest = await (await fetch(base + '/manifest.webmanifest')).json();
  if (manifest.short_name !== 'Lume' || manifest.display !== 'standalone') {
    throw new Error('manifest PWA inválido');
  }

  const sw = await (await fetch(base + '/sw.js')).text();
  if (!sw.includes('lume-v3')) throw new Error('service worker inesperado');

  const asset = index.match(/src="([^"]+\.js)"/)?.[1];
  if (!asset) throw new Error('bundle JS não encontrado no index');
  const js = await (await fetch(base + asset)).text();
  for (const marker of ['Pendências', 'Responder como equipe', 'Base de conhecimento', 'Auditoria', 'Agente pausado', 'telefone não informado', 'Ver todos os', 'Fila humana reconciliada', 'valor agendado', 'Privacidade e memória', 'Memória de clientes', 'Qualidade do agente', 'Sugestões de aprendizado', 'Avaliar resposta do Lume']) {
    if (!js.includes(marker)) throw new Error('bundle sem marcador da Etapa 2: ' + marker);
  }
  console.log('e2e-smoke OK — shell, PWA e marcadores da Etapa 3 respondem.');
} finally {
  try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); }
}
process.exit(0);

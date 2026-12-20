import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SKIP = new Set(['node_modules', 'dist', '.git']);
const PATTERNS = [
  /sk-[A-Za-z0-9]{20,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (RSA |EC )?PRIVATE KEY-----/,
  /(api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"]{8,}['"]/i,
];

let failed = false;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(ts|tsx|js|mjs|json|md|html|css|webmanifest)$/.test(name)) {
      const text = readFileSync(path, 'utf8');
      for (const pattern of PATTERNS) {
        if (pattern.test(text)) {
          console.error(`Possível segredo em ${path}: ${pattern}`);
          failed = true;
        }
      }
    }
  }
}
walk(ROOT);
if (failed) process.exit(1);
console.log('check:secrets OK — nenhum padrão de segredo encontrado.');

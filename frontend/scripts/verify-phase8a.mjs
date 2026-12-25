import { readdirSync, readFileSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');
const srcRoot = path.join(frontendRoot, 'src');
const distAssetsDir = path.join(frontendRoot, 'dist', 'assets');

let failures = 0;

function report(ok, label, detail = '') {
  const tag = ok ? 'PASS' : 'FAIL';
  process.stdout.write(`${tag} ${label}${detail ? ` — ${detail}` : ''}\n`);
  if (!ok) failures += 1;
}

function runStep(label, command) {
  try {
    execSync(command, { cwd: frontendRoot, stdio: 'pipe', encoding: 'utf8' });
    report(true, label);
  } catch (err) {
    const out = (err.stdout || '') + '\n' + (err.stderr || '');
    report(false, label, out.trim().split('\n').slice(-6).join(' | '));
  }
}

function walkFiles(dir, result = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, result);
    } else if (/\.(js|jsx|mjs|cjs|ts|tsx|css)$/.test(entry)) {
      result.push(full);
    }
  }
  return result;
}

// 1. Lint, tests, production build
runStep('ESLint (npm run lint)', 'npm.cmd run lint');
runStep('Vitest suite (npm test)', 'npm.cmd test');
runStep('Production build (npm run build)', 'npm.cmd run build');

// 2. Print bundle sizes
try {
  const assets = readdirSync(distAssetsDir);
  const sizes = assets.map((file) => {
    const bytes = statSync(path.join(distAssetsDir, file)).size;
    return `${file}: ${(bytes / 1024).toFixed(1)} KB`;
  });
  report(true, 'Bundle sizes', sizes.join(', '));
} catch (err) {
  report(false, 'Bundle sizes', err.message);
}

// 3. Static security checks
const allSrcFiles = walkFiles(srcRoot);
const prodSrcFiles = allSrcFiles.filter((f) => {
  const rel = path.relative(srcRoot, f).replace(/\\/g, '/');
  return !rel.startsWith('test/');
});

function checkPattern(files, regex, label, allowFilePredicate = null) {
  const hits = [];
  for (const file of files) {
    const rel = path.relative(frontendRoot, file).replace(/\\/g, '/');
    if (allowFilePredicate && allowFilePredicate(rel)) continue;
    const content = readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (regex.test(line)) {
        hits.push(`${rel}:${idx + 1}`);
      }
    });
  }
  report(hits.length === 0, label, hits.length > 0 ? hits.join(', ') : '0 matches');
}

checkPattern(allSrcFiles, /\bdangerouslySetInnerHTML\b/, 'No dangerouslySetInnerHTML');
checkPattern(allSrcFiles, /\blocalStorage\b/, 'No localStorage usage');
checkPattern(allSrcFiles, /\bconsole\s*\./, 'No console.* calls');
checkPattern(
  prodSrcFiles,
  /\blocalhost\b/i,
  'No localhost outside src/lib/api.js dev fallback',
  (rel) => rel === 'src/lib/api.js'
);

// Verify src/lib/api.js has at most 1 localhost occurrence (the single documented dev fallback)
try {
  const apiContent = readFileSync(path.join(srcRoot, 'lib', 'api.js'), 'utf8');
  const localhostMatches = apiContent.match(/\blocalhost\b/gi) || [];
  report(
    localhostMatches.length <= 1,
    'Single documented localhost dev fallback in src/lib/api.js',
    `${localhostMatches.length} occurrence(s)`
  );
} catch (err) {
  report(false, 'Single documented localhost dev fallback in src/lib/api.js', err.message);
}

checkPattern(allSrcFiles, /\beval\s*\(|\bnew\s+Function\b/, 'No eval() or new Function()');

// Hardcoded password or JWT / token literals in production src
checkPattern(
  prodSrcFiles,
  /SentinelDemo#2026|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]{16,}|password\s*[:=]\s*['"][^'"]{4,}['"]/i,
  'No hardcoded passwords or tokens in src'
);

// Phase 8a new check: no plain download link to an API URL (downloads must use fetch + Authorization + Blob)
checkPattern(
  prodSrcFiles,
  /href\s*=\s*(?:\{[^}]*(?:API_BASE_URL|\/api\/)|["'][^"']*\/api\/)/i,
  'No plain <a href> download link to an API URL'
);

if (failures > 0) {
  process.stdout.write(`\nPhase 8a verification FAILED (${failures} check(s) failed).\n`);
  process.exit(1);
}

process.stdout.write('\nPhase 8a verification PASSED (all checks green).\n');

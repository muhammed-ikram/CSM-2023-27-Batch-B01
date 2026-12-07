import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../src/config/env.js';
import { createSidecarClient } from '../src/services/sidecar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SYNTHETIC_DIR = path.join(REPO_ROOT, 'data', 'synthetic_docs');
const MANIFEST_PATH = path.join(SYNTHETIC_DIR, 'manifest.json');
const GENERATOR_PATH = path.join(REPO_ROOT, 'scripts', 'generate_synthetic_data.py');
const SIDECAR_PYTHON = path.join(REPO_ROOT, 'sidecar', '.venv', 'Scripts', 'python.exe');

const REQUIRED_FORMATS = ['docx', 'pdf', 'xlsx', 'csv', 'md', 'pptx'];
const REQUIRED_DEPARTMENTS = ['all', 'HR', 'Finance', 'Engineering', 'Sales'];
const REQUIRED_ENTITIES = ['EMAIL', 'PHONE', 'PAN', 'AADHAAR', 'PERSON', 'AMOUNT'];
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

async function callSidecarDetect(baseUrl, apiKey, text, dictionary) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey && apiKey.trim()) {
    headers['X-Internal-Key'] = apiKey.trim();
  }
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/detect`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text, dictionary }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`Sidecar /detect returned HTTP ${res.status}`);
  }
  return res.json();
}

async function main() {
  const env = getEnv();
  const sidecar = createSidecarClient({ baseUrl: env.SIDECAR_URL, apiKey: env.SIDECAR_API_KEY });
  const results = [];

  function record(name, ok, detail = '') {
    const tag = ok ? 'PASS' : 'FAIL';
    process.stdout.write(`[${tag}] ${name}${detail ? ` — ${detail}` : ''}\n`);
    results.push({ name, ok });
  }

  // 1. Manifest structure, files, formats, classifications, departments, and < 200 KB size check
  const manifestRawBefore = await readFile(MANIFEST_PATH, 'utf8');
  const manifest = JSON.parse(manifestRawBefore);
  const docs = manifest.documents || [];
  const facts = manifest.facts || [];
  const dictionary = manifest.dictionary || [];

  let allExist = true;
  let allUnder200Kb = true;
  const formatsFound = new Set();
  const deptCounts = {};
  const clsCounts = { 0: 0, 1: 0, 2: 0 };

  for (const d of docs) {
    const fullPath = path.join(SYNTHETIC_DIR, d.file);
    try {
      const info = await stat(fullPath);
      if (info.size >= 200 * 1024) allUnder200Kb = false;
    } catch {
      allExist = false;
    }
    formatsFound.add(String(d.format).toLowerCase());
    deptCounts[d.department] = (deptCounts[d.department] || 0) + 1;
    clsCounts[d.classification_level] = (clsCounts[d.classification_level] || 0) + 1;
  }

  const hasAllFormats = REQUIRED_FORMATS.every((f) => formatsFound.has(f));
  const hasAllDepts = REQUIRED_DEPARTMENTS.every((dept) => (deptCounts[dept] || 0) >= 1);
  const countsInRange =
    docs.length >= 18 &&
    docs.length <= 24 &&
    clsCounts[0] >= 4 &&
    clsCounts[0] <= 7 &&
    clsCounts[1] >= 6 &&
    clsCounts[1] <= 10 &&
    clsCounts[2] >= 5 &&
    clsCounts[2] <= 9;

  record(
    'Manifest files exist (<200KB), all 6 formats present, dept & classification counts in range',
    allExist && allUnder200Kb && hasAllFormats && hasAllDepts && countsInRange,
    `docs=${docs.length}, public=${clsCounts[0]}, internal=${clsCounts[1]}, confidential=${clsCounts[2]}`
  );

  // 2. Parse every document via sidecar /parse and verify exact planted facts
  const parsedByFile = new Map();
  let parseErrors = 0;
  for (const d of docs) {
    const buffer = await readFile(path.join(SYNTHETIC_DIR, d.file));
    try {
      const parsed = await sidecar.parseFile({
        buffer,
        filename: path.basename(d.file),
      });
      parsedByFile.set(d.file, parsed.text || '');
    } catch (err) {
      parseErrors += 1;
      process.stderr.write(`  Parse error for ${d.file}: ${err.message}\n`);
    }
  }

  const missingFacts = [];
  for (const fact of facts) {
    const docText = parsedByFile.get(fact.docFile) || '';
    if (!docText.includes(fact.text)) {
      missingFacts.push(`${fact.factId} (${fact.docFile})`);
    }
  }
  record(
    'All documents parsed via sidecar /parse and all 14 planted facts appear verbatim',
    parseErrors === 0 && facts.length === 14 && missingFacts.length === 0,
    missingFacts.length ? `missing: ${missingFacts.join(', ')}` : `14/14 facts matched`
  );

  // 3. Run sidecar /detect with dictionary across all parsed documents
  const entityCounts = {};
  let foundKestrel = false;
  let foundFalcon = false;

  for (const [, text] of parsedByFile.entries()) {
    if (!text.trim()) continue;
    const detectRes = await callSidecarDetect(env.SIDECAR_URL, env.SIDECAR_API_KEY, text, dictionary);
    for (const ent of detectRes.entities || []) {
      entityCounts[ent.type] = (entityCounts[ent.type] || 0) + 1;
      const spanText = text.slice(ent.start, ent.end);
      if (spanText.toLowerCase() === 'kestrel logistics') foundKestrel = true;
      if (spanText.toLowerCase() === 'project falcon') foundFalcon = true;
    }
  }

  const missingEntityTypes = REQUIRED_ENTITIES.filter((t) => !(entityCounts[t] > 0));
  record(
    'Sidecar /detect finds EMAIL, PHONE, PAN, AADHAAR, PERSON, AMOUNT + Kestrel Logistics & Project Falcon',
    missingEntityTypes.length === 0 && foundKestrel && foundFalcon,
    missingEntityTypes.length
      ? `missing types: ${missingEntityTypes.join(', ')}`
      : `Kestrel=${foundKestrel}, Falcon=${foundFalcon}`
  );

  process.stdout.write('\nEntity counts across all 20 synthetic documents:\n');
  for (const type of Object.keys(entityCounts).sort()) {
    process.stdout.write(`  - ${type}: ${entityCounts[type]}\n`);
  }
  process.stdout.write('\n');

  // 4. Determinism: run generator again and verify manifest.json is identical
  execFileSync(SIDECAR_PYTHON, [GENERATOR_PATH], { stdio: 'pipe' });
  const manifestRawAfter = await readFile(MANIFEST_PATH, 'utf8');
  record(
    'Generator is deterministic (manifest.json identical across repeated runs)',
    manifestRawBefore === manifestRawAfter
  );

  // 5. Email domain safety: only nimbus.example allowed
  const badDomains = new Set();
  for (const [file, text] of parsedByFile.entries()) {
    EMAIL_RE.lastIndex = 0;
    let match;
    while ((match = EMAIL_RE.exec(text)) !== null) {
      const domain = match[1].toLowerCase();
      if (domain !== 'nimbus.example') {
        badDomains.add(`${file}:@${domain}`);
      }
    }
  }
  record(
    'No file contains any email domain other than nimbus.example',
    badDomains.size === 0,
    badDomains.size ? `found: ${[...badDomains].join(', ')}` : 'only nimbus.example found'
  );

  const failed = results.filter((r) => !r.ok);
  process.stdout.write(
    `\nSummary: ${results.length - failed.length}/${results.length} checks passed.\n`
  );
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`verify-phase4d failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});

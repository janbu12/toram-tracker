// Bangun aset seed ringkas untuk web dari doc/toram-items.json (v0.4, dua bahasa).
// Format tuple dipilih agar ukuran berkas & waktu parse tetap kecil:
// [id, name, nameId, nexusId, type, processMaterial, processPoint, sellPrice, stackSize, [[monster, level, map], ...]]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sourceFile = path.join(root, 'doc', 'toram-items.json');
const outDir = path.join(root, 'apps', 'web', 'src', 'generated');
const outFile = path.join(outDir, 'seed-items.json');

const raw = JSON.parse(fs.readFileSync(sourceFile, 'utf8'));
if (!Array.isArray(raw)) {
  throw new Error('doc/toram-items.json harus berupa array item.');
}

const nullableNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const nullableString = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

const items = [];
for (const entry of raw) {
  if (!entry || typeof entry !== 'object') continue;
  const id = Number(entry.id);
  const name = nullableString(entry.name);
  if (!Number.isInteger(id) || id <= 0 || !name) continue;
  const sources = Array.isArray(entry.sources)
    ? entry.sources
        .filter((s) => s && typeof s === 'object')
        .map((s) => [nullableString(s.monster), nullableNumber(s.level), nullableString(s.map)])
        .filter((s) => s[0] !== null || s[1] !== null || s[2] !== null)
    : [];
  const stack = nullableNumber(entry.stackSize);
  const nexus = nullableNumber(entry.nexusId);
  items.push([
    id,
    name,
    nullableString(entry.nameId),
    nexus !== null && Number.isInteger(nexus) && nexus > 0 ? nexus : null,
    nullableString(entry.type) ?? 'Unknown',
    nullableString(entry.processMaterial),
    nullableNumber(entry.processPoint),
    nullableNumber(entry.sellPrice),
    stack !== null && Number.isInteger(stack) && stack >= 1 ? stack : null,
    sources,
  ]);
}

const payload = {
  version: 2,
  source: 'doc/toram-items.json',
  generatedAt: new Date().toISOString(),
  count: items.length,
  items,
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(payload));
const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(0);
console.log(`Seed web dibuat: ${items.length} item -> ${path.relative(root, outFile)} (${sizeKb} KB)`);

#!/usr/bin/env node
// Task driver. M1 ships the dry-run only; execution mode is intentionally not implemented here.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED_MODELS = new Set(['haiku', 'sonnet']);

export function parseTask(text, file) {
  const get = (k) => (text.match(new RegExp(`^${k}:\\s*(.+)$`, 'm')) || [])[1]?.trim();
  const id = get('ID');
  const model = (get('Model') || '').toLowerCase();
  if (!id) throw new Error(`${file}: missing ID`);
  if (!ALLOWED_MODELS.has(model))
    throw new Error(`${file}: model "${model}" rejected (only haiku|sonnet)`);
  return {
    id,
    milestone: Number(get('Milestone')),
    model,
    title: get('Task'),
    verify: get('Verify'),
  };
}

export function loadTasks(dir = join(root, 'tasks')) {
  const key = (t) => t.id.slice(1).split('.').map(Number);
  return readdirSync(dir)
    .filter((f) => /^T\d+\.\d+\.md$/.test(f))
    .map((f) => parseTask(readFileSync(join(dir, f), 'utf8'), f))
    .sort((a, b) => {
      const [a1, a2] = key(a),
        [b1, b2] = key(b);
      return a1 - b1 || a2 - b2;
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (!args.includes('--dry-run')) {
    console.error('Only --dry-run is implemented in M1.');
    process.exit(2);
  }
  for (const t of loadTasks()) console.log(`${t.id}\tM${t.milestone}\t${t.model}\t${t.title}`);
}

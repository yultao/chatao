/**
 * Seed data equivalence + validation test.
 * Run: npm run test:seed-data -w @chatao/server
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHAIN_FLOW_GRAPH,
  CHECK_FLOW_GRAPH,
  COLLECT_FLOW_GRAPH,
} from '@chatao/protocol';
import { loadSeedData } from '../src/seed/load-seed-data.js';

const data = loadSeedData();
assert.equal(data.users.length, 2);
assert.deepEqual(data.users.map((u) => u.key), ['admin', 'guest']);
assert.equal(data.rooms.length, 10);
assert.equal(data.bots.length, 40);
assert.equal(data.flows.length, 3);

const glass = data.rooms.find((r) => r.key === 'glass')!;
assert.equal(glass.id, 'room_seed_glass');
assert.equal(glass.autoActPolicy, 'decide');
assert.deepEqual(glass.members, [
  'bot_seed_grammar',
  'bot_seed_concise',
  'bot_seed_enrich',
  'bot_seed_rephrase',
  'bot_seed_chinese',
  'bot_seed_english',
  'bot_seed_teacher',
]);
assert.equal(data.bots.find((b) => b.key === 'grammar')!.autoAct, 'always');
assert.equal(data.bots.find((b) => b.key === 'teacher')!.autoAct, 'mention');
assert.equal(data.bots.find((b) => b.key === 'designer')!.id, 'bot_seed_designer');
assert.equal(data.bots.find((b) => b.key === 'baotao')!.autoAct, 'always');
assert.match(data.bots.find((b) => b.key === 'baotao')!.description, /recall bot/);
assert.equal(data.rooms.find((r) => r.key === 'robotao')!.autoActPolicy, 'decide');
// Robotao is the archive room: Baotao recalls (always), Curatao files
// auto-exported segments (mention-only, never chatters).
assert.deepEqual(data.rooms.find((r) => r.key === 'robotao')!.members, [
  'bot_seed_baotao',
  'bot_seed_curatao',
]);
assert.equal(data.bots.find((b) => b.key === 'curatao')!.id, 'bot_seed_curatao');
assert.equal(data.bots.find((b) => b.key === 'curatao')!.autoAct, 'mention');
assert.match(
  data.bots.find((b) => b.key === 'curatao')!.description,
  /archive curation bot/,
);

assert.deepEqual(data.rooms.find((r) => r.key === 'minutes')!.members, [
  'bot_seed_meeting_reader',
  'bot_seed_interpreter',
  'bot_seed_registrar',
  'bot_seed_tracker',
  'bot_seed_inquirer',
  'bot_seed_minutes_translator',
  'bot_seed_watcher',
]);
assert.equal(data.bots.find((b) => b.key === 'watcher')!.id, 'bot_seed_watcher');
assert.equal(data.bots.find((b) => b.key === 'watcher')!.autoAct, 'mention');
assert.match(data.bots.find((b) => b.key === 'watcher')!.description, /screenshot folder/);

// Duty bodies verbatim snapshot (Watcher added 2026-12-20; Curatao added 2026-12-20; [SILENT] line removed from 30 bots 2026-12-20; Watcher→Reader handoff duties 2026-12-21).
const dutyHash = createHash('sha256')
  .update(data.bots.map((b) => `${b.id}\n${b.description}`).join('\n---\n'))
  .digest('hex');
assert.equal(
  dutyHash,
  '9bf672608a9b9ff1ca3f5aaec1d62bc06e7bb862c1652cbcb8e19c898acb3ac4',
);

// Flow graphs verbatim from the protocol constants they replaced.
assert.deepEqual(data.flows.find((f) => f.id === 'flow_seed_chain')!.graph, CHAIN_FLOW_GRAPH);
assert.deepEqual(data.flows.find((f) => f.id === 'flow_seed_collect')!.graph, COLLECT_FLOW_GRAPH);
assert.deepEqual(data.flows.find((f) => f.id === 'flow_seed_check')!.graph, CHECK_FLOW_GRAPH);

// Validation failure: unknown member bot id names file + field.
const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'seed', 'data');
const tmp = mkdtempSync(path.join(tmpdir(), 'chatao-seed-test-'));
cpSync(srcDir, tmp, { recursive: true });
const glassFile = path.join(tmp, 'rooms', 'glass.json');
const glassJson = JSON.parse(readFileSync(glassFile, 'utf8'));
glassJson.members.push('bot_seed_nope');
writeFileSync(glassFile, JSON.stringify(glassJson));
assert.throws(
  () => loadSeedData(tmp),
  /glass\.json.*field "members".*bot_seed_nope/,
);

console.log('seed data ok');

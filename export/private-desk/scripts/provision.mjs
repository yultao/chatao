#!/usr/bin/env node
/**
 * Create the personal desk on a running Chatao server through the HTTP API.
 * The server does not seed these rooms, bots, or flows.
 *
 *   CHATAO_USERNAME=… CHATAO_PASSWORD=… node scripts/provision.mjs
 *
 * Unset CHATAO_USERNAME / CHATAO_PASSWORD use CHATAO_ADMIN_USERNAME /
 * CHATAO_ADMIN_PASSWORD when those are set, otherwise local default
 * admin / 1234. Register happens when that username is new. Tokens are
 * written to desk-state.json (gitignored). If that file already exists,
 * skip unless CHATAO_DESK_REPROVISION=1. Catalog ids such as
 * bot_seed_grammar are rewritten to the ids the API returns.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const deskRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalogDir = path.join(deskRoot, 'catalog');
const statePath = process.env.CHATAO_DESK_STATE?.trim() || path.join(deskRoot, 'desk-state.json');
const base = (process.env.CHATAO_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const username =
  process.env.CHATAO_USERNAME?.trim() ||
  process.env.CHATAO_ADMIN_USERNAME?.trim() ||
  'admin';
const password =
  process.env.CHATAO_PASSWORD || process.env.CHATAO_ADMIN_PASSWORD || '1234';
const displayName = process.env.CHATAO_DISPLAY_NAME?.trim() || username;

if (username.length < 2 || password.length < 4) {
  console.error('Desk login needs username min 2 chars and password min 4 chars.');
  process.exit(1);
}

if (existsSync(statePath) && process.env.CHATAO_DESK_REPROVISION !== '1') {
  console.log(`provision: reuse desk-state.json at ${statePath}; skip provision`);
  process.exit(0);
}

function parseBotFile(file) {
  const raw = readFileSync(file, 'utf8');
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error(`${file}: missing frontmatter`);
  const fields = {};
  let listKey = null;
  for (const line of match[1].split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      fields[listKey].push(unquote(item[1].trim()));
      continue;
    }
    const kv = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (!kv) throw new Error(`${file}: bad frontmatter line ${line}`);
    const key = kv[1];
    const value = kv[2];
    if (value.trim() === '') {
      fields[key] = [];
      listKey = key;
    } else {
      listKey = null;
      fields[key] = /^\d+$/.test(value.trim()) ? Number(value.trim()) : unquote(value.trim());
    }
  }
  return {
    key: fields.key,
    order: fields.order,
    catalogId: fields.id,
    name: fields.name,
    autoAct: fields.autoAct,
    capabilities: fields.capabilities,
    description: match[2].replace(/\n+$/, ''),
  };
}

function unquote(value) {
  if (value.startsWith('"')) return JSON.parse(value);
  return value;
}

function loadCatalog() {
  const bots = readdirSync(path.join(catalogDir, 'bots'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => parseBotFile(path.join(catalogDir, 'bots', f)))
    .sort((a, b) => a.order - b.order);
  const rooms = readdirSync(path.join(catalogDir, 'rooms'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(path.join(catalogDir, 'rooms', f), 'utf8')))
    .sort((a, b) => a.order - b.order);
  const flows = readdirSync(path.join(catalogDir, 'flows'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(path.join(catalogDir, 'flows', f), 'utf8')));
  return { bots, rooms, flows };
}

async function api(pathname, { method = 'GET', token, body } = {}) {
  let res;
  try {
    res = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${method} ${pathname} failed: ${message}`);
  }
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  return { status: res.status, body: json };
}

async function loginOrRegister() {
  console.log(`provision: login as ${username}`);
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { username, password },
  });
  if (login.status === 200) {
    console.log(`provision: login ok as ${username}`);
    return login.body.sessionToken;
  }
  console.log(`provision: register as ${username}`);
  const registered = await api('/api/auth/register', {
    method: 'POST',
    body: { username, password, displayName },
  });
  if (registered.status !== 201) {
    throw new Error(`register failed: ${registered.status} ${JSON.stringify(registered.body)}`);
  }
  console.log(`provision: register ok as ${username}`);
  return registered.body.sessionToken;
}

function rewriteIds(text, idMap) {
  let out = text;
  const ids = Object.keys(idMap).sort((a, b) => b.length - a.length);
  for (const from of ids) {
    out = out.split(from).join(idMap[from]);
  }
  return out;
}

function remapGraph(graph, idMap) {
  const mapId = (id) => idMap[id] ?? id;
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({ ...node, id: mapId(node.id) })),
    edges: graph.edges.map((edge) => ({
      ...edge,
      from: mapId(edge.from),
      to: mapId(edge.to),
    })),
  };
}

const catalog = loadCatalog();
console.log(
  `provision: creating desk (${catalog.bots.length} bots, ${catalog.rooms.length} rooms, ${catalog.flows.length} flows)`,
);
let token;
try {
  token = await loginOrRegister();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`provision failed: ${message}`);
  process.exit(1);
}
const idMap = {};
const bots = {};

try {
for (const spec of catalog.bots) {
  const created = await api('/api/bots', {
    method: 'POST',
    token,
    body: {
      name: spec.name,
      description: spec.description,
      capabilities: spec.capabilities,
      autoAct: spec.autoAct,
    },
  });
  if (created.status !== 201) {
    throw new Error(`create bot ${spec.key} failed: ${created.status} ${JSON.stringify(created.body)}`);
  }
  const botId = created.body.bot.id;
  idMap[spec.catalogId] = botId;
  bots[spec.key] = {
    catalogId: spec.catalogId,
    id: botId,
    name: spec.name,
    token: created.body.token,
    autoAct: spec.autoAct,
  };
}

for (const spec of catalog.bots) {
  const live = bots[spec.key];
  const description = rewriteIds(spec.description, idMap);
  if (description === spec.description) continue;
  const patched = await api(`/api/bots/${live.id}`, {
    method: 'PATCH',
    token,
    body: { name: spec.name, description },
  });
  if (patched.status !== 200) {
    throw new Error(`patch duty ${spec.key} failed: ${patched.status} ${JSON.stringify(patched.body)}`);
  }
}

const flows = {};
for (const spec of catalog.flows) {
  const created = await api('/api/flows', {
    method: 'POST',
    token,
    body: { name: spec.name, graph: remapGraph(spec.graph, idMap) },
  });
  if (created.status !== 201) {
    throw new Error(`create flow ${spec.name} failed: ${created.status} ${JSON.stringify(created.body)}`);
  }
  flows[spec.name] = { catalogId: spec.id, id: created.body.flow.id };
  idMap[spec.id] = created.body.flow.id;
}

const rooms = {};
for (const spec of catalog.rooms) {
  const created = await api('/api/rooms', {
    method: 'POST',
    token,
    body: {
      name: spec.name,
      visibility: spec.visibility,
      autoActPolicy: spec.flowId ? 'mention' : spec.autoActPolicy,
      ...(typeof spec.autoExport === 'boolean' ? { autoExport: spec.autoExport } : {}),
    },
  });
  if (created.status !== 201) {
    throw new Error(`create room ${spec.key} failed: ${created.status} ${JSON.stringify(created.body)}`);
  }
  const roomId = created.body.room.id;
  rooms[spec.key] = { catalogId: spec.id, id: roomId, name: spec.name };
  for (const memberCatalogId of spec.members) {
    const botId = idMap[memberCatalogId];
    if (!botId) throw new Error(`room ${spec.key} member ${memberCatalogId} was not created`);
    const invited = await api(`/api/rooms/${roomId}/bots`, {
      method: 'POST',
      token,
      body: { botId },
    });
    if (invited.status !== 200 && invited.status !== 201) {
      throw new Error(
        `invite ${memberCatalogId} to ${spec.key} failed: ${invited.status} ${JSON.stringify(invited.body)}`,
      );
    }
  }
  if (spec.flowId) {
    const flowId = idMap[spec.flowId];
    const patched = await api(`/api/rooms/${roomId}`, {
      method: 'PATCH',
      token,
      body: { flowId, autoActPolicy: 'mention' },
    });
    if (patched.status !== 200) {
      throw new Error(`assign flow on ${spec.key} failed: ${patched.status} ${JSON.stringify(patched.body)}`);
    }
  } else if (spec.autoActPolicy && spec.autoActPolicy !== created.body.room.autoActPolicy) {
    const patched = await api(`/api/rooms/${roomId}`, {
      method: 'PATCH',
      token,
      body: { autoActPolicy: spec.autoActPolicy },
    });
    if (patched.status !== 200) {
      throw new Error(`set policy on ${spec.key} failed: ${patched.status} ${JSON.stringify(patched.body)}`);
    }
  }
}

mkdirSync(path.dirname(statePath), { recursive: true });
writeFileSync(
  statePath,
  JSON.stringify(
    {
      url: base,
      username,
      bots,
      rooms,
      flows,
      readerId: bots.meetingReader?.id ?? null,
    },
    null,
    2,
  ) + '\n',
);
console.log(`provisioned ${catalog.bots.length} bots, ${catalog.rooms.length} rooms, ${catalog.flows.length} flows`);
console.log(`wrote ${statePath}`);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`provision failed: ${message}`);
  process.exit(1);
}

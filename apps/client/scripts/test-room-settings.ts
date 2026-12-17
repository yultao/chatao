/**
 * Room details collaboration: one mode at a time.
 * Run: npm run test:room-settings -w @chatao/client
 */
import assert from 'node:assert/strict';
import { MANUAL_MODE_HINT, SMART_MODE_HINT } from '../src/chat/autoActCopy.ts';
import {
  MANUAL_MODE_LABEL,
  SMART_CHOICE_OPTIONS,
  SMART_MODE_LABEL,
  collaborationFromRoom,
  collaborationPatch,
  roomIconStrategy,
  selectManualFlow,
  selectManualMode,
  selectSmartChoice,
  selectSmartMode,
  showManualFlows,
  showSmartChoices,
} from '../src/chat/roomCollaboration.ts';

assert.equal(SMART_MODE_LABEL, 'Smart mode');
assert.equal(MANUAL_MODE_LABEL, 'Manual mode');
assert.deepEqual(
  SMART_CHOICE_OPTIONS.map((opt) => opt.label),
  ['always', 'mentions', 'bots'],
);
assert.deepEqual(
  SMART_CHOICE_OPTIONS.map((opt) => opt.policy),
  ['always', 'mention', 'decide'],
);
assert.equal(SMART_MODE_HINT, 'Model mentions stand.');
assert.doesNotMatch(SMART_MODE_HINT, /clear/i);
assert.doesNotMatch(MANUAL_MODE_HINT, /clear/i);
assert.doesNotMatch(`${SMART_MODE_LABEL} ${MANUAL_MODE_LABEL}`, /clear/i);

const chain = collaborationFromRoom({
  flowId: 'flow_seed_chain',
  autoActPolicy: 'mention',
});
assert.equal(chain.mode, 'manual');
assert.equal(chain.flowId, 'flow_seed_chain');
assert.equal(chain.hasSmartChoice, false);
assert.equal(showManualFlows(chain.mode), true);
assert.equal(showSmartChoices(chain.mode), false);

const collect = collaborationFromRoom({
  flowId: 'flow_seed_collect',
  autoActPolicy: 'mention',
});
assert.equal(collect.mode, 'manual');
assert.equal(collect.flowId, 'flow_seed_collect');
assert.deepEqual(
  collaborationPatch({ flowId: 'flow_seed_collect', autoActPolicy: 'mention' }, collect),
  { ok: true, patch: {} },
);

const english = collaborationFromRoom({ flowId: null, autoActPolicy: 'decide' });
assert.equal(english.mode, 'smart');
assert.equal(english.smartChoice, 'bots');
assert.equal(english.hasSmartChoice, true);
assert.equal(showSmartChoices(english.mode), true);
assert.equal(showManualFlows(english.mode), false);

const mentions = collaborationFromRoom({ autoActPolicy: 'mention' });
assert.equal(mentions.smartChoice, 'mentions');
const always = collaborationFromRoom({ autoActPolicy: 'always' });
assert.equal(always.smartChoice, 'always');
const bots = collaborationFromRoom({ autoActPolicy: 'decide' });
assert.equal(bots.smartChoice, 'bots');
const missing = collaborationFromRoom({});
assert.equal(missing.smartChoice, 'bots');
assert.deepEqual(roomIconStrategy({ flowId: 'flow_seed_chain', autoActPolicy: 'mention' }), {
  kind: 'flow',
  flowId: 'flow_seed_chain',
});
assert.deepEqual(roomIconStrategy({ flowId: 'flow_seed_chain', autoActPolicy: 'always' }), {
  kind: 'flow',
  flowId: 'flow_seed_chain',
});
assert.deepEqual(roomIconStrategy({ flowId: null, autoActPolicy: 'always' }), {
  kind: 'smart',
  choice: 'always',
});
assert.deepEqual(roomIconStrategy({ autoActPolicy: 'mention' }), {
  kind: 'smart',
  choice: 'mentions',
});
assert.deepEqual(roomIconStrategy({ autoActPolicy: 'decide' }), {
  kind: 'smart',
  choice: 'bots',
});
assert.deepEqual(roomIconStrategy({}), { kind: 'smart', choice: 'bots' });

let remembered = selectManualMode(english);
assert.equal(remembered.mode, 'manual');
assert.equal(remembered.flowId, '');
assert.equal(showSmartChoices(remembered.mode), false);
assert.equal(collaborationPatch({ flowId: null, autoActPolicy: 'decide' }, remembered).ok, false);
remembered = selectSmartMode(remembered);
assert.equal(remembered.mode, 'smart');
assert.equal(remembered.smartChoice, 'bots');
assert.equal(remembered.flowId, '');

let fromFlow = selectSmartMode(chain);
assert.equal(fromFlow.mode, 'smart');
assert.equal(fromFlow.smartChoice, 'bots');
assert.equal(fromFlow.flowId, '');
assert.equal(showManualFlows(fromFlow.mode), false);
assert.deepEqual(
  collaborationPatch({ flowId: 'flow_seed_chain', autoActPolicy: 'mention' }, fromFlow),
  { ok: true, patch: { flowId: null, autoActPolicy: 'decide' } },
);
fromFlow = selectSmartChoice(fromFlow, 'mentions');
assert.deepEqual(
  collaborationPatch({ flowId: 'flow_seed_chain', autoActPolicy: 'mention' }, fromFlow),
  { ok: true, patch: { flowId: null } },
);
fromFlow = selectSmartChoice(fromFlow, 'bots');
assert.deepEqual(
  collaborationPatch({ flowId: 'flow_seed_chain', autoActPolicy: 'mention' }, fromFlow),
  { ok: true, patch: { flowId: null, autoActPolicy: 'decide' } },
);
fromFlow = selectSmartChoice(fromFlow, 'always');
assert.equal(fromFlow.mode, 'smart');
assert.equal(fromFlow.flowId, '');
assert.deepEqual(
  collaborationPatch({ flowId: 'flow_seed_chain', autoActPolicy: 'mention' }, fromFlow),
  { ok: true, patch: { flowId: null, autoActPolicy: 'always' } },
);
fromFlow = selectManualMode(fromFlow);
assert.equal(fromFlow.smartChoice, 'always');
fromFlow = selectSmartMode(fromFlow);
assert.equal(fromFlow.smartChoice, 'always');
assert.equal(fromFlow.flowId, '');

const picked = selectManualFlow(selectManualMode(english), 'flow_seed_chain');
assert.equal(picked.mode, 'manual');
assert.equal(picked.flowId, 'flow_seed_chain');
assert.equal(showSmartChoices(picked.mode), false);
assert.deepEqual(
  collaborationPatch({ flowId: null, autoActPolicy: 'decide' }, picked),
  { ok: true, patch: { flowId: 'flow_seed_chain', autoActPolicy: 'mention' } },
);
assert.deepEqual(
  collaborationPatch({ flowId: 'flow_seed_chain', autoActPolicy: 'mention' }, picked),
  { ok: true, patch: {} },
);

const incomplete = collaborationPatch(
  { flowId: 'flow_seed_chain', autoActPolicy: 'mention' },
  selectManualMode(selectSmartMode(chain)),
);
assert.deepEqual(incomplete, { ok: false, message: 'A flow id is required' });

console.log('room settings ok');

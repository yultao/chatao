import type { RoomAutoActPolicy } from '@chatao/protocol';

/**
 * Room collaboration is one mode at a time.
 * Smart mode stores no flow. Manual mode is a flow and mention only.
 * There is no separate control that clears a flow: choosing Smart mode does.
 */

export type CollaborationMode = 'smart' | 'manual';

/** Smart sub-options. Labels are the choice ids. */
export type SmartChoice = 'always' | 'mentions' | 'bots';

export const SMART_MODE_LABEL = 'Smart mode';
export const MANUAL_MODE_LABEL = 'Manual mode';

export const SMART_CHOICE_OPTIONS: readonly {
  choice: SmartChoice;
  label: SmartChoice;
  policy: RoomAutoActPolicy;
}[] = [
  { choice: 'always', label: 'always', policy: 'always' },
  { choice: 'mentions', label: 'mentions', policy: 'mention' },
  { choice: 'bots', label: 'bots', policy: 'decide' },
];

export type CollaborationDraft = {
  mode: CollaborationMode;
  /** Smart sub-option to restore, or the default used when none was stored. */
  smartChoice: SmartChoice;
  /** True once this draft has a smart sub-option worth restoring. */
  hasSmartChoice: boolean;
  /** Selected flow in Manual mode. Empty until one is chosen. */
  flowId: string;
};

export type CollaborationRoom = {
  flowId?: string | null;
  autoActPolicy?: RoomAutoActPolicy;
};

export type CollaborationPatch = {
  autoActPolicy?: RoomAutoActPolicy;
  flowId?: string | null;
};

export function smartChoicePolicy(choice: SmartChoice): RoomAutoActPolicy {
  return SMART_CHOICE_OPTIONS.find((opt) => opt.choice === choice)?.policy ?? 'decide';
}

export function policyToSmartChoice(policy: RoomAutoActPolicy | undefined): SmartChoice {
  if (policy === 'always') return 'always';
  if (policy === 'mention') return 'mentions';
  return 'bots';
}

/**
 * One strategy per room. A flow is manual mode and wins over the stored
 * policy. No flow is the smart choice: always, mentions, or bots.
 */
export type RoomIconStrategy =
  | { kind: 'flow'; flowId: string }
  | { kind: 'smart'; choice: SmartChoice };

export function roomIconStrategy(room: CollaborationRoom): RoomIconStrategy {
  const flowId = storedFlowId(room.flowId);
  if (flowId) return { kind: 'flow', flowId };
  return { kind: 'smart', choice: policyToSmartChoice(room.autoActPolicy) };
}

function storedFlowId(flowId: string | null | undefined): string {
  return typeof flowId === 'string' ? flowId.trim() : '';
}

/** A room with a flow opens on Manual mode. Otherwise Smart mode, with its policy. */
export function collaborationFromRoom(room: CollaborationRoom): CollaborationDraft {
  const flowId = storedFlowId(room.flowId);
  if (flowId) {
    return {
      mode: 'manual',
      smartChoice: 'bots',
      hasSmartChoice: false,
      flowId,
    };
  }
  return {
    mode: 'smart',
    smartChoice: policyToSmartChoice(room.autoActPolicy),
    hasSmartChoice: true,
    flowId: '',
  };
}

/** Smart mode clears the flow. Restore the previous sub-option, or bots. */
export function selectSmartMode(draft: CollaborationDraft): CollaborationDraft {
  if (draft.hasSmartChoice) {
    return { ...draft, mode: 'smart', flowId: '' };
  }
  return {
    ...draft,
    mode: 'smart',
    smartChoice: 'bots',
    hasSmartChoice: true,
    flowId: '',
  };
}

export function selectSmartChoice(
  draft: CollaborationDraft,
  choice: SmartChoice,
): CollaborationDraft {
  return {
    ...draft,
    mode: 'smart',
    smartChoice: choice,
    hasSmartChoice: true,
    flowId: '',
  };
}

/** Manual mode shows flows only. A flow is not chosen until one is selected. */
export function selectManualMode(draft: CollaborationDraft): CollaborationDraft {
  return { ...draft, mode: 'manual' };
}

/** Choosing a flow is Manual mode and forces mention on save. */
export function selectManualFlow(draft: CollaborationDraft, flowId: string): CollaborationDraft {
  return { ...draft, mode: 'manual', flowId: flowId.trim() };
}

/** Smart sub-options are hidden while Manual mode is active. */
export function showSmartChoices(mode: CollaborationMode): boolean {
  return mode === 'smart';
}

/** The flow list is the only Manual mode sub-option. */
export function showManualFlows(mode: CollaborationMode): boolean {
  return mode === 'manual';
}

export function collaborationPatch(
  room: CollaborationRoom,
  draft: CollaborationDraft,
): { ok: true; patch: CollaborationPatch } | { ok: false; message: string } {
  const roomFlow = storedFlowId(room.flowId);
  const roomPolicy = room.autoActPolicy ?? 'decide';

  if (draft.mode === 'manual') {
    const flowId = draft.flowId.trim();
    if (!flowId) return { ok: false, message: 'A flow id is required' };
    const patch: CollaborationPatch = {};
    if (flowId !== roomFlow) patch.flowId = flowId;
    if (roomPolicy !== 'mention') patch.autoActPolicy = 'mention';
    return { ok: true, patch };
  }

  const policy = smartChoicePolicy(draft.hasSmartChoice ? draft.smartChoice : 'bots');
  const patch: CollaborationPatch = {};
  if (roomFlow) patch.flowId = null;
  if (roomPolicy !== policy) patch.autoActPolicy = policy;
  return { ok: true, patch };
}

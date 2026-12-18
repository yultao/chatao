/**
 * Local-dev seed defaults.
 *
 * Deterministic bot tokens are intentionally fixed so README / copy-paste
 * env blocks work without UI provisioning. **Never use these in production** —
 * set `CHATAO_SEED=0` on hosted deployments and mint real tokens via the API/UI.
 *
 * Catalog: admin + guest + Glass + Devs + Minutes + Specs + Design + Pulls +
 * Chain + Collect + Check + Robotao rooms + bots invited into those rooms.
 * Role, duty (`description`), capabilities, and reply policy (`autoAct`) are
 * seeded from `bot-profiles.ts` (the text the emit scripts used to publish
 * on `bot.register`). The bot process does not write those fields. Glass /
 * Chain / Collect / Check / Robotao run openai-stream; Devs + Minutes +
 * Specs + Design + Pulls run claude-code. Specs keeps room id `room_seed_review`.
 * Model, timeout, tools, workdir, API key, and CLI
 * path stay on the process.
 *
 * Boot retires prior seed room/bot ids and leftover non-seed users (see
 * `RETIRED_LEGACY_USERNAMES`). A full wipe of `apps/server/data/chatao.sqlite`
 * (or a fresh `CHATAO_DB`) remains the nuclear reset path.
 */

import {
  CHAIN_FLOW_GRAPH,
  CHAIN_FLOW_ID,
  COLLECT_FLOW_GRAPH,
  COLLECT_FLOW_ID,
  CHECK_FLOW_GRAPH,
  CHECK_FLOW_ID,
} from '@chatao/protocol';
import type { UserRole } from '../repos/users.js';
import { SEED_BOT_PROFILES, type SeedBotProfile } from './bot-profiles.js';

/** Shared local-dev password for seeded humans (admin + guest). */
export const LOCAL_DEV_PASSWORD = '1234';

export const SEED_USERS = {
  admin: {
    id: 'user_seed_admin',
    username: 'admin',
    displayName: 'Admin',
    password: LOCAL_DEV_PASSWORD,
    role: 'admin' as UserRole,
  },
  guest: {
    id: 'user_seed_guest',
    username: 'guest',
    displayName: 'Guest',
    password: LOCAL_DEV_PASSWORD,
    role: 'user' as UserRole,
  },
} as const;

/** Stable public rooms — everyone can join; private rooms are typed for ACL. */
export const SEED_PUBLIC_ROOMS = {
  /** OpenAI language helpers. Room `decide`; Glass bots `always` except English and Teacher (`mention`). */
  english: {
    id: 'room_seed_english',
    name: 'Glass',
    visibility: 'public' as const,
    autoActPolicy: 'decide' as const,
  },
  /** Five seats. Room `mention`, no flow. */
  devTeam: {
    id: 'room_seed_dev_team',
    name: 'Devs',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
  },
  /**
   * Minutes. Room id stays `room_seed_doc_analysis` so an existing Docs or
   * Meetings row is renamed in place. Sidebar shows the title-case name.
   * Room `mention`, no flow.
   */
  meetings: {
    id: 'room_seed_doc_analysis',
    name: 'Minutes',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
  },
  /**
   * Product writeups from other humans. Display name Specs. Room id stays
   * `room_seed_review`. Room `mention`, no flow.
   */
  review: {
    id: 'room_seed_review',
    name: 'Specs',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
  },
  /** Technical design documents. Room `mention`, no flow. */
  design: {
    id: 'room_seed_design',
    name: 'Design',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
  },
  /** Pull-request review. Room `mention`, no flow. */
  pulls: {
    id: 'room_seed_pulls',
    name: 'Pulls',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
  },
  /**
   * Brief → Outline → Compose → Polish. Room `mention` forces mention-only.
   * The room only stores the Chain flow id. Polish is last and clears peer
   * mentions so the human sees that summary.
   */
  chain: {
    id: 'room_seed_chain',
    name: 'Chain',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
    flowId: CHAIN_FLOW_ID,
  },
  /**
   * Human → Dispatcher → Survey / Researcher → Joiner(system) → Reviewer → human.
   * The room only stores the Collect flow id. The Joiner bundles both
   * worker replies into a system message mentioning Reviewer.
   * Room `mention` forces mention-only.
   */
  collect: {
    id: 'room_seed_collect',
    name: 'Collect',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
    flowId: COLLECT_FLOW_ID,
  },
  /**
   * Human → Worker → Checker → Decisioner, which branches pass/revise/else
   * on Checker's PASS/FAIL verdict json (quality gate, max 3 revise rounds). The room only stores the
   * Check flow id. Room `mention` forces mention-only.
   */
  check: {
    id: 'room_seed_check',
    name: 'Check',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
    flowId: CHECK_FLOW_ID,
  },
  /** Robotao only. No flow. Room `mention` forces mention-only. */
  robotao: {
    id: 'room_seed_robotao',
    name: 'Robotao',
    visibility: 'public' as const,
    autoActPolicy: 'mention' as const,
  },
} as const;

/**
 * Seeded Chain flow: the Brief → Outline → Compose → Polish graph.
 * Polish is last and clears peer mentions.
 */
export const SEED_CHAIN_FLOW = {
  id: CHAIN_FLOW_ID,
  name: 'Chain',
  graph: CHAIN_FLOW_GRAPH,
} as const;

/**
 * Seeded Collect flow, assigned to the Collect room: Dispatcher fans
 * out to Survey and Researcher; the system Joiner bundles their replies
 * for Reviewer, who reports to the human.
 */
export const SEED_COLLECT_FLOW = {
  id: COLLECT_FLOW_ID,
  name: 'Collect',
  graph: COLLECT_FLOW_GRAPH,
} as const;

/**
 * Seeded Check flow, assigned to the Check room: Worker drafts, Checker
 * gives a PASS/FAIL verdict, and the Decisioner branches on it — pass/else to the
 * human, revise back to Worker, at most 3 revise rounds per human message.
 */
export const SEED_CHECK_FLOW = {
  id: CHECK_FLOW_ID,
  name: 'Check',
  graph: CHECK_FLOW_GRAPH,
} as const;

export type SeedRoomKey = keyof typeof SEED_PUBLIC_ROOMS;

/**
 * Local connect identity plus the server-owned profile
 * (name, role, duty, capabilities, reply policy).
 */
export type SeedBotStub = SeedBotProfile & {
  id: string;
  tokenId: string;
  /** Local-only. Do not use in production. */
  token: string;
  /** Which seeded public room(s) invite this bot as a member. */
  rooms: readonly SeedRoomKey[];
};

/**
 * Non-seed usernames removed on boot (owned rooms/bots + memberships).
 * Keeps `admin` / `guest`, seeded public rooms, and bot token stubs intact.
 */
export const RETIRED_LEGACY_USERNAMES = ['yultao'] as const;

/**
 * Prior seed rooms/bots. Removed on boot so upgrades do not leave duplicates.
 * Fresh DBs never see these. Prefer wiping `chatao.sqlite` for a full reset.
 * Note: `room_seed_glass` was an older room id; today's Glass room keeps
 * `room_seed_english`. `room_seed_hub` (Hub) was retired 2026-12-14 with its
 * four bots; boot deletes the room (and its messages) and the bot stubs.
 * `bot_seed_designer`, `bot_seed_developer`, and `bot_seed_tester` were the
 * Devs roster before the five seats. Boot deletes those stubs and their
 * memberships. `room_seed_agentao` was the Robotao room and `bot_seed_agentao`
 * was its bot before those ids moved to `room_seed_robotao` and
 * `bot_seed_baotao` (Baotao). Boot deletes the old room (messages included)
 * and the old bot so a database does not keep both ids. A saved duty on a
 * bot id that is still seeded is not overwritten. `bot_seed_han` keeps its
 * id; the seed display name is Chinese and the seed duty is given English,
 * write the Chinese. Re-seed does not overwrite a saved sqlite profile
 * (name, duty, capabilities, reply policy) on that id. Wipe
 * `apps/server/data/chatao.sqlite` to load the new seed text. The same
 * fill-if-blank rule applies to `bot_seed_eng` (display name English).
 * `bot_seed_han` stays in Glass only. His Glass duty, reply policy, and
 * Glass membership stay. He is one openai-stream process. Minutes
 * membership for that id is removed on seed. Chinese wording in Minutes
 * belongs to `bot_seed_minutes_translator` (Translator), a Claude Code bot.
 * `bot_seed_reader` and `bot_seed_questioner` were the Docs roster. Boot
 * deletes those ids and their room memberships, including a membership
 * left behind after the bot row is already gone. Minutes keeps
 * `room_seed_doc_analysis` and renames the display to Minutes. Specs
 * keeps `room_seed_review` and renames the display to Specs. The
 * Minutes, Specs, and Design bot ids are new and stay distinct. Design
 * is `room_seed_design` with `bot_seed_design_reader`,
 * `bot_seed_design_questioner`, and `bot_seed_design_commenter`. Pulls
 * is `room_seed_pulls` with `bot_seed_pulls_reader`,
 * `bot_seed_pulls_questioner`, and `bot_seed_pulls_commenter`. Those
 * ids are not shared with Design, Specs, or Minutes. A saved
 * sqlite profile on an id that is still seeded is not overwritten, except
 * Minutes Reader (`bot_seed_meeting_reader`): a saved duty that does not
 * mention a folder is replaced with the seeded duty. A duty that already
 * mentions a folder stays, including a hand edit, unless it still
 * mentions `bot_seed_han` and does not mention
 * `bot_seed_minutes_translator`. That duty is replaced so Reader names
 * Translator. A hand-edited Reader duty that already names
 * `bot_seed_minutes_translator` stays. Other bots' saved duties stay,
 * including Specs, Design, and Pulls (fill-if-blank).
 * Chinese's Glass duty is not overwritten.
 */
export const RETIRED_SEED_ROOM_IDS = [
  'room_seed_inbox',
  'room_seed_dev',
  'room_seed_public_lobby',
  'room_seed_signal',
  'room_seed_forge',
  'room_seed_redink',
  'room_seed_glass',
  'room_seed_hub',
  'room_seed_agentao',
] as const;

export const RETIRED_SEED_BOT_IDS = [
  'bot_seed_inbox_intake',
  'bot_seed_inbox_translator',
  'bot_seed_inbox_reply',
  'bot_seed_inbox_risk',
  'bot_seed_dev_architect',
  'bot_seed_dev_implementer',
  'bot_seed_dev_reviewer',
  'bot_seed_dev_tester',
  'bot_seed_taobot_echo',
  'bot_seed_taobot_claude_1',
  'bot_seed_taobot_cursor_1',
  'bot_seed_scout',
  'bot_seed_polyglot',
  'bot_seed_quill',
  'bot_seed_sentinel',
  'bot_seed_compass',
  'bot_seed_anvil',
  'bot_seed_lens',
  'bot_seed_probe',
  'bot_seed_atlas',
  'bot_seed_needle',
  'bot_seed_interrogator',
  'bot_seed_verifier',
  'bot_seed_alias',
  'bot_seed_starch',
  'bot_seed_soft',
  'bot_seed_prism',
  'bot_seed_analyst',
  'bot_seed_lead',
  'bot_seed_hub_scout',
  'bot_seed_crafter',
  'bot_seed_critic',
  'bot_seed_designer',
  'bot_seed_developer',
  'bot_seed_tester',
  'bot_seed_agentao',
  'bot_seed_reader',
  'bot_seed_questioner',
] as const;

/**
 * Seeded bots invited into public rooms.
 * Profile (name, role, duty, capabilities, reply policy) is written by seed.
 */
export const SEED_BOTS = {
  // —— Glass (`room_seed_english`) — openai-stream ——
  proof: {
    ...SEED_BOT_PROFILES.proof,
    id: 'bot_seed_proof',
    tokenId: 'tok_seed_proof',
    token: 'chtb_local_dev_proof_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  clip: {
    ...SEED_BOT_PROFILES.clip,
    id: 'bot_seed_clip',
    tokenId: 'tok_seed_clip',
    token: 'chtb_local_dev_clip_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  bloom: {
    ...SEED_BOT_PROFILES.bloom,
    id: 'bot_seed_bloom',
    tokenId: 'tok_seed_bloom',
    token: 'chtb_local_dev_bloom_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  rephrase: {
    ...SEED_BOT_PROFILES.rephrase,
    id: 'bot_seed_rephrase',
    tokenId: 'tok_seed_rephrase',
    token: 'chtb_local_dev_rephrase_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  // Id stays bot_seed_han. Display name is Chinese. A saved sqlite profile is not overwritten.
  // Glass only. One openai-stream process. Not a Minutes member.
  han: {
    ...SEED_BOT_PROFILES.han,
    id: 'bot_seed_han',
    tokenId: 'tok_seed_han',
    token: 'chtb_local_dev_han_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  eng: {
    ...SEED_BOT_PROFILES.eng,
    id: 'bot_seed_eng',
    tokenId: 'tok_seed_eng',
    token: 'chtb_local_dev_eng_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  teacher: {
    ...SEED_BOT_PROFILES.teacher,
    id: 'bot_seed_teacher',
    tokenId: 'tok_seed_teacher',
    token: 'chtb_local_dev_teacher_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  // —— Devs (`room_seed_dev_team`) — claude-code, mention, no flow ——
  product: {
    ...SEED_BOT_PROFILES.product,
    id: 'bot_seed_product',
    tokenId: 'tok_seed_product',
    token: 'chtb_local_dev_product_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  interface: {
    ...SEED_BOT_PROFILES.interface,
    id: 'bot_seed_interface',
    tokenId: 'tok_seed_interface',
    token: 'chtb_local_dev_interface_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  architect: {
    ...SEED_BOT_PROFILES.architect,
    id: 'bot_seed_architect',
    tokenId: 'tok_seed_architect',
    token: 'chtb_local_dev_architect_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  engineer: {
    ...SEED_BOT_PROFILES.engineer,
    id: 'bot_seed_engineer',
    tokenId: 'tok_seed_engineer',
    token: 'chtb_local_dev_engineer_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  quality: {
    ...SEED_BOT_PROFILES.quality,
    id: 'bot_seed_quality',
    tokenId: 'tok_seed_quality',
    token: 'chtb_local_dev_quality_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  // —— Minutes (`room_seed_doc_analysis`) — claude-code, mention, no flow ——
  // A saved sqlite profile on these ids is not overwritten (fill-if-blank),
  // except Reader: a duty that does not mention a folder is replaced, and a
  // duty that still mentions bot_seed_han and does not mention
  // bot_seed_minutes_translator is replaced. A duty that already names the
  // new id stays. Chinese (`bot_seed_han`) is not a member.
  meetingReader: {
    ...SEED_BOT_PROFILES.meetingReader,
    id: 'bot_seed_meeting_reader',
    tokenId: 'tok_seed_meeting_reader',
    token: 'chtb_local_dev_meeting_reader_do_not_use_in_prod',
    rooms: ['meetings'] as const,
  },
  interpreter: {
    ...SEED_BOT_PROFILES.interpreter,
    id: 'bot_seed_interpreter',
    tokenId: 'tok_seed_interpreter',
    token: 'chtb_local_dev_interpreter_do_not_use_in_prod',
    rooms: ['meetings'] as const,
  },
  registrar: {
    ...SEED_BOT_PROFILES.registrar,
    id: 'bot_seed_registrar',
    tokenId: 'tok_seed_registrar',
    token: 'chtb_local_dev_registrar_do_not_use_in_prod',
    rooms: ['meetings'] as const,
  },
  tracker: {
    ...SEED_BOT_PROFILES.tracker,
    id: 'bot_seed_tracker',
    tokenId: 'tok_seed_tracker',
    token: 'chtb_local_dev_tracker_do_not_use_in_prod',
    rooms: ['meetings'] as const,
  },
  inquirer: {
    ...SEED_BOT_PROFILES.inquirer,
    id: 'bot_seed_inquirer',
    tokenId: 'tok_seed_inquirer',
    token: 'chtb_local_dev_inquirer_do_not_use_in_prod',
    rooms: ['meetings'] as const,
  },
  minutesTranslator: {
    ...SEED_BOT_PROFILES.minutesTranslator,
    id: 'bot_seed_minutes_translator',
    tokenId: 'tok_seed_minutes_translator',
    token: 'chtb_local_dev_minutes_translator_do_not_use_in_prod',
    rooms: ['meetings'] as const,
  },
  // —— Specs (`room_seed_review`) — claude-code, mention, no flow ——
  // Display name Specs. Room id stays. Distinct Reader id from Minutes and
  // Design. A saved sqlite profile is not overwritten.
  reviewReader: {
    ...SEED_BOT_PROFILES.reviewReader,
    id: 'bot_seed_review_reader',
    tokenId: 'tok_seed_review_reader',
    token: 'chtb_local_dev_review_reader_do_not_use_in_prod',
    rooms: ['review'] as const,
  },
  gaps: {
    ...SEED_BOT_PROFILES.gaps,
    id: 'bot_seed_gaps',
    tokenId: 'tok_seed_gaps',
    token: 'chtb_local_dev_gaps_do_not_use_in_prod',
    rooms: ['review'] as const,
  },
  conflict: {
    ...SEED_BOT_PROFILES.conflict,
    id: 'bot_seed_conflict',
    tokenId: 'tok_seed_conflict',
    token: 'chtb_local_dev_conflict_do_not_use_in_prod',
    rooms: ['review'] as const,
  },
  // —— Design (`room_seed_design`) — claude-code, mention, no flow ——
  // Distinct ids from Specs and Minutes. A saved sqlite profile is not overwritten.
  designReader: {
    ...SEED_BOT_PROFILES.designReader,
    id: 'bot_seed_design_reader',
    tokenId: 'tok_seed_design_reader',
    token: 'chtb_local_dev_design_reader_do_not_use_in_prod',
    rooms: ['design'] as const,
  },
  designQuestioner: {
    ...SEED_BOT_PROFILES.designQuestioner,
    id: 'bot_seed_design_questioner',
    tokenId: 'tok_seed_design_questioner',
    token: 'chtb_local_dev_design_questioner_do_not_use_in_prod',
    rooms: ['design'] as const,
  },
  designCommenter: {
    ...SEED_BOT_PROFILES.designCommenter,
    id: 'bot_seed_design_commenter',
    tokenId: 'tok_seed_design_commenter',
    token: 'chtb_local_dev_design_commenter_do_not_use_in_prod',
    rooms: ['design'] as const,
  },
  // —— Pulls (`room_seed_pulls`) — claude-code, mention, no flow ——
  // Distinct ids from Design, Specs, and Minutes. A saved sqlite profile is not overwritten.
  pullsReader: {
    ...SEED_BOT_PROFILES.pullsReader,
    id: 'bot_seed_pulls_reader',
    tokenId: 'tok_seed_pulls_reader',
    token: 'chtb_local_dev_pulls_reader_do_not_use_in_prod',
    rooms: ['pulls'] as const,
  },
  pullsQuestioner: {
    ...SEED_BOT_PROFILES.pullsQuestioner,
    id: 'bot_seed_pulls_questioner',
    tokenId: 'tok_seed_pulls_questioner',
    token: 'chtb_local_dev_pulls_questioner_do_not_use_in_prod',
    rooms: ['pulls'] as const,
  },
  pullsCommenter: {
    ...SEED_BOT_PROFILES.pullsCommenter,
    id: 'bot_seed_pulls_commenter',
    tokenId: 'tok_seed_pulls_commenter',
    token: 'chtb_local_dev_pulls_commenter_do_not_use_in_prod',
    rooms: ['pulls'] as const,
  },
  // —— Chain (`room_seed_chain`) — openai-stream ——
  brief: {
    ...SEED_BOT_PROFILES.brief,
    id: 'bot_seed_brief',
    tokenId: 'tok_seed_brief',
    token: 'chtb_local_dev_brief_do_not_use_in_prod',
    rooms: ['chain'] as const,
  },
  outline: {
    ...SEED_BOT_PROFILES.outline,
    id: 'bot_seed_outline',
    tokenId: 'tok_seed_outline',
    token: 'chtb_local_dev_outline_do_not_use_in_prod',
    rooms: ['chain'] as const,
  },
  compose: {
    ...SEED_BOT_PROFILES.compose,
    id: 'bot_seed_compose',
    tokenId: 'tok_seed_compose',
    token: 'chtb_local_dev_compose_do_not_use_in_prod',
    rooms: ['chain'] as const,
  },
  polish: {
    ...SEED_BOT_PROFILES.polish,
    id: 'bot_seed_polish',
    tokenId: 'tok_seed_polish',
    token: 'chtb_local_dev_polish_do_not_use_in_prod',
    rooms: ['chain'] as const,
  },
  // —— Collect (`room_seed_collect`) — openai-stream — Dispatcher / Survey /
  // Researcher / Reviewer. dispatch/review ids are historical.
  dispatch: {
    ...SEED_BOT_PROFILES.dispatch,
    id: 'bot_seed_dispatch',
    tokenId: 'tok_seed_dispatch',
    token: 'chtb_local_dev_dispatch_do_not_use_in_prod',
    rooms: ['collect'] as const,
  },
  survey: {
    ...SEED_BOT_PROFILES.survey,
    id: 'bot_seed_survey',
    tokenId: 'tok_seed_survey',
    token: 'chtb_local_dev_survey_do_not_use_in_prod',
    rooms: ['collect'] as const,
  },
  researcher: {
    ...SEED_BOT_PROFILES.researcher,
    id: 'bot_seed_researcher',
    tokenId: 'tok_seed_researcher',
    token: 'chtb_local_dev_researcher_do_not_use_in_prod',
    rooms: ['collect'] as const,
  },
  review: {
    ...SEED_BOT_PROFILES.review,
    id: 'bot_seed_review',
    tokenId: 'tok_seed_review',
    token: 'chtb_local_dev_review_do_not_use_in_prod',
    rooms: ['collect'] as const,
  },
  // —— Check (`room_seed_check`) — openai-stream — Worker / Checker.
  worker: {
    ...SEED_BOT_PROFILES.worker,
    id: 'bot_seed_worker',
    tokenId: 'tok_seed_worker',
    token: 'chtb_local_dev_worker_do_not_use_in_prod',
    rooms: ['check'] as const,
  },
  checker: {
    ...SEED_BOT_PROFILES.checker,
    id: 'bot_seed_checker',
    tokenId: 'tok_seed_checker',
    token: 'chtb_local_dev_checker_do_not_use_in_prod',
    rooms: ['check'] as const,
  },
  // —— Robotao (`room_seed_robotao`) — openai-stream ——
  baotao: {
    ...SEED_BOT_PROFILES.baotao,
    id: 'bot_seed_baotao',
    tokenId: 'tok_seed_baotao',
    token: 'chtb_local_dev_baotao_do_not_use_in_prod',
    rooms: ['robotao'] as const,
  },
} as const satisfies Record<string, SeedBotStub>;

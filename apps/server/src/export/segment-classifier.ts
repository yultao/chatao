/**
 * Removed 2026-12-20: the chatao server is a pure chatroom and holds no
 * LLM. Segment classification moved to the classifier bot
 * (export/private-desk/taobots/curatao-bot), an independent process watching
 * <exportDir>/_inbox; the server only captures segments there with
 * `classification: null` (see auto-export.ts).
 *
 * This file is a tombstone only because the snapshot push that landed
 * the refactor cannot delete files. Delete it in any later local commit.
 */
export {};

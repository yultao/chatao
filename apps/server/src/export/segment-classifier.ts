/**
 * Removed 2026-12-20: the chatao server is a pure chatroom and holds no
 * LLM. Segment classification moved to the classifier bot
 * (sibling taobots repo, curatao-bot). Automatic capture of completed
 * segments also left this server; it no longer writes `_inbox`.
 *
 * This file is a tombstone only because the snapshot push that landed
 * the refactor cannot delete files. Delete it in any later local commit.
 */
export {};

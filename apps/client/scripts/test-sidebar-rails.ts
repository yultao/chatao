/**
 * Run: npx tsx apps/client/scripts/test-sidebar-rails.ts
 */
import assert from 'node:assert/strict';
import {
  LEFT_SIDEBAR_EXPANDED_KEY,
  RIGHT_SIDEBAR_EXPANDED_KEY,
  readSidebarExpanded,
  sidebarColumnWidth,
  writeSidebarExpanded,
  type SidebarStorage,
} from '../src/chat/sidebarRails.ts';

class MemoryStorage implements SidebarStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const storage = new MemoryStorage();

assert.equal(readSidebarExpanded(null, LEFT_SIDEBAR_EXPANDED_KEY), false);
assert.equal(readSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY), false);
assert.equal(readSidebarExpanded(storage, RIGHT_SIDEBAR_EXPANDED_KEY), false);

writeSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY, true);
writeSidebarExpanded(storage, RIGHT_SIDEBAR_EXPANDED_KEY, true);
assert.equal(readSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY), true);
assert.equal(readSidebarExpanded(storage, RIGHT_SIDEBAR_EXPANDED_KEY), true);
assert.equal(storage.getItem(LEFT_SIDEBAR_EXPANDED_KEY), '1');

writeSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY, false);
assert.equal(readSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY), false);
assert.equal(storage.getItem(LEFT_SIDEBAR_EXPANDED_KEY), '0');
assert.equal(readSidebarExpanded(storage, RIGHT_SIDEBAR_EXPANDED_KEY), true);

storage.setItem(LEFT_SIDEBAR_EXPANDED_KEY, 'true');
assert.equal(readSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY), false);

const throwing: SidebarStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};
assert.equal(readSidebarExpanded(throwing, LEFT_SIDEBAR_EXPANDED_KEY), false);
writeSidebarExpanded(throwing, LEFT_SIDEBAR_EXPANDED_KEY, true);

assert.equal(sidebarColumnWidth(false), 64);
assert.equal(sidebarColumnWidth(true), 260);

console.log('sidebar rail tests ok');

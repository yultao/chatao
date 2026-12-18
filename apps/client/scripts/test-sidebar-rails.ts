/**
 * Run: npx tsx apps/client/scripts/test-sidebar-rails.ts
 */
import assert from 'node:assert/strict';
import {
  LEFT_SIDEBAR_EXPANDED_KEY,
  RIGHT_SIDEBAR_EXPANDED_KEY,
  SIDEBARS_HIDDEN_KEY,
  cycleSidebarsHidden,
  readSidebarExpanded,
  readSidebarsHidden,
  sidebarColumnWidth,
  writeSidebarExpanded,
  writeSidebarsHidden,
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

assert.equal(readSidebarsHidden(null), false);
assert.equal(readSidebarsHidden(storage), false);
writeSidebarsHidden(storage, true);
assert.equal(readSidebarsHidden(storage), true);
assert.equal(storage.getItem(SIDEBARS_HIDDEN_KEY), '1');
assert.equal(readSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY), false);
assert.equal(readSidebarExpanded(storage, RIGHT_SIDEBAR_EXPANDED_KEY), true);
writeSidebarsHidden(storage, false);
assert.equal(readSidebarsHidden(storage), false);
assert.equal(storage.getItem(SIDEBARS_HIDDEN_KEY), '0');
storage.setItem(SIDEBARS_HIDDEN_KEY, 'true');
assert.equal(readSidebarsHidden(storage), false);
assert.equal(readSidebarsHidden(throwing), false);
writeSidebarsHidden(throwing, true);

const expanded = { hidden: false, leftExpanded: true, rightExpanded: false };
const hidden = cycleSidebarsHidden(expanded);
assert.deepEqual(hidden, { hidden: true, leftExpanded: true, rightExpanded: false });
assert.deepEqual(cycleSidebarsHidden(hidden), {
  hidden: false,
  leftExpanded: false,
  rightExpanded: false,
});
assert.deepEqual(
  cycleSidebarsHidden({ hidden: false, leftExpanded: false, rightExpanded: false }),
  { hidden: true, leftExpanded: false, rightExpanded: false },
);

console.log('sidebar rail tests ok');

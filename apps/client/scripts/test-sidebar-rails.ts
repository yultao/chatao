/**
 * Run: npx tsx apps/client/scripts/test-sidebar-rails.ts
 */
import assert from 'node:assert/strict';
import {
  LEFT_SIDEBAR_EXPANDED_KEY,
  RIGHT_SIDEBAR_EXPANDED_KEY,
  SIDEBARS_HIDDEN_KEY,
  cycleSidebarsHidden,
  persistSidebarFocus,
  readSidebarChrome,
  readSidebarExpanded,
  readSidebarsHidden,
  shouldExitSidebarFocusOnEscape,
  sidebarColumnWidth,
  writeSidebarExpanded,
  writeSidebarsHidden,
  type SidebarChrome,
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
assert.deepEqual(cycleSidebarsHidden(hidden), expanded);
assert.deepEqual(
  cycleSidebarsHidden({ hidden: false, leftExpanded: false, rightExpanded: false }),
  { hidden: true, leftExpanded: false, rightExpanded: false },
);
assert.deepEqual(
  cycleSidebarsHidden(cycleSidebarsHidden({ hidden: false, leftExpanded: true, rightExpanded: true })),
  { hidden: false, leftExpanded: true, rightExpanded: true },
);
assert.deepEqual(
  cycleSidebarsHidden(
    cycleSidebarsHidden({ hidden: false, leftExpanded: false, rightExpanded: true }),
  ),
  { hidden: false, leftExpanded: false, rightExpanded: true },
);

const fresh = new MemoryStorage();
assert.deepEqual(readSidebarChrome(null), {
  hidden: false,
  leftExpanded: false,
  rightExpanded: false,
});
assert.deepEqual(readSidebarChrome(fresh), {
  hidden: false,
  leftExpanded: false,
  rightExpanded: false,
});
assert.deepEqual(readSidebarChrome(throwing), {
  hidden: false,
  leftExpanded: false,
  rightExpanded: false,
});
persistSidebarFocus(throwing, { hidden: true, leftExpanded: true, rightExpanded: true });

function reopen(storage: SidebarStorage): SidebarChrome {
  return readSidebarChrome(storage);
}

function focus(storage: SidebarStorage, state: SidebarChrome): SidebarChrome {
  const next = cycleSidebarsHidden(state);
  persistSidebarFocus(storage, next);
  return next;
}

const saved = new MemoryStorage();
writeSidebarExpanded(saved, LEFT_SIDEBAR_EXPANDED_KEY, true);
writeSidebarExpanded(saved, RIGHT_SIDEBAR_EXPANDED_KEY, false);
let chrome = reopen(saved);
assert.deepEqual(chrome, { hidden: false, leftExpanded: true, rightExpanded: false });
chrome = focus(saved, chrome);
assert.deepEqual(chrome, { hidden: true, leftExpanded: true, rightExpanded: false });
assert.equal(saved.getItem(SIDEBARS_HIDDEN_KEY), '1');
assert.equal(saved.getItem(LEFT_SIDEBAR_EXPANDED_KEY), '1');
assert.equal(saved.getItem(RIGHT_SIDEBAR_EXPANDED_KEY), '0');
assert.deepEqual(reopen(saved), chrome);
chrome = focus(saved, reopen(saved));
assert.deepEqual(chrome, { hidden: false, leftExpanded: true, rightExpanded: false });
assert.deepEqual(reopen(saved), chrome);

writeSidebarExpanded(saved, LEFT_SIDEBAR_EXPANDED_KEY, false);
writeSidebarExpanded(saved, RIGHT_SIDEBAR_EXPANDED_KEY, false);
chrome = focus(saved, reopen(saved));
chrome = focus(saved, reopen(saved));
assert.deepEqual(chrome, { hidden: false, leftExpanded: false, rightExpanded: false });

writeSidebarExpanded(saved, LEFT_SIDEBAR_EXPANDED_KEY, true);
writeSidebarExpanded(saved, RIGHT_SIDEBAR_EXPANDED_KEY, true);
chrome = focus(saved, reopen(saved));
assert.deepEqual(reopen(saved), {
  hidden: true,
  leftExpanded: true,
  rightExpanded: true,
});
chrome = focus(saved, reopen(saved));
assert.deepEqual(reopen(saved), {
  hidden: false,
  leftExpanded: true,
  rightExpanded: true,
});

writeSidebarExpanded(saved, LEFT_SIDEBAR_EXPANDED_KEY, false);
writeSidebarExpanded(saved, RIGHT_SIDEBAR_EXPANDED_KEY, true);
chrome = focus(saved, reopen(saved));
assert.deepEqual(reopen(saved), { hidden: true, leftExpanded: false, rightExpanded: true });
chrome = focus(saved, reopen(saved));
assert.deepEqual(chrome, { hidden: false, leftExpanded: false, rightExpanded: true });

// Escape exits fullscreen only when hidden and nothing else claimed the key.
const esc = { key: 'Escape', hidden: true, defaultPrevented: false, hasOpenOverlay: false };
assert.equal(shouldExitSidebarFocusOnEscape(esc), true);
assert.equal(shouldExitSidebarFocusOnEscape({ ...esc, hidden: false }), false);
assert.equal(shouldExitSidebarFocusOnEscape({ ...esc, key: 'Enter' }), false);
assert.equal(shouldExitSidebarFocusOnEscape({ ...esc, defaultPrevented: true }), false);
assert.equal(shouldExitSidebarFocusOnEscape({ ...esc, hasOpenOverlay: true }), false);

console.log('sidebar rail tests ok');

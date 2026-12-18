/** Desktop sidebar width. Collapsed is an icon rail; expanded is the full list. */
export const SIDEBAR_EXPANDED_WIDTH = 260;
export const SIDEBAR_RAIL_WIDTH = 64;

export const LEFT_SIDEBAR_EXPANDED_KEY = 'chatao.sidebar.leftExpanded';
export const RIGHT_SIDEBAR_EXPANDED_KEY = 'chatao.sidebar.rightExpanded';
/** Both rails fully hidden. Separate from each rail's expanded flag. */
export const SIDEBARS_HIDDEN_KEY = 'chatao.sidebar.hidden';

export type SidebarStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

/**
 * Expanded only when the client stored "1".
 * A missing key, "0", or unreadable storage stays collapsed so the chat opens wide.
 */
export function readSidebarExpanded(storage: SidebarStorage | null, key: string): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function writeSidebarExpanded(
  storage: SidebarStorage | null,
  key: string,
  expanded: boolean,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, expanded ? '1' : '0');
  } catch {
    /* private mode or quota — the in-memory toggle still applies */
  }
}

export function sidebarColumnWidth(expanded: boolean): number {
  return expanded ? SIDEBAR_EXPANDED_WIDTH : SIDEBAR_RAIL_WIDTH;
}

/**
 * Full hide only when the client stored "1".
 * A missing key, "0", or unreadable storage leaves the icon rails visible.
 */
export function readSidebarsHidden(storage: SidebarStorage | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(SIDEBARS_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSidebarsHidden(storage: SidebarStorage | null, hidden: boolean): void {
  if (!storage) return;
  try {
    storage.setItem(SIDEBARS_HIDDEN_KEY, hidden ? '1' : '0');
  } catch {
    /* private mode or quota — the in-memory toggle still applies */
  }
}

export type SidebarChrome = {
  hidden: boolean;
  leftExpanded: boolean;
  rightExpanded: boolean;
};

/**
 * Chat-pane control: hide both rails, or show the shipped icon rails.
 * Showing again collapses both columns. It does not reopen the expanded lists.
 */
export function cycleSidebarsHidden(state: SidebarChrome): SidebarChrome {
  if (state.hidden) {
    return { hidden: false, leftExpanded: false, rightExpanded: false };
  }
  return { ...state, hidden: true };
}

export function browserStorage(): SidebarStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

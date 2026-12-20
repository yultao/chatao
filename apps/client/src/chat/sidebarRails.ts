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

export function readSidebarChrome(storage: SidebarStorage | null): SidebarChrome {
  return {
    hidden: readSidebarsHidden(storage),
    leftExpanded: readSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY),
    rightExpanded: readSidebarExpanded(storage, RIGHT_SIDEBAR_EXPANDED_KEY),
  };
}

/**
 * Hide both rails, or show each rail as it was before full hide.
 * The expanded flags are that remembered state. This control does not change them.
 */
export function cycleSidebarsHidden(state: SidebarChrome): SidebarChrome {
  return {
    hidden: !state.hidden,
    leftExpanded: state.leftExpanded,
    rightExpanded: state.rightExpanded,
  };
}

/**
 * Save full hide and each rail's expanded or collapsed state.
 * Entering full hide writes the state to restore later. Leaving writes that
 * same state back. A missing store stays on the collapsed icon rails.
 */
export function persistSidebarFocus(storage: SidebarStorage | null, state: SidebarChrome): void {
  writeSidebarsHidden(storage, state.hidden);
  writeSidebarExpanded(storage, LEFT_SIDEBAR_EXPANDED_KEY, state.leftExpanded);
  writeSidebarExpanded(storage, RIGHT_SIDEBAR_EXPANDED_KEY, state.rightExpanded);
}

export function browserStorage(): SidebarStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Escape exits full hide (room fullscreen), unless something closer already
 * claimed the key: an open dialog/menu/popover handles its own Escape, and
 * the composer mention autocomplete stops propagation when it closes.
 */
export function shouldExitSidebarFocusOnEscape(input: {
  key: string;
  hidden: boolean;
  defaultPrevented: boolean;
  hasOpenOverlay: boolean;
}): boolean {
  return (
    input.key === 'Escape' &&
    input.hidden &&
    !input.defaultPrevented &&
    !input.hasOpenOverlay
  );
}

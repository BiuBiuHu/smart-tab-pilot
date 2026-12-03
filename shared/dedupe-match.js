/**
 * Pure exact-URL candidate selection + keep-both policy for dedupe (any window set).
 */
import { DEDUPE_ACCIDENTAL_MS, DEDUPE_HUMAN_SHORT_MS } from './constants.js';
import {
  coalesceExactUrl,
  exactUrlIdentity,
  isEphemeralNewTabUrl,
  shouldSkipUrl,
} from './url-utils.js';

export { DEDUPE_ACCIDENTAL_MS, DEDUPE_HUMAN_SHORT_MS };

/**
 * Overlay observed full URLs (pendingUrl / location.href / lineage) so
 * Chrome-stripped fragments still participate in identity.
 * @param {{ id?: number, url?: string, pendingUrl?: string, windowId?: number }[]} tabs
 * @param {Map<number, string> | Record<number, string> | undefined} observedByTabId
 */
export function tabsWithExactUrls(tabs, observedByTabId) {
  const extra =
    observedByTabId instanceof Map
      ? observedByTabId
      : new Map(
          Object.entries(observedByTabId || {}).map(([k, v]) => [Number(k), v]),
        );
  return (tabs || []).map((t) => {
    const observed = (t.id != null ? extra.get(t.id) : '') || t.pendingUrl || '';
    return { ...t, url: coalesceExactUrl(t.url, observed) };
  });
}

/**
 * @param {Map<number, string> | Record<number, string> | undefined} observedByTabId
 * @param {number} tabId
 */
function observedUrlFor(observedByTabId, tabId) {
  if (observedByTabId instanceof Map) return observedByTabId.get(tabId);
  return observedByTabId?.[tabId];
}

/**
 * Existing tabs with the same exact URL (path + query + hash), oldest id first.
 * Hash and query are always part of identity (`ignoreHash` is ignored).
 *
 * @param {{ id?: number, url?: string, pendingUrl?: string, windowId?: number }[]} tabs
 * @param {number} tabId tab being navigated (excluded)
 * @param {string} url
 * @param {{ ignoreHash?: boolean, closingTabIds?: Iterable<number>, observedByTabId?: Map<number, string> | Record<number, string> }} [opts]
 */
export function listExactUrlMatches(tabs, tabId, url, opts = {}) {
  if (!url || shouldSkipUrl(url)) return [];
  const closing = new Set(opts.closingTabIds || []);
  const list = tabsWithExactUrls(tabs, opts.observedByTabId);
  const target = exactUrlIdentity(coalesceExactUrl(url, observedUrlFor(opts.observedByTabId, tabId)));
  if (!target) return [];

  const candidates = list.filter((t) => {
    if (t.id == null || t.id === tabId) return false;
    if (closing.has(t.id)) return false;
    if (!t.url || shouldSkipUrl(t.url)) return false;
    return exactUrlIdentity(t.url) === target;
  });

  candidates.sort((a, b) => (a.id || 0) - (b.id || 0));
  return candidates;
}

/**
 * Find an existing tab with the same exact URL (path + query + hash).
 * Searches the provided tab list as-is — caller should query all windows
 * for cross-window jump. Prefers the oldest tab id (stable "already open" target).
 *
 * Hash and query are always part of identity (`ignoreHash` is ignored).
 *
 * @param {{ id?: number, url?: string, pendingUrl?: string, windowId?: number }[]} tabs
 * @param {number} tabId tab being navigated (excluded)
 * @param {string} url
 * @param {{ ignoreHash?: boolean, closingTabIds?: Iterable<number>, observedByTabId?: Map<number, string> | Record<number, string> }} [opts]
 * @returns {{ id: number, windowId?: number, url?: string } | null}
 */
export function findExactUrlMatch(tabs, tabId, url, opts = {}) {
  const candidates = listExactUrlMatches(tabs, tabId, url, opts);
  const match = candidates[0];
  return match?.id != null ? match : null;
}

/**
 * Existing same-URL tab is visible for the keep-both exception:
 * same window as the new tab, that window is not minimized, tab not discarded.
 * Presence in the tab strip is enough (the existing tab need not be active).
 *
 * @param {{ windowId?: number, discarded?: boolean } | null | undefined} existingTab
 * @param {{ windowId?: number } | null | undefined} newTab
 * @param {string | undefined} windowState chrome.windows.Window.state
 */
export function isExistingVisibleInSameWindow(existingTab, newTab, windowState) {
  if (!existingTab || existingTab.discarded === true) return false;
  if (existingTab.windowId == null || newTab?.windowId == null) return false;
  if (existingTab.windowId !== newTab.windowId) return false;
  if (windowState === 'minimized') return false;
  return true;
}

/**
 * Milliseconds between the existing tab's open time and the new tab's.
 * Unknown / unobserved existing open time (0) is treated as long ago.
 *
 * @param {number | undefined} existingCreatedAt
 * @param {number | undefined} newCreatedAt
 */
export function exactDedupeOpenIntervalMs(existingCreatedAt, newCreatedAt) {
  const existing = Number(existingCreatedAt);
  const next = Number(newCreatedAt);
  if (!Number.isFinite(existing) || existing <= 0) return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(next) || next <= 0) return Number.POSITIVE_INFINITY;
  return next - existing;
}

/**
 * Chrome "Duplicate tab" / open-in-new-tab of a link that is already this exact
 * URL. Ignores Ctrl+T: Chrome still sets openerTabId, but birth is NTP.
 *
 * @param {{ openerTabId?: number | null, birthUrl?: string, openerFromNavigation?: boolean, openerUrl?: string } | null | undefined} newTab
 * @param {{ id?: number, url?: string }[]} tabs
 * @param {string} targetUrl
 */
export function isExplicitSameUrlDuplicate(newTab, tabs, targetUrl) {
  const openerId = newTab?.openerTabId;
  if (openerId == null) return false;
  const identity = exactUrlIdentity(targetUrl);
  if (!identity) return false;

  const opener = (tabs || []).find((t) => t.id === openerId);
  const openerUrl = opener?.url || newTab.openerUrl || '';
  if (exactUrlIdentity(openerUrl) !== identity) return false;

  const birth = (newTab.birthUrl || '').trim();
  if (birth) {
    if (isEphemeralNewTabUrl(birth)) return false;
    return exactUrlIdentity(birth) === identity;
  }
  return newTab.openerFromNavigation === true;
}

/**
 * After a same-URL match exists: keep both instead of jumping/closing.
 * Fail-soft: unknown inverted timestamps on a visible same-window copy keep both.
 *
 * @param {{
 *   tabs?: { id?: number, url?: string, windowId?: number, discarded?: boolean, createdAt?: number, openerTabId?: number | null, birthUrl?: string, openerFromNavigation?: boolean, openerUrl?: string }[],
 *   newTab?: { id?: number, url?: string, windowId?: number, createdAt?: number, openerTabId?: number | null, birthUrl?: string, openerFromNavigation?: boolean, openerUrl?: string },
 *   url?: string,
 *   windowState?: string,
 *   closingTabIds?: Iterable<number>,
 *   observedByTabId?: Map<number, string> | Record<number, string>,
 * }} [input]
 */
export function shouldKeepExactDuplicate(input = {}) {
  const newTab = input.newTab || {};
  const tabId = newTab.id;
  const url = input.url || newTab.url || '';
  const list = tabsWithExactUrls(input.tabs, input.observedByTabId);
  const target = exactUrlIdentity(
    coalesceExactUrl(url, tabId != null ? observedUrlFor(input.observedByTabId, tabId) : ''),
  );
  if (!target) return false;

  if (isExplicitSameUrlDuplicate(newTab, list, target)) return true;

  const candidates = listExactUrlMatches(list, tabId, url, {
    closingTabIds: input.closingTabIds,
    observedByTabId: input.observedByTabId,
  });

  for (const existing of candidates) {
    const visible = isExistingVisibleInSameWindow(existing, newTab, input.windowState);
    const interval = exactDedupeOpenIntervalMs(existing.createdAt, newTab.createdAt);
    if (!Number.isFinite(interval)) {
      if (visible) return true;
      continue;
    }
    if (interval < 0 && visible) return true;
    if (interval <= DEDUPE_ACCIDENTAL_MS) continue;
    if (interval <= DEDUPE_HUMAN_SHORT_MS && visible) return true;
  }
  return false;
}

/**
 * Full exact-dedupe decision (pure). `skip` = do nothing; `keep` = leave both
 * tabs; `close` = activate `match` and remove the navigating tab.
 *
 * @param {{ id?: number, url?: string, pendingUrl?: string, windowId?: number, createdAt?: number, discarded?: boolean, openerTabId?: number | null, birthUrl?: string, openerFromNavigation?: boolean, openerUrl?: string }[]} tabs
 * @param {number} tabId
 * @param {string} url
 * @param {{
 *   exactDedupeEnabled?: boolean,
 *   ignoreHash?: boolean,
 *   closingTabIds?: Iterable<number>,
 *   observedByTabId?: Map<number, string> | Record<number, string>,
 *   windowState?: string,
 *   windowId?: number,
 *   newCreatedAt?: number,
 *   openerTabId?: number | null,
 *   birthUrl?: string,
 *   openerFromNavigation?: boolean,
 *   openerUrl?: string,
 * }} [opts]
 * @returns {{ action: 'skip' | 'keep' | 'close', match: { id: number, windowId?: number, url?: string } | null }}
 */
export function decideExactDedupe(tabs, tabId, url, opts = {}) {
  if (opts.exactDedupeEnabled === false) {
    return { action: 'skip', match: null };
  }

  const match = findExactUrlMatch(tabs, tabId, url, opts);
  if (!match) return { action: 'skip', match: null };

  const list = tabsWithExactUrls(tabs, opts.observedByTabId);
  const fromList = list.find((t) => t.id === tabId);
  const newTab = {
    id: tabId,
    url,
    windowId: fromList?.windowId ?? opts.windowId,
    createdAt: fromList?.createdAt || opts.newCreatedAt || 0,
    discarded: fromList?.discarded === true,
    openerTabId: fromList?.openerTabId ?? opts.openerTabId ?? null,
    birthUrl: fromList?.birthUrl || opts.birthUrl || '',
    openerFromNavigation: fromList?.openerFromNavigation === true || opts.openerFromNavigation === true,
    openerUrl: fromList?.openerUrl || opts.openerUrl || '',
  };

  if (shouldKeepExactDuplicate({
    tabs: list,
    newTab,
    url,
    windowState: opts.windowState,
    closingTabIds: opts.closingTabIds,
    observedByTabId: opts.observedByTabId,
  })) {
    return { action: 'keep', match };
  }
  return { action: 'close', match };
}

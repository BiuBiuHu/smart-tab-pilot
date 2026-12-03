/**
 * Exact-URL duplicate jump: activate existing tab (any window), close the new one.
 * Prefer the older existing tab; never remove the match first.
 *
 * Keep-both exception (exactDedupeEnabled still required):
 * - Duplicate tab / opener already at this exact URL (not Ctrl+T → NTP).
 * - Existing same-URL tab is visible in this window (not minimized, not
 *   discarded; need not be active) AND open-time interval is human-short
 *   (after accidental double-click, through DEDUPE_HUMAN_SHORT_MS).
 */
import { decideExactDedupe, findExactUrlMatch } from '../shared/dedupe-match.js';
import { getSettings } from '../shared/storage.js';
import { shouldSkipUrl } from '../shared/url-utils.js';
import { suppressClosedRecord } from './recent-closed.js';
import { getLineageMap, hydrateLineage } from './tab-lineage.js';

/** Tabs we just closed (or are closing) as duplicates — avoid re-entry / matching them. */
const closingTabIds = new Set();

/**
 * On navigation commit / complete, if another tab (any window) already
 * has the same URL, focus that window+tab and close this one — unless the
 * keep-both exception applies.
 * @param {number} tabId
 * @param {string} url
 * @param {number | undefined} windowId
 * @returns {Promise<boolean>} true if this tab was closed as a duplicate
 */
export async function handleExactDedupe(tabId, url, windowId) {
  if (closingTabIds.has(tabId)) return false;
  if (!url || shouldSkipUrl(url)) return false;

  const settings = await getSettings();
  if (!settings.exactDedupeEnabled) return false;

  let tabs;
  try {
    tabs = await chrome.tabs.query({});
  } catch {
    return false;
  }

  await hydrateLineage();
  /** @type {Map<number, string>} */
  const observedByTabId = new Map();
  const lineageMap = getLineageMap();
  for (const [id, rec] of lineageMap) {
    const observed = rec?.url || rec?.pendingUrl || '';
    if (observed) observedByTabId.set(id, observed);
  }

  const tabsForDecision = (tabs || []).map((t) => {
    const rec = t.id != null ? lineageMap.get(t.id) : null;
    return {
      ...t,
      createdAt: rec?.createdAt || 0,
      openerTabId: t.openerTabId ?? rec?.openerTabId ?? null,
      openerUrl: rec?.openerUrl || '',
      birthUrl: rec?.birthUrl || '',
      openerFromNavigation: rec?.openerFromNavigation === true,
    };
  });

  if (!tabsForDecision.some((t) => t.id === tabId)) {
    const rec = lineageMap.get(tabId);
    tabsForDecision.push({
      id: tabId,
      url,
      windowId,
      createdAt: rec?.createdAt || Date.now(),
      openerTabId: rec?.openerTabId ?? null,
      openerUrl: rec?.openerUrl || '',
      birthUrl: rec?.birthUrl || '',
      openerFromNavigation: rec?.openerFromNavigation === true,
    });
  } else {
    const idx = tabsForDecision.findIndex((t) => t.id === tabId);
    if (idx >= 0 && !tabsForDecision[idx].createdAt) {
      tabsForDecision[idx] = {
        ...tabsForDecision[idx],
        createdAt: Date.now(),
      };
    }
  }

  const matchOpts = { closingTabIds, observedByTabId };
  if (!findExactUrlMatch(tabsForDecision, tabId, url, matchOpts)) return false;

  const newTab = tabsForDecision.find((t) => t.id === tabId);
  const winId = newTab?.windowId ?? windowId;
  /** @type {string | undefined} */
  let windowState;
  if (winId != null) {
    try {
      const win = await chrome.windows.get(winId);
      windowState = win?.state;
    } catch {
      // Unknown state: treat as not minimized (fail-soft keep-both if other checks pass).
      windowState = undefined;
    }
  }

  const decision = decideExactDedupe(tabsForDecision, tabId, url, {
    exactDedupeEnabled: true,
    ...matchOpts,
    windowState,
    windowId: winId,
  });
  const match = decision.match;
  if (decision.action !== 'close' || !match || match.id == null) return false;

  closingTabIds.add(tabId);
  suppressClosedRecord(tabId);
  try {
    // Activate existing first; only then remove the new duplicate (REQ-001 safety).
    await chrome.tabs.update(match.id, { active: true });
    if (match.windowId != null) {
      await chrome.windows.update(match.windowId, { focused: true });
    }
    await chrome.tabs.remove(tabId);
    console.info('[SmartTabPilot] dedupe → tab', match.id, 'closed', tabId);
    return true;
  } catch (err) {
    console.warn('[SmartTabPilot] dedupe failed', err);
    // Prefer keeping both tabs over killing the wrong one.
    return false;
  } finally {
    closingTabIds.delete(tabId);
  }
}

/** @returns {Set<number>} */
export function getClosingTabIdsForTests() {
  return closingTabIds;
}

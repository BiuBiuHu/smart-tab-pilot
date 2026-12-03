/**
 * Cross-window exact URL match (pure).
 * Identity is origin + path + query + hash; query order is significant.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEDUPE_ACCIDENTAL_MS,
  DEDUPE_HUMAN_SHORT_MS,
  decideExactDedupe,
  findExactUrlMatch,
} from '../shared/dedupe-match.js';

describe('findExactUrlMatch', () => {
  it('finds the older tab in another window', () => {
    const match = findExactUrlMatch(
      [
        { id: 11, windowId: 1, url: 'https://example.com/a' },
        { id: 22, windowId: 2, url: 'https://example.com/a' },
      ],
      22,
      'https://example.com/a',
    );
    assert.ok(match);
    assert.equal(match.id, 11);
    assert.equal(match.windowId, 1);
  });

  it('same origin+path but different hash are not duplicates', () => {
    const tabs = [
      { id: 1, windowId: 1, url: 'https://example.com/p#install' },
      { id: 2, windowId: 2, url: 'https://example.com/p#api' },
    ];
    assert.equal(findExactUrlMatch(tabs, 2, 'https://example.com/p#api'), null);
    assert.equal(
      findExactUrlMatch(tabs, 2, 'https://example.com/p#api', { ignoreHash: true }),
      null,
      'ignoreHash must not collapse fragments',
    );
  });

  it('same origin+path but different query params are not duplicates', () => {
    const tabs = [
      { id: 1, windowId: 1, url: 'https://example.com/search?q=alpha' },
      { id: 2, windowId: 3, url: 'https://example.com/search?q=beta' },
    ];
    assert.equal(findExactUrlMatch(tabs, 2, 'https://example.com/search?q=beta'), null);
    assert.equal(
      findExactUrlMatch(
        [{ id: 1, windowId: 1, url: 'https://example.com/p?b=2&a=1' }],
        9,
        'https://example.com/p?a=1&b=2',
      ),
      null,
      'query parameter order is significant',
    );
  });

  it('identical full URL including hash+params still dedupes across windows', () => {
    const url = 'https://example.com/app?tab=plan&x=1#section-2';
    const match = findExactUrlMatch(
      [
        { id: 4, windowId: 8, url },
        { id: 40, windowId: 9, url },
      ],
      40,
      url,
    );
    assert.ok(match);
    assert.equal(match.id, 4);
    assert.equal(match.windowId, 8);
  });

  it('empty vs present hash/query are different pages', () => {
    const path = [{ id: 1, windowId: 1, url: 'https://example.com/p' }];
    assert.equal(findExactUrlMatch(path, 2, 'https://example.com/p#'), null);
    assert.equal(findExactUrlMatch(path, 2, 'https://example.com/p?'), null);
    assert.equal(findExactUrlMatch(path, 2, 'https://example.com/p?a=1'), null);
    assert.equal(findExactUrlMatch(path, 2, 'https://example.com/p#x'), null);

    assert.equal(
      findExactUrlMatch(
        [{ id: 1, windowId: 1, url: 'https://example.com/p?' }],
        2,
        'https://example.com/p',
      ),
      null,
    );
    assert.equal(
      findExactUrlMatch(
        [{ id: 1, windowId: 1, url: 'https://example.com/p#' }],
        2,
        'https://example.com/p',
      ),
      null,
    );
    assert.ok(
      findExactUrlMatch(
        [{ id: 1, windowId: 1, url: 'https://example.com/p#' }],
        2,
        'https://example.com/p#',
      ),
    );
  });

  it('restores Chrome-stripped hashes from observed URLs and still keeps fragments distinct', () => {
    const tabs = [
      { id: 1, windowId: 1, url: 'https://docs.example/guide' },
      { id: 2, windowId: 2, url: 'https://docs.example/guide' },
    ];
    const observedByTabId = {
      1: 'https://docs.example/guide#install',
      2: 'https://docs.example/guide#api',
    };
    assert.equal(
      findExactUrlMatch(tabs, 2, 'https://docs.example/guide', { observedByTabId }),
      null,
    );
    const sameHash = findExactUrlMatch(
      [{ id: 1, windowId: 5, url: 'https://docs.example/guide' }],
      9,
      'https://docs.example/guide',
      {
        observedByTabId: {
          1: 'https://docs.example/guide#install',
          9: 'https://docs.example/guide#install',
        },
      },
    );
    assert.equal(sameHash?.id, 1);
  });

  it('does not copy query params from a stale observation onto a new search', () => {
    assert.equal(
      findExactUrlMatch(
        [{ id: 1, windowId: 1, url: 'https://example.com/p?q=new' }],
        2,
        'https://example.com/p?q=new',
        { observedByTabId: { 1: 'https://example.com/p?q=old#x' } },
      )?.id,
      1,
    );
    assert.equal(
      findExactUrlMatch(
        [{ id: 1, windowId: 1, url: 'https://example.com/p?q=old' }],
        2,
        'https://example.com/p?q=new',
        { observedByTabId: { 1: 'https://example.com/p?q=old#x' } },
      ),
      null,
    );
  });

  it('skips chrome internals and closing ids', () => {
    assert.equal(
      findExactUrlMatch([{ id: 1, windowId: 1, url: 'chrome://version' }], 9, 'chrome://version'),
      null,
    );
    assert.equal(
      findExactUrlMatch(
        [{ id: 1, windowId: 1, url: 'https://example.com/' }],
        2,
        'https://example.com/',
        { closingTabIds: [1] },
      ),
      null,
    );
  });

  it('does not match the navigating tab itself', () => {
    assert.equal(
      findExactUrlMatch([{ id: 5, windowId: 1, url: 'https://example.com/' }], 5, 'https://example.com/'),
      null,
    );
  });
});

const SAME = 'https://example.com/doc?tab=plan#s1';
const T0 = 1_000_000;

/**
 * @param {Partial<{ id: number, windowId: number, url: string, createdAt: number, discarded: boolean, active: boolean, openerTabId: number | null, birthUrl: string, openerFromNavigation: boolean }>} partial
 */
function tab(partial) {
  return {
    url: SAME,
    discarded: false,
    active: false,
    ...partial,
  };
}

/**
 * @param {ReturnType<typeof tab>[]} tabs
 * @param {number} tabId
 * @param {string} url
 * @param {Parameters<typeof decideExactDedupe>[3]} [opts]
 */
function decide(tabs, tabId, url, opts = {}) {
  return decideExactDedupe(tabs, tabId, url, { windowState: 'normal', ...opts });
}

describe('exact-dedupe keep-both exception', () => {
  it('uses named accidental and human-short thresholds in the agreed range', () => {
    assert.equal(DEDUPE_ACCIDENTAL_MS, 300);
    assert.equal(DEDUPE_HUMAN_SHORT_MS, 2500);
    assert.ok(DEDUPE_ACCIDENTAL_MS <= 300);
    assert.ok(DEDUPE_HUMAN_SHORT_MS >= 500);
    assert.ok(DEDUPE_HUMAN_SHORT_MS <= 3000);
  });

  it('still closes when the existing tab is in another window (even human-short)', () => {
    const tabs = [
      tab({ id: 11, windowId: 1, createdAt: T0 }),
      tab({ id: 22, windowId: 2, createdAt: T0 + 1200 }),
    ];
    const decision = decide(tabs, 22, SAME);
    assert.equal(decision.action, 'close');
    assert.equal(decision.match?.id, 11);
    assert.equal(decision.match?.windowId, 1);
  });

  it('still closes when the interval is longer than the human-short window', () => {
    const tabs = [
      tab({ id: 11, windowId: 1, createdAt: T0, active: true }),
      tab({ id: 22, windowId: 1, createdAt: T0 + DEDUPE_HUMAN_SHORT_MS + 1 }),
    ];
    const decision = decide(tabs, 22, SAME);
    assert.equal(decision.action, 'close');
    assert.equal(decision.match?.id, 11);
  });

  it('still closes an accidental double-click-short interval in the same visible window', () => {
    for (const delta of [0, 120, DEDUPE_ACCIDENTAL_MS]) {
      const tabs = [
        tab({ id: 11, windowId: 1, createdAt: T0, active: true }),
        tab({ id: 22, windowId: 1, createdAt: T0 + delta }),
      ];
      const decision = decide(tabs, 22, SAME);
      assert.equal(decision.action, 'close', `interval ${delta}ms should still dedupe`);
      assert.equal(decision.match?.id, 11);
    }
  });

  it('keeps both when the existing tab is visible in the same window and the interval is human-short', () => {
    for (const delta of [DEDUPE_ACCIDENTAL_MS + 1, 500, 1200, DEDUPE_HUMAN_SHORT_MS]) {
      const tabs = [
        tab({ id: 11, windowId: 1, createdAt: T0, active: false }),
        tab({ id: 22, windowId: 1, createdAt: T0 + delta }),
      ];
      const decision = decide(tabs, 22, SAME);
      assert.equal(decision.action, 'keep', `interval ${delta}ms should keep both`);
      assert.equal(decision.match?.id, 11);
    }
  });

  it('still closes when the existing same-window tab is discarded or the window is minimized', () => {
    const humanShort = [
      tab({ id: 11, windowId: 1, createdAt: T0, discarded: true }),
      tab({ id: 22, windowId: 1, createdAt: T0 + 1200 }),
    ];
    assert.equal(decide(humanShort, 22, SAME).action, 'close');

    const minimized = [
      tab({ id: 11, windowId: 1, createdAt: T0 }),
      tab({ id: 22, windowId: 1, createdAt: T0 + 1200 }),
    ];
    assert.equal(decide(minimized, 22, SAME, { windowState: 'minimized' }).action, 'close');
  });

  it('skips all dedupe when exactDedupeEnabled is false', () => {
    const otherWindowLong = [
      tab({ id: 11, windowId: 1, createdAt: T0 }),
      tab({ id: 22, windowId: 2, createdAt: T0 + 60_000 }),
    ];
    const accidental = [
      tab({ id: 11, windowId: 1, createdAt: T0 }),
      tab({ id: 22, windowId: 1, createdAt: T0 + 50 }),
    ];
    assert.equal(
      decide(otherWindowLong, 22, SAME, { exactDedupeEnabled: false }).action,
      'skip',
    );
    assert.equal(decide(accidental, 22, SAME, { exactDedupeEnabled: false }).action, 'skip');
    assert.equal(decide(otherWindowLong, 22, SAME, { exactDedupeEnabled: false }).match, null);
  });

  it('keeps both for Duplicate tab / same-exact-URL opener even if the original is old', () => {
    const tabs = [
      tab({ id: 11, windowId: 1, createdAt: T0, active: true }),
      tab({
        id: 22,
        windowId: 1,
        createdAt: T0 + 60_000,
        openerTabId: 11,
        birthUrl: SAME,
        openerFromNavigation: true,
      }),
    ];
    const decision = decide(tabs, 22, SAME);
    assert.equal(decision.action, 'keep');
    assert.equal(decision.match?.id, 11);
  });

  it('keeps both for Duplicate tab even at an accidental-short interval', () => {
    const tabs = [
      tab({ id: 11, windowId: 1, createdAt: T0 }),
      tab({
        id: 22,
        windowId: 1,
        createdAt: T0 + 50,
        openerTabId: 11,
        birthUrl: SAME,
        openerFromNavigation: true,
      }),
    ];
    assert.equal(decide(tabs, 22, SAME).action, 'keep');
  });

  it('does not treat Ctrl+T (NTP birth) as Duplicate-tab intent', () => {
    const tabs = [
      tab({ id: 11, windowId: 1, createdAt: T0 }),
      tab({
        id: 22,
        windowId: 1,
        createdAt: T0 + 60_000,
        openerTabId: 11,
        birthUrl: 'chrome://newtab/',
        openerFromNavigation: false,
      }),
    ];
    const decision = decide(tabs, 22, SAME);
    assert.equal(decision.action, 'close');
    assert.equal(decision.match?.id, 11);
  });

  it('keeps exact identity: query and hash still distinguish pages', () => {
    const existing = tab({
      id: 11,
      windowId: 1,
      url: 'https://example.com/doc?tab=plan#s1',
      createdAt: T0,
    });
    assert.equal(
      decide(
        [
          existing,
          tab({
            id: 22,
            windowId: 1,
            url: 'https://example.com/doc?tab=plan#s2',
            createdAt: T0 + 1200,
          }),
        ],
        22,
        'https://example.com/doc?tab=plan#s2',
      ).action,
      'skip',
    );
    assert.equal(
      decide(
        [
          existing,
          tab({
            id: 22,
            windowId: 1,
            url: 'https://example.com/doc?tab=other#s1',
            createdAt: T0 + 1200,
          }),
        ],
        22,
        'https://example.com/doc?tab=other#s1',
      ).action,
      'skip',
    );
    assert.equal(
      decide(
        [
          existing,
          tab({
            id: 22,
            windowId: 1,
            url: SAME,
            createdAt: T0 + 60_000,
          }),
        ],
        22,
        SAME,
      ).action,
      'close',
    );
  });
});


/** Shared defaults and constants for Smart Tab Pilot. */

export const DEFAULT_SETTINGS = {
  /**
   * Unused by exact-dedupe (hash is always part of identity). Kept so old
   * chrome.storage.sync values still load without schema errors.
   */
  ignoreHash: false,
  /** Close new tab and activate existing duplicate (all windows). */
  exactDedupeEnabled: true,
  /** Auto classify + place into tabGroups on navigation complete. */
  autoSemanticGroupEnabled: true,
  /**
   * Quick search UI (P1 / ahead-of-scope). Default off for MVP so search is not
   * implied as a required acceptance path; leave code paths intact.
   */
  quickSearchEnabled: false,
  /**
   * Side panel task view + batch grouping scope.
   * true = 全部窗口（default）；false = 仅当前窗口.
   */
  allWindowsViewEnabled: true,
  /** OpenAI-compatible fallback. */
  customBaseUrl: '',
  customApiKey: '',
  customModel: 'gpt-4o-mini',
  /**
   * Side-panel language: auto follows chrome.i18n / navigator (fallback zh).
   * Force with 'zh' or 'en'.
   */
  uiLocale: 'auto',
};

/**
 * Exact-URL dedupe keep-both exception (same visible window only).
 * Accidental double-click/open: still jump + close. Human-short reopen of a
 * tab the user can see in this window: keep both. Longer than this, or the
 * existing tab is in another window / discarded / minimized: current jump.
 */
export const DEDUPE_ACCIDENTAL_MS = 300;
export const DEDUPE_HUMAN_SHORT_MS = 2500;

/**
 * 任务导航图（navigation graph learning）constants.
 * Priority (high → low): user session > model (merge and split) > obvious
 * same-product fallback > opener/referrer hints > learned priors > window/time.
 * Opener / referrer / window / open-time never hard-merge different-class pages.
 */
export const TIME_ADJACENCY_MS = 45_000;
export const LEARNED_UNION_THRESHOLD = 0.35;
export const NAV_PRIORS_STORAGE_KEY = 'navPriors';
export const NAV_PRIORS_CAP = 2000;
export const SESSION_LINEAGE_KEY = 'tabLineage';
export const SESSION_FEEDBACK_KEY = 'taskFeedbackEdges';
export const LABEL_CACHE_KEY = 'taskLabelCache';
export const TAB_SUMMARY_STORAGE_KEY = 'tabSummaries';
/** Persist title + path/slug + 1–2 sentences only — never the full page body. */
export const TAB_SUMMARY_EXCERPT_MAX = 280;
export const TAB_SUMMARY_TITLE_MAX = 120;
export const TAB_SUMMARY_STORE_CAP = 200;
/** In-memory extract used only to distill a summary, then discarded. */
export const TAB_SUMMARY_SOURCE_CHARS = 800;
export const MODEL_JUDGE_TIMEOUT_MS = 4000;

/** Per-tab extract / classify must fail-soft so 「立即整理」 cannot hang. */
export const EXTRACT_TIMEOUT_MS = 2000;
export const CLASSIFY_TIMEOUT_MS = 2500;
/** First-pass GROUP_TABS (quick cluster) backstop. Refine uses progress + stall. */
export const GROUP_RPC_TIMEOUT_MS = 20_000;
/** No progress heartbeat for this long → treat refine as stalled and recover the button. */
export const REFINE_STALL_MS = 12_000;
/** Relabel physical groups every N refined tabs (not a stop cap). */
export const LABEL_REFRESH_RELABEL_EVERY = 6;
export const LABEL_REFRESH_CONCURRENCY = 3;

/** Typed edge weights (documentation + feedback deltas). */
export const EDGE_WEIGHT = {
  OPENER: 1,
  REFERRER: 0.75,
  PROJECT: 0.85,
  TIME: 0.45,
  LEARNED_OPENER_DELTA: 0.2,
  LEARNED_TIME_DELTA: 0.05,
  FEEDBACK_MERGE_DELTA: 0.35,
  FEEDBACK_SPLIT_DELTA: -0.5,
};

export const SKIP_URL_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'about:',
  'edge://',
  'devtools://',
  'view-source:',
];

/** Ephemeral extract cap (never persisted). Distill to TAB_SUMMARY_EXCERPT_MAX. */
export const MAX_BODY_CHARS = 4000;

/** Cap for recently-closed list in chrome.storage.local */
export const RECENT_CLOSED_CAP = 200;
export const RECENT_CLOSED_STORAGE_KEY = 'recentClosedTabs';

/** chrome.tabGroups.ColorEnum cycle */
export const GROUP_COLORS = [
  'blue',
  'green',
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'cyan',
  'grey',
];

/**
 * Topic labels must come from page body/title semantics — never from domain/site brand.
 * Same host with different topics MUST yield different labels (no domain aggregation).
 */
export const CLASSIFY_SYSTEM_PROMPT = `You are a tab topic classifier for browser tab groups.
Given a page title and body excerpt, reply with ONLY a short topic label (2–8 words).
Rules:
- Label the ARTICLE / PAGE TOPIC from the body and title content.
- NEVER use the website name, brand, hostname, or domain as the label (e.g. do not answer "GitHub", "Wikipedia", "知乎", "Medium").
- If two pages share the same site but discuss different topics, they MUST get different labels.
- Use Chinese if the page is mainly Chinese; otherwise English.
- No quotes, no punctuation at the end, no explanation.`;

/**
 * Second-layer same-group judge. Input is short tab summaries only — never a full body.
 */
export const SAME_GROUP_SYSTEM_PROMPT = `You judge whether browser tabs belong to the SAME project/task/class.
Each tab has: page title, full URL, a short intro/summary (1-2 sentences), and optional nav hints (opener/referrer/time/project). Never assume a full page body.
Priority (high to low): (1) userLocked clusters the user already merged — do not split them; (2) your judgment from title+URL+intro — you MAY merge and you MAY split a cluster that mixed different products; (3) obvious same-product identity is a HINT, never a hard weld of different products; (4) opener/referrer are hints only; (5) learned priors are weak hints; (6) same window / open-time adjacency is never a merge.
You may merge pairs that are NOT listed as candidates. Navigation is never required to merge and never sufficient to merge.
Reply with ONLY JSON: {"merges":[[tabId,tabId],...],"splits":[[tabId,tabId],...]}  (tab ids, not cluster ids)
Rules:
- Merge when the fields show one product/project/class even across hosts, windows, or independently opened tabs (e.g. a GitHub repo and that product's official site whose titles/URLs share a distinctive name; Yuque/语雀 BETTR PRD or 技术方案 + Bettr Promotion Marmot/Unio/marketing/alipay pages).
- Independently opened pages of the same product MUST merge even with no opener/referrer between them.
- If a cluster mixed different products (local proxy + docs + another local app, or unrelated jobs), split those tab pairs. Do not split userLocked clusters.
- If the user is clearly doing two jobs (unrelated docs vs an unrelated runtime, or two products), keep them separate.
- Do not split Unio vs Marketing vs path variants of the same product. Cross-window is not a split reason.
- Do NOT merge just because hostnames match (two GitHub repos stay split).
- Do NOT merge just because tabs share a Chrome window or were opened around the same time.
- Independently opened tools, docs, license pages, calendars, chat apps, or local debug proxies stay separate unless title+URL+intro show the same product/project.
- Prefer accuracy over recall when intro/title conflict; if still clearly the same BETTR promotion work, merge.
- If two pages are clearly the same product/class, merge. If they are clearly different products/jobs, keep separate (use splits if they were already grouped). If truly unsure, return {"merges":[],"splits":[]}.
- No markdown, no explanation.`;

export const MSG = {
  GET_NANO_STATUS: 'GET_NANO_STATUS',
  DOWNLOAD_NANO: 'DOWNLOAD_NANO',
  GROUP_CURRENT_WINDOW: 'GROUP_CURRENT_WINDOW',
  GROUP_TABS: 'GROUP_TABS',
  GET_TASK_VIEW: 'GET_TASK_VIEW',
  TASK_FEEDBACK: 'TASK_FEEDBACK',
  CLOSE_TASK_GROUP: 'CLOSE_TASK_GROUP',
  GET_SETTINGS: 'GET_SETTINGS',
  SAVE_SETTINGS: 'SAVE_SETTINGS',
  EXTRACT_RESULT: 'EXTRACT_RESULT',
  EXTRACT_PAGE: 'EXTRACT_PAGE',
  TAB_NAV_HINT: 'TAB_NAV_HINT',
  SEARCH_TABS: 'SEARCH_TABS',
  ACTIVATE_SEARCH_RESULT: 'ACTIVATE_SEARCH_RESULT',
  GROUP_PROGRESS: 'GROUP_PROGRESS',
  GROUP_REFINE_DONE: 'GROUP_REFINE_DONE',
};

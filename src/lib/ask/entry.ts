// Where on the site a question was asked from, kept on its ask_log row (purged with it) and
// counted per day in ask_entry_daily. A page of this site, nothing about the visitor. No
// imports: the page, the route, the admin pages and the worker's Telegram texts share it.

// ask: typed on /ask itself, or anything that doesn't say (a ?q= link from elsewhere)
export const ENTRIES = ['ask', 'home', 'episode', 'episode_suggested', 'search', 'stock', 'topic', 'shared'] as const;
export type Entry = (typeof ENTRIES)[number];

export const ENTRY_LABEL: Record<Entry, string> = {
  ask: '問答頁',
  home: '首頁',
  episode: '集數頁（自己打）',
  episode_suggested: '集數頁（建議題）',
  search: '搜尋沒結果',
  stock: '個股頁',
  topic: '主題頁',
  shared: '分享頁',
};

// The request header /api/ask reads it from. Not the body, which the route checks strictly: a
// page still open after a rollback would have every question refused by the older release.
export const ENTRY_HEADER = 'x-ask-entry';

export const isEntry = (v: unknown): v is Entry => (ENTRIES as readonly unknown[]).includes(v);

// Search rules both pages share (the roster's search, the Loot Council's grid): a row matches
// when every word is in its text, and words that are in some item's name light those items up.

// The words of a search, lowercase
export const searchTerms = (query) => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

// Decided once per search: the words that are in some item's name anywhere ("item words"), so
// a name-only search ("fezeles") dims nothing. names: every item name in view
export const itemWordsIn = (terms, names) => terms.filter((t) => names.some((n) => n.toLowerCase().includes(t)));

// One row's items to light up, going by the item words found in its own items (so "rogue
// duskwraith" lights by "duskwraith": no item has "rogue"): items with all of them ("dragonstalker
// helm"), or, if no single item has them all, any of them. Null when none of its items match
// (listed by name, say): nothing to light up, so nothing dims. items: [item, name] pairs
export function itemHits(itemWords, items) {
  if (!itemWords.length) return null;
  const named = items.map(([item, name]) => [item, name.toLowerCase()]);
  const words = itemWords.filter((w) => named.some(([, n]) => n.includes(w)));
  if (!words.length) return null;
  const all = named.filter(([, n]) => words.every((w) => n.includes(w)));
  const hits = all.length ? all : named.filter(([, n]) => words.some((w) => n.includes(w)));
  return new Set(hits.map(([item]) => item));
}

// Search rules both pages share (the roster's search, the Loot Council's grid): a row matches
// when every word is in its text, and words that are in some item's name light those items up.
// A word counts from the start of a word in the text, so "ring" finds "Signet Ring" but not
// "Gathering", and "fez" finds "Fezeles" but "eles" doesn't.

// Words split at spaces, dashes, slashes and brackets; "Dragon's" stays one word
const SPLIT = /[\s\-–/(),:.]+/;
// Whether a term starts some word of the (lowercase) text
export const hasWord = (text, term) => text.split(SPLIT).some((w) => w.startsWith(term));

// The words of a search, lowercase
export const searchTerms = (query) => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

// Decided once per search, from every item name in view: the words that are in some item's
// name ("item words"; a name-only search like "fezeles" has none, and dims nothing), and
// whether one item has them all. Then they're that item's name, typed in part ("cloak of
// dra"), and only an item with every one of them counts, so a common word ("of") can't light
// up half the gear, nor can the words be found on different items.
export function itemSearch(terms, names) {
  const lower = names.map((n) => n.toLowerCase());
  const words = terms.filter((t) => lower.some((n) => hasWord(n, t)));
  const together = words.length > 1 && lower.some((n) => words.every((w) => hasWord(n, w)));
  return { words, together };
}

// Whether a row matches: every word in its text (name, class, spec) or its items' names, and
// while the item words are one item's name, an item of its own with all of them
export function rowMatches(terms, search, text, itemNames) {
  const names = itemNames.map((n) => n.toLowerCase());
  const haystack = [text.toLowerCase(), ...names].join(' ');
  if (!terms.every((t) => hasWord(haystack, t))) return false;
  return !search.together || names.some((n) => search.words.every((w) => hasWord(n, w)));
}

// One row's items to light up. While the item words are one item's name: the items with all
// of them. Otherwise by the item words found in its own items (so "rogue duskwraith" lights by
// "duskwraith": no item has "rogue"): items with all of those, or, if none has them all, any of
// them. Null when none of its items match (listed by name, say): nothing to light up, so
// nothing dims. items: [item, name] pairs
export function itemHits(search, items) {
  if (!search.words.length) return null;
  const named = items.map(([item, name]) => [item, name.toLowerCase()]);
  const withAll = (words) => named.filter(([, n]) => words.every((w) => hasWord(n, w)));
  if (search.together) return new Set(withAll(search.words).map(([item]) => item));
  const words = search.words.filter((w) => named.some(([, n]) => hasWord(n, w)));
  if (!words.length) return null;
  const all = withAll(words);
  const hits = all.length ? all : named.filter(([, n]) => words.some((w) => hasWord(n, w)));
  return new Set(hits.map(([item]) => item));
}

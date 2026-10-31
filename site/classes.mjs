// The classes by Blizzard's class ID: name and class colour.
// Shared by the pages (app.js, loot.js) and the link preview for a character (api/_preview.mjs)
export const CLASSES = {
  1: { name: 'Warrior', color: '#C69B6D' },
  2: { name: 'Paladin', color: '#F48CBA' },
  3: { name: 'Hunter', color: '#AAD372' },
  4: { name: 'Rogue', color: '#FFF468' },
  5: { name: 'Priest', color: '#FFFFFF' },
  // Blizzard's #0070DD with 15% white: theirs is too dark to read on the site's near-black
  7: { name: 'Shaman', color: '#2685E2' },
  8: { name: 'Mage', color: '#3FC7EB' },
  9: { name: 'Warlock', color: '#8788EE' },
  11: { name: 'Druid', color: '#FF7C0A' },
};

// A class's icon (the class filter's chips and menu)
export const classIcon = (classId) => `classicon_${(CLASSES[classId]?.name || 'unknown').toLowerCase()}`;

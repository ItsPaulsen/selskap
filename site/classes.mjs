// The classes by Blizzard's class ID: name and class colour, and their talent trees' icons.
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

// Classic talent tree icons, by class id and tree name as the API returns it
export const SPEC_ICONS = {
  1: { Arms: 'ability_warrior_savageblow', Fury: 'ability_warrior_innerrage', Protection: 'ability_warrior_defensivestance' },
  2: { Holy: 'spell_holy_holybolt', Protection: 'spell_holy_devotionaura', Retribution: 'spell_holy_auraoflight' },
  3: { 'Beast Mastery': 'ability_hunter_beasttaming', Marksmanship: 'ability_marksmanship', Survival: 'ability_hunter_swiftstrike' },
  4: { Assassination: 'ability_rogue_eviscerate', Combat: 'ability_backstab', Subtlety: 'ability_stealth' },
  5: { Discipline: 'spell_holy_wordfortitude', Holy: 'spell_holy_guardianspirit', Shadow: 'spell_shadow_shadowwordpain' },
  7: { Elemental: 'spell_nature_lightning', Enhancement: 'spell_nature_lightningshield', Restoration: 'spell_nature_magicimmunity' },
  8: { Arcane: 'spell_holy_magicalsentry', Fire: 'spell_fire_firebolt02', Frost: 'spell_frost_frostbolt02' },
  9: { Affliction: 'spell_shadow_deathcoil', Demonology: 'spell_shadow_metamorphosis', Destruction: 'spell_shadow_rainoffire' },
  // Feral and Guardian are split from the Feral Combat tree by talents in the fetch script
  11: { Balance: 'spell_nature_starfall', Feral: 'ability_druid_catform', 'Feral Combat': 'ability_druid_catform', Guardian: 'ability_racial_bearform', Restoration: 'spell_nature_healingtouch' },
};
// A character's spec icon: their tree's, or their class's without a spec
export const specIcon = (m) => SPEC_ICONS[m.classId]?.[m.spec?.name] || `classicon_${(CLASSES[m.classId]?.name || 'unknown').toLowerCase()}`;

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

// Classic talent trees in the game's order, with their icons, by class id; names as the API
// gives them
export const TALENT_TREES = {
  1: [['Arms', 'ability_warrior_savageblow'], ['Fury', 'ability_warrior_innerrage'], ['Protection', 'ability_warrior_defensivestance']],
  2: [['Holy', 'spell_holy_holybolt'], ['Protection', 'spell_holy_devotionaura'], ['Retribution', 'spell_holy_auraoflight']],
  3: [['Beast Mastery', 'ability_hunter_beasttaming'], ['Marksmanship', 'ability_marksmanship'], ['Survival', 'ability_hunter_swiftstrike']],
  4: [['Assassination', 'ability_rogue_eviscerate'], ['Combat', 'ability_backstab'], ['Subtlety', 'ability_stealth']],
  5: [['Discipline', 'spell_holy_wordfortitude'], ['Holy', 'spell_holy_guardianspirit'], ['Shadow', 'spell_shadow_shadowwordpain']],
  7: [['Elemental', 'spell_nature_lightning'], ['Enhancement', 'spell_nature_lightningshield'], ['Restoration', 'spell_nature_magicimmunity']],
  8: [['Arcane', 'spell_holy_magicalsentry'], ['Fire', 'spell_fire_firebolt02'], ['Frost', 'spell_frost_frostbolt02']],
  9: [['Affliction', 'spell_shadow_deathcoil'], ['Demonology', 'spell_shadow_metamorphosis'], ['Destruction', 'spell_shadow_rainoffire']],
  11: [['Balance', 'spell_nature_starfall'], ['Feral Combat', 'ability_druid_catform'], ['Restoration', 'spell_nature_healingtouch']],
};
// A spec's icon: its tree's, cat or bear form for the two the fetch splits Feral Combat into,
// the class's for anything else
const FORM_ICONS = { Feral: 'ability_druid_catform', Guardian: 'ability_racial_bearform' };
export const specIcon = (classId, name) => FORM_ICONS[name] || TALENT_TREES[classId]?.find(([tree]) => tree === name)?.[1] || classIcon(classId);

// A class's icon (the class filter's chips and menu)
export const classIcon = (classId) => `classicon_${(CLASSES[classId]?.name || 'unknown').toLowerCase()}`;

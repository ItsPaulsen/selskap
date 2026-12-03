// A link that opens someone's gear in their WoWSims sim, as WoWSims' own "Copy link" export
// does (ui/features/import-export/exporters/link.ts in the WoWSims repo): the sim's page,
// ?i=g so only the Gear category is read (their rotation, buffs and settings in WoWSims stay as
// they are), and the settings in the hash: IndividualSimSettings (proto/ui.proto) in protobuf's
// binary form, zlib-wrapped deflate, then standard base64 (ui/sim/state/sim_links.ts).
// Only the fields the gear needs are written, by their field numbers in the protos.
import { GEAR_SLOTS } from './officer-rules.mjs';

// The version WoWSims stamps every api_version with (proto/common.proto ProtoVersion), so it
// reads the link as current and runs no migration on it
const API_VERSION = 3;

// Protobuf's wire format: a field's tag is its number and wire type (0 varint, 2 bytes)
function varint(n, out) {
  while (n > 127) { out.push((n & 127) | 128); n >>>= 7; }
  out.push(n);
}
const intField = (field, value, out) => { if (value) { varint(field << 3, out); varint(value, out); } };
function bytesField(field, bytes, out) {
  varint((field << 3) | 2, out);
  varint(bytes.length, out);
  out.push(...bytes);
}
const message = (fill) => { const out = []; fill(out); return out; };

// zlib's wrapping around one stored (uncompressed) deflate block: a valid stream the browser's
// DecompressionStream('deflate') reads, as WoWSims does, and made in one go without waiting
// for CompressionStream. The settings are a few hundred bytes, so leaving them uncompressed
// costs next to nothing in the link
function zlibStored(bytes) {
  const len = bytes.length;
  let a = 1;
  let b = 0;
  for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  return [0x78, 0x01, 0x01, len & 255, len >> 8, ~len & 255, (~len >> 8) & 255, ...bytes, b >> 8, b & 255, a >> 8, a & 255];
}

// The gear we show (roster.json's m.gear: slot, id, enchantId) in WoWSims' slot order, which
// is GEAR_SLOTS'; an empty slot is an empty ItemSpec, as WoWSims writes it
function equipment(gear) {
  const bySlot = Object.fromEntries((gear || []).map((g) => [g.slot, g]));
  return message((out) => GEAR_SLOTS.forEach((slot) => {
    const item = bySlot[slot];
    // ItemSpec: id = 1, enchant = 3 (Blizzard's enchantment ID is WoWSims' enchant ID)
    bytesField(1, message((spec) => { intField(1, item?.id, spec); intField(3, item?.enchantId, spec); }), out);
  }));
}

// The sim's address for a character, or null without a sim for their spec. base: WoWSims'
// site for the game (wowsimsBase); m.sim: their spec's path in it ("warrior/dps", scripts/fetch.mjs)
export function simLink(base, m) {
  if (!base || !m.sim || !m.gear?.length) return null;
  // Player: api_version = 54, equipment = 3
  const player = message((out) => { intField(54, API_VERSION, out); bytesField(3, equipment(m.gear), out); });
  // IndividualSimSettings: api_version = 15, player = 3
  const settings = message((out) => { intField(15, API_VERSION, out); bytesField(3, player, out); });
  return `${base}${m.sim}/?i=g#${btoa(String.fromCharCode(...zlibStored(settings)))}`;
}

// WoWSims' site for config.json's wowsims repo: wowsims/forever is wowsims.com/forever/
export const wowsimsBase = (repo) => (repo ? `https://wowsims.com/${repo.split('/')[1]}/` : null);

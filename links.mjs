// Who a character's link (/ekta) points to. Shared by the page (app.js) and the link preview
// (api/_preview.mjs), so both open the same character for the same address.
//
// The full slug from Blizzard is the address the page writes. A first name alone works too
// (/ekta for "Ekta Stormblade"), but only while no one else in the guild has that first name,
// so a link someone shared never turns into someone else when a second Ekta joins: then it
// points to no one (the front page). Names without a last name are their own first name.

// Slugs are kept percent-encoded (acn%C3%A9); a link may come either way, in any case
const decode = (s) => {
  try {
    return decodeURIComponent(s).toLowerCase();
  } catch {
    return null;
  }
};
const firstName = (m) => String(m.name || '').trim().split(/\s+/)[0].toLowerCase();

// members: the whole roster (not just those the page lists, so a first name is only short for
// someone while it's theirs alone); link: the path or #, without the slash. The member, or null
export function linkedMember(members = [], link) {
  const wanted = decode(link || '');
  if (!wanted) return null;
  const exact = members.find((m) => decode(m.slug) === wanted);
  if (exact) return exact;
  const named = members.filter((m) => firstName(m) === wanted);
  return named.length === 1 ? named[0] : null;
}

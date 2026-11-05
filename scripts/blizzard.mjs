// The Battle.net API, for the fetch (scripts/fetch.mjs) and the config check (scripts/check.mjs):
// a client-credentials token, then GET requests in a namespace (profile-, static-, dynamic-).

// cfg: config.json (region, locale, namespace, the default for each request).
// Returns api(path, namespace): the JSON, or null for a 404 (an answer: nothing there)
export async function connect(cfg, clientId, clientSecret) {
  const res = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`Token request failed with status ${res.status}`);
  const token = (await res.json()).access_token;
  const host = `https://${cfg.region}.api.blizzard.com`;

  // Rate limits, server errors and dropped connections are usually gone a moment later,
  // so those get a few more tries (1s, 2s, ... apart) before counting as a failure
  async function api(path, namespace = cfg.namespace, attempt = 1) {
    const retry = async () => {
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      return api(path, namespace, attempt + 1);
    };
    let res;
    try {
      res = await fetch(`${host}${path}?namespace=${namespace}&locale=${cfg.locale}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err) {
      if (attempt <= 5) return retry();
      throw err;
    }
    if ((res.status === 429 || res.status >= 500) && attempt <= 5) return retry();
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${path} failed with status ${res.status}`);
    return res.json();
  }
  return api;
}

// The namespace for static game data (items, their icons and levels): profile-x -> static-x.
// WoW Forever only answers in a versioned one (static-1.60.1_70399-forever-eu), which the
// roster's own class links name, so a roster passed in wins over the guess
export function staticNamespace(cfg, roster) {
  const href = roster?.members?.[0]?.character?.playable_class?.key?.href;
  const named = href && new URL(href).searchParams.get('namespace');
  return named?.startsWith('static-') ? named : cfg.namespace.replace(/^profile-/, 'static-');
}

// Guild and character paths. WoW Forever has no realms, so its paths have none: config.json
// leaves `realm` out there
const realmPart = (cfg) => (cfg.realm ? `${cfg.realm}/` : '');
export const guildPath = (cfg) => `/data/wow/guild/${realmPart(cfg)}${cfg.guild}`;
export const characterPath = (cfg, slug) => `/profile/wow/character/${realmPart(cfg)}${slug}`;
// A character's name as the game shows it: Forever's have a surname too ("Klementin Nen")
export const fullName = (c) => (c.surname ? `${c.name} ${c.surname}` : c.name);
// And for realms: profile-x -> dynamic-x
export const dynamicNamespace = (cfg) => cfg.namespace.replace(/^profile-/, 'dynamic-');

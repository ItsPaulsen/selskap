// The token officers' Loot Council edits are sent with (api/loot.mjs). The page derives it from
// the officer password's key (officer-login.mjs keeps that key, never the password) and the
// function derives the same from OFFICER_PASSWORD, so the password itself is never sent.
// Its own salt: the token opens nothing the encrypted data files use. Works with the
// browser's crypto.subtle and Node's webcrypto alike.

const SALT = new TextEncoder().encode('selskap/loot-council/auth');
const ITERATIONS = 250000;

// base: the password as a PBKDF2 key (importKey 'raw' … ['deriveKey'])
export async function authToken(subtle, base) {
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', salt: SALT, iterations: ITERATIONS, hash: 'SHA-256' },
    base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, true, ['sign'],
  );
  const raw = new Uint8Array(await subtle.exportKey('raw', key));
  return btoa(String.fromCharCode(...raw));
}

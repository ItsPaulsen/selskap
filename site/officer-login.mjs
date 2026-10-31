// The officer login both pages share: the password as a key that can't be read back, the
// encrypted data files it opens (written by scripts/officer.mjs with OFFICER_PASSWORD), and
// the login remembered in this browser, and the password and logout dialogs.

import { tabler, lockScroll } from './ui.mjs';

// The password as a PBKDF2 key that can't be exported: it can derive the decryption key
// (the file's salt changes whenever it's rewritten), but no script can read it back
export const passwordKey = (password) => crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);

// An encrypted data file (data/officer.enc.json, data/seen.enc.json), decrypted. Rejects with a
// TypeError when the file can't be fetched, and an OperationError when the key doesn't open it
// (wrong or changed password)
export async function decryptFile(path, base) {
  const box = await (await fetch(path, { cache: 'no-cache' })).json();
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// ── Remembered login ───────────────────────────────────────────────────────
// Logging in is remembered in this browser for REMEMBER_DAYS after the last visit: the
// password key (non-extractable, see passwordKey) and the last decrypted data live in
// IndexedDB. A flag in localStorage, holding only the expiry, lets index.html show the
// logout icon from the first paint. Logging out removes both.
const REMEMBER_DAYS = 30;
export const REMEMBER_FLAG = 'officer-remembered';
// How many tiles the summary showed last (3, or 2 while levelling), so index.html shows as many
// skeletons and the list doesn't move when the real ones arrive
export const TILES_FLAG = 'officer-tiles';
export function loginStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('selskap', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('officer');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('officer', mode);
      const req = fn(tx.objectStore('officer'));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onerror = () => reject(tx.error);
    };
  });
}
// { key, data, until } or null (none, or storage blocked)
export const loadLogin = () => loginStore('readonly', (store) => store.get('login')).catch(() => null);
export function saveLogin(key, data) {
  const until = Date.now() + REMEMBER_DAYS * 864e5;
  try { localStorage.setItem(REMEMBER_FLAG, String(until)); } catch { /* storage blocked */ }
  return loginStore('readwrite', (store) => store.put({ key, data, until }, 'login')).catch(() => {});
}
export function forgetLogin() {
  try {
    localStorage.removeItem(REMEMBER_FLAG);
    localStorage.removeItem(TILES_FLAG);
  } catch { /* storage blocked */ }
  return loginStore('readwrite', (store) => store.delete('login')).catch(() => {});
}


// ── Dialogs ────────────────────────────────────────────────────────────────
// The password dialog (#officer-dialog): open() shows it empty. On submit, check(key) gets the
// typed password as a key and returns what it opens, or throws when it opens nothing (a wrong
// password: "Feil passord.", and the dialog stays). Then the dialog closes and done(key, what
// check returned) runs.
export function passwordDialog(dialog, { check, done }) {
  const form = dialog.querySelector('form');
  const input = dialog.querySelector('input');
  const error = dialog.querySelector('.officer-error');
  const reveal = dialog.querySelector('[data-reveal]');
  // Eye toggle: show what's typed, or hide it again
  const setReveal = (on) => {
    input.type = on ? 'text' : 'password';
    reveal.setAttribute('aria-pressed', String(on));
    reveal.setAttribute('aria-label', on ? 'Skjul passord' : 'Vis passord');
    reveal.innerHTML = tabler(on ? 'eyeOff' : 'eye', 'officer-reveal__icon');
  };
  setReveal(false);
  // Keep focus (and the caret) in the field while toggling
  reveal.addEventListener('pointerdown', (e) => e.preventDefault());
  reveal.addEventListener('click', () => {
    setReveal(input.type === 'password');
    input.focus();
  });
  // Avbryt is a plain button, not a submit: Enter submits with the form's first submit
  // button, so a submit-type Avbryt would swallow Enter
  dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let key, result;
    try {
      key = await passwordKey(input.value);
      result = await check(key);
    } catch {
      error.hidden = false;
      input.select();
      return;
    }
    dialog.close();
    done(key, result);
  });
  return {
    open() {
      error.hidden = true;
      input.value = '';
      setReveal(false);
      lockScroll(dialog);
      dialog.showModal();
    },
  };
}

// The logout dialog (#officer-logout): open(event) asks, and confirming forgets the login and
// calls onLogout
export function logoutDialog(dialog, onLogout) {
  dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('form').addEventListener('submit', () => {
    // method="dialog" closes it; focus goes back to the corner button, now the lock
    forgetLogin();
    onLogout();
  });
  return {
    open(e) {
      lockScroll(dialog);
      dialog.showModal();
      // The dialog focuses Avbryt, and iOS Safari rings it even after a tap. Opened with a
      // tap or click (detail: the click count, 0 from the keyboard), park focus on the
      // dialog instead, as the sheets do; from the keyboard Avbryt keeps it, so Enter cancels
      if (e?.detail) dialog.focus();
    },
  };
}

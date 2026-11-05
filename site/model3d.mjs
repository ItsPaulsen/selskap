// The open view's 3D character: Wowhead's model viewer, wearing the character's gear, in
// the character's look (scripts/model.mjs fetches both). Its files come from Wowhead through
// /modelviewer (vercel.json), as their server doesn't let other sites load them. Loaded on
// the first open view that has a character, never before.

// The character model by race and gender: Classic's races (1 to 9) have models 1 to 18, the
// male first (the game's ChrRaceXChrModel). Newer races aren't in the viewer's set: null
const modelId = (look) => (look.race >= 1 && look.race <= 9 ? look.race * 2 - 1 + (look.female ? 1 : 0) : null);

// What the viewer needs for a character, or null when it can't draw them: env is config.json's
// modelviewer, the viewer's game data ("live")
export function modelOf(m, env) {
  const id = env && m.look && modelId(m.look);
  if (!id) return null;
  return {
    env,
    id,
    items: (m.gear || []).filter((g) => g.modelSlot && g.display).map((g) => [g.modelSlot, g.display]),
    options: m.look.custom.map(([optionId, choiceId]) => ({ optionId, choiceId })),
  };
}

const loadScript = (src) => new Promise((resolve, reject) => {
  document.head.append(Object.assign(document.createElement('script'), { src, onload: resolve, onerror: reject }));
});

// The viewer and the jQuery it's built on, once: when the page is idle after its first draw
// (app.js), or else on the first open view with a character
let ready = null;
export function loadViewer(env) {
  ready ??= (async () => {
    if (!window.jQuery) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js');
    // What the viewer expects of Wowhead's own pages
    const WH = (window.WH ??= {});
    WH.debug ??= () => {};
    WH.defaultAnimation ??= 'Stand';
    WH.WebP ??= { getImageExtension: () => '.webp' };
    await loadScript(`/modelviewer/${env}/viewer/viewer.min.js`);
  })();
  // A failed load is tried again next time
  ready.catch(() => (ready = null));
  return ready;
}

// The characters drawn, by slug: the open one, and for a moment the one closing beside it
const shown = new Map(); // slug -> { el, viewer }

// Resolves once the character in stage (the viewer's element) is drawn: the viewer shows a
// loading bar under the canvas while it fetches the model and hides it when it's done. With
// the files in the browser's cache the bar may not show at all, so no bar within a moment
// means the character is there already
function whenDrawn(stage) {
  return new Promise((resolve) => {
    let seen = false;
    const done = () => {
      watch.disconnect();
      clearTimeout(quiet);
      resolve();
    };
    const check = () => {
      const bar = stage.querySelector('canvas ~ div');
      if (bar && bar.style.display !== 'none') seen = true;
      else if (seen) done();
    };
    const watch = new MutationObserver(check);
    watch.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
    const quiet = setTimeout(() => seen || done(), 400);
    check();
  });
}

// Draws the character in el (an empty .model3d), or moves the one already drawn for them
// there (the list redrawn around an open character: no reload). Resolves once they're drawn;
// rejects when the viewer can't load (no WebGL, Wowhead down)
export async function showModel(el, slug, model) {
  const drawn = shown.get(slug);
  if (drawn) {
    if (drawn.el !== el) el.replaceWith(drawn.el);
    return;
  }
  const current = { el, viewer: null };
  shown.set(slug, current);
  try {
    await loadViewer(model.env);
  } catch (err) {
    shown.delete(slug);
    throw err;
  }
  if (shown.get(slug) !== current || !el.isConnected) return;
  // The viewer styles the element it's given (its own position and height), so it gets one
  // inside el, which keeps its place in the layout
  const stage = el.appendChild(document.createElement('div'));
  current.viewer = new window.ZamModelViewer({
    type: 2,
    contentPath: `${location.origin}/modelviewer/${model.env}/`,
    container: window.jQuery(stage),
    aspect: el.clientWidth / el.clientHeight,
    hd: false,
    items: model.items,
    models: { id: model.id, type: 16 },
    charCustomization: { options: model.options },
  });
  // The wheel scrolls the page; the viewer would zoom on it
  el.addEventListener('wheel', (e) => e.stopPropagation(), { capture: true });
  if (!el.querySelector('canvas')) {
    await new Promise((resolve) => {
      const seen = new MutationObserver(() => el.querySelector('canvas') && (seen.disconnect(), resolve()));
      seen.observe(el, { childList: true, subtree: true });
    });
  }
  await whenDrawn(stage);
}

// Stops a character's drawing and lets it go: theirs (their row closed), or everyone's but
// the open one (keep), when the list was redrawn without them
export function hideModel(slug, { keep } = {}) {
  for (const [s, { viewer }] of shown) {
    if (slug ? s !== slug : s === keep) continue;
    viewer?.destroy();
    shown.delete(s);
  }
}

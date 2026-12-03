// The open view's 3D character: Wowhead's model viewer, wearing the character's gear, in
// the character's look (scripts/model.mjs fetches both). Its files come from Wowhead through
// /modelviewer (vercel.json), as their server doesn't let other sites load them. Loaded on
// the first open view that has a character, never before.

// The character model by race and gender: Classic's races (1 to 9) have models 1 to 18, the
// male first (the game's ChrRaceXChrModel), and Forever's Windshaper Skyborne (race 95 in
// Wowhead's data, 96 in Blizzard's; one faction each, as Pandaren have) models 218 and 219.
// Other races aren't in the viewer's set: null
const NEWER_RACES = { 95: 218, 96: 218 };
const modelId = (look) => {
  const male = look.race >= 1 && look.race <= 9 ? look.race * 2 - 1 : NEWER_RACES[look.race];
  return male ? male + (look.female ? 1 : 0) : null;
};

// What the viewer needs for a character, or null when it can't draw them: env is config.json's
// modelviewer, the viewer's game data ("classicplus": Wowhead's WoW Forever models; "live" has
// none of Forever's new weapon looks, so those were left out of the character)
export function modelOf(m, env) {
  const id = env && m.look && modelId(m.look);
  if (!id) return null;
  return {
    env,
    id,
    // m.modelGear: what they have on, where the gear shown was saved without its looks (app.js inRaidGear)
    items: (m.modelGear || m.gear || []).filter((g) => g.modelSlot && g.display).map((g) => [g.modelSlot, g.display]),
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

// Resolves once the character is drawn: the viewer's model is loaded (renderer.actors, each
// with isLoaded()), nothing still downloading (renderer.downloads, what its own loading bar counts) and none of its
// files has come in for a moment. The files come in waves with gaps between them (the model
// file names the skeleton and textures it needs), and the bar drops out in each gap, so it
// alone says "done" too soon. Gives up waiting after 10 seconds
function whenDrawn(viewer) {
  return new Promise((resolve) => {
    const start = performance.now();
    let last = start;
    const files = new PerformanceObserver((list) => {
      if (list.getEntries().some((e) => e.name.includes('/modelviewer/'))) last = performance.now();
    });
    files.observe({ type: 'resource' });
    const tick = () => {
      const r = viewer.renderer;
      const downloading = Object.values(r?.downloads || {}).some((d) => d.total > 0);
      const busy = !r?.actors?.length || !r.actors.every((a) => a.isLoaded?.() ?? true) || downloading;
      const now = performance.now();
      if ((!busy && now - last > 300) || now - start > 10000) {
        files.disconnect();
        resolve();
      } else setTimeout(tick, 100);
    };
    tick();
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
  // The canvas reaches past the space above the item level pill (styles.css), and the viewer
  // fits the character to the canvas: zoomed out to the size it has in that space (the
  // viewer's zoom is a power of 1.1 off its distance, and starts at 1). Set at once, without
  // the viewer's ease, while the character is still hidden
  const space = el.parentElement.clientHeight - 40;
  const zoom = 1 - Math.log(el.clientHeight / space) / Math.log(1.1);
  const camera = current.viewer.renderer;
  if (camera?.zoom) Object.assign(camera.zoom, { target: zoom, current: zoom });
  // The wheel scrolls the page; the viewer would zoom on it
  el.addEventListener('wheel', (e) => e.stopPropagation(), { capture: true });
  // Turning the character with a drag: until the button's let go, the page marks it
  // (is-turning-model), so the gear names it passes over aren't selected or hovered
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    document.documentElement.classList.add('is-turning-model');
    const end = () => document.documentElement.classList.remove('is-turning-model');
    addEventListener('pointerup', end, { once: true });
    addEventListener('pointercancel', end, { once: true });
  });
  await whenDrawn(current.viewer);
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

// Keeps movie pictures (posters, cast photos, scenes) on this PC so they show instantly every time.
// Stored in the browser's Cache Storage, capped at the size set in ⚙ (oldest-used pictures go first).
const ImgCache = (() => {
  const NAME = "nook-images-v1";
  const mem = new Map();          // picture address -> ready-to-show local URL (this page only)
  let on = true, limitMB = 150;
  let index = null;               // address -> { size, owner, at }
  let dirty = false, flushTimer = null;

  async function idx() {
    if (!index) index = (await chrome.storage.local.get("imgIndex")).imgIndex || {};
    return index;
  }
  function scheduleFlush() {
    dirty = true;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 1500);
  }
  async function flush() {
    if (!dirty) return;
    dirty = false;
    const ix = await idx();
    let total = Object.values(ix).reduce((a, e) => a + (e.size || 0), 0);
    const limit = limitMB * 1024 * 1024;
    if (total > limit) {
      const cache = await caches.open(NAME);
      for (const [src, e] of Object.entries(ix).sort((a, b) => a[1].at - b[1].at)) {
        if (total <= limit * 0.9) break;
        await cache.delete(src); total -= e.size || 0; delete ix[src];
      }
    }
    await chrome.storage.local.set({ imgIndex: ix });
  }

  function configure(settings) {
    on = settings.imgCache !== false;
    limitMB = settings.imgCacheMB || 150;
  }
  const peek = (src) => mem.get(src);

  async function load(src, owner) {
    if (!src) return "";
    if (mem.has(src)) return mem.get(src);
    if (!on) return src;
    try {
      const cache = await caches.open(NAME);
      let res = await cache.match(src);
      const ix = await idx();
      if (!res) {
        const r = await fetch(src, { mode: "cors", credentials: "omit" });
        if (!r.ok) return src;
        const blob = await r.blob();
        await cache.put(src, new Response(blob, { headers: { "content-type": blob.type } }));
        ix[src] = { size: blob.size, owner: owner || "", at: Date.now() };
        res = new Response(blob);
      } else if (ix[src]) {
        ix[src].at = Date.now();
      }
      scheduleFlush();
      const url = URL.createObjectURL(await res.blob());
      mem.set(src, url);
      return url;
    } catch {
      return src; // couldn't keep it: just show it normally
    }
  }

  async function forget(owner) {
    const ix = await idx();
    const cache = await caches.open(NAME);
    for (const [src, e] of Object.entries(ix)) if (e.owner === owner) { await cache.delete(src); delete ix[src]; mem.delete(src); }
    await chrome.storage.local.set({ imgIndex: ix });
  }
  async function usageMB() {
    const ix = await idx();
    return Object.values(ix).reduce((a, e) => a + (e.size || 0), 0) / 1024 / 1024;
  }
  async function clear() {
    await caches.delete(NAME);
    index = {}; mem.clear();
    await chrome.storage.local.set({ imgIndex: {} });
  }

  return { configure, peek, load, forget, usageMB, clear };
})();
self.ImgCache = ImgCache;

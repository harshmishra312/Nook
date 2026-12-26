importScripts("lib.js", "movieinfo.js");
const { DEFAULTS, uid, norm, ytId, timeAgo, cleanTitle } = Nook;

/* ---------- storage helpers ---------- */
// Every write goes through one chain so two events can never overwrite each other.
let chain = Promise.resolve();
function mutate(fn) {
  const p = chain.then(fn);
  chain = p.catch((e) => console.warn("[Nook]", e));
  return p;
}
async function load(...keys) {
  const r = await chrome.storage.local.get(keys);
  for (const k of keys) if (r[k] === undefined) r[k] = structuredClone(DEFAULTS[k]);
  return r;
}
const save = (obj) => chrome.storage.local.set(obj);
async function sessionGet(key, fb) { return (await chrome.storage.session.get(key))[key] ?? fb; }
const sessionSet = (obj) => chrome.storage.session.set(obj);

/* ---------- spaces (saved tab groups) ---------- */
// links: groupId -> spaceId. Group ids change every browser start, so this lives in session storage
// and is rebuilt by matching group titles to space names.
const getLinks = () => sessionGet("links", {});
const setLinks = (links) => sessionSet({ links });
const closing = new Set(); // groups Nook is closing itself: never save them mid-close

async function relink() {
  const { spaces } = await load("spaces");
  const groups = await chrome.tabGroups.query({});
  const links = await getLinks();
  const alive = new Set(groups.map((g) => g.id));
  for (const gid of Object.keys(links)) if (!alive.has(+gid)) delete links[gid];
  const taken = new Set(Object.values(links));
  let renamed = false, fresh = false;
  for (const g of groups) {
    if (links[g.id]) {
      // You renamed or recoloured a linked group in Brave: the space follows.
      const sp = spaces.find((s) => s.id === links[g.id]);
      if (sp && g.title && (sp.name !== g.title || sp.color !== g.color)) { sp.name = g.title; sp.color = g.color; renamed = true; }
      continue;
    }
    if (!g.title) continue;
    const sp = spaces.find((s) => norm(s.name) === norm(g.title) && !taken.has(s.id));
    if (sp) { links[g.id] = sp.id; taken.add(sp.id); fresh = true; }
  }
  if (renamed) await save({ spaces });
  await setLinks(links);
  if (fresh) scheduleSaveAll(); // take a first snapshot of a group that was just linked
  return links;
}

const isJunk = (url) => !url || url.startsWith("chrome://newtab") || url === "about:blank" || url.startsWith("brave://newtab");

async function saveGroup(gid) {
  if (closing.has(gid)) return;
  const links = await getLinks();
  const sid = links[gid];
  if (!sid) return;
  // If the group is gone it was closed as a whole: keep the last saved list untouched.
  try { await chrome.tabGroups.get(gid); } catch { return; }
  const tabs = (await chrome.tabs.query({ groupId: gid })).sort((a, b) => a.index - b.index);
  const list = tabs
    .map((t) => ({ url: t.url || t.pendingUrl || "", title: t.title || "" }))
    .filter((t) => !isJunk(t.url));
  if (!list.length) return;
  const { spaces } = await load("spaces");
  const sp = spaces.find((s) => s.id === sid);
  if (!sp) return;
  const same = JSON.stringify(sp.tabs.map((t) => t.url)) === JSON.stringify(list.map((t) => t.url));
  if (same && sp.tabs.every((t, i) => t.title === list[i].title)) return;
  if (!same) sp.prev = sp.tabs; // one step of undo
  sp.tabs = list;
  sp.updatedAt = Date.now();
  await save({ spaces });
}

let saveTimer = null;
function scheduleSaveAll() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => mutate(async () => {
    const links = await getLinks();
    for (const gid of Object.keys(links)) await saveGroup(+gid);
  }), 600);
}

chrome.tabs.onCreated.addListener(scheduleSaveAll);
chrome.tabs.onMoved.addListener(scheduleSaveAll);
chrome.tabs.onAttached.addListener(scheduleSaveAll);
chrome.tabs.onDetached.addListener(scheduleSaveAll);
chrome.tabs.onRemoved.addListener((_id, info) => { if (!info.isWindowClosing) scheduleSaveAll(); });
chrome.tabs.onUpdated.addListener((_id, ch) => {
  if (ch.url || ch.title || ch.groupId !== undefined || ch.pinned !== undefined) scheduleSaveAll();
});
chrome.tabGroups.onCreated.addListener(() => mutate(relink));
chrome.tabGroups.onUpdated.addListener(() => mutate(relink));
chrome.tabGroups.onRemoved.addListener((g) => { closing.delete(g.id); mutate(relink); });

async function openSpace(id) {
  const links = await relink();
  const gidStr = Object.keys(links).find((g) => links[g] === id);
  if (gidStr) {
    const gid = +gidStr;
    const tabs = (await chrome.tabs.query({ groupId: gid })).sort((a, b) => a.index - b.index);
    try { await chrome.tabGroups.update(gid, { collapsed: false }); } catch {}
    if (tabs[0]) {
      await chrome.tabs.update(tabs[0].id, { active: true });
      await chrome.windows.update(tabs[0].windowId, { focused: true });
    }
    return { focused: true };
  }
  const { spaces, settings } = await load("spaces", "settings");
  const sp = spaces.find((s) => s.id === id);
  if (!sp) return { error: "No such space" };
  const urls = sp.tabs.length ? sp.tabs.map((t) => t.url) : ["chrome://newtab/"];
  let win;
  try { win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }); } catch {}
  if (!win) win = await chrome.windows.create({ focused: true });
  const created = [];
  for (let i = 0; i < urls.length; i++) {
    created.push(await chrome.tabs.create({ windowId: win.id, url: urls[i], active: i === 0 }));
  }
  const gid = await chrome.tabs.group({ tabIds: created.map((t) => t.id), createProperties: { windowId: win.id } });
  await chrome.tabGroups.update(gid, { title: sp.name, color: sp.color });
  const fresh = await getLinks();
  fresh[gid] = id;
  await setLinks(fresh);
  if (settings.sleepOnOpen && created.length > 1) {
    // Background tabs go straight to sleep; they load when you click them.
    setTimeout(() => created.slice(1).forEach((t) => chrome.tabs.discard(t.id).catch(() => {})), 400);
  }
  return { opened: created.length };
}

async function closeSpace(id) {
  const links = await getLinks();
  const gidStr = Object.keys(links).find((g) => links[g] === id);
  if (!gidStr) return {};
  const gid = +gidStr;
  await mutate(() => saveGroup(gid)); // capture the latest state first
  closing.add(gid);
  const tabs = await chrome.tabs.query({ groupId: gid });
  await chrome.tabs.remove(tabs.map((t) => t.id));
  delete links[gidStr];
  await setLinks(links);
  return { closed: tabs.length };
}

async function groupsInfo() {
  const links = await relink();
  const groups = await chrome.tabGroups.query({});
  const out = [];
  for (const g of groups) {
    const count = (await chrome.tabs.query({ groupId: g.id })).length;
    out.push({ id: g.id, title: g.title || "", color: g.color, count });
  }
  return { links, groups: out };
}

async function adoptGroup({ groupId, as }) {
  const g = await chrome.tabGroups.get(groupId);
  const tabs = (await chrome.tabs.query({ groupId })).sort((a, b) => a.index - b.index);
  if (as === "space") {
    return mutate(async () => {
      const { spaces } = await load("spaces");
      const sp = { id: uid(), name: g.title || "Untitled", color: g.color, updatedAt: Date.now(),
        tabs: tabs.map((t) => ({ url: t.url || t.pendingUrl, title: t.title || "" })).filter((t) => !isJunk(t.url)) };
      spaces.push(sp);
      await save({ spaces });
      const links = await getLinks(); links[groupId] = sp.id; await setLinks(links);
      return { added: sp.tabs.length, name: sp.name };
    });
  }
  if (as === "movies") {
    const names = tabs.map((t) => {
      try {
        const u = new URL(t.url || t.pendingUrl);
        if (/(^|\.)google\./.test(u.hostname) && u.pathname === "/search" && u.searchParams.get("q")) return u.searchParams.get("q");
      } catch {}
      return (t.title || "").replace(/\s+-\s+Google Search$/, "");
    }).filter(Boolean);
    let added = 0;
    for (const name of names) if ((await addMovie({ name })).added) added++;
    return { added };
  }
  if (as === "youtube") {
    let added = 0, links = 0;
    for (const t of tabs) {
      const url = t.url || t.pendingUrl || "";
      const vid = ytId(url);
      if (vid) { await saveVideo({ vid, title: cleanTitle(t.title) }); added++; }
      else if (!isJunk(url)) { await addShortcut({ name: t.title || url, url }); links++; }
    }
    return { added, links };
  }
  return {};
}

async function closeGroup(groupId) {
  closing.add(groupId);
  const tabs = await chrome.tabs.query({ groupId });
  await chrome.tabs.remove(tabs.map((t) => t.id));
  return { closed: tabs.length };
}

function updateSpace({ id, patch }) {
  return mutate(async () => {
    const { spaces } = await load("spaces");
    const sp = spaces.find((s) => s.id === id);
    if (!sp) return {};
    Object.assign(sp, patch);
    if (patch.tabs) sp.updatedAt = Date.now();
    await save({ spaces });
    if (patch.name || patch.color) {
      const links = await getLinks();
      const gid = Object.keys(links).find((g) => links[g] === id);
      if (gid) await chrome.tabGroups.update(+gid, { title: sp.name, color: sp.color }).catch(() => {});
    }
    return { ok: true };
  });
}

/* ---------- YouTube ---------- */
async function fetchTitle(vid) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + vid)}`);
    if (!r.ok) return {};
    const j = await r.json();
    return { title: j.title || "", channel: j.author_name || "" };
  } catch { return {}; }
}

async function saveVideo({ vid, title, channel, views }) {
  if (!vid) return { error: "Not a YouTube video" };
  if (!title) ({ title, channel } = { ...(await fetchTitle(vid)), ...(channel ? { channel } : {}) });
  return mutate(async () => {
    const { videos, ytOrder } = await load("videos", "ytOrder");
    const old = videos[vid] || {};
    videos[vid] = { ...old, vid, title: title || old.title || vid, channel: channel || old.channel || "",
      addedAt: old.addedAt || Date.now() };
    if (views != null) { videos[vid].views = views; videos[vid].viewsAt = Date.now(); }
    if (!ytOrder.includes("v:" + vid)) ytOrder.push("v:" + vid);
    await save({ videos, ytOrder });
    return { ok: true, title: videos[vid].title };
  });
}

function setViews({ vid, views }) {
  return mutate(async () => {
    const { videos } = await load("videos");
    if (!videos[vid] || views == null) return {};
    videos[vid].views = views; videos[vid].viewsAt = Date.now();
    await save({ videos });
    return { ok: true };
  });
}

// With a (free) YouTube Data API key: refresh view counts for saved videos, 50 per request, at most once a day each.
let refreshing = false;
async function refreshViews({ force } = {}) {
  const { settings, videos } = await load("settings", "videos");
  const key = settings.ytKey;
  if (!key || refreshing) return { skipped: true };
  const stale = Object.values(videos).filter((v) => force || !v.viewsAt || Date.now() - v.viewsAt > 24 * 3600e3).map((v) => v.vid);
  if (!stale.length) return { updated: 0 };
  refreshing = true;
  try {
    const got = {};
    for (let i = 0; i < stale.length; i += 50) {
      const ids = stale.slice(i, i + 50).join(",");
      const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids}&key=${encodeURIComponent(key)}`);
      if (!r.ok) {
        const msg = (await r.json().catch(() => ({})))?.error?.message || `YouTube API ${r.status}`;
        await mutate(async () => { const { settings } = await load("settings"); await save({ settings: { ...settings, ytKeyError: msg } }); });
        return { error: msg };
      }
      for (const it of (await r.json()).items || []) got[it.id] = +it.statistics?.viewCount;
    }
    await mutate(async () => {
      const { videos, settings } = await load("videos", "settings");
      for (const [vid, n] of Object.entries(got)) if (videos[vid] && isFinite(n)) { videos[vid].views = n; videos[vid].viewsAt = Date.now(); }
      await save({ videos, settings: { ...settings, ytKeyError: "" } });
    });
    return { updated: Object.keys(got).length };
  } finally { refreshing = false; }
}

function progress({ vid, pos, dur }) {
  return mutate(async () => {
    const { videos } = await load("videos");
    const v = videos[vid];
    if (!v || !isFinite(pos)) return {};
    v.pos = Math.floor(pos);
    if (isFinite(dur) && dur > 0) v.dur = Math.floor(dur);
    v.lastPlayedAt = Date.now();
    if (v.dur && pos / v.dur > 0.92 && !v.watched) { v.watched = true; v.watchedAt = Date.now(); }
    await save({ videos });
    return {};
  });
}

function queueUpdate({ qid, items, index }) {
  return mutate(async () => {
    const { queues, videos, ytOrder } = await load("queues", "videos", "ytOrder");
    const sig = items.map((i) => i.vid).join(",");
    if (!queues[qid]) {
      // Same queue seen again (restored tab, reload, advanced a few videos): keep ONE entry.
      const ids = new Set(items.map((i) => i.vid));
      const twin = Object.values(queues).find((q) => {
        const shared = q.items.filter((i) => ids.has(i.vid)).length;
        return q.items.map((i) => i.vid).join(",") === sig || shared >= Math.max(1, Math.ceil(Math.min(q.items.length, items.length) * 0.6));
      });
      if (twin) qid = twin.qid;
    }
    const prev = queues[qid];
    queues[qid] = { qid, items, index, createdAt: prev?.createdAt || Date.now(), updatedAt: Date.now() };
    let touched = false;
    for (const it of items) {
      if (videos[it.vid] && videos[it.vid].queueId !== qid) { videos[it.vid].queueId = qid; touched = true; }
    }
    const orderChanged = !ytOrder.includes("q:" + qid);
    if (orderChanged) ytOrder.push("q:" + qid);
    await save({ queues, ...(touched ? { videos } : {}), ...(orderChanged ? { ytOrder } : {}) });
    return { qid };
  });
}

/* ---------- the Bin: removed videos and cleared queues, restorable ---------- */
const BIN_MAX = 50;
function binPush(bin, kind, item) {
  bin.unshift({ id: uid(), kind, item, removedAt: Date.now() });
  return bin.slice(0, BIN_MAX);
}

function queueCleared({ qid }) {
  return mutate(async () => {
    const { queues, bin } = await load("queues", "bin");
    const q = queues[qid];
    if (!q) return {};
    delete queues[qid];
    await save({ queues, bin: binPush(bin, "q", q) });
    return {};
  });
}

function removeVideo({ vid }) {
  return mutate(async () => {
    const { videos, bin } = await load("videos", "bin");
    const v = videos[vid];
    if (!v) return {};
    delete videos[vid];
    await save({ videos, bin: binPush(bin, "v", v) });
    return { ok: true };
  });
}

function restoreFromBin({ id, vid }) {
  return mutate(async () => {
    const { bin, videos, queues, ytOrder } = await load("bin", "videos", "queues", "ytOrder");
    const i = bin.findIndex((e) => (id ? e.id === id : e.kind === "v" && e.item.vid === vid));
    if (i < 0) return {};
    const [e] = bin.splice(i, 1);
    if (e.kind === "v") {
      videos[e.item.vid] = e.item;
      if (!ytOrder.includes("v:" + e.item.vid)) ytOrder.push("v:" + e.item.vid);
    } else {
      queues[e.item.qid] = { ...e.item, updatedAt: Date.now() };
      if (!ytOrder.includes("q:" + e.item.qid)) ytOrder.push("q:" + e.item.qid);
    }
    await save({ bin, videos, queues, ytOrder });
    return { ok: true, kind: e.kind };
  });
}

function deleteFromBin({ id, all }) {
  return mutate(async () => {
    const { bin } = await load("bin");
    await save({ bin: all ? [] : bin.filter((e) => e.id !== id) });
    return { ok: true };
  });
}

// One-time move of the old "recently cleared queues" into the Bin.
function migrateBin() {
  return mutate(async () => {
    const { queueTrash, bin } = await load("queueTrash", "bin");
    if (!queueTrash.length) return;
    const moved = queueTrash.map((q) => ({ id: uid(), kind: "q", item: (({ clearedAt, ...rest }) => rest)(q), removedAt: q.clearedAt || Date.now() }));
    await save({ bin: [...bin, ...moved].sort((a, b) => b.removedAt - a.removedAt).slice(0, BIN_MAX), queueTrash: [] });
  });
}

async function openQueue({ qid, fromVid }) {
  const { queues } = await load("queues");
  const q = queues[qid];
  if (!q) return { error: "Queue not found" };
  // Open the WHOLE queue (so YouTube shows it as a list), then the page jumps to the right video.
  let ids = q.items.map((i) => i.vid);
  const startVid = fromVid || ids[q.index || 0] || ids[0];
  if (fromVid && !ids.includes(fromVid)) ids = [fromVid, ...ids];
  ids = ids.slice(0, 50);
  const url = ids.length === 1
    ? `https://www.youtube.com/watch?v=${ids[0]}`
    : `https://www.youtube.com/watch_videos?video_ids=${ids.join(",")}`;
  const tab = await chrome.tabs.create({ url });
  const pending = await sessionGet("pendingQids", {});
  pending[tab.id] = { qid, startVid };
  await sessionSet({ pendingQids: pending });
  return { ok: true };
}

async function openVideo({ vid }) {
  const { videos, queues } = await load("videos", "queues");
  const v = videos[vid];
  if (v?.queueId && queues[v.queueId]) return openQueue({ qid: v.queueId, fromVid: vid });
  const t = v && !v.watched && v.pos > 10 ? `&t=${v.pos}s` : "";
  await chrome.tabs.create({ url: `https://www.youtube.com/watch?v=${vid}${t}` });
  return { ok: true };
}

/* ---------- movies & shortcuts ---------- */
function addMovie({ name, year = "", meta = "" }) {
  return mutate(async () => {
    name = String(name || "").trim();
    if (!name) return {};
    const { movies } = await load("movies");
    if (movies.some((m) => norm(m.name) === norm(name) && (!year || !m.year || m.year === year))) return { exists: true };
    const id = uid();
    movies.unshift({ id, name, year, meta, addedAt: Date.now(), watched: false });
    await save({ movies });
    fetchMovie({ id }); // poster, plot and cast in the background, once
    return { added: true };
  });
}

const fetching = new Set();
async function fetchMovie({ id, force }) {
  if (fetching.has(id)) return {};
  const { movies, settings } = await load("movies", "settings");
  const m = movies.find((x) => x.id === id);
  if (!m) return {};
  const needWiki = force || !m.details;
  const needTmdb = !!settings.tmdbKey && (force || !m.details?.tmdb);
  if (!needWiki && !needTmdb) return {};
  fetching.add(id);
  try {
    let details = needWiki ? await MovieInfo.get(m.name, m.year, m.meta) : m.details;
    if (needTmdb) {
      try { details = { ...details, tmdb: await MovieInfo.tmdb(m.name, m.year, `${m.meta || ""} ${details.description || ""}`, settings.tmdbKey) }; }
      catch (e) { details = { ...details, tmdb: { error: String(e.message || e), posters: [], backdrops: [], at: Date.now() } }; }
    }
    await mutate(async () => {
      const { movies } = await load("movies");
      const cur = movies.find((x) => x.id === id);
      if (cur) { cur.details = details; await save({ movies }); }
    });
    return { ok: true };
  } catch (e) {
    return { error: String(e.message || e) };
  } finally { fetching.delete(id); }
}

function addShortcut({ name, url }) {
  return mutate(async () => {
    const { shortcuts } = await load("shortcuts");
    if (shortcuts.some((s) => s.url === url)) return {};
    shortcuts.push({ name: String(name).slice(0, 40), url });
    await save({ shortcuts });
    return { ok: true };
  });
}

/* ---------- small generic edits from the Nook page ---------- */
function editList({ key, op, match, patch, item }) {
  return mutate(async () => {
    const r = await load(key);
    let data = r[key];
    if (Array.isArray(data)) {
      const i = data.findIndex((x) => Object.entries(match || {}).every(([k, v]) => x[k] === v));
      if (op === "remove" && i >= 0) data.splice(i, 1);
      if (op === "patch" && i >= 0) Object.assign(data[i], patch);
      if (op === "push") data.push(item);
      if (op === "unshift") data.unshift(item);
    } else {
      const k = match?.id;
      if (op === "remove") delete data[k];
      if (op === "patch" && data[k]) Object.assign(data[k], patch);
      if (op === "put") data[k] = item;
    }
    await save({ [key]: data });
    return { ok: true };
  });
}

function recordPerf({ name, ms, max }) {
  return mutate(async () => {
    const { perf } = await load("perf");
    const p = perf[name] || { n: 0, avg: 0, max: 0 };
    p.avg = (p.avg * p.n + ms) / (p.n + 1);
    p.n = Math.min(p.n + 1, 500);
    p.max = Math.max(p.max, max ?? ms);
    p.last = ms; p.at = Date.now();
    perf[name] = p;
    await save({ perf });
    return {};
  });
}

/* ---------- messages ---------- */
const handlers = {
  groups: groupsInfo,
  openSpace: ({ id }) => openSpace(id),
  closeSpace: ({ id }) => closeSpace(id),
  adoptGroup,
  closeGroup: ({ groupId }) => closeGroup(groupId),
  updateSpace,
  saveVideo, setViews, refreshViews, progress, queueUpdate, queueCleared, openQueue, openVideo, removeVideo, restoreFromBin, deleteFromBin,
  addMovie, addShortcut, editList, perf: recordPerf, fetchMovie,
  setOrder: ({ order }) => mutate(async () => { await save({ ytOrder: order }); return { ok: true }; }),
  fetchTitle: ({ vid }) => fetchTitle(vid),
  setSettings: ({ patch }) => mutate(async () => {
    const { settings, movies } = await load("settings", "movies");
    await save({ settings: { ...settings, ...patch } });
    if ("ytKey" in patch && patch.ytKey) setTimeout(() => refreshViews({ force: true }), 50);
    if ("tmdbKey" in patch && patch.tmdbKey !== settings.tmdbKey) {
      movies.forEach((m) => { if (m.details) delete m.details.tmdb; });
      await save({ movies });
    }
    applyClickMode();
    return { ok: true };
  }),
  hello: async (_m, sender) => {
    const pending = await sessionGet("pendingQids", {});
    const p = pending[sender.tab?.id];
    if (!p) return {};
    delete pending[sender.tab.id];
    await sessionSet({ pendingQids: pending });
    return typeof p === "string" ? { qid: p } : p;
  },
  importData: ({ data }) => mutate(async () => {
    const clean = {};
    for (const k of Object.keys(DEFAULTS)) if (data && data[k] !== undefined) clean[k] = data[k];
    await save(clean);
    return { ok: true, keys: Object.keys(clean) };
  }),
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const h = handlers[msg?.type];
  if (!h) return false;
  Promise.resolve(h(msg, sender)).then((r) => reply(r ?? {}), (e) => reply({ error: String(e?.message || e) }));
  return true;
});

/* ---------- badge, startup reminder, right-click menus ---------- */
async function updateBadge() {
  const { videos } = await load("videos");
  const n = Object.values(videos).filter((v) => !v.watched).length;
  await chrome.action.setBadgeBackgroundColor({ color: "#c9733f" });
  await chrome.action.setBadgeText({ text: n ? String(n) : "" });
}
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.videos) updateBadge(); });

function setupMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "nook-movie", title: "Save “%s” to Nook Movies", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "nook-video-link", title: "Save video to Nook", contexts: ["link"],
      targetUrlPatterns: ["https://www.youtube.com/watch*", "https://youtu.be/*", "https://www.youtube.com/shorts/*"] });
  });
}
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === "nook-movie") addMovie({ name: info.selectionText });
  if (info.menuItemId === "nook-video-link") { const vid = ytId(info.linkUrl); if (vid) saveVideo({ vid }); }
});

function dedupeQueues() {
  return mutate(async () => {
    const { queues } = await load("queues");
    const list = Object.values(queues).sort((a, b) => b.updatedAt - a.updatedAt);
    const keep = [];
    for (const q of list) {
      const ids = new Set(q.items.map((i) => i.vid));
      const dup = keep.find((k) => k.items.filter((i) => ids.has(i.vid)).length >= Math.max(1, Math.ceil(Math.min(k.items.length, q.items.length) * 0.6)));
      if (dup) delete queues[q.qid]; else keep.push(q);
    }
    if (keep.length !== list.length) await save({ queues });
  });
}
chrome.runtime.onInstalled.addListener(() => { setupMenus(); mutate(relink); updateBadge(); dedupeQueues(); migrateBin(); });
/* ---------- self-update: the updater copies new files into this folder; Nook notices and reloads ---------- */
// For an extension loaded from a folder, manifest.json is read fresh from disk, so a newer version
// there means the updater has finished copying (it writes the manifest last).
async function checkDiskVersion() {
  try {
    const disk = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
    const running = chrome.runtime.getManifest().version;
    if (disk.version && disk.version !== running) {
      console.log(`[Nook] ${running} -> ${disk.version}: reloading`);
      chrome.runtime.reload();
    }
  } catch {}
}
chrome.alarms.get("nook-disk-check").then((a) => { if (!a) chrome.alarms.create("nook-disk-check", { periodInMinutes: 10 }); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "nook-disk-check") checkDiskVersion(); });
checkDiskVersion();

chrome.runtime.onStartup.addListener(() => {
  mutate(relink);
  updateBadge();
  chrome.alarms.create("nook-nudge", { delayInMinutes: 1.5 }); // after Brave has settled
});

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== "nook-nudge") return;
  const { videos, queues, settings } = await load("videos", "queues", "settings");
  if (!settings.nudge) return;
  const waiting = Object.values(videos).filter((v) => !v.watched).sort((x, y) => x.addedAt - y.addedAt);
  const qn = Object.keys(queues).length;
  if (!waiting.length && !qn) return;
  const oldest = waiting[0];
  chrome.notifications.create("nook-nudge", {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: waiting.length ? `${waiting.length} video${waiting.length > 1 ? "s" : ""} waiting for you` : `${qn} saved queue${qn > 1 ? "s" : ""}`,
    message: oldest ? `Oldest: “${oldest.title}”, saved ${timeAgo(oldest.addedAt)}${oldest.lastPlayedAt ? "" : ", not started yet"}.` : "Pick up where you left off.",
    contextMessage: qn && waiting.length ? `Plus ${qn} saved queue${qn > 1 ? "s" : ""}` : "",
    priority: 0,
  });
});
chrome.notifications.onClicked.addListener((id) => {
  if (id !== "nook-nudge") return;
  chrome.tabs.create({ url: chrome.runtime.getURL("app.html?full=1#youtube") });
  chrome.notifications.clear(id);
});

/* ---------- click the toolbar icon: big overlay on the current page (or the small popup) ---------- */
async function applyClickMode() {
  const { settings } = await load("settings");
  await chrome.action.setPopup({ popup: settings.overlay ? "" : "app.html" });
}
applyClickMode();

chrome.action.onClicked.addListener(async (tab) => {
  // Only runs when overlay mode is on (otherwise the popup opens instead).
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["overlay.js"] });
  } catch {
    // Brave's own pages, the new-tab page and the web store can't host it: open Nook as a tab.
    chrome.tabs.create({ url: chrome.runtime.getURL("app.html?full=1") });
  }
});

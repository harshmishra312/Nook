const { COLORS, DEFAULTS, timeAgo, ytId, thumb, uid, norm, fmtViews } = Nook;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const send = (msg) => chrome.runtime.sendMessage(msg);
const params = new URLSearchParams(location.search);
const FULL = params.has("full");
const OVERLAY = params.has("overlay");
if (FULL) document.body.classList.add("full");
if (OVERLAY) document.body.classList.add("overlay");
// Close Nook after it opened something: the popup closes itself, the overlay asks the page to remove it.
function closeSelf() {
  if (OVERLAY) parent.postMessage({ nook: "close" }, "*");
  else if (!FULL) window.close();
}
const favicon = (url) => `/_favicon/?pageUrl=${encodeURIComponent(url)}&size=16`;

let S = structuredClone(DEFAULTS);
let G = { links: {}, groups: [] };
let view = location.hash.slice(1) || localStorage.getItem("nook.view") || "youtube";
const ui = { ytSort: localStorage.getItem("nook.ytSort") || "mine", yt: "waiting", movies: "towatch", editing: null, settings: false, sheet: null, viewer: null,
  addShortcut: false, addSpace: false, trash: false, confirmImport: null, movie: null, plotOpen: false, animateIn: false };
let drag = null, pendingRender = false;

/* ---------- data ---------- */
async function loadState() {
  const r = await chrome.storage.local.get(null);
  for (const k of Object.keys(DEFAULTS)) S[k] = r[k] ?? structuredClone(DEFAULTS[k]);
  S.settings = { ...DEFAULTS.settings, ...S.settings };
  ImgCache.configure(S.settings);
}
async function loadGroups() { G = (await send({ type: "groups" })) || G; }

let renderTimer;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || Object.keys(changes).every((k) => k === "imgIndex" || k === "perf")) return;
  clearTimeout(renderTimer);
  renderTimer = setTimeout(async () => { await loadState(); if (drag) pendingRender = true; else render(); }, 80);
});
const refreshGroups = () => { clearTimeout(renderTimer); renderTimer = setTimeout(async () => { await loadGroups(); render(); }, 150); };
chrome.tabGroups.onCreated.addListener(refreshGroups);
chrome.tabGroups.onUpdated.addListener(refreshGroups);
chrome.tabGroups.onRemoved.addListener(refreshGroups);

/* ---------- pictures kept on this PC ---------- */
// <img> with a remembered picture: shows instantly if already kept, otherwise loads once and is kept.
function cimg(src, owner, attrs = "") {
  if (!src) return "";
  const ready = ImgCache.peek(src);
  return `<img ${ready ? `src="${ready}"` : ""} data-src="${esc(src)}" data-owner="${esc(owner || "")}" ${attrs}>`;
}
function hydrate() {
  document.querySelectorAll("img[data-src]:not([src])").forEach((img) => {
    ImgCache.load(img.dataset.src, img.dataset.owner).then((u) => { if (u && !img.src) img.src = u; });
  });
}

/* ---------- updates (⚙) ---------- */
let updateInfoCache = null;
async function showUpdateInfo() {
  const el = () => $("#updateInfo");
  if (!updateInfoCache) {
    const mine = chrome.runtime.getManifest().version;
    const [latest, run] = await Promise.all([
      fetch("https://api.github.com/repos/harshmishra312/Nook/releases/latest").then((r) => (r.ok ? r.json() : null)).then((j) => j?.tag_name?.replace(/^v/, "")).catch(() => null),
      fetch(chrome.runtime.getURL("updater/last-run.json"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    const newer = latest && latest.localeCompare(mine, undefined, { numeric: true }) > 0;
    const auto = run
      ? (run.status === "error" ? `Auto-updates are on, but the last check failed: ${run.error}` : `Auto-updates are on · last checked ${timeAgo(Date.parse(run.at))}`)
      : `Auto-updates are off. Open the “updater” folder inside Nook and double-click “Turn on auto-updates”.`;
    updateInfoCache = `${latest ? (newer ? `Version ${latest} is out. ${run ? "It installs by itself shortly." : "Turn on auto-updates, or download it from Releases."}` : "You have the newest version.") : "Couldn't reach GitHub right now."} ${auto}`;
  }
  if (el()) el().textContent = updateInfoCache;
}

/* ---------- toast ---------- */
let toastTimer;
function toast(text, action) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(text)}</span>${action ? `<button>${esc(action.label)}</button>` : ""}`;
  t.classList.toggle("has-action", !!action);
  if (action) t.querySelector("button").onclick = () => { t.classList.remove("show"); action.run(); };
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), action ? 6000 : 2400);
}

/* ---------- views ---------- */
function renderSpaces() {
  const openMap = {};
  for (const [gid, sid] of Object.entries(G.links)) openMap[sid] = +gid;
  let html = `<div class="section-title">Your spaces<span class="spacer"></span>
    <button class="btn ghost" data-act="toggleAddSpace">＋ New</button></div>`;
  if (ui.addSpace) html += `<form class="addbar" data-form="addSpace"><input id="newSpaceName" placeholder="Name it, e.g. Office" autocomplete="off"><button class="btn primary">＋</button></form>`;
  html += `<p class="hint">Open a space and Nook keeps saving it as you add or close tabs. Close it and it waits here.</p>`;
  html += S.spaces.map((sp) => {
    const open = openMap[sp.id] != null;
    return `<article class="space ${open ? "is-open" : ""}" style="--c:${COLORS[sp.color] || COLORS.grey}">
      <div class="space-main">
        <div class="space-text"><h3>${esc(sp.name)}</h3>
          <p>${sp.tabs.length} tab${sp.tabs.length === 1 ? "" : "s"}${sp.updatedAt ? ` · saved ${timeAgo(sp.updatedAt)}` : ""}${open ? ` · <span class="live">open, auto-saving</span>` : ""}</p></div>
        <div class="space-actions">
          <button class="btn primary" data-act="openSpace" data-id="${sp.id}">${open ? "Go to" : "Open"}</button>
          ${open ? `<button class="btn" data-act="closeSpace" data-id="${sp.id}">Close</button>` : ""}
          <button class="icon-btn" data-act="editSpace" data-id="${sp.id}" title="Edit">✎</button>
        </div>
      </div>
      ${ui.editing === sp.id ? renderSpaceEditor(sp) : ""}
    </article>`;
  }).join("");

  const loose = G.groups.filter((g) => !G.links[g.id]);
  if (loose.length) {
    html += `<div class="section-title">Open groups Nook isn't keeping</div>
      <p class="hint">Turn one into a space, or move its tabs into your Movies or YouTube lists.</p>`;
    html += loose.map((g) => `<div class="group-row" style="--c:${COLORS[g.color] || COLORS.grey}">
      <span class="dot"></span><span class="name">${esc(g.title || "Unnamed group")} <small>${g.count} tabs</small></span>
      <button class="btn" data-act="adopt" data-as="space" data-gid="${g.id}">Keep as space</button>
      <button class="btn" data-act="adopt" data-as="movies" data-gid="${g.id}">→ Movies</button>
      <button class="btn" data-act="adopt" data-as="youtube" data-gid="${g.id}">→ YouTube</button>
    </div>`).join("");
  }
  return html;
}

function renderSpaceEditor(sp) {
  return `<div class="editor">
    <div class="row"><input type="text" id="spName-${sp.id}" data-space="${sp.id}" value="${esc(sp.name)}" autocomplete="off">
      <div class="swatches">${Object.entries(COLORS).map(([k, c]) =>
        `<button class="swatch ${sp.color === k ? "on" : ""}" style="background:${c}" title="${k}" data-act="spaceColor" data-id="${sp.id}" data-color="${k}"></button>`).join("")}</div></div>
    ${sp.tabs.length ? `<ul class="tablist">${sp.tabs.map((t, i) => `<li><img src="${favicon(t.url)}" alt=""><span title="${esc(t.url)}">${esc(t.title || t.url)}</span>
      <button class="icon-btn" data-act="removeSpaceTab" data-id="${sp.id}" data-i="${i}" title="Remove from space">✕</button></li>`).join("")}</ul>` : `<p class="hint">No tabs yet. Open the space and add some.</p>`}
    <div class="row">
      ${sp.prev ? `<button class="btn" data-act="undoSpace" data-id="${sp.id}">Undo last change</button>` : ""}
      <span style="flex:1"></span>
      <button class="btn danger" data-act="deleteSpace" data-id="${sp.id}">Delete space</button>
      <button class="btn primary" data-act="editSpace" data-id="${sp.id}">Done</button>
    </div>
  </div>`;
}

function ytItems() {
  const pos = new Map(S.ytOrder.map((k, i) => [k, i]));
  const items = [
    ...Object.values(S.videos).map((v) => ({ key: "v:" + v.vid, v, at: v.addedAt })),
    // A queue that contains a video you saved is shown on that video's card, not as a second card.
    ...Object.values(S.queues).filter((q) => !q.items.some((i) => S.videos[i.vid])).map((q) => ({ key: "q:" + q.qid, q, at: q.createdAt })),
  ];
  // Saved order; anything older than the order list goes by the time it was saved.
  const rank = (it) => (pos.has(it.key) ? pos.get(it.key) : -1e6 + it.at / 1e7);
  return items.sort((a, b) => rank(a) - rank(b));
}

function renderYoutube() {
  const all = ytItems();
  const waiting = Object.values(S.videos).filter((v) => !v.watched).sort((a, b) => a.addedAt - b.addedAt);
  const qn = Object.keys(S.queues).length;
  const queueOf = (v) => (v.queueId && S.queues[v.queueId]) || Object.values(S.queues).find((q) => q.items.some((i) => i.vid === v.vid));
  renderVideo.queueOf = queueOf;
  let html = `<form class="addbar" data-form="addVideo"><input id="ytInput" placeholder="Paste a YouTube link to save it…" autocomplete="off"><button class="btn primary" title="Save">＋</button></form>`;
  if (waiting.length || qn) {
    const fresh = waiting.filter((v) => !v.lastPlayedAt).length;
    html += `<div class="waiting">🍵 <span>${waiting.length ? `<b>${waiting.length}</b> waiting for you · oldest saved ${timeAgo(waiting[0].addedAt)}${fresh ? ` · ${fresh} not started` : ""}` : ""}${qn ? `${waiting.length ? " · " : ""}<b>${qn}</b> queue${qn > 1 ? "s" : ""}` : ""}</span></div>`;
  }
  html += `<div class="shortcuts">${S.shortcuts.map((s, i) => `<span class="shortcut"><a href="#" data-act="openUrl" data-url="${esc(s.url)}" style="color:inherit;text-decoration:none">${esc(s.name)} ↗</a>
      <button class="x" data-act="removeShortcut" data-i="${i}" title="Remove">✕</button></span>`).join("")}
    <button class="chip" data-act="toggleAddShortcut">＋ link</button></div>`;
  if (ui.addShortcut) html += `<form class="addbar" data-form="addShortcut" style="margin-top:6px"><input id="scName" placeholder="Name (e.g. Anime)" style="max-width:120px" autocomplete="off"><input id="scUrl" placeholder="https://…" autocomplete="off"><button class="btn primary">＋</button></form>`;

  let list = all.filter((it) => (ui.yt === "waiting" ? (it.q || !it.v.watched) : ui.yt === "watched" ? (it.v && it.v.watched) : true));
  const viewsOf = (it) => (it.v ? it.v.views : null);
  if (ui.ytSort === "new") list = [...list].sort((a, b) => b.at - a.at);
  else if (ui.ytSort === "old") list = [...list].sort((a, b) => a.at - b.at);
  else if (ui.ytSort === "views" || ui.ytSort === "fewest") {
    const dir = ui.ytSort === "views" ? -1 : 1;
    // videos without a view count yet go to the end either way
    list = [...list].sort((a, b) => (viewsOf(a) == null) - (viewsOf(b) == null) || dir * ((viewsOf(a) || 0) - (viewsOf(b) || 0)));
  }
  const noViews = list.filter((it) => it.v && it.v.views == null).length;
  const canDrag = ui.ytSort === "mine";
  html += `<div class="section-title">Saved<span class="spacer"></span>
    <div class="chips">${[["waiting", "To watch"], ["watched", "Watched"], ["bin", `🗑 Bin${S.bin.length ? ` (${S.bin.length})` : ""}`], ["all", "All"]].map(([k, l]) =>
      `<button class="chip ${ui.yt === k ? "on" : ""}" data-act="ytFilter" data-v="${k}">${l}</button>`).join("")}</div></div>`;
  if (ui.yt === "bin") {
    if (!S.bin.length) return html + `<div class="empty"><b>The bin is empty</b>Videos you remove and queues you clear land here, so a mistake is one click to undo.</div>`;
    return html + `<p class="hint" style="display:flex;align-items:center;gap:8px">Removed videos and cleared queues. Restore puts them back where they were in your list. The last ${50} are kept.
      <span style="flex:1"></span><button class="btn danger" data-act="emptyBin">${ui.confirmEmpty ? "Sure? Click again" : "Empty bin"}</button></p>
      <div class="grid">${S.bin.map(renderBinItem).join("")}</div>`;
  }
  if (!list.length) {
    html += `<div class="empty"><b>${all.length ? "Nothing here" : "Nothing saved yet"}</b>Click “＋ Save to Nook” above any YouTube video title, paste a link, or make a queue on YouTube.</div>`;
  } else {
    const sortHint = canDrag ? "Your order. Grab ⠿ to move one anywhere."
      : ui.ytSort === "new" ? "Newest saved first." : ui.ytSort === "old" ? "Oldest saved first."
      : `${ui.ytSort === "views" ? "Most" : "Fewest"} views first.${noViews ? ` ${noViews} video${noViews > 1 ? "s" : ""} without a view count yet ${noViews > 1 ? "sit" : "sits"} at the end. Open them once on YouTube${S.settings.ytKey ? "" : ", or add a free YouTube key in ⚙ to fill them all in"}.` : ""}`;
    html += `<div class="sortbar"><span class="hint" style="margin:0">${sortHint}</span><span class="spacer"></span>
      <label class="sortlabel">Sort <select id="ytSort">${[["mine", "My order"], ["new", "Newest first"], ["old", "Oldest first"], ["views", "Most views"], ["fewest", "Fewest views"]].map(([k, l]) =>
        `<option value="${k}" ${ui.ytSort === k ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <div class="grid ${canDrag ? "" : "no-drag"}" id="ytGrid">${list.map((it) => (it.q ? renderQueueCard(it.q) : renderVideo(it.v))).join("")}</div>`;
  }
  return html;
}

function renderQueueCard(q) {
  const cur = q.items[q.index] || q.items[0];
  return `<article class="vcard qcard" data-key="q:${q.qid}" data-act="openQueue" data-qid="${q.qid}" tabindex="0">
    <span class="grip" data-grip data-act="noop" title="Drag to move">⠿</span>
    <div class="thumb"><img loading="lazy" src="${thumb(cur.vid)}" alt=""><span class="qbadge">▤ Queue · ${q.items.length}</span></div>
    <div class="vbody"><h4 title="${esc(cur.title)}">${esc(cur.title || cur.vid)}</h4>
      <p class="ch">Queue of ${q.items.length} video${q.items.length > 1 ? "s" : ""} · click to resume</p>
      <p class="when">saved ${timeAgo(q.createdAt)} · updated ${timeAgo(q.updatedAt)}</p>
      <button class="linkish" data-act="showQueue" data-qid="${q.qid}">See the ${q.items.length} videos</button></div>
    <div class="vactions"><button class="icon-btn" data-act="deleteQueue" data-qid="${q.qid}" title="Forget this queue">✕</button></div>
  </article>`;
}

// The queue's videos in a sheet over Nook (so the grid never stretches).
function renderSheet() {
  const q = S.queues[ui.sheet];
  if (!q) { ui.sheet = null; return ""; }
  return `<div class="scrim" data-act="closeSheet"></div>
  <section class="sheet" role="dialog" aria-label="Queue">
    <header><div><span class="eyebrow">Queue · ${q.items.length} videos</span><h3>Pick where to start</h3></div>
      <button class="btn primary" data-act="openQueue" data-qid="${q.qid}">▶ Resume</button>
      <button class="icon-btn" data-act="closeSheet" title="Close">✕</button></header>
    <ol class="q-list">${q.items.map((it, i) => `<li class="${i === q.index ? "now" : ""}" data-act="openQueueAt" data-qid="${q.qid}" data-vid="${it.vid}">
      <span class="n">${i === q.index ? "▶" : i + 1}</span><img src="${thumb(it.vid, "mqdefault")}" alt=""><span class="t">${esc(it.title || it.vid)}</span></li>`).join("")}</ol>
  </section>`;
}

function renderBinItem(e) {
  const isQ = e.kind === "q";
  const cur = isQ ? (e.item.items[e.item.index] || e.item.items[0]) : e.item;
  return `<article class="vcard cleared">
    <div class="thumb"><img loading="lazy" src="${thumb(cur.vid)}" alt="">${isQ ? `<span class="qbadge">▤ Queue · ${e.item.items.length}</span>` : ""}</div>
    <div class="vbody"><h4 title="${esc(cur.title)}">${esc(cur.title || cur.vid)}</h4>
      <p class="ch">${isQ ? `Queue of ${e.item.items.length} videos` : esc(e.item.channel || "Video")}</p>
      <p class="when">${isQ ? "cleared" : "removed"} ${timeAgo(e.removedAt)}</p>
      <div class="row-btns"><button class="btn primary" data-act="restoreBin" data-id="${e.id}">Restore</button>
        <button class="btn" data-act="deleteBin" data-id="${e.id}">Delete forever</button></div></div>
  </article>`;
}

function renderVideo(v) {
  const pct = v.dur && v.pos ? Math.min(100, (v.pos / v.dur) * 100) : 0;
  const q = renderVideo.queueOf ? renderVideo.queueOf(v) : null;
  const played = v.lastPlayedAt ? `played ${timeAgo(v.lastPlayedAt)}` : `<span class="fresh">not started</span>`;
  return `<article class="vcard ${v.watched ? "watched" : ""}" data-key="v:${v.vid}" data-act="openVideo" data-vid="${v.vid}" tabindex="0">
    <span class="grip" data-grip data-act="noop" title="Drag to move">⠿</span>
    <div class="thumb"><img loading="lazy" src="${thumb(v.vid)}" alt="">${q ? `<span class="qbadge">▤ Queue · ${q.items.length}</span>` : ""}
      ${pct ? `<span class="bar" style="width:${pct}%"></span>` : ""}</div>
    <div class="vbody"><h4 title="${esc(v.title)}">${esc(v.title)}</h4>
      ${v.channel ? `<p class="ch">${esc(v.channel)}</p>` : ""}
      <p class="when">${v.views != null ? `${fmtViews(v.views)} · ` : ""}saved ${timeAgo(v.addedAt)} · ${v.watched ? "watched ✓" : played}</p>
      ${q ? `<button class="linkish" data-act="showQueue" data-qid="${q.qid}">▤ Its queue · ${q.items.length} videos</button>` : ""}</div>
    <div class="vactions">
      <button class="icon-btn" data-act="toggleWatched" data-vid="${v.vid}" title="${v.watched ? "Mark as not watched" : "Mark as watched"}">${v.watched ? "↺" : "✓"}</button>
      <button class="icon-btn" data-act="removeVideo" data-vid="${v.vid}" title="Remove">✕</button>
    </div>
  </article>`;
}

const fetchAsked = new Set();
function wantDetails(m) {
  const missing = !m.details || (S.settings.tmdbKey && !m.details.tmdb);
  if (!missing || fetchAsked.has(m.id)) return;
  fetchAsked.add(m.id);
  send({ type: "fetchMovie", id: m.id });
}

function poster(m, cls = "mposter") {
  const p = m.details?.posterThumb || m.details?.tmdb?.posters?.[0];
  return `<div class="${cls}">${p ? cimg(p, m.id, 'alt=""') : `<span>🎬</span>`}</div>`;
}

function renderMovies() {
  if (ui.movie) {
    const m = S.movies.find((x) => x.id === ui.movie);
    if (m) return renderMovieDetail(m);
    ui.movie = null;
  }
  const all = S.movies;
  const list = all.filter((m) => (ui.movies === "towatch" ? !m.watched : ui.movies === "watched" ? m.watched : true));
  list.slice(0, 12).forEach(wantDetails);
  let html = `<div class="${ui.backAnim ? "list-back" : ""}"><form class="addbar" data-form="addMovie"><input id="movieInput" placeholder="Add a movie or show…" autocomplete="off"><button class="btn primary">＋</button></form>
    <p class="hint">Search a movie on Google and Nook offers to save it. Or select text → right-click → “Save to Nook Movies”.</p>
    <div class="section-title">${all.filter((m) => !m.watched).length} to watch<span class="spacer"></span>
      <div class="chips">${[["towatch", "To watch"], ["watched", "Watched"], ["all", "All"]].map(([k, l]) =>
        `<button class="chip ${ui.movies === k ? "on" : ""}" data-act="movieFilter" data-v="${k}">${l}</button>`).join("")}</div></div>`;
  ui.backAnim = false;
  if (!list.length) return html + `<div class="empty"><b>${all.length ? "Nothing here" : "Your movie list is empty"}</b>Add one above, or move your old “M” tab group in from Spaces.</div></div>`;
  return html + list.map((m) => `<div class="movie ${m.watched ? "done" : ""}" data-act="openMovie" data-id="${m.id}" tabindex="0">
    ${poster(m)}
    <div class="mtext"><b>${esc(m.name)}</b>${m.year ? ` <span style="color:var(--faint)">${esc(m.year)}</span>` : ""}
      <small>${esc(m.meta || m.details?.description || "")}${m.meta || m.details?.description ? " · " : ""}added ${timeAgo(m.addedAt)}</small></div>
    <button class="check ${m.watched ? "on" : ""}" data-act="toggleMovie" data-id="${m.id}" title="${m.watched ? "Mark not watched" : "Mark watched"}">${m.watched ? "✓" : ""}</button>
    <button class="icon-btn" data-act="googleMovie" data-id="${m.id}" title="Open the Google page">G↗</button>
    <button class="icon-btn" data-act="removeMovie" data-id="${m.id}" title="Remove">✕</button>
  </div>`).join("") + `</div>`;
}

function renderMovieDetail(m) {
  const d = m.details;
  wantDetails(m);
  const t = d?.tmdb || {};
  const sub = [m.year, d?.runtime, ...(d?.genres || []).slice(0, 2)].filter(Boolean).join(" · ") || m.meta || "";
  const heroPoster = t.posters?.[0] || d?.poster;
  const anim = ui.animateIn ? "enter" : ui.leaving ? "leaving" : "";
  ui.animateIn = false; // slide in once; later refreshes don't replay it
  let html = `<div class="detail ${anim}">
    <button class="back" data-act="closeMovie">‹ Movies</button>
    <div class="hero">
      <div class="poster-big" ${heroPoster ? `data-act="viewImage" data-list="posters" data-i="0"` : ""}>${heroPoster ? cimg(heroPoster, m.id, 'alt=""') : `<span>🎬</span>`}</div>
      <div class="hero-text">
        <h2>${esc(m.name)}</h2>
        ${sub ? `<p class="sub">${esc(sub)}</p>` : ""}
        ${d?.description || d?.director ? `<p class="desc">${esc(d.description || "")}${d.director && !(d.description || "").includes(d.director) ? `${d.description ? " · " : ""}directed by ${esc(d.director)}` : ""}</p>` : ""}
        <div class="row">
          <button class="btn ${m.watched ? "" : "primary"}" data-act="toggleMovie" data-id="${m.id}">${m.watched ? "✓ Watched" : "Mark watched"}</button>
          <button class="btn" data-act="googleMovie" data-id="${m.id}">Google page ↗</button>
          ${d?.wikiUrl ? `<button class="btn ghost" data-act="openUrl" data-url="${esc(d.wikiUrl)}">Wikipedia ↗</button>` : ""}
        </div>
      </div>
    </div>`;
  if (!d) {
    html += `<div class="skeleton"><i></i><i></i><i style="width:60%"></i></div><p class="hint">Fetching poster, story and cast… (only the first time)</p>`;
  } else if (d.notFound) {
    html += `<div class="empty"><b>Couldn't find details for this one</b>The Google page still works. <button class="btn" data-act="refetchMovie" data-id="${m.id}">Try again</button></div>`;
  } else {
    const plot = d.plot || t.overview;
    if (plot) {
      const paras = plot.split(/\n\n/).map((p) => `<p>${esc(p)}</p>`).join("");
      html += `<h3>Story</h3><div class="plot ${ui.plotOpen ? "open" : ""}">${paras}</div>
        <button class="linkish" data-act="togglePlot">${ui.plotOpen ? "Show less" : "Read more"}</button>`;
    }
    if (d.cast?.length) {
      html += `<h3>Cast</h3><div class="cast">${d.cast.map((c) => `<div class="person">
        <div class="ph">${c.photo ? cimg(c.photo, m.id, 'alt=""') : esc(c.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</div>
        <span>${esc(c.name)}</span></div>`).join("")}</div>`;
    }
    const posters = movieImages(m).posters, scenes = movieImages(m).scenes;
    if (posters.length) html += `<h3>Poster${posters.length > 1 ? "s" : ""}</h3><div class="posters">${posters.map((u, i) => `<button class="pic" data-act="viewImage" data-list="posters" data-i="${i}">${cimg(u, m.id, 'alt=""')}</button>`).join("")}</div>`;
    if (scenes.length) html += `<h3>Scenes</h3><div class="shots">${scenes.map((u, i) => `<button class="pic" data-act="viewImage" data-list="scenes" data-i="${i}">${cimg(u, m.id, 'alt=""')}</button>`).join("")}</div>`;
    if (!posters.length && !scenes.length) html += `<h3>Images</h3><p class="hint">No images found for this one.</p>`;
    else if (!scenes.length && !t.posters?.length) {
      html += `<p class="hint">${t.error ? `TMDB: ${esc(t.error)}. Check the key in ⚙.` : S.settings.tmdbKey ? "No more images found for this one." : `Only one poster so far. Add a free TMDB key in ⚙ for more posters and scenes.`}</p>`;
    }
    html += `<p class="credit">Story &amp; cast from Wikipedia/Wikidata${t.posters ? " · pictures from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB" : ""}.</p>`;
  }
  return html + `</div>`;
}

function movieImages(m) {
  const d = m.details || {}, t = d.tmdb || {};
  const posters = t.posters?.length ? t.posters : d.poster ? [d.poster] : [];
  return { posters, scenes: t.backdrops || [] };
}

function renderViewer() {
  const v = ui.viewer;
  if (!v) return "";
  const m = S.movies.find((x) => x.id === v.movie);
  const list = m ? movieImages(m)[v.list] : [];
  if (!list.length) { ui.viewer = null; return ""; }
  const i = Math.max(0, Math.min(v.i, list.length - 1));
  return `<div class="viewer" data-act="closeViewer">
    <button class="icon-btn vclose" data-act="closeViewer" title="Close (Esc)">✕</button>
    ${list.length > 1 ? `<button class="vnav prev" data-act="viewStep" data-d="-1" title="Previous (←)">‹</button>` : ""}
    <figure data-act="noop">${cimg(list[i], v.movie, 'alt=""')}<figcaption>${v.list === "posters" ? "Poster" : "Scene"} ${i + 1} of ${list.length}</figcaption></figure>
    ${list.length > 1 ? `<button class="vnav next" data-act="viewStep" data-d="1" title="Next (→)">›</button>` : ""}
  </div>`;
}

function renderSettings() {
  const st = S.settings;
  const sw = (k, title, desc) => `<div class="setting"><div><b>${title}</b><small>${desc}</small></div>
    <button class="switch ${st[k] ? "on" : ""}" data-act="setting" data-k="${k}" aria-pressed="${!!st[k]}"></button></div>`;
  const p = (name, label) => {
    const x = S.perf[name];
    return x ? `<div class="setting"><div><b>${label}</b><small class="cost">average ${x.avg.toFixed(2)} ms · slowest ${x.max.toFixed(2)} ms · ${x.n} checks · last ${timeAgo(x.at)}</small></div></div>`
      : `<div class="setting"><div><b>${label}</b><small>No data yet. It appears after you use the page.</small></div></div>`;
  };
  return `<div class="section-title">Settings<span class="spacer"></span><button class="btn ghost" data-act="closeSettings">Back</button></div>
    ${sw("overlay", "Open big, over the page", "Clicking the Nook icon (or Alt+N) opens Nook as a large panel on top of the page you're on. Off = the small popup.")}
    ${sw("nudge", "Startup reminder", "A minute and a half after Brave starts, a small note lists videos still waiting.")}
    ${sw("sleepOnOpen", "Open spaces lightly", "When a space opens, only the first tab loads. The rest load when you click them.")}
    ${sw("moviePrompt", "Movie prompt on Google", "Offer to save a movie or show when Google shows its info panel.")}
    <div class="section-title">Movie pictures</div>
    <div class="setting"><div><b>Keep movie pictures on this PC</b><small>Posters, cast photos and scenes load once, then open instantly. Up to the space below; the least-used go first. Removing a movie removes its pictures.</small></div>
      <button class="switch ${st.imgCache !== false ? "on" : ""}" data-act="setting" data-k="imgCache"></button></div>
    <div class="setting"><div><b>Space for pictures</b><small id="cacheUse">Using …</small></div>
      <select id="cacheMB">${[50, 150, 300, 600].map((n) => `<option value="${n}" ${(st.imgCacheMB || 150) === n ? "selected" : ""}>${n} MB</option>`).join("")}</select>
      <button class="btn" data-act="clearCache">Clear</button></div>
    <div class="setting"><div><b>More posters &amp; scenes (TMDB)</b><small>Free: make an account at themoviedb.org → Settings → API → copy the “API Key” or “Read Access Token” and paste it here.</small></div></div>
    <form class="addbar" data-form="tmdbKey"><input id="tmdbKey" type="password" placeholder="${st.tmdbKey ? "Key saved ✓ (paste a new one to replace)" : "Paste your TMDB key"}" autocomplete="off">
      <button class="btn primary">Save</button>${st.tmdbKey ? `<button class="btn" type="button" data-act="removeTmdb">Remove</button>` : ""}
      <button class="btn ghost" type="button" data-act="openUrl" data-url="https://www.themoviedb.org/settings/api">Get a key ↗</button></form>
    <div class="section-title">YouTube view counts</div>
    <div class="setting"><div><b>View counts for every saved video (optional)</b><small>Nook already notes the views whenever you open a saved video. A free YouTube Data API key fills in the rest and refreshes them once a day: Google Cloud Console → create a project → enable “YouTube Data API v3” → Credentials → Create API key.${st.ytKeyError ? ` <span style="color:var(--red)">Last error: ${esc(st.ytKeyError)}</span>` : ""}</small></div></div>
    <form class="addbar" data-form="ytKey"><input id="ytKey" type="password" placeholder="${st.ytKey ? "Key saved ✓ (paste a new one to replace)" : "Paste your YouTube API key"}" autocomplete="off">
      <button class="btn primary">Save</button>${st.ytKey ? `<button class="btn" type="button" data-act="removeYtKey">Remove</button>` : ""}
      <button class="btn ghost" type="button" data-act="openUrl" data-url="https://console.cloud.google.com/apis/library/youtube.googleapis.com">Get a key ↗</button></form>
    <div class="section-title">Updates</div>
    <div class="setting"><div><b>Nook ${esc(chrome.runtime.getManifest().version)}</b><small id="updateInfo">Checking GitHub…</small></div>
      <button class="btn ghost" type="button" data-act="openUrl" data-url="https://github.com/harshmishra312/Nook/releases">Releases ↗</button></div>
    <div class="section-title">Cost check (measured on this PC)</div>
    ${p("google", "Google search check (once per search)")}
    ${p("youtube", "YouTube check (every 3 s, only while visible)")}
    <div class="section-title">Backup</div>
    <div class="setting"><div><b>Your data lives inside Brave</b><small>Export a copy now and then. Import replaces everything.</small></div>
      <button class="btn" data-act="export">Export</button>
      <button class="btn ${ui.confirmImport ? "danger" : ""}" data-act="import">${ui.confirmImport ? "Replace all?" : "Import"}</button></div>`;
}

function render() {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", !ui.settings && b.dataset.view === view));
  // keep whatever you were typing when the page refreshes
  const a = document.activeElement;
  const keep = a && a.id && a.tagName === "INPUT" ? { id: a.id, v: a.value, s: a.selectionStart } : null;
  const fields = {};
  document.querySelectorAll("main input[id]").forEach((i) => (fields[i.id] = i.value));
  const scroll = $("main").scrollTop;
  $("#view").innerHTML = ui.settings ? renderSettings()
    : view === "spaces" ? renderSpaces() : view === "movies" ? renderMovies() : renderYoutube();
  for (const [id, v] of Object.entries(fields)) { const el = document.getElementById(id); if (el && !el.dataset.space) el.value = v; }
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.value = keep.v; el.focus(); try { el.setSelectionRange(keep.s, keep.s); } catch {} } }
  $("main").scrollTop = scroll;
  let layer = $("#layer");
  if (!layer) { layer = document.createElement("div"); layer.id = "layer"; document.body.appendChild(layer); }
  layer.innerHTML = (ui.sheet ? renderSheet() : "") + renderViewer();
  hydrate();
  if (ui.settings) showUpdateInfo();
  if (ui.settings) ImgCache.usageMB().then((mb) => { const el = $("#cacheUse"); if (el) el.textContent = `Using ${mb.toFixed(1)} MB right now`; });
}

/* ---------- actions ---------- */
const space = (id) => S.spaces.find((s) => s.id === id);

const actions = {
  async openSpace(d) { const r = await send({ type: "openSpace", id: d.id }); if (r?.opened) toast(`Opened ${r.opened} tab${r.opened > 1 ? "s" : ""}`); closeSelf(); },
  async closeSpace(d) { const r = await send({ type: "closeSpace", id: d.id }); await loadGroups(); render(); if (r?.closed) toast(`Closed ${r.closed} tabs. Saved for next time.`); },
  editSpace(d) { ui.editing = ui.editing === d.id ? null : d.id; render(); },
  spaceColor(d) { send({ type: "updateSpace", id: d.id, patch: { color: d.color } }); },
  removeSpaceTab(d) { const sp = space(d.id); const tabs = sp.tabs.filter((_, i) => i !== +d.i); send({ type: "updateSpace", id: d.id, patch: { tabs, prev: sp.tabs } }); },
  undoSpace(d) { const sp = space(d.id); send({ type: "updateSpace", id: d.id, patch: { tabs: sp.prev, prev: sp.tabs } }); },
  async deleteSpace(d) {
    const sp = space(d.id);
    await send({ type: "editList", key: "spaces", op: "remove", match: { id: d.id } });
    ui.editing = null;
    toast(`Deleted “${sp.name}”`, { label: "Undo", run: () => send({ type: "editList", key: "spaces", op: "push", item: sp }) });
  },
  toggleAddSpace() { ui.addSpace = !ui.addSpace; render(); $("#newSpaceName")?.focus(); },
  async adopt(d) {
    const g = G.groups.find((x) => x.id === +d.gid);
    const r = await send({ type: "adoptGroup", groupId: +d.gid, as: d.as });
    await loadGroups(); render();
    if (d.as === "space") return toast(`“${r.name}” is now a space and auto-saves`);
    const what = d.as === "movies" ? `${r.added} movie${r.added === 1 ? "" : "s"}` : `${r.added} video${r.added === 1 ? "" : "s"}${r.links ? ` + ${r.links} link${r.links > 1 ? "s" : ""}` : ""}`;
    toast(`Moved ${what} in from “${g?.title || "group"}”`, { label: "Close the group", run: async () => { await send({ type: "closeGroup", groupId: +d.gid }); await loadGroups(); render(); } });
  },

  noop() {},
  async openVideo(d) { await send({ type: "openVideo", vid: d.vid }); closeSelf(); },
  toggleWatched(d) { const v = S.videos[d.vid]; send({ type: "editList", key: "videos", op: "patch", match: { id: d.vid }, patch: { watched: !v.watched, watchedAt: v.watched ? null : Date.now() } }); },
  removeVideo(d) {
    send({ type: "removeVideo", vid: d.vid });
    toast("Moved to the Bin", { label: "Undo", run: () => send({ type: "restoreFromBin", vid: d.vid }) });
  },
  ytFilter(d) { ui.yt = d.v; render(); },
  showQueue(d) { ui.sheet = d.qid; render(); },
  closeSheet() { ui.sheet = null; render(); },
  async openQueue(d) { ui.sheet = null; await send({ type: "openQueue", qid: d.qid }); closeSelf(); render(); },
  async openQueueAt(d) { ui.sheet = null; await send({ type: "openQueue", qid: d.qid, fromVid: d.vid }); closeSelf(); render(); },
  deleteQueue(d) { send({ type: "queueCleared", qid: d.qid }); toast("Queue moved to the Bin"); },
  async restoreBin(d) { const r = await send({ type: "restoreFromBin", id: d.id }); toast(r?.kind === "q" ? "Queue restored" : "Video restored"); },
  deleteBin(d) { send({ type: "deleteFromBin", id: d.id }); },
  emptyBin() {
    if (!ui.confirmEmpty) { ui.confirmEmpty = true; render(); setTimeout(() => { ui.confirmEmpty = false; render(); }, 3000); return; }
    ui.confirmEmpty = false; send({ type: "deleteFromBin", all: true }); toast("Bin emptied");
  },
  toggleAddShortcut() { ui.addShortcut = !ui.addShortcut; render(); $("#scName")?.focus(); },
  removeShortcut(d) { const s = S.shortcuts[+d.i]; send({ type: "editList", key: "shortcuts", op: "remove", match: { url: s.url } }); },
  openUrl(d) { chrome.tabs.create({ url: d.url }); },
  openMovie(d) { ui.movie = d.id; ui.plotOpen = false; ui.leaving = false; ui.animateIn = true; render(); $("main").scrollTop = 0; },
  viewImage(d) { ui.viewer = { movie: ui.movie, list: d.list, i: +d.i }; render(); },
  viewStep(d) { if (!ui.viewer) return; const m = S.movies.find((x) => x.id === ui.viewer.movie); const n = movieImages(m)[ui.viewer.list].length; ui.viewer.i = (ui.viewer.i + +d.d + n) % n; render(); },
  closeViewer() { ui.viewer = null; render(); },
  async clearCache() { await ImgCache.clear(); toast("Pictures cleared. They'll load again when needed."); render(); },
  removeYtKey() { send({ type: "setSettings", patch: { ytKey: "", ytKeyError: "" } }); toast("YouTube key removed"); },
  removeTmdb() { send({ type: "setSettings", patch: { tmdbKey: "" } }); toast("TMDB key removed"); },
  closeMovie() {
    ui.leaving = true; render();
    setTimeout(() => { ui.movie = null; ui.leaving = false; ui.backAnim = true; render(); }, 200);
  },
  togglePlot() { ui.plotOpen = !ui.plotOpen; render(); },
  refetchMovie(d) { fetchAsked.delete(d.id); send({ type: "editList", key: "movies", op: "patch", match: { id: d.id }, patch: { details: null } }).then(() => send({ type: "fetchMovie", id: d.id, force: true })); },

  movieFilter(d) { ui.movies = d.v; render(); },
  toggleMovie(d) { const m = S.movies.find((x) => x.id === d.id); send({ type: "editList", key: "movies", op: "patch", match: { id: d.id }, patch: { watched: !m.watched } }); },
  googleMovie(d) {
    const m = S.movies.find((x) => x.id === d.id);
    const kind = /season|episode|series/i.test(m.meta || "") ? "" : " movie";
    chrome.tabs.create({ url: `https://www.google.com/search?q=${encodeURIComponent(m.name + (m.year ? " " + m.year : "") + kind)}` });
  },
  removeMovie(d) {
    const i = S.movies.findIndex((x) => x.id === d.id); const m = S.movies[i];
    send({ type: "editList", key: "movies", op: "remove", match: { id: d.id } });
    setTimeout(() => { if (!S.movies.some((x) => x.id === d.id)) ImgCache.forget(d.id); }, 7000); // after the Undo window
    toast(`Removed “${m.name}”`, { label: "Undo", run: () => send({ type: "editList", key: "movies", op: "unshift", item: m }) });
  },

  setting(d) { send({ type: "setSettings", patch: { [d.k]: !S.settings[d.k] } }); },
  closeSettings() { ui.settings = false; render(); },
  async export() {
    const data = await chrome.storage.local.get(null);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = `nook-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  },
  import() {
    if (!ui.confirmImport) { ui.confirmImport = true; render(); setTimeout(() => { ui.confirmImport = false; render(); }, 4000); return; }
    $("#importFile").click();
  },
};

/* drag ⠿ to reorder the YouTube list: the card follows your pointer, the list makes room live,
   and the page scrolls by itself near the top/bottom edge. Saved once, when you let go. */
const scroller = () => (FULL ? document.scrollingElement : $("main"));
document.addEventListener("pointerdown", (e) => {
  const grip = e.target.closest("[data-grip]");
  if (!grip || e.button !== 0 || ui.ytSort !== "mine") return;
  const card = grip.closest("[data-key]");
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  const r = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.classList.add("drag-ghost");
  Object.assign(ghost.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  document.body.appendChild(ghost);
  card.classList.add("placeholder");
  drag = { card, ghost, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY,
    before: [...card.parentNode.children].map((c) => c.dataset.key).join("|") };
  document.body.classList.add("is-dragging");
  drag.raf = requestAnimationFrame(dragLoop);
});
function placeCard(x, y) {
  const { card } = drag;
  const parent = card.parentNode;
  const sibs = [...parent.children].filter((c) => c !== card && c.dataset.key);
  if (!sibs.length) return;
  const oneColumn = sibs[0].getBoundingClientRect().width > parent.clientWidth * 0.6;
  let target = null;
  for (const sb of sibs) {
    const r = sb.getBoundingClientRect();
    if (y < r.top) { target = sb; break; }
    if (y <= r.bottom && (oneColumn ? y < r.top + r.height / 2 : x < r.left + r.width / 2)) { target = sb; break; }
  }
  if (target) { if (card.nextElementSibling !== target) parent.insertBefore(card, target); }
  else if (parent.lastElementChild !== card) parent.appendChild(card);
}
function dragLoop() {
  if (!drag) return;
  const sc = scroller();
  const box = sc === document.scrollingElement ? { top: 0, bottom: innerHeight } : sc.getBoundingClientRect();
  const edge = 80;
  let dy = 0;
  if (drag.y < box.top + edge) dy = -Math.ceil((box.top + edge - drag.y) / 5);
  else if (drag.y > box.bottom - edge) dy = Math.ceil((drag.y - (box.bottom - edge)) / 5);
  if (dy) { sc.scrollTop += dy; placeCard(drag.x, drag.y); }
  drag.raf = requestAnimationFrame(dragLoop);
}
document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  drag.x = e.clientX; drag.y = e.clientY;
  drag.ghost.style.transform = `translate(${e.clientX - drag.sx}px, ${e.clientY - drag.sy}px) rotate(1.2deg) scale(1.03)`;
  placeCard(e.clientX, e.clientY);
});
function endDrag() {
  if (!drag) return;
  const { card, ghost } = drag;
  cancelAnimationFrame(drag.raf);
  ghost.remove();
  card.classList.remove("placeholder");
  document.body.classList.remove("is-dragging");
  const visible = [...card.parentNode.children].map((c) => c.dataset.key).filter(Boolean);
  const changed = visible.join("|") !== drag.before;
  drag = null;
  if (changed) {
    const set = new Set(visible); let k = 0;
    const allKeys = [...new Set([...ytItems().map((it) => it.key), ...S.ytOrder])];
    const order = allKeys.map((key) => (set.has(key) ? visible[k++] : key));
    S.ytOrder = order;
    send({ type: "setOrder", order });
  }
  if (pendingRender) { pendingRender = false; render(); }
  dragEndedAt = Date.now(); // the release must not count as a click on the card
}
let dragEndedAt = 0;
document.addEventListener("pointerup", endDrag);
document.addEventListener("pointercancel", endDrag);

document.addEventListener("click", (e) => {
  if (Date.now() - dragEndedAt < 400) { e.preventDefault(); e.stopPropagation(); return; }
  const el = e.target.closest("[data-act]");
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  actions[el.dataset.act]?.(el.dataset);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.dataset?.act && e.target.tagName === "ARTICLE") actions[e.target.dataset.act]?.(e.target.dataset);
  if (ui.viewer && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { actions.viewStep({ d: e.key === "ArrowRight" ? 1 : -1 }); return; }
  if (e.key === "Escape") {
    if (ui.viewer) { e.preventDefault(); actions.closeViewer(); }
    else if (ui.sheet) { e.preventDefault(); actions.closeSheet(); }
    else if (ui.movie) { e.preventDefault(); actions.closeMovie(); }
    else if (OVERLAY) closeSelf();
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "ytSort") { ui.ytSort = e.target.value; localStorage.setItem("nook.ytSort", ui.ytSort); render(); if (ui.ytSort === "views" || ui.ytSort === "fewest") send({ type: "refreshViews" }); return; }
  if (e.target.id === "cacheMB") { send({ type: "setSettings", patch: { imgCacheMB: +e.target.value } }); return; }
  const id = e.target.dataset?.space;
  if (id && e.target.value.trim()) send({ type: "updateSpace", id, patch: { name: e.target.value.trim() } });
});

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target.dataset.form;
  if (f === "addVideo") {
    const input = $("#ytInput"); const vid = ytId(input.value);
    if (!vid) return toast("That doesn't look like a YouTube link");
    if (S.videos[vid]) { input.value = ""; return toast("Already saved"); }
    input.value = "";
    toast("Saving…");
    const r = await send({ type: "saveVideo", vid });
    toast(r?.title ? `Saved “${r.title.slice(0, 50)}”` : "Saved");
  }
  if (f === "addMovie") {
    const input = $("#movieInput"); const name = input.value.trim(); if (!name) return;
    input.value = "";
    const r = await send({ type: "addMovie", name });
    toast(r?.exists ? "Already on your list" : `Added “${name}”`);
  }
  if (f === "addShortcut") {
    let url = $("#scUrl").value.trim(); const name = $("#scName").value.trim() || url;
    if (!url) return;
    if (!/^https?:\/\//.test(url)) url = "https://" + url;
    await send({ type: "addShortcut", name, url });
    ui.addShortcut = false;
  }
  if (f === "ytKey") {
    const key = $("#ytKey").value.trim(); if (!key) return;
    await send({ type: "setSettings", patch: { ytKey: key, ytKeyError: "" } });
    toast("Saved. Filling in view counts…");
  }
  if (f === "tmdbKey") {
    const key = $("#tmdbKey").value.trim(); if (!key) return;
    await send({ type: "setSettings", patch: { tmdbKey: key } });
    fetchAsked.clear();
    toast("Saved. Posters & scenes load as you open movies.");
  }
  if (f === "addSpace") {
    const name = $("#newSpaceName").value.trim(); if (!name) return;
    await send({ type: "editList", key: "spaces", op: "push", item: { id: uid(), name, color: "orange", tabs: [], updatedAt: 0 } });
    ui.addSpace = false;
    toast(`Created “${name}”. Open it, add tabs, and they save by themselves.`);
  }
});

$("#importFile").addEventListener("change", async (e) => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const r = await send({ type: "importData", data });
    toast(`Imported ${r.keys?.length || 0} sections`);
  } catch { toast("That file isn't a Nook backup"); }
  ui.confirmImport = false; e.target.value = "";
});

$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-view]"); if (!b) return;
  view = b.dataset.view; ui.settings = false; ui.editing = null; ui.movie = null;
  localStorage.setItem("nook.view", view);
  if (FULL) history.replaceState(null, "", "#" + view);
  render();
  if (view === "spaces") loadGroups().then(render);
});
$("#settingsBtn").onclick = () => { ui.settings = !ui.settings; render(); };
$("#expand").onclick = () => { chrome.tabs.create({ url: chrome.runtime.getURL(`app.html?full=1#${view}`) }); if (!FULL) window.close(); };
if (OVERLAY) { $("#expand").textContent = "✕"; $("#expand").title = "Close (Esc)"; $("#expand").onclick = closeSelf; }
else if (FULL) $("#expand").hidden = true;

document.addEventListener("error", (e) => {
  if (e.target.tagName === "IMG") e.target.style.visibility = "hidden";
}, true);

(async () => {
  await loadState();
  render();
  if (S.settings.ytKey) send({ type: "refreshViews" }); // at most once a day per video
  await loadGroups();
  if (view === "spaces") render();
})();

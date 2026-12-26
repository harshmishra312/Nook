// Nook on YouTube: a small "Save" chip above the video title, quiet queue saving, and watch progress.
// Cost: one check every 3 s, only while this tab is visible. It reads a handful of elements and
// sends a message only when something actually changed.
(() => {
  if (window.top !== window || window.__nookYT) return;
  window.__nookYT = true;
  const { timeAgo, parseViews } = Nook;
  const KEY = "nookQid";

  let videos = {};
  let qid = null, qidPromise = null, lastSig = "", missing = 0, queueCount = 0;
  let startVid = null, startTries = 0; // set when Nook reopened this queue: jump to that video
  let boundVideo = null, lastSent = 0;
  const perf = { n: 0, sum: 0, max: 0 };

  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const send = (m) => (alive() ? chrome.runtime.sendMessage(m).catch(() => null) : Promise.resolve(null));

  chrome.storage.local.get("videos").then((r) => { videos = r.videos || {}; renderChip(true); });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && c.videos) { videos = c.videos.newValue || {}; renderChip(true); }
  });

  const currentVid = () => (location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null);

  /* ----- queue ----- */
  function vidFromRow(row) {
    for (const a of row.querySelectorAll("a[href]")) {
      const m = a.getAttribute("href").match(/[?&]v=([\w-]{11})/);
      if (m) return m[1];
    }
    const m = (row.querySelector("img")?.getAttribute("src") || "").match(/\/vi\/([\w-]{11})\//);
    if (m) return m[1];
    return row.hasAttribute("selected") ? currentVid() : null;
  }

  // YouTube marks its queue panel with playlist-type="TLPQ"; lists Nook re-opens are "TL…" too.
  function readQueue() {
    const panels = [...document.querySelectorAll('ytd-playlist-panel-renderer[playlist-type^="TL"]')]
      .sort((a, b) => (b.offsetParent ? 1 : 0) - (a.offsetParent ? 1 : 0));
    for (const p of panels) {
      const rows = p.querySelectorAll("ytd-playlist-panel-video-renderer");
      if (!rows.length) continue;
      const items = []; let index = 0;
      rows.forEach((r) => {
        const vid = vidFromRow(r);
        if (!vid || items.some((i) => i.vid === vid)) return;
        if (r.hasAttribute("selected")) index = items.length;
        items.push({ vid, title: (r.querySelector("#video-title")?.textContent || "").trim() });
      });
      if (!items.length) continue;
      // Resume from the video actually playing; YouTube's "selected" row can lag behind.
      const playing = items.findIndex((i) => i.vid === currentVid());
      return { items, index: playing >= 0 ? playing : index };
    }
    return null;
  }

  // One message when the page loads: "did Nook open this tab?" If so it says which queue and which video.
  const hello = send({ type: "hello" }).then((r) => {
    if (r?.qid) { qid = r.qid; sessionStorage.setItem(KEY, qid); }
    if (r?.startVid) { startVid = r.startVid; sessionStorage.setItem(KEY + "Start", startVid); }
    else startVid = sessionStorage.getItem(KEY + "Start");
  });

  function resolveQid() {
    if (qid) return Promise.resolve(qid);
    if (!qidPromise) {
      qidPromise = hello.then(() => {
        qid = qid || sessionStorage.getItem(KEY) || "q" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        sessionStorage.setItem(KEY, qid);
        qidPromise = null;
        return qid;
      });
    }
    return qidPromise;
  }

  function jumpToStart() {
    if (!startVid) return false;
    if (currentVid() === startVid || ++startTries > 6) { startVid = null; sessionStorage.removeItem(KEY + "Start"); return false; }
    for (const row of document.querySelectorAll('ytd-playlist-panel-renderer[playlist-type^="TL"] ytd-playlist-panel-video-renderer')) {
      if (vidFromRow(row) === startVid) { (row.querySelector("a#wc-endpoint") || row.querySelector("a[href]"))?.click(); return true; }
    }
    return false;
  }

  async function pushQueue(q) {
    const id = await resolveQid();
    const r = await send({ type: "queueUpdate", qid: id, items: q.items, index: q.index });
    if (r?.qid && r.qid !== qid) { qid = r.qid; sessionStorage.setItem(KEY, qid); }
  }

  /* ----- the chip above the title ----- */
  let host = null, shadow = null, chipState = "";
  // YouTube enforces Trusted Types, so the chip is built with plain DOM calls (no innerHTML).
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  function makeChip() {
    host = document.createElement("div");
    host.id = "nook-chip-host";
    host.style.cssText = "display:block;margin:6px 0 2px;";
    shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host{all:initial}
      .row{display:flex;gap:6px;align-items:center;font:500 12.5px/1 "Roboto","Segoe UI",system-ui,sans-serif}
      button,.pill{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px;border-radius:13px;border:0;
        font:inherit;cursor:pointer;transition:background .15s,transform .1s;white-space:nowrap}
      button:active{transform:scale(.97)}
      .save{background:#f0a868;color:#2b1d12}
      .save:hover{background:#f6bb85}
      .saved{background:rgba(240,168,104,.16);color:#f0a868}
      .saved:hover{background:rgba(224,120,100,.2);color:#e98a7a}
      .pill{cursor:default;background:rgba(127,127,127,.16);color:#aaa}
      .light .pill{color:#555}
      .dot{width:6px;height:6px;border-radius:50%;background:#8fcf9c}`;
    const row = el("div", "row");
    shadow.append(style, row);
    row.addEventListener("click", onChipClick);
  }

  async function onChipClick(e) {
    const btn = e.target.closest("button");
    if (!btn) return;
    const vid = currentVid();
    if (!vid) return;
    if (btn.dataset.act === "save") {
      const title = (document.querySelector("ytd-watch-metadata #title h1")?.textContent || document.title.replace(/ - YouTube$/, "")).trim();
      const channel = (document.querySelector("ytd-watch-metadata #owner ytd-channel-name a")?.textContent || "").trim();
      videos = { ...videos, [vid]: { vid, title, channel, addedAt: Date.now() } }; // instant feedback
      renderChip(true);
      send({ type: "saveVideo", vid, title, channel, views: readViews() });
    } else if (btn.dataset.act === "remove") {
      const copy = { ...videos }; delete copy[vid]; videos = copy;
      renderChip(true);
      send({ type: "removeVideo", vid }); // goes to Nook's Bin, restorable
    }
  }

  function renderChip(force) {
    const vid = currentVid();
    if (!vid) { host?.remove(); return; }
    const fold = document.querySelector("ytd-watch-metadata #above-the-fold");
    const anchor = fold?.querySelector(":scope > #title-row") || fold?.querySelector(":scope > #title");
    if (!fold || !anchor) return;
    if (!host) makeChip();
    if (host.parentElement !== fold || host.nextElementSibling !== anchor) fold.insertBefore(host, anchor);
    const v = videos[vid];
    const state = `${vid}|${!!v}|${v?.addedAt}|${queueCount}`;
    if (!force && state === chipState) return;
    chipState = state;
    const row = shadow.querySelector(".row");
    row.classList.toggle("light", !document.documentElement.hasAttribute("dark"));
    const btn = v
      ? Object.assign(el("button", "saved", `✓ Saved · ${timeAgo(v.addedAt)}`), { title: "Click to remove from Nook" })
      : Object.assign(el("button", "save", "＋ Save to Nook"), { title: "Save this video to Nook" });
    btn.dataset.act = v ? "remove" : "save";
    const parts = [btn];
    if (queueCount) {
      const pill = el("span", "pill");
      pill.title = "Nook is keeping this queue, even if you close the browser";
      pill.append(el("span", "dot"), document.createTextNode(`Queue kept · ${queueCount}`));
      parts.push(pill);
    }
    row.replaceChildren(...parts);
  }

  /* ----- view count: read from the page you're already on (no extra requests) ----- */
  function readViews() {
    const tip = document.querySelector("ytd-watch-metadata ytd-watch-info-text tp-yt-paper-tooltip")?.textContent;
    const info = document.querySelector("ytd-watch-metadata ytd-watch-info-text #info")?.textContent;
    return parseViews(tip) ?? parseViews(info);
  }
  let viewsSentFor = "";
  function reportViews() {
    const vid = currentVid();
    const v = vid && videos[vid];
    if (!v || viewsSentFor === vid) return;
    if (v.viewsAt && Date.now() - v.viewsAt < 6 * 3600e3) { viewsSentFor = vid; return; } // fresh enough
    const views = readViews();
    if (views == null) return; // page not ready yet; try next tick
    viewsSentFor = vid;
    send({ type: "setViews", vid, views });
  }

  /* ----- watch progress (only for videos you saved) ----- */
  function bindVideo() {
    const el = document.querySelector("video.html5-main-video");
    if (!el || el === boundVideo) return;
    boundVideo = el;
    const report = (force) => {
      const vid = currentVid();
      if (!vid || !videos[vid] || document.querySelector("#movie_player.ad-showing")) return;
      if (!force && Date.now() - lastSent < 15000) return;
      lastSent = Date.now();
      send({ type: "progress", vid, pos: el.currentTime, dur: el.duration });
    };
    el.addEventListener("playing", () => report(true));
    el.addEventListener("pause", () => report(true));
    el.addEventListener("ended", () => report(true));
    el.addEventListener("timeupdate", () => report(false));
  }

  /* ----- the 3-second tick ----- */
  function tick() {
    if (document.hidden) return;
    if (!alive()) { clearInterval(timer); return; }
    const t0 = performance.now();
    bindVideo();
    reportViews();
    const q = readQueue();
    if (q && jumpToStart()) return; // moving to the video you picked; read the queue after that
    if (q) {
      missing = 0;
      if (queueCount !== q.items.length) { queueCount = q.items.length; }
      const sig = q.items.map((i) => i.vid).join(",") + "|" + q.index;
      if (sig !== lastSig) { lastSig = sig; pushQueue(q); }
    } else if (lastSig && ++missing >= 2) {
      // The queue was visible earlier on this page and is now gone: you cleared it.
      lastSig = ""; queueCount = 0; missing = 0;
      if (qid) send({ type: "queueCleared", qid });
      sessionStorage.removeItem(KEY); qid = null;
    }
    renderChip(false);
    const ms = performance.now() - t0;
    perf.n++; perf.sum += ms; perf.max = Math.max(perf.max, ms);
    if (perf.n >= 40) { send({ type: "perf", name: "youtube", ms: perf.sum / perf.n, max: perf.max }); perf.n = perf.sum = perf.max = 0; }
  }

  const timer = setInterval(tick, 3000);
  document.addEventListener("yt-navigate-finish", () => { missing = 0; setTimeout(tick, 500); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
  tick();
})();

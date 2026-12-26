// Shared helpers for the background worker, the Nook page and the content scripts.
const Nook = (() => {
  const COLORS = {
    grey: "#a7a29b", blue: "#8ab4f8", red: "#f28b82", yellow: "#f6cf6b", green: "#8fcf9c",
    pink: "#f59cc8", purple: "#c4a0f7", cyan: "#7dd3e3", orange: "#f5ac72",
  };

  const DEFAULTS = {
    spaces: [
      { id: "office", name: "Office", color: "blue", tabs: [], updatedAt: 0 },
      { id: "ai", name: "AI", color: "purple", tabs: [], updatedAt: 0 },
    ],
    videos: {},      // vid -> { vid, title, channel, addedAt, lastPlayedAt, pos, dur, watched, queueId }
    queues: {},      // qid -> { qid, items: [{vid,title}], index, createdAt, updatedAt }
    queueTrash: [],  // (old, moved into bin)
    bin: [],         // removed videos and cleared queues, newest first: { id, kind: "v"|"q", item, removedAt } (max 50)
    movies: [],      // [{ id, name, year, meta, addedAt, watched }]
    shortcuts: [],   // [{ name, url }] shown on the YouTube page (e.g. anime site)
    ytOrder: [],     // display order of the YouTube list: "v:<videoId>" and "q:<queueId>", in the order saved (drag to change)
    settings: { nudge: true, sleepOnOpen: true, moviePrompt: true, overlay: true },
    perf: {},        // name -> { n, avg, max, last, at }
  };

  function timeAgo(ts) {
    if (!ts) return "never";
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    const m = s / 60; if (m < 60) return `${Math.floor(m)} min ago`;
    const h = m / 60; if (h < 24) return `${Math.floor(h)} h ago`;
    const d = h / 24; if (d < 2) return "yesterday";
    if (d < 14) return `${Math.floor(d)} days ago`;
    if (d < 60) return `${Math.floor(d / 7)} weeks ago`;
    if (d < 730) return `${Math.floor(d / 30)} months ago`;
    return `${Math.floor(d / 365)} years ago`;
  }

  function ytId(input) {
    const raw = String(input || "").trim();
    if (/^[\w-]{11}$/.test(raw)) return raw;
    try {
      const u = new URL(raw);
      if (u.hostname === "youtu.be") return u.pathname.slice(1, 12) || null;
      if (u.hostname.endsWith("youtube.com")) {
        if (u.pathname === "/watch") return u.searchParams.get("v");
        const m = u.pathname.match(/^\/(shorts|live|embed)\/([\w-]{11})/);
        if (m) return m[2];
      }
    } catch {}
    return null;
  }

  const thumb = (vid, q = "mqdefault") => `https://i.ytimg.com/vi/${vid}/${q}.jpg`;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const norm = (s) => String(s || "").trim().toLowerCase();
  const cleanTitle = (t) => String(t || "").replace(/^\(\d+\)\s*/, "").replace(/\s+-\s+YouTube$/, "").trim();

  // "452,719,958 views" / "452M views" / "1.2K views" -> number
  function parseViews(text) {
    const t = String(text || "").replace(/\u00a0/g, " ");
    const exact = t.match(/([\d,.\s]{1,20})\s*views?/i);
    if (exact && /\d{1,3}([,.\s]\d{3})+/.test(exact[1])) return +exact[1].replace(/[^\d]/g, "");
    const short = t.match(/([\d.,]+)\s*([KMB])?\s*views?/i);
    if (!short) return null;
    const n = parseFloat(short[1].replace(",", "."));
    return Math.round(n * ({ K: 1e3, M: 1e6, B: 1e9 }[(short[2] || "").toUpperCase()] || 1));
  }
  function fmtViews(n) {
    if (n == null) return "";
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B views";
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M views";
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K views";
    return n + " view" + (n === 1 ? "" : "s");
  }

  return { COLORS, DEFAULTS, timeAgo, ytId, thumb, uid, norm, cleanTitle, parseViews, fmtViews };
})();
self.Nook = Nook;

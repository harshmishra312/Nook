// Nook on Google Search: if the results show a film or TV-show info panel, offer to save it.
// Runs once per search page (Brave only injects it on google.com/search pages), no background checking.
(async () => {
  if (window.top !== window) return;
  const t0 = performance.now();
  const film = document.querySelector('[data-attrid^="kc:/film/film"]');
  const tv = film ? null : document.querySelector('[data-attrid^="kc:/tv/tv_program"]');
  const name = (film || tv) ? (document.querySelector('[data-attrid="title"]')?.textContent || "").trim() : "";
  const ms = performance.now() - t0;
  const send = (m) => chrome.runtime.sendMessage(m).catch(() => null);
  send({ type: "perf", name: "google", ms });
  if (!name) return;

  const sub = (document.querySelector('[data-attrid="subtitle"]')?.textContent || "").trim();
  const year = (sub.match(/\b(19|20)\d{2}\b/) || [""])[0];
  const meta = sub.replace(/^.*?CBFC:\s*\S+\s*/, "").replace(/^(19|20)\d{2}\s*‧\s*/, "").trim();
  const dismissKey = "nookSkip:" + name.toLowerCase();
  if (sessionStorage.getItem(dismissKey)) return;

  const { movies = [], settings = {} } = await chrome.storage.local.get(["movies", "settings"]);
  if (settings.moviePrompt === false) return;
  const exists = movies.some((m) => m.name.trim().toLowerCase() === name.toLowerCase() && (!year || !m.year || m.year === year));

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483646;";
  const root = host.attachShadow({ mode: "open" });
  const label = `${name}${year ? ` (${year})` : ""}`;
  // Built with DOM calls, not innerHTML: Google pages can enforce Trusted Types.
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const style = el("style");
  style.textContent = `
    .card{font:14px/1.35 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;background:#2b221c;color:#f3e9dc;
      border:1px solid #4a3c30;border-radius:16px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,.35);
      display:flex;gap:12px;align-items:center;max-width:380px;animation:in .22s ease-out}
    @keyframes in{from{opacity:0;transform:translateY(10px)}}
    .ico{font-size:22px}
    .t{font-weight:600}.s{color:#c7b6a2;font-size:12.5px}
    .b{display:flex;gap:6px;margin-left:auto}
    button{font:inherit;font-size:13px;border:0;border-radius:10px;padding:7px 12px;cursor:pointer}
    .yes{background:#f0a868;color:#2b1d12;font-weight:600}.yes:hover{background:#f6bb85}
    .no{background:transparent;color:#c7b6a2}.no:hover{background:#3a2f26}
    .x{background:transparent;color:#8f7d6b;padding:4px 7px;font-size:14px;line-height:1;margin-left:2px}.x:hover{color:#f3e9dc;background:#3a2f26}
    .gone{transition:opacity .4s,transform .4s;opacity:0;transform:translateY(8px)}`;
  const card = el("div", "card");
  const text = el("div");
  const subLine = el("div", "s", exists ? "Already in your Movies list" : "Save to your Movies list?");
  text.append(el("div", "t", label), subLine);
  card.append(el("div", "ico", "🎬"), text);
  let yes, no, buttons;
  if (!exists) {
    buttons = el("div", "b");
    yes = el("button", "yes", "Save");
    no = el("button", "no", "Not now");
    buttons.append(yes, no);
    card.append(buttons);
  }
  const x = el("button", "x", "✕");
  x.title = "Close";
  if (exists) card.style.gap = "10px";
  card.append(x);
  root.append(style, card);
  document.documentElement.appendChild(host);

  const fade = (delay) => setTimeout(() => { card.classList.add("gone"); setTimeout(() => host.remove(), 450); }, delay);
  x.onclick = () => { if (!exists) sessionStorage.setItem(dismissKey, "1"); fade(0); };
  if (exists) return; // stays until you close it
  yes.onclick = async () => {
    await send({ type: "addMovie", name, year, meta });
    subLine.textContent = "Saved to Movies ✓";
    buttons.remove();
    fade(1400);
  };
  no.onclick = () => { sessionStorage.setItem(dismissKey, "1"); fade(0); };
})();

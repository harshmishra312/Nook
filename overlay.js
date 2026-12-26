// Injected only when you click the Nook icon (or press Alt+N). Opens Nook as a big panel over the
// current page; click outside, press Esc, or click the icon again to close. Nothing stays running after.
(() => {
  const ID = "nook-overlay-root";
  const existing = document.getElementById(ID);
  if (existing) { existing.__nookClose?.(); return; }

  const root = document.createElement("div");
  root.id = ID;
  // No animation and no blur: blurring a playing video (YouTube) is what made it choppy.
  root.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(18,13,10,.5);";
  const frame = document.createElement("iframe");
  frame.src = chrome.runtime.getURL("app.html?full=1&overlay=1");
  frame.allow = "clipboard-write";
  frame.style.cssText = "width:min(1180px,94vw);height:min(860px,90vh);border:0;border-radius:20px;" +
    "box-shadow:0 30px 80px rgba(0,0,0,.45);background:#1c1714;";
  root.appendChild(frame);
  document.documentElement.appendChild(root);
  const prevOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = "hidden";

  function close() {
    window.removeEventListener("message", onMsg);
    document.removeEventListener("keydown", onKey, true);
    root.remove();
    document.documentElement.style.overflow = prevOverflow;
  }
  root.__nookClose = close;
  const onMsg = (e) => { if (e.source === frame.contentWindow && e.data?.nook === "close") close(); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("message", onMsg);
  document.addEventListener("keydown", onKey, true);
  root.addEventListener("click", (e) => { if (e.target === root) close(); });
  frame.addEventListener("load", () => frame.focus());
})();

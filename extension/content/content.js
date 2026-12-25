// Relay content script: floating button, extraction, pending-handoff insertion.
(function () {
  "use strict";
  if (window.__relayLoaded) return;
  window.__relayLoaded = true;
  const Core = globalThis.RelayCore;
  const PENDING_TTL_MS = 3 * 60 * 1000;

  function toast(message, ms) {
    let host = document.getElementById("relay-toast-host");
    if (!host) {
      host = document.createElement("div");
      host.id = "relay-toast-host";
      document.documentElement.appendChild(host);
      const sh = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = ".t{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:#111110;color:#f3efe6;font:13px/1.4 ui-sans-serif,system-ui,sans-serif;padding:10px 14px;border-radius:10px;border:1px solid #2c2b28;box-shadow:0 8px 30px rgba(0,0,0,.25);z-index:2147483647;max-width:min(440px,90vw)}";
      const t = document.createElement("div");
      t.className = "t";
      sh.append(style, t);
      host._t = t;
    }
    host._t.textContent = message;
    host.style.display = "block";
    clearTimeout(host._timer);
    host._timer = setTimeout(() => { host.style.display = "none"; }, ms || 5000);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;left:-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }

  async function getState() {
    const s = await chrome.storage.local.get(["projects", "activeProjectId", "settings"]);
    const projects = Array.isArray(s.projects) ? s.projects : [];
    const project = projects.find((p) => p.id === s.activeProjectId) || projects[0] || null;
    return { project, settings: Object.assign({}, Core.DEFAULTS, s.settings || {}) };
  }

  // ---------- pending handoff ----------
  async function tryPendingInsert() {
    const site = Core.siteForHost(location.hostname);
    if (!site) return;
    const { pendingHandoff } = await chrome.storage.local.get("pendingHandoff");
    if (!pendingHandoff || pendingHandoff.target !== site.id) return;
    if (Date.now() - pendingHandoff.createdAt > PENDING_TTL_MS) {
      await chrome.storage.local.remove("pendingHandoff");
      return;
    }
    const deadline = Date.now() + 20000;
    let last = null;
    while (Date.now() < deadline) {
      last = await Core.insertText(document, pendingHandoff.brief, location.hostname);
      if (last.ok || last.reason === "input-not-empty") break;
      await new Promise((r) => setTimeout(r, 700));
    }
    await chrome.storage.local.remove("pendingHandoff");
    if (last && last.ok) toast("Relay: handoff brief inserted. Review it, then send.");
    else if (last && last.reason === "input-not-empty") toast("Relay: the input already had text, so nothing was overwritten. The brief is on your clipboard — paste it with Ctrl/Cmd+V.", 8000);
    else toast("Relay: couldn't fill this input automatically. The brief is on your clipboard — paste it with Ctrl/Cmd+V.", 8000);
  }

  // ---------- floating button ----------
  function mountLauncher() {
    if (document.getElementById("relay-root")) return;
    const host = document.createElement("div");
    host.id = "relay-root";
    document.documentElement.appendChild(host);
    const sh = host.attachShadow({ mode: "open" });
    sh.innerHTML = `
      <style>
        :host{all:initial}
        .wrap{position:fixed;left:14px;bottom:14px;z-index:2147483646;font:13px/1.4 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#f3efe6}
        button{font:inherit;cursor:pointer}
        .fab{display:flex;align-items:center;gap:6px;background:#111110;color:#f3efe6;border:1px solid #2c2b28;border-radius:999px;padding:7px 12px;box-shadow:0 4px 18px rgba(0,0,0,.18);opacity:.85}
        .fab:hover{opacity:1}
        .dot{width:6px;height:6px;border-radius:50%;background:#c4a574}
        .menu{display:none;position:absolute;left:0;bottom:42px;min-width:190px;background:#111110;border:1px solid #2c2b28;border-radius:12px;padding:6px;box-shadow:0 10px 30px rgba(0,0,0,.3)}
        .menu.open{display:block}
        .menu .h{padding:6px 10px 4px;color:#a39e93;font-size:11px;letter-spacing:.06em;text-transform:uppercase}
        .menu button{display:block;width:100%;text-align:left;background:none;border:0;color:#f3efe6;padding:7px 10px;border-radius:8px}
        .menu button:hover{background:#1f1e1c}
        .menu hr{border:0;border-top:1px solid #2c2b28;margin:4px 6px}
      </style>
      <div class="wrap">
        <div class="menu" role="menu">
          <div class="h">Hand off to</div>
          <button data-target="claude">Claude</button>
          <button data-target="chatgpt">ChatGPT</button>
          <button data-target="grok">Grok</button>
          <button data-target="gemini">Gemini</button>
          <hr>
          <button data-action="memory">Insert project memory</button>
        </div>
        <button class="fab" aria-haspopup="menu" aria-expanded="false" title="Relay"><span class="dot"></span>Relay</button>
      </div>`;
    const menu = sh.querySelector(".menu");
    const fab = sh.querySelector(".fab");
    const here = Core.siteForHost(location.hostname);
    if (here) {
      const b = sh.querySelector(`button[data-target="${here.id}"]`);
      if (b) b.remove();
    }
    fab.addEventListener("click", () => {
      const open = menu.classList.toggle("open");
      fab.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", (e) => {
      if (!e.composedPath().includes(host)) menu.classList.remove("open");
    }, true);
    menu.addEventListener("click", async (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      menu.classList.remove("open");
      if (btn.dataset.action === "memory") {
        const { project, settings } = await getState();
        const text = Core.buildMemoryInsert(project, settings.honestMode);
        if (!text) return toast("Relay: no project memory saved yet. Open the Relay popup to add one.");
        const copied = await copyText(text);
        const r = await Core.insertText(document, text, location.hostname);
        if (r.ok) toast("Relay: project memory inserted.");
        else toast(copied ? "Relay: couldn't fill the input. Project memory copied — paste with Ctrl/Cmd+V." : "Relay: couldn't insert project memory.");
        return;
      }
      const target = btn.dataset.target;
      const ex = Core.extractConversation(document, location.hostname);
      const { project, settings } = await getState();
      const brief = Core.buildBrief({
        sourceLabel: ex.siteLabel || "another AI chat",
        project, messages: ex.messages,
        lastN: settings.lastN, maxChars: settings.maxChars, honestMode: settings.honestMode
      }).text;
      const copied = await copyText(brief);
      await chrome.storage.local.set({ pendingHandoff: { brief, target, createdAt: Date.now() } });
      const res = await chrome.runtime.sendMessage({ type: "RELAY_OPEN_TARGET", target });
      const base = ex.warning ? ex.warning + " " : "";
      if (res && res.ok) toast(base + (copied ? "Relay: brief copied. Opening " : "Relay: opening ") + Core.SITES[target].label + "…");
      else toast(base + "Relay: brief copied, but the new tab couldn't be opened.", 7000);
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === "RELAY_EXTRACT") {
      sendResponse(Core.extractConversation(document, location.hostname));
      return;
    }
    if (msg.type === "RELAY_INSERT") {
      Core.insertText(document, msg.text, location.hostname, { overwrite: !!msg.overwrite }).then(sendResponse);
      return true;
    }
    if (msg.type === "RELAY_PING") {
      sendResponse({ ok: true, site: (Core.siteForHost(location.hostname) || {}).id || null });
    }
  });

  mountLauncher();
  tryPendingInsert();
})();

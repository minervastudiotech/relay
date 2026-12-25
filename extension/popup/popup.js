// Relay popup.
(function () {
  "use strict";
  const Core = globalThis.RelayCore;
  const LANDING_URL = "https://relay-handoff.pages.dev/#waitlist";
  const TARGET_URLS = {
    claude: "https://claude.ai/new",
    chatgpt: "https://chatgpt.com/",
    grok: "https://grok.com/",
    gemini: "https://gemini.google.com/app"
  };
  const $ = (id) => document.getElementById(id);
  const state = { projects: [], activeProjectId: null, settings: Object.assign({}, Core.DEFAULTS), tab: null, site: null, editingId: null };

  function status(msg) { $("status").textContent = msg || ""; }

  async function load() {
    const s = await chrome.storage.local.get(["projects", "activeProjectId", "settings"]);
    state.projects = Array.isArray(s.projects) ? s.projects : [];
    state.activeProjectId = s.activeProjectId || (state.projects[0] && state.projects[0].id) || null;
    state.settings = Object.assign({}, Core.DEFAULTS, s.settings || {});
  }

  async function saveProjects() {
    await chrome.storage.local.set({ projects: state.projects, activeProjectId: state.activeProjectId });
  }

  async function saveSettings() {
    await chrome.storage.local.set({ settings: state.settings });
  }

  function activeProject() {
    return state.projects.find((p) => p.id === state.activeProjectId) || null;
  }

  function renderProjects() {
    const sel = $("projectSelect");
    sel.innerHTML = "";
    if (!state.projects.length) {
      const o = document.createElement("option");
      o.value = ""; o.textContent = "No project yet";
      sel.appendChild(o);
    }
    for (const p of state.projects) {
      const o = document.createElement("option");
      o.value = p.id; o.textContent = p.name || "Untitled project";
      sel.appendChild(o);
    }
    sel.value = state.activeProjectId || "";
    $("editProject").disabled = !state.projects.length;
    $("insertMemory").disabled = !state.projects.length;
    const capped = state.projects.length >= 1;
    $("newProject").disabled = capped;
    $("capNote").classList.toggle("hidden", !capped);
  }

  function openForm(p) {
    state.editingId = p ? p.id : null;
    $("pName").value = p ? p.name || "" : "";
    $("pBuilding").value = p ? p.building || "" : "";
    $("pStack").value = p ? p.stack || "" : "";
    $("pDecisions").value = p ? p.decisions || "" : "";
    $("pPreferences").value = p ? p.preferences || "" : "";
    $("deleteProject").classList.toggle("hidden", !p);
    $("projectForm").classList.remove("hidden");
    $("pName").focus();
  }

  function closeForm() {
    $("projectForm").classList.add("hidden");
    state.editingId = null;
  }

  async function activeTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0] || null;
  }

  async function sendToTab(tabId, msg) {
    try { return await chrome.tabs.sendMessage(tabId, msg); } catch (_) { return null; }
  }

  async function detectSite() {
    state.tab = await activeTab();
    const url = state.tab && state.tab.url ? state.tab.url : "";
    let host = "";
    try { host = new URL(url).hostname; } catch (_) {}
    state.site = Core.siteForHost(host);
    $("siteBadge").textContent = state.site ? state.site.label : "No supported chat";
    $("unsupported").classList.toggle("hidden", !!state.site);
    for (const b of document.querySelectorAll(".targets button")) {
      b.disabled = !state.site;
      if (state.site && b.dataset.target === state.site.id) b.textContent = state.site.label + " (new chat)";
    }
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }

  async function makeBrief() {
    let ex = { messages: [], siteLabel: state.site ? state.site.label : null, warning: null };
    if (state.site && state.tab) {
      const r = await sendToTab(state.tab.id, { type: "RELAY_EXTRACT" });
      if (r) ex = r;
      else ex.warning = "Couldn't reach the page. Reload the tab and try again.";
    }
    const brief = Core.buildBrief({
      sourceLabel: ex.siteLabel || (state.site && state.site.label) || "another AI chat",
      project: activeProject(),
      messages: ex.messages || [],
      lastN: state.settings.lastN,
      maxChars: state.settings.maxChars,
      honestMode: state.settings.honestMode
    });
    return { brief, ex };
  }

  async function handoff(target) {
    if (!TARGET_URLS[target]) return;
    const { brief, ex } = await makeBrief();
    const copied = await copyText(brief.text);
    await chrome.storage.local.set({ pendingHandoff: { brief: brief.text, target, createdAt: Date.now() } });
    await chrome.tabs.create({ url: TARGET_URLS[target] });
    const bits = [];
    if (ex.warning) bits.push(ex.warning);
    bits.push(copied ? "Brief copied to clipboard." : "Couldn't copy to clipboard.");
    bits.push("Opening " + Core.SITES[target].label + ".");
    status(bits.join(" "));
  }

  function bind() {
    $("waitlistLink").href = LANDING_URL;

    $("projectSelect").addEventListener("change", async (e) => {
      state.activeProjectId = e.target.value || null;
      await saveProjects();
    });
    $("newProject").addEventListener("click", () => {
      if (state.projects.length >= 1) { $("capNote").classList.remove("hidden"); return; }
      openForm(null);
    });
    $("editProject").addEventListener("click", () => { const p = activeProject(); if (p) openForm(p); });
    $("cancelProject").addEventListener("click", closeForm);
    $("saveProject").addEventListener("click", async () => {
      const data = {
        name: $("pName").value.trim() || "Untitled project",
        building: $("pBuilding").value.trim(),
        stack: $("pStack").value.trim(),
        decisions: $("pDecisions").value.trim(),
        preferences: $("pPreferences").value.trim(),
        updatedAt: Date.now()
      };
      if (state.editingId) {
        const i = state.projects.findIndex((p) => p.id === state.editingId);
        if (i >= 0) state.projects[i] = Object.assign({}, state.projects[i], data);
      } else {
        if (state.projects.length >= 1) { status("Free plan is limited to 1 project."); closeForm(); return; }
        const id = crypto.randomUUID();
        state.projects.push(Object.assign({ id }, data));
        state.activeProjectId = id;
      }
      await saveProjects();
      closeForm();
      renderProjects();
      status("Project saved.");
    });
    $("deleteProject").addEventListener("click", async () => {
      if (!state.editingId) return;
      state.projects = state.projects.filter((p) => p.id !== state.editingId);
      state.activeProjectId = state.projects[0] ? state.projects[0].id : null;
      await saveProjects();
      closeForm();
      renderProjects();
      status("Project deleted.");
    });
    $("insertMemory").addEventListener("click", async () => {
      const text = Core.buildMemoryInsert(activeProject(), state.settings.honestMode);
      if (!text) return status("Save a project first.");
      const copied = await copyText(text);
      if (!state.site || !state.tab) return status(copied ? "Copied project memory. Paste it into your chat." : "Open a supported chat.");
      const r = await sendToTab(state.tab.id, { type: "RELAY_INSERT", text });
      if (r && r.ok) status("Project memory inserted." + (copied ? " Also copied." : ""));
      else if (r && r.reason === "input-not-empty") status("The input already has text, so nothing was overwritten. " + (copied ? "Project memory copied — paste it." : ""));
      else status(copied ? "Couldn't fill the input. Project memory copied — paste with Ctrl/Cmd+V." : "Couldn't insert project memory.");
    });

    $("honestMode").addEventListener("change", async (e) => {
      state.settings.honestMode = e.target.checked;
      await saveSettings();
      status(e.target.checked ? "Honest Mode on." : "Honest Mode off.");
    });
    const saveNums = async () => {
      state.settings.lastN = Math.min(100, Math.max(1, parseInt($("lastN").value, 10) || Core.DEFAULTS.lastN));
      state.settings.maxChars = Math.min(100000, Math.max(1000, parseInt($("maxChars").value, 10) || Core.DEFAULTS.maxChars));
      $("lastN").value = state.settings.lastN;
      $("maxChars").value = state.settings.maxChars;
      await saveSettings();
    };
    $("lastN").addEventListener("change", saveNums);
    $("maxChars").addEventListener("change", saveNums);

    for (const b of document.querySelectorAll(".targets button")) {
      b.addEventListener("click", () => handoff(b.dataset.target));
    }
    $("copyBrief").addEventListener("click", async () => {
      const { brief, ex } = await makeBrief();
      const copied = await copyText(brief.text);
      $("preview").textContent = brief.text;
      $("preview").classList.remove("hidden");
      status((ex.warning ? ex.warning + " " : "") + (copied ? "Brief copied." : "Brief ready below."));
    });
  }

  (async function init() {
    await load();
    $("honestMode").checked = !!state.settings.honestMode;
    $("lastN").value = state.settings.lastN;
    $("maxChars").value = state.settings.maxChars;
    renderProjects();
    bind();
    await detectSite();
  })();
})();

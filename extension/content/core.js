// Relay core: site adapters, conversation extraction, brief building, input insertion.
// Pure DOM logic, no chrome.* calls, so it can be unit-tested on mock pages.
(function (root) {
  "use strict";

  const SITES = {
    claude: {
      id: "claude",
      label: "Claude",
      hosts: ["claude.ai"],
      newChatUrl: "https://claude.ai/new",
      turns: [
        { selector: '[data-testid="user-message"]', role: "user" },
        { selector: '[data-testid="assistant-message"], .font-claude-response, .font-claude-message', role: "assistant" }
      ],
      inputs: [
        'div.ProseMirror[contenteditable="true"]',
        '[data-testid="chat-input"][contenteditable="true"]',
        'fieldset div[contenteditable="true"]',
        'div[contenteditable="true"]',
        "textarea"
      ]
    },
    chatgpt: {
      id: "chatgpt",
      label: "ChatGPT",
      hosts: ["chatgpt.com", "chat.openai.com"],
      newChatUrl: "https://chatgpt.com/",
      turns: [{ selector: "[data-message-author-role]", roleAttr: "data-message-author-role" }],
      inputs: [
        "#prompt-textarea",
        'div.ProseMirror[contenteditable="true"]',
        'textarea[name="prompt-textarea"]',
        'div[contenteditable="true"]',
        "textarea"
      ]
    },
    grok: {
      id: "grok",
      label: "Grok",
      hosts: ["grok.com", "www.grok.com"],
      newChatUrl: "https://grok.com/",
      turns: [
        { selector: '[data-testid="user-message"], .message-bubble[data-role="user"]', role: "user" },
        { selector: '[data-testid="assistant-message"], .message-bubble[data-role="assistant"]', role: "assistant" }
      ],
      inputs: [
        'textarea[aria-label*="Grok" i]',
        "form textarea",
        'div.ProseMirror[contenteditable="true"]',
        'div[contenteditable="true"]',
        "textarea"
      ]
    },
    gemini: {
      id: "gemini",
      label: "Gemini",
      hosts: ["gemini.google.com"],
      newChatUrl: "https://gemini.google.com/app",
      turns: [
        { selector: "user-query", role: "user" },
        { selector: "model-response", role: "assistant" }
      ],
      inputs: [
        'rich-textarea .ql-editor[contenteditable="true"]',
        '.ql-editor[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]',
        "textarea"
      ]
    }
  };

  const GENERIC_TURNS = [
    { selector: "[data-message-author-role]", roleAttr: "data-message-author-role" },
    { selector: '[data-testid="user-message"]', role: "user" },
    { selector: '[data-testid="assistant-message"]', role: "assistant" },
    { selector: "user-query", role: "user" },
    { selector: "model-response", role: "assistant" }
  ];

  const DEFAULTS = { lastN: 10, maxChars: 12000, honestMode: false };

  const CONTINUE_LINE =
    "Continue exactly where this left off; here's what's done and what's next.";
  const HONEST_LINE =
    "Honest Mode: push back where you disagree, point out flaws, risks and weak assumptions, and don't just agree with me.";

  function siteForHost(hostname) {
    const h = String(hostname || "").toLowerCase();
    for (const site of Object.values(SITES)) {
      if (site.hosts.some((x) => h === x || h.endsWith("." + x))) return site;
    }
    return null;
  }

  function cleanText(s) {
    return String(s || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const st = el.ownerDocument.defaultView.getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none";
  }

  function normalizeRole(v) {
    const s = String(v || "").toLowerCase();
    if (s.includes("user") || s.includes("human")) return "user";
    if (s.includes("assistant") || s.includes("model") || s.includes("bot")) return "assistant";
    if (s.includes("system")) return "system";
    return s || "unknown";
  }

  function collectTurns(doc, defs) {
    const found = [];
    const seen = new Set();
    for (const def of defs) {
      let nodes = [];
      try { nodes = Array.from(doc.querySelectorAll(def.selector)); } catch (_) { nodes = []; }
      for (const el of nodes) {
        if (seen.has(el)) continue;
        // Skip nested duplicates (e.g. a selector matching inside an already matched turn).
        if (found.some((f) => f.el.contains(el) || el.contains(f.el))) continue;
        if (el.closest && el.closest("#relay-root")) continue;
        const role = def.roleAttr ? normalizeRole(el.getAttribute(def.roleAttr)) : def.role;
        const text = cleanText(el.innerText || el.textContent);
        if (!text) continue;
        seen.add(el);
        found.push({ el, role, text });
      }
    }
    found.sort((a, b) => {
      const pos = a.el.compareDocumentPosition(b.el);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return found.map(({ role, text }) => ({ role, text }));
  }

  function extractConversation(doc, hostname) {
    const site = siteForHost(hostname || (doc.location && doc.location.hostname));
    let messages = site ? collectTurns(doc, site.turns) : [];
    let method = messages.length ? "site" : "none";
    if (!messages.length) {
      messages = collectTurns(doc, GENERIC_TURNS);
      if (messages.length) method = "generic";
    }
    return {
      site: site ? site.id : null,
      siteLabel: site ? site.label : null,
      messages,
      method,
      warning: messages.length
        ? null
        : "Couldn't read the conversation on this page. The brief will use project memory only."
    };
  }

  function projectBlock(p) {
    if (!p) return "";
    const rows = [
      ["Project", p.name],
      ["What I'm building", p.building],
      ["Stack", p.stack],
      ["Decisions so far", p.decisions],
      ["Preferences", p.preferences]
    ].filter(([, v]) => v && String(v).trim());
    if (!rows.length) return "";
    return "## Project memory\n" + rows.map(([k, v]) => k + ": " + cleanText(v)).join("\n");
  }

  const ROLE_LABEL = { user: "User", assistant: "Assistant", system: "System" };

  function formatMessage(m) {
    return "### " + (ROLE_LABEL[m.role] || "Message") + "\n" + m.text;
  }

  // Keeps the newest messages. Drops older ones first; if the newest alone is too
  // long, trims from its start so the latest state survives.
  function fitMessages(messages, lastN, maxChars) {
    let picked = messages.slice(-Math.max(1, lastN));
    let dropped = messages.length - picked.length;
    const size = (arr) => arr.map(formatMessage).join("\n\n").length;
    while (picked.length > 1 && size(picked) > maxChars) {
      picked = picked.slice(1);
      dropped++;
    }
    let trimmedInside = false;
    if (picked.length === 1 && size(picked) > maxChars) {
      const m = picked[0];
      const budget = Math.max(200, maxChars - formatMessage({ role: m.role, text: "" }).length - 20);
      picked = [{ role: m.role, text: "[…earlier text trimmed]\n" + m.text.slice(-budget) }];
      trimmedInside = true;
    }
    return { picked, dropped, trimmedInside };
  }

  function buildBrief(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const lastN = Math.min(100, Math.max(1, parseInt(o.lastN, 10) || DEFAULTS.lastN));
    const maxChars = Math.min(100000, Math.max(1000, parseInt(o.maxChars, 10) || DEFAULTS.maxChars));
    const parts = [];
    parts.push("# Handoff from " + (o.sourceLabel || "another AI chat") + " (via Relay)");
    const pb = projectBlock(o.project);
    if (pb) parts.push(pb);
    const msgs = Array.isArray(o.messages) ? o.messages : [];
    const fit = fitMessages(msgs, lastN, maxChars);
    if (fit.picked.length) {
      const note = fit.dropped ? " (last " + fit.picked.length + " of " + msgs.length + " messages)" : "";
      parts.push("## Recent conversation" + note + "\n" + fit.picked.map(formatMessage).join("\n\n"));
    } else {
      parts.push("## Recent conversation\n(No conversation could be read from the page.)");
    }
    const tail = ["## Continue", CONTINUE_LINE];
    if (o.honestMode) tail.push("", HONEST_LINE);
    parts.push(tail.join("\n"));
    return { text: parts.join("\n\n"), included: fit.picked.length, dropped: fit.dropped, trimmedInside: fit.trimmedInside };
  }

  function buildMemoryInsert(project, honestMode) {
    const pb = projectBlock(project);
    if (!pb) return "";
    let text = "Here is context for this project. Keep it in mind for the rest of this chat.\n\n" + pb;
    if (honestMode) text += "\n\n" + HONEST_LINE;
    return text;
  }

  function findInput(doc, hostname) {
    const site = siteForHost(hostname || (doc.location && doc.location.hostname));
    const lists = site ? [site.inputs] : [];
    lists.push(['div[contenteditable="true"][role="textbox"]', 'div[contenteditable="true"]', "textarea"]);
    for (const list of lists) {
      for (const sel of list) {
        let nodes = [];
        try { nodes = Array.from(doc.querySelectorAll(sel)); } catch (_) {}
        const ok = nodes.filter((el) => isVisible(el) && !el.disabled && !el.readOnly && !(el.closest && el.closest("#relay-root")));
        if (ok.length) return ok[ok.length - 1]; // composers usually sit last in the DOM
      }
    }
    return null;
  }

  function currentValue(el) {
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return el.value || "";
    return cleanText(el.innerText || el.textContent);
  }

  function insertIntoTextarea(el, text) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    el.focus();
    setter.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return el.value === text;
  }

  function selectAll(el) {
    const doc = el.ownerDocument;
    const sel = doc.defaultView.getSelection();
    const range = doc.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function contains(el, text) {
    // Compare ignoring whitespace: editors render line breaks differently (e.g. "\n\n").
    const squash = (x) => cleanText(x).replace(/\s+/g, "");
    const probe = squash(text).slice(0, 30);
    return probe.length > 0 && squash(el.innerText || el.textContent).includes(probe);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Editors may update the DOM asynchronously, so poll briefly before deciding a
  // strategy failed. Trying the next strategy too early can insert the text twice.
  async function settled(el, text, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (contains(el, text)) return true;
      await sleep(60);
    }
    return contains(el, text);
  }

  async function insertIntoEditable(el, text) {
    const doc = el.ownerDocument;
    el.focus();
    selectAll(el);
    // 1) Synthetic paste. Quill and many editors handle paste themselves.
    try {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
      el.dispatchEvent(ev);
      if (await settled(el, text, 400)) return "paste";
    } catch (_) {}
    // 2) Cancelable beforeinput. ProseMirror applies insertText from beforeinput
    //    (Chrome's execCommand does not fire beforeinput, so editors miss it).
    try {
      selectAll(el);
      const ev = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: text });
      el.dispatchEvent(ev);
      if (await settled(el, text, 400)) return "beforeinput";
    } catch (_) {}
    // 3) execCommand for plain contenteditable elements.
    try { selectAll(el); doc.execCommand("insertText", false, text); } catch (_) {}
    if (await settled(el, text, 400)) return "execCommand";
    // 4) Last resort: write paragraphs and fire an input event.
    try {
      el.textContent = "";
      for (const line of text.split("\n")) {
        const p = doc.createElement("p");
        if (line) p.textContent = line; else p.appendChild(doc.createElement("br"));
        el.appendChild(p);
      }
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    } catch (_) {}
    if (await settled(el, text, 300)) return "dom";
    return null;
  }

  // Returns Promise<{ ok, method, reason }>. Never submits the message.
  async function insertText(doc, text, hostname, options) {
    const opts = options || {};
    const el = findInput(doc, hostname);
    if (!el) return { ok: false, reason: "no-input" };
    const existing = currentValue(el);
    if (existing && !opts.overwrite) return { ok: false, reason: "input-not-empty" };
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      return insertIntoTextarea(el, text) ? { ok: true, method: "textarea" } : { ok: false, reason: "textarea-failed" };
    }
    if (el.isContentEditable) {
      const m = await insertIntoEditable(el, text);
      return m ? { ok: true, method: m } : { ok: false, reason: "editable-failed" };
    }
    return { ok: false, reason: "unsupported-input" };
  }

  root.RelayCore = {
    SITES, DEFAULTS, CONTINUE_LINE, HONEST_LINE,
    siteForHost, extractConversation, buildBrief, buildMemoryInsert, findInput, insertText, fitMessages
  };
})(typeof globalThis !== "undefined" ? globalThis : window);

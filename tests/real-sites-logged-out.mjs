// Visit the 4 real sites logged out with the extension loaded, and record what DOM is reachable.
import { chromium } from "playwright-core";
import fs from "node:fs";
const EXT = "/workspace/relay/extension";
const EV = "/workspace/relay/evidence";
const ctx = await chromium.launchPersistentContext("/tmp/relay-real-" + Date.now(), {
  executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
  viewport: { width: 1280, height: 900 }
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const core = fs.readFileSync(EXT + "/content/core.js", "utf8");
const sites = [
  ["claude", "https://claude.ai/new"],
  ["chatgpt", "https://chatgpt.com/"],
  ["grok", "https://grok.com/"],
  ["gemini", "https://gemini.google.com/app"]
];
const report = {};
for (const [id, url] of sites) {
  const p = await ctx.newPage();
  let nav = "";
  try { const resp = await p.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 }); nav = String(resp && resp.status()); } catch (e) { nav = "error: " + e.message.split("\n")[0]; }
  await p.waitForTimeout(7000);
  await p.addScriptTag({ content: core }).catch(() => {});
  const info = await p.evaluate(() => {
    const C = globalThis.RelayCore;
    const host = location.hostname;
    const ex = C ? C.extractConversation(document, host) : null;
    const input = C ? C.findInput(document, host) : null;
    const q = (s) => { try { return document.querySelectorAll(s).length; } catch { return -1; } };
    return {
      finalUrl: location.href,
      title: document.title,
      relayButtonMounted: !!document.getElementById("relay-root"),
      messagesFound: ex ? ex.messages.length : null,
      extractionMethod: ex ? ex.method : null,
      inputFound: input ? { tag: input.tagName, id: input.id, contenteditable: input.isContentEditable, cls: String(input.className).slice(0, 80), aria: input.getAttribute("aria-label") } : null,
      counts: {
        userMessageTestid: q('[data-testid="user-message"]'),
        assistantMessageTestid: q('[data-testid="assistant-message"]'),
        authorRole: q("[data-message-author-role]"),
        userQuery: q("user-query"),
        modelResponse: q("model-response"),
        contenteditable: q('[contenteditable="true"]'),
        textarea: q("textarea"),
        promptTextarea: q("#prompt-textarea"),
        proseMirror: q(".ProseMirror"),
        qlEditor: q(".ql-editor")
      },
      bodySnippet: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 220)
    };
  }).catch((e) => ({ error: e.message }));
  // Try inserting a short test string into whatever input exists (logged-out).
  if (info.inputFound) {
    info.insertResult = await p.evaluate(() => RelayCore.insertText(document, "Relay insert test (not sent)", location.hostname)).catch((e) => ({ error: e.message }));
    await p.waitForTimeout(500);
    info.inputAfter = await p.evaluate(() => { const el = RelayCore.findInput(document, location.hostname); return el ? (el.value ?? el.innerText).slice(0, 80) : null; }).catch(() => null);
  }
  info.httpStatus = nav;
  report[id] = info;
  await p.screenshot({ path: EV + "/real-logged-out-" + id + ".png" });
  await p.close();
}
fs.writeFileSync(EV + "/real-sites-logged-out.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await ctx.close();

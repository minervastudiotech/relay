// End-to-end: real content scripts on the real hostnames, with the page bodies
// served locally by Playwright routing (logged-out, mocked chat DOM).
import { chromium } from "playwright-core";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";

const ROOT = "/workspace/relay";
const EXT = path.join(ROOT, "extension");
const EV = path.join(ROOT, "evidence");
const results = [];
const check = (name, cond, detail = "") => { results.push({ name, pass: !!cond, detail }); console.log((cond ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : "")); };

const mock = (n) => fs.readFileSync(path.join(ROOT, "tests/mocks", n), "utf8");
const hostFile = { "claude.ai": "claude.html", "chatgpt.com": "chatgpt.html", "grok.com": "grok.html", "gemini.google.com": "gemini.html" };
const srv = https.createServer({ key: fs.readFileSync(path.join(ROOT, "tests/tls/key.pem")), cert: fs.readFileSync(path.join(ROOT, "tests/tls/cert.pem")) }, (req, res) => {
  const host = String(req.headers.host || "").split(":")[0];
  const file = hostFile[host];
  if (!file) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(mock(file));
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const tlsPort = srv.address().port;

const userDir = fs.mkdtempSync("/tmp/relay-e2e-");
const ctx = await chromium.launchPersistentContext(userDir, {
  executablePath: "/workspace/relay/.cft/chrome-linux64/chrome",
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run", `--host-resolver-rules=MAP claude.ai 127.0.0.1:${tlsPort}, MAP chatgpt.com 127.0.0.1:${tlsPort}, MAP grok.com 127.0.0.1:${tlsPort}, MAP gemini.google.com 127.0.0.1:${tlsPort}`, "--ignore-certificate-errors-spki-list=oWAY8IVwbBtLZJH70BHxSGaNIO8iFD1w1ioacBGs8ic="],
  viewport: { width: 1280, height: 900 },
  permissions: ["clipboard-read", "clipboard-write"],
});
let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

const errors = [];
const claude = await ctx.newPage();
claude.on("pageerror", (e) => errors.push("claude: " + e.message));
await claude.goto("https://claude.ai/chat/abc");
await claude.waitForTimeout(800);
check("content script mounts floating Relay button on claude.ai", await claude.locator("#relay-root").count() === 1);

// seed a project + honest mode through the popup page
const popup = await ctx.newPage();
popup.on("pageerror", (e) => errors.push("popup: " + e.message));
await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
await popup.evaluate(() => chrome.storage.local.set({
  projects: [{ id: "p1", name: "Todo App", building: "A todo app", stack: "React", decisions: "localStorage", preferences: "short answers" }],
  activeProjectId: "p1",
  settings: { lastN: 10, maxChars: 12000, honestMode: true }
}));

// Use the floating button: Hand off to ChatGPT
await claude.bringToFront();
const root = claude.locator("#relay-root");
await root.locator(".fab").click();
const newPagePromise = ctx.waitForEvent("page", { timeout: 10000 }).catch(() => null);
await root.locator('button[data-target="chatgpt"]').click();
const target = await newPagePromise;
check("floating menu opens target AI in a new tab", !!target && target.url().startsWith("https://chatgpt.com/"), target ? target.url() : "no tab");
if (target) {
  target.on("pageerror", (e) => errors.push("target: " + e.message));
  await target.waitForLoadState("load").catch(() => {});
  await target.waitForTimeout(2500);
  const val = await target.evaluate(() => document.querySelector("#prompt-textarea").innerText);
  check("brief auto-inserted into target input", val.includes("Continue exactly where this left off"), JSON.stringify(val.slice(0, 80)));
  check("inserted brief has project memory", val.includes("Todo App") && val.includes("React"));
  check("inserted brief has conversation from source page", val.includes("Add due dates") && val.includes("### Assistant"));
  check("inserted brief has Honest Mode line", val.includes("Honest Mode: push back"));
  const pending = await sw.evaluate(() => chrome.storage.local.get("pendingHandoff"));
  check("pending handoff cleared after insert", !pending.pendingHandoff);
  await target.screenshot({ path: path.join(EV, "e2e-target-chatgpt-mock.png") });
}
const clip = await claude.evaluate(() => navigator.clipboard.readText().catch((e) => "ERR " + e.message));
check("brief copied to clipboard from source page", typeof clip === "string" && clip.includes("Continue exactly where this left off"), clip.startsWith("ERR") ? clip : "");
await claude.screenshot({ path: path.join(EV, "e2e-source-claude-mock.png") });

// Popup handoff from a Gemini mock tab to Grok (textarea)
const gem = await ctx.newPage();
await gem.goto("https://gemini.google.com/app");
await gem.waitForTimeout(500);
await gem.bringToFront();
// popup acts on the active tab of its window; open popup as a tab and call tabs.query -> active tab is the popup itself.
// So drive the popup logic by activating gemini first is not possible from a tab popup; use the floating button instead.
const grokPromise = ctx.waitForEvent("page", { timeout: 10000 }).catch(() => null);
await gem.locator("#relay-root .fab").click();
await gem.locator('#relay-root button[data-target="grok"]').click();
const grok = await grokPromise;
if (grok) {
  await grok.waitForLoadState("load").catch(() => {});
  await grok.waitForTimeout(2500);
  const v = await grok.evaluate(() => document.querySelector("textarea").value);
  check("Gemini mock -> Grok mock: brief inserted into textarea", v.includes("binary search trees") && v.includes("Continue exactly where"), JSON.stringify(v.slice(0, 60)));
} else check("Gemini mock -> Grok mock: brief inserted into textarea", false, "no tab");

// Insert project memory via floating button on grok
if (grok) {
  await grok.evaluate(() => { document.querySelector("textarea").value = ""; });
  await grok.locator("#relay-root .fab").click();
  await grok.locator('#relay-root button[data-action="memory"]').click();
  await grok.waitForTimeout(500);
  const v = await grok.evaluate(() => document.querySelector("textarea").value);
  check("Insert project memory fills current chat input", v.includes("Project memory") && v.includes("Todo App") && v.includes("Honest Mode"));
}

// Popup on a real supported tab: open popup html and check extraction via messaging is not possible without active tab;
// instead verify popup detects unsupported page when opened as its own tab.
const blank = await ctx.newPage(); await blank.goto("about:blank"); await blank.bringToFront();
await popup.reload();
await popup.waitForTimeout(400);
const un = await popup.evaluate(() => ({ cls: document.getElementById("unsupported").className, badge: document.getElementById("siteBadge").textContent }));
check("popup shows unsupported note outside the 4 sites", !un.cls.includes("hidden") && un.badge === "No supported chat", JSON.stringify(un));
await popup.screenshot({ path: path.join(EV, "popup-with-project.png"), fullPage: true });

check("no page errors in e2e", errors.length === 0, errors.join(" | "));
fs.writeFileSync(path.join(EV, "e2e-test-results.json"), JSON.stringify(results, null, 2));
await ctx.close();

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
srv.close();
process.exit(failed ? 1 : 0);

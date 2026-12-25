// Loads the unpacked Relay extension in Chrome and exercises popup, storage, brief, and insert logic.
import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const ROOT = "/workspace/relay";
const EXT = path.join(ROOT, "extension");
const EV = path.join(ROOT, "evidence");
const results = [];
function check(name, cond, detail = "") {
  results.push({ name, pass: !!cond, detail });
  console.log((cond ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

// static server for mocks
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, "tests/mocks", req.url.split("?")[0].replace(/^\//, "") || "empty.html");
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;

const userDir = fs.mkdtempSync("/tmp/relay-profile-");
const ctx = await chromium.launchPersistentContext(userDir, {
  executablePath: process.env.RELAY_CHROME || "/workspace/relay/.cft/chrome-linux64/chrome",
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
  viewport: { width: 1280, height: 900 }
});
const errors = [];
ctx.on("weberror", (e) => errors.push("weberror: " + e.error().message));

let sw = ctx.serviceWorkers().find((w) => w.url().startsWith("chrome-extension://"));
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 }).catch(() => null);
const extId = sw ? new URL(sw.url()).host : null;
check("extension loads unpacked via --load-extension", !!extId, "id=" + extId);
check("extension service worker running", !!sw, sw ? sw.url() : "no service worker seen");
if (sw) sw.on("console", (m) => { if (m.type() === "error") errors.push("sw: " + m.text()); });

const popup = await ctx.newPage();
popup.on("console", (m) => { if (m.type() === "error") errors.push("popup console: " + m.text()); });
popup.on("pageerror", (e) => errors.push("popup pageerror: " + e.message));
await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
await popup.waitForTimeout(500);
check("popup renders", (await popup.locator(".brand").innerText()).includes("Relay"));
check("popup default lastN=10 / maxChars=12000", (await popup.inputValue("#lastN")) === "10" && (await popup.inputValue("#maxChars")) === "12000");

// ---- project CRUD + cap ----
await popup.click("#newProject");
await popup.fill("#pName", "Study Planner");
await popup.fill("#pBuilding", "A web app that plans revision sessions");
await popup.fill("#pStack", "Next.js, Supabase");
await popup.fill("#pDecisions", "Use Supabase auth; no payments in v1");
await popup.fill("#pPreferences", "Short answers, TypeScript");
await popup.click("#saveProject");
await popup.waitForTimeout(200);
let stored = await popup.evaluate(() => chrome.storage.local.get(["projects", "activeProjectId"]));
check("create project stored in chrome.storage.local", stored.projects?.length === 1 && stored.projects[0].name === "Study Planner", JSON.stringify(stored.projects?.[0]?.name));
check("1-project cap disables New project", await popup.isDisabled("#newProject"));
check("cap note + waitlist link shown", await popup.isVisible("#capNote") && (await popup.getAttribute("#waitlistLink", "href")).startsWith("https://relay-handoff.pages.dev"));
// try to force a second project through the UI
await popup.evaluate(() => document.getElementById("newProject").disabled = false);
await popup.click("#newProject");
check("cap blocks opening form for 2nd project", !(await popup.isVisible("#projectForm")));

await popup.click("#editProject");
await popup.fill("#pStack", "Next.js, Supabase, Tailwind");
await popup.click("#saveProject");
await popup.waitForTimeout(200);
stored = await popup.evaluate(() => chrome.storage.local.get(["projects"]));
check("update project", stored.projects[0].stack === "Next.js, Supabase, Tailwind" && stored.projects.length === 1);

// ---- brief + honest mode ----
await popup.click("#copyBrief");
await popup.waitForTimeout(300);
let brief = await popup.locator("#preview").innerText();
check("brief includes project memory", brief.includes("## Project memory") && brief.includes("Next.js, Supabase, Tailwind"));
check("brief includes continue instruction", brief.includes("Continue exactly where this left off; here's what's done and what's next"));
check("brief without Honest Mode has no honest line", !brief.includes("Honest Mode:"));
await popup.screenshot({ path: path.join(EV, "popup-brief.png") });

await popup.check("#honestMode");
await popup.waitForTimeout(200);
await popup.click("#copyBrief");
await popup.waitForTimeout(300);
brief = await popup.locator("#preview").innerText();
check("Honest Mode adds push-back instruction", brief.includes("Honest Mode: push back") && brief.includes("don't just agree"));
const hm = await popup.evaluate(() => chrome.storage.local.get("settings"));
check("Honest Mode persisted", hm.settings?.honestMode === true);

// trimming logic
const trim = await popup.evaluate(() => {
  const msgs = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: "Message number " + i + " " + "x".repeat(300) }));
  const a = RelayCore.buildBrief({ messages: msgs, lastN: 10, maxChars: 12000 });
  const big = [{ role: "user", text: "START" + "y".repeat(30000) + "END" }];
  const b = RelayCore.buildBrief({ messages: big, lastN: 10, maxChars: 12000 });
  return { aIncluded: a.included, aHasFirst: a.text.includes("Message number 0 "), aHasLast: a.text.includes("Message number 24 "), bLen: b.text.length, bKeepsEnd: b.text.includes("END"), bDropsStart: !b.text.includes("START") };
});
check("last N: keeps newest 10 of 25", trim.aIncluded === 10 && !trim.aHasFirst && trim.aHasLast, JSON.stringify(trim));
check("max chars: oversized single message trimmed from start, keeps end", trim.bLen <= 12200 && trim.bKeepsEnd && trim.bDropsStart, "len=" + trim.bLen);

await popup.uncheck("#honestMode");
await popup.evaluate(() => window.scrollTo(0, 0));
await popup.setViewportSize({ width: 340, height: 720 });
await popup.screenshot({ path: path.join(EV, "popup.png"), fullPage: true });
await popup.setViewportSize({ width: 1280, height: 900 });

// ---- mock sites: extraction + insertion (core injected, since content scripts only match the real hosts) ----
const coreSrc = fs.readFileSync(path.join(EXT, "content/core.js"), "utf8");
const hostMap = { claude: "claude.ai", chatgpt: "chatgpt.com", grok: "grok.com", gemini: "gemini.google.com" };
const mockReport = {};
for (const site of Object.keys(hostMap)) {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(site + " mock pageerror: " + e.message));
  await page.goto(`${base}/${site}.html`);
  await page.addScriptTag({ content: coreSrc });
  const host = hostMap[site];
  const ex = await page.evaluate((h) => RelayCore.extractConversation(document, h), host);
  const roles = ex.messages.map((m) => m.role).join(",");
  check(`${site} mock: extracts conversation`, ex.messages.length >= 2 && ex.method === "site", `${ex.messages.length} msgs [${roles}] via ${ex.method}`);
  const briefText = await page.evaluate((h) => {
    const ex = RelayCore.extractConversation(document, h);
    return RelayCore.buildBrief({ sourceLabel: ex.siteLabel, messages: ex.messages, project: { name: "Study Planner", stack: "Next.js" }, honestMode: true }).text;
  }, host);
  const ins = await page.evaluate(([h, t]) => RelayCore.insertText(document, t, h), [host, briefText]);
  await page.waitForTimeout(100);
  const val = await page.evaluate(() => {
    const el = document.querySelector("textarea") || document.querySelector('[contenteditable="true"]');
    return el.tagName === "TEXTAREA" ? el.value : el.innerText;
  });
  const model = await page.evaluate(() => ({ pm: window.__pmHandled, grok: window.__grokState, quill: window.__quillModel }));
  let modelOk = true;
  if (site === "claude") modelOk = model.pm > 0;
  if (site === "grok") modelOk = (model.grok || "").includes("Continue exactly where");
  if (site === "gemini") modelOk = (model.quill || "").includes("Continue exactly where");
  const ok = ins.ok && val.includes("Continue exactly where this left off") && val.includes("Honest Mode") && modelOk;
  check(`${site} mock: brief inserted into input`, ok, `method=${ins.method || ins.reason}; editor-model-updated=${modelOk}`);
  // second insert should refuse to overwrite existing text
  const again = await page.evaluate(([h]) => RelayCore.insertText(document, "other", h), [host]);
  check(`${site} mock: does not overwrite existing input text`, !again.ok && again.reason === "input-not-empty");
  mockReport[site] = { extracted: ex.messages.length, roles, insert: ins };
  await page.screenshot({ path: path.join(EV, `mock-${site}-inserted.png`) });
  await page.close();
}
{
  const page = await ctx.newPage();
  await page.goto(base + "/empty.html");
  await page.addScriptTag({ content: coreSrc });
  const ex = await page.evaluate(() => RelayCore.extractConversation(document, "claude.ai"));
  const ins = await page.evaluate(() => RelayCore.insertText(document, "hello", "claude.ai"));
  const b = await page.evaluate(() => RelayCore.buildBrief({ messages: [], project: { name: "P" } }).text);
  check("no chat DOM: degrades gracefully", ex.messages.length === 0 && !!ex.warning && !ins.ok && ins.reason === "no-input" && b.includes("No conversation could be read"));
  await page.close();
}

// ---- delete project frees the slot ----
await popup.bringToFront();
await popup.click("#editProject");
await popup.click("#deleteProject");
await popup.waitForTimeout(200);
stored = await popup.evaluate(() => chrome.storage.local.get(["projects"]));
check("delete project", stored.projects.length === 0 && !(await popup.isDisabled("#newProject")));

check("no extension page errors", errors.length === 0, errors.join(" | "));
await ctx.close();
server.close();
fs.writeFileSync(path.join(EV, "extension-test-results.json"), JSON.stringify({ extId, results, mockReport, errors }, null, 2));
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);

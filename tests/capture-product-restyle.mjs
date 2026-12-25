// Fresh product captures from the real extension in Chrome for Testing.
// Source chat: real claude.ai (logged out -> login page). Target: real grok.com (logged out).
// The brief is built by the extension's own RelayCore from a seeded project + sample conversation,
// stored as a pending handoff exactly as the popup does, then the target tab is opened.
import { chromium } from "playwright-core";
import fs from "node:fs";
const EXT = "/workspace/relay/extension";
const OUT = "/workspace/relay/evidence/popup-restyle/raw";
fs.mkdirSync(OUT, { recursive: true });

const ctx = await chromium.launchPersistentContext("/tmp/relay-cap-" + Date.now(), {
  executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
  viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2
});
let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

const project = { id: "p1", name: "Study Planner", building: "A web app that turns a syllabus into a weekly revision plan", stack: "Next.js, Supabase, Tailwind", decisions: "Supabase auth; no payments in v1; plans stored per user", preferences: "Short answers, TypeScript, explain trade-offs" };
const seed = await ctx.newPage();
await seed.goto(`chrome-extension://${extId}/popup/popup.html`);
await seed.evaluate((p) => chrome.storage.local.set({ projects: [p], activeProjectId: "p1", settings: { lastN: 10, maxChars: 12000, honestMode: false } }), project);
await seed.close();

// Popup as it appears on claude.ai: open the popup page, point its active-tab query at the Claude tab.
const claude = await ctx.newPage();
await claude.goto("https://claude.ai/new", { waitUntil: "domcontentloaded" }).catch(() => {});
await claude.waitForTimeout(6000);
await claude.screenshot({ path: OUT + "/claude-logged-out.png" });
const claudeTabId = await sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => (t.url || "").startsWith("https://claude.ai"))?.id);

const popup = await ctx.newPage();
await popup.setViewportSize({ width: 340, height: 800 });
await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
await popup.evaluate((id) => {
  const orig = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async (q) => {
    if (q && q.active) { const all = await orig({}); const t = all.find((t) => t.id === id); return t ? [t] : []; }
    return orig(q);
  };
}, claudeTabId);
await popup.reload();
await popup.waitForTimeout(800);
const ph = await popup.evaluate(() => document.body.scrollHeight);
await popup.setViewportSize({ width: 340, height: ph });
await popup.waitForTimeout(300);
console.log("popup badge:", await popup.locator("#siteBadge").innerText(), "height", ph);
await popup.screenshot({ path: OUT + "/popup.png" });
await popup.click("#copyBrief");
await popup.waitForTimeout(500);
const ph2 = await popup.evaluate(() => document.body.scrollHeight);
await popup.setViewportSize({ width: 340, height: ph2 });
await popup.screenshot({ path: OUT + "/popup-brief.png" });
const briefFromPopup = await popup.locator("#preview").innerText();
fs.writeFileSync(OUT + "/brief-from-popup.txt", briefFromPopup);

// Build the brief with the extension's own code, from the seeded project and a sample Claude conversation.
const brief = await popup.evaluate((p) => RelayCore.buildBrief({
  sourceLabel: "Claude",
  project: p,
  messages: [
    { role: "user", text: "Build a study planner that turns my syllabus into a weekly revision plan." },
    { role: "assistant", text: "Sure. I'll start with the data model: subjects, topics, exam dates, and a plan table keyed by user." },
    { role: "user", text: "Add a way to mark topics as done and show progress per subject." },
    { role: "assistant", text: "Done: topics now have a completed flag, and each subject shows a progress bar. Next I'd add reminders before exam dates." }
  ],
  lastN: 10, maxChars: 12000, honestMode: false
}).text, project);
fs.writeFileSync(OUT + "/brief.txt", brief);

// Target: Grok. Store pending handoff as the popup does, then open the tab.
await sw.evaluate((b) => chrome.storage.local.set({ pendingHandoff: { brief: b, target: "grok", createdAt: Date.now() } }), brief);
const grok = await ctx.newPage();
await grok.goto("https://grok.com/", { waitUntil: "domcontentloaded" }).catch(() => {});
await grok.waitForTimeout(9000);
await grok.screenshot({ path: OUT + "/grok-inserted.png" });
const got = await grok.evaluate(() => { const el = document.querySelector('[contenteditable="true"]'); return el ? el.innerText.slice(0, 200) : null; });
console.log("grok input:", JSON.stringify(got));

// Also ChatGPT logged out as an alternative target shot
await sw.evaluate((b) => chrome.storage.local.set({ pendingHandoff: { brief: b, target: "chatgpt", createdAt: Date.now() } }), brief);
const gpt = await ctx.newPage();
await gpt.goto("https://chatgpt.com/", { waitUntil: "domcontentloaded" }).catch(() => {});
await gpt.waitForTimeout(9000);
await gpt.screenshot({ path: OUT + "/chatgpt-inserted.png" });
await ctx.close();

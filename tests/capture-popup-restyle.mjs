import { chromium } from "playwright-core";
const EXT = "/workspace/relay/extension";
const OUT = "/workspace/relay/evidence/popup-restyle/raw";
const ctx = await chromium.launchPersistentContext("/tmp/relay-cap2-" + Date.now(), {
  executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
  viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2
});
let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
const project = { id: "p1", name: "Study Planner", building: "A web app that turns a syllabus into a weekly revision plan", stack: "Next.js, Supabase, Tailwind", decisions: "Supabase auth; no payments in v1; plans stored per user", preferences: "Short answers, TypeScript, explain trade-offs" };
await sw.evaluate((p) => chrome.storage.local.set({ projects: [p], activeProjectId: "p1", settings: { lastN: 10, maxChars: 12000, honestMode: false } }), project);
const grok = await ctx.newPage();
await grok.goto("https://grok.com/", { waitUntil: "domcontentloaded" }).catch(() => {});
await grok.waitForTimeout(5000);
const grokId = await sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => (t.url || "").startsWith("https://grok.com"))?.id);
console.log("grok tab", grokId);
await ctx.addInitScript((id) => {
  if (!globalThis.chrome || !chrome.tabs) return;
  const orig = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async (q) => {
    if (q && q.active) { const all = await orig({}); const t = all.find((t) => t.id === id); return t ? [t] : []; }
    return orig(q);
  };
}, grokId);
const popup = await ctx.newPage();
await popup.setViewportSize({ width: 340, height: 800 });
await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
await popup.waitForTimeout(800);
let ph = await popup.evaluate(() => document.body.scrollHeight);
await popup.setViewportSize({ width: 340, height: ph });
await popup.waitForTimeout(300);
console.log("badge:", await popup.locator("#siteBadge").innerText(), ph);
await popup.screenshot({ path: OUT + "/popup.png" });
await popup.click("#copyBrief");
await popup.waitForTimeout(600);
ph = await popup.evaluate(() => document.body.scrollHeight);
await popup.setViewportSize({ width: 340, height: ph });
await popup.waitForTimeout(300);
await popup.screenshot({ path: OUT + "/popup-brief.png" });
await ctx.close();

import { chromium } from "playwright-core";
import fs from "node:fs";
const EXT = "/workspace/relay/extension";
const ctx = await chromium.launchPersistentContext("/tmp/relay-contrast-" + Date.now(), {
  executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"],
  viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1
});
let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
const project = { id: "p1", name: "Study Planner", building: "A web app", stack: "Next.js", decisions: "x", preferences: "y" };
await sw.evaluate((p) => chrome.storage.local.set({ projects: [p], activeProjectId: "p1", settings: { lastN: 10, maxChars: 12000, honestMode: false } }), project);
const popup = await ctx.newPage();
await popup.setViewportSize({ width: 340, height: 900 });
await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
await popup.waitForTimeout(600);
await popup.evaluate(() => { document.querySelector("details")?.setAttribute("open", ""); });
await popup.click("#copyBrief").catch(() => {});
await popup.waitForTimeout(400);
const info = await popup.evaluate(async () => {
  await document.fonts.ready;
  const geist = document.fonts.check('13px "Geist"');
  const fam = getComputedStyle(document.body).fontFamily;
  const bgOf = (el) => { let e = el; while (e) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; e = e.parentElement; } return "rgb(255,255,255)"; };
  const res = [];
  for (const el of document.querySelectorAll("body *")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own && !["INPUT","SELECT","TEXTAREA"].includes(el.tagName)) continue;
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    res.push({ tag: el.tagName, cls: String(el.className), text: (el.innerText || el.value || "").trim().slice(0, 40), color: cs.color, bg: bgOf(el), size: parseFloat(cs.fontSize), weight: cs.fontWeight, disabled: !!el.disabled, font: cs.fontFamily });
  }
  const dot = document.querySelector(".dot");
  const dotVisible = dot ? getComputedStyle(dot).display !== "none" && dot.getBoundingClientRect().width > 0 : false;
  const grads = [...document.querySelectorAll("*")].filter((el) => /gradient/.test(getComputedStyle(el).backgroundImage)).length;
  return { geist, fam, res, dotVisible, grads, bodyBg: getComputedStyle(document.body).backgroundColor };
});
function lum([r, g, b]) { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); }
function parse(s) { const m = s.match(/rgba?\(([^)]+)\)/); return m ? m[1].split(",").map(Number) : null; }
function ratio(a, b) { const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); }
const scored = info.res.map((c) => { const cr = ratio(parse(c.color), parse(c.bg)); const large = c.size >= 24 || (c.size >= 18.66 && Number(c.weight) >= 700); return { ...c, ratio: Math.round(cr * 100) / 100, pass: cr >= (large ? 3 : 4.5) }; });
const enabled = scored.filter((c) => !c.disabled);
const disabled = scored.filter((c) => c.disabled);

// in-page UI on grok
const grok = await ctx.newPage();
await grok.goto("https://grok.com/", { waitUntil: "domcontentloaded" }).catch(() => {});
await grok.waitForTimeout(7000);
const ui = await grok.evaluate(() => {
  const hosts = [...document.querySelectorAll("*")].filter((e) => e.shadowRoot);
  const out = [];
  for (const h of hosts) {
    const fab = h.shadowRoot.querySelector(".fab");
    if (!fab) continue;
    const cs = getComputedStyle(fab);
    const dot = h.shadowRoot.querySelector(".dot");
    out.push({ fabBg: cs.backgroundColor, fabColor: cs.color, fabFont: cs.fontFamily, dotDisplay: dot ? getComputedStyle(dot).display : null, text: fab.textContent.trim() });
    const menu = h.shadowRoot.querySelector(".menu");
    if (menu) menu.classList.add("open");
    const mb = h.shadowRoot.querySelector(".menu button");
    if (mb) { const m = getComputedStyle(mb); out.push({ menuColor: m.color, menuBg: getComputedStyle(menu).backgroundColor, menuFont: m.fontFamily }); }
    const fonts = [...h.shadowRoot.querySelectorAll("style")].map((s) => s.textContent.includes("Geist") && s.textContent.includes("chrome-extension://"));
    out.push({ fontFaceInjected: fonts });
  }
  return out;
});
await grok.screenshot({ path: "/workspace/relay/evidence/popup-restyle/inpage-menu.png" });
const result = { geistLoaded: info.geist, bodyFont: info.fam, bodyBg: info.bodyBg, dotVisible: info.dotVisible, gradients: info.grads, enabledSamples: enabled.length, enabledMin: Math.min(...enabled.map((c) => c.ratio)), enabledFails: enabled.filter((c) => !c.pass), disabled: disabled.map((c) => ({ text: c.text, ratio: c.ratio, color: c.color, bg: c.bg })), inpage: ui };
fs.writeFileSync("/workspace/relay/evidence/popup-restyle/popup-contrast.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 1));
await ctx.close();

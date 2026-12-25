import { chromium } from "playwright-core";
import fs from "node:fs";
const EV = "/workspace/relay/evidence/popup-restyle";
const B = "https://relay-handoff.pages.dev";
const b = await chromium.launch({ executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: true });
const out = {};
function lum([r, g, b]) { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); }
function parse(s) { const m = s.match(/rgba?\(([^)]+)\)/); return m ? m[1].split(",").map(Number) : null; }
function ratio(a, b) { const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); }
const collect = () => {
  const res = [];
  const bgOf = (el) => { let e = el; while (e) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; e = e.parentElement; } return "rgb(255,255,255)"; };
  for (const el of document.querySelectorAll("h1,h2,h3,p,a,button,label,li,figcaption,span,input,select,summary,footer,textarea")) {
    if (!el.innerText?.trim() && !["INPUT","SELECT","TEXTAREA"].includes(el.tagName)) continue;
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
    if (el.closest(".hp")) continue;
    const cs = getComputedStyle(el);
    if (el.disabled) continue;
    res.push({ tag: el.tagName, cls: String(el.className), text: (el.innerText || el.value || "").trim().slice(0, 30), color: cs.color, bg: bgOf(el), size: parseFloat(cs.fontSize), weight: cs.fontWeight, opacity: cs.opacity });
  }
  return res;
};
const score = (contrast) => contrast.map((c) => { const fg = parse(c.color), bg = parse(c.bg); const cr = ratio(fg, bg); const large = c.size >= 24 || (c.size >= 18.66 && Number(c.weight) >= 700); return { ...c, ratio: Math.round(cr * 100) / 100, need: large ? 3 : 4.5, pass: cr >= (large ? 3 : 4.5) }; });

for (const [w, h] of [[1440, 900], [390, 844], [768, 900], [1024, 800], [1280, 800]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const resp = await p.goto(B + "/?v=" + Date.now(), { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  if (w === 1440 || w === 390) {
    await p.screenshot({ path: EV + "/landing-" + w + ".png" });
    await p.screenshot({ path: EV + "/landing-" + w + "-full.png", fullPage: true });
  }
  const overlap = await p.evaluate(() => {
    const a = document.querySelector(".shot-popup").getBoundingClientRect();
    const b = document.querySelector(".shot-target").getBoundingClientRect();
    const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const cap = document.querySelector(".stage figcaption").getBoundingClientRect();
    const copy = document.querySelector(".hero > div, .hero .copy")?.getBoundingClientRect();
    return { intersects: ix > 0 && iy > 0, gap: Math.round(a.top - b.bottom), popup: [a.left, a.top, a.width, a.height].map(Math.round), brief: [b.left, b.top, b.width, b.height].map(Math.round), captionTop: Math.round(cap.top) };
  });
  const overflow = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  const checked = score(await p.evaluate(collect));
  out[w] = { overlap, status: resp.status(), overflow: overflow.sw > overflow.iw, scrollWidth: overflow.sw, contrastFails: checked.filter((c) => !c.pass), contrastMin: Math.min(...checked.map((c) => c.ratio)), contrastSamples: checked.length, errors };
  if (w === 1440) {
    const email = "relay-popup-restyle-" + Date.now() + "@example.com";
    await p.fill("#email", email);
    await p.click("#waitlistForm button");
    await p.waitForTimeout(2500);
    out.form = { email, message: await p.locator("#formMsg").innerText() };
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click(".hero .btn")]);
    const path = await dl.path();
    out.download = { name: dl.suggestedFilename(), failure: await dl.failure(), path };
  }
  await ctx.close();
}
await b.close();
fs.writeFileSync(EV + "/checks.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));

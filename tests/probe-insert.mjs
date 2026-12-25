import { chromium } from "playwright-core";
import fs from "node:fs";
const b = await chromium.launch({ executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: true });
for (const site of ["claude", "gemini"]) {
const p = await b.newPage();
await p.setContent(fs.readFileSync("/workspace/relay/tests/mocks/" + site + ".html", "utf8"));
const out = await p.evaluate(() => {
  const ed = document.querySelector('[contenteditable="true"]');
  const log = [];
  for (const t of ["beforeinput", "input", "paste"]) ed.addEventListener(t, (e) => log.push(t + ":" + (e.inputType || "")));
  ed.focus();
  const sel = getSelection(); const rg = document.createRange(); rg.selectNodeContents(ed); sel.removeAllRanges(); sel.addRange(rg);
  const dt = new DataTransfer(); dt.setData("text/plain", "hello\nworld");
  const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
  const notCancelled = ed.dispatchEvent(ev);
  const afterPaste = ed.innerText;
  let bi = null;
  if (!ed.innerText.includes("zzz")) {
    const ev2 = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "zzz" });
    bi = ed.dispatchEvent(ev2);
  }
  return { notCancelled, afterPaste, bi, log, html: ed.innerHTML, pm: window.__pmHandled, quill: window.__quillModel };
});
console.log(site, JSON.stringify(out));
await p.close();
}
await b.close();

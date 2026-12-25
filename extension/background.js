// Relay service worker: opens the target AI in a new tab.
const TARGET_URLS = {
  claude: "https://claude.ai/new",
  chatgpt: "https://chatgpt.com/",
  grok: "https://grok.com/",
  gemini: "https://gemini.google.com/app"
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "RELAY_OPEN_TARGET") {
    const url = TARGET_URLS[msg.target];
    if (!url) { sendResponse({ ok: false, error: "unknown-target" }); return; }
    chrome.tabs.create({ url }).then(
      (tab) => sendResponse({ ok: true, tabId: tab.id }),
      (err) => sendResponse({ ok: false, error: String(err) })
    );
    return true;
  }
});

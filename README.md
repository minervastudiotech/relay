# Relay

Relay is a Chrome extension (Manifest V3) for AI builders who hit usage limits. When Claude, ChatGPT, Grok or Gemini stops mid-project, Relay builds a handoff brief from your saved project memory and the recent conversation, opens another AI in a new tab, and puts the brief in its input box. The brief is always copied to your clipboard as a fallback.

Landing page: https://relay-handoff.pages.dev

## What v1 does

- **Hand off.** A popup, plus a small floating **Relay** button at the bottom left of claude.ai, chatgpt.com, grok.com and gemini.google.com. It reads the conversation from the page, builds the brief, copies it, opens the target AI, and inserts the brief into that site's input. It never sends the message.
- **Project memory.** One project profile (name, what I'm building, stack, decisions, preferences) stored in `chrome.storage.local`. Insert it into the current chat in one click.
- **Honest Mode.** Adds: "Honest Mode: push back where you disagree, point out flaws, risks and weak assumptions, and don't just agree with me."
- **Free tier.** Hard-capped at 1 project, with an "Unlimited ($5/mo) coming soon — join the waitlist" link to the landing page. No payments.
- **Settings.** Number of recent messages (default 10) and max brief length (default 12,000 characters).

Brief format:

```
# Handoff from Claude (via Relay)

## Project memory
Project: ...
What I'm building: ...
Stack: ...
Decisions so far: ...
Preferences: ...

## Recent conversation (last N of M messages)
### User
...
### Assistant
...

## Continue
Continue exactly where this left off; here's what's done and what's next

Honest Mode: ...   (only when Honest Mode is on)
```

The extension makes no network requests of its own and has no server or LLM calls. It only runs on the four supported sites.

## Load it unpacked

1. Download `relay-extension-v1.zip` from https://relay-handoff.pages.dev and unzip it (or use the `extension/` folder from this repo).
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the unzipped folder, the one that contains `manifest.json`.
5. Pin Relay from the puzzle icon. Open a chat on one of the four sites and use the popup or the floating Relay button.

Chrome does not install extensions by dragging a zip onto the page in current versions; unzip first, then use Load unpacked.

## Layout

```
extension/            MV3 extension source (no build step)
  manifest.json
  background.js       opens the target AI tab
  content/core.js     site adapters, extraction, brief builder, input insertion
  content/content.js  floating button, pending-handoff insertion, messages
  popup/              popup UI, project memory, settings
landing/
  public/             static landing page + relay-extension-v1.zip
  functions/api/waitlist.js   Pages Function: validation, honeypot, per-IP rate limit (5/hour), D1 storage
  schema.sql
  wrangler.toml       D1 binding (database id is not a secret)
tests/                Playwright tests and mock pages
```

## Tests

Tests run in Chrome for Testing (branded Google Chrome ignores `--load-extension`).

```
npm install
node tests/extension.test.mjs      # load, popup, project CRUD + 1-project cap, brief, Honest Mode, mock inputs
node tests/e2e-handoff.test.mjs    # content scripts on the real hostnames, served from local HTTPS mocks
node tests/real-sites-logged-out.mjs
node tests/landing.test.mjs        # live landing page
```

## Landing page deploy

```
cd landing
npx wrangler pages deploy public --project-name relay-handoff --branch main
```

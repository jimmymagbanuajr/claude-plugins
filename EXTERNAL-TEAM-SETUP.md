# Detective-Testing QA Kit — Setup Guide

A Claude Code plugin with a browser-based QA toolkit:
- the **detective-testing** method (test what you deployed, the right way),
- a **fresh-eyes** reviewer (a clean set of eyes that drives the real app),
- an **evidence gate** (blocks a "it's fixed" claim unless a check actually ran),
- an automated **page-lint** checker (console errors, broken layout, dark mode, cut-off text, missing translations, across phone/tablet/desktop).

Do each step once. Step 1 gets you the method, the reviewer, and the gate. Steps 2–3 add the browser tools and the automated checker.

---

## 1. Install the plugin (inside Claude Code)

No account, no login, no access token. The plugin lives in a public repository, so you just add it and install it:

```
/plugin marketplace add https://github.com/jimmymagbanuajr/claude-plugins.git
/plugin install detective-testing@dsol-team-plugins
```

That's it. Check `/plugin` to see it listed. The method, the reviewer, and the evidence gate work now.

---

## 2. Connect Playwright (so the reviewer can drive a real browser)

The fresh-eyes reviewer and the browser tests use a tool called the **Playwright MCP server**. Add it once, in a terminal:

```
claude mcp add --scope user playwright -- npx @playwright/mcp@latest
```

Then restart Claude Code (or run `/mcp` to reconnect). Check `/mcp` shows **playwright → connected**.

The first run may need a browser. If so, run:

```
npx playwright install chromium
```

---

## 3. Set up the automated page checker — page-lint (optional, recommended)

page-lint needs its own libraries, a browser, and your own test login.

**a. Install its libraries + browser.** Open the plugin's `scripts` folder (Claude shows the plugin's path under `/plugin`; it's usually `~/.claude/plugins/<marketplace>/detective-testing/scripts`). In a terminal:

```
cd <that scripts folder>
npm install
npx playwright install chromium
```

**b. Add your own test login.** Create a file at `~/.claude/qa/.env` (copy the template at `scripts/.env.example`) and put in a TEST account, never a real admin:

```
QA_EMAIL=your-test-login@example.com
QA_PASSWORD=your-test-password
```

Never put this file in any repo.

**c. Point it at your apps.** Edit `scripts/profiles.json` with your own app's web address, its login page, and the login field names. There's a filled-in example inside to copy.

---

## 4. How to use it

- `/detective-testing:detective-testing <what you just deployed>` — runs the full QA method on a change.
- `/detective-testing:qa-fresh-eyes <what changed>` — the independent reviewer on its own.
- The **evidence gate** runs on its own and stops a "done / verified" claim unless a real check happened first.

---

## Updating later

When the kit is updated, pull the new version with:

```
/plugin marketplace update dsol-team-plugins
/reload-plugins
```

---

## Good to know

- The repository is public, so anyone can read the plugin code. It contains no passwords, client names, or server addresses — only the tool code and placeholder examples. Your real test login stays in `~/.claude/qa/.env`, which is never part of the repo.
- The kit works on your **dev / test** sites. It never does anything destructive on shared or live systems, and it never stores your passwords in the repo.
- It's thorough on how things work and how they look in the browser. It is not a security scanner or a performance/load test, and it doesn't decide whether a feature is the right thing to build — that's still a person's call.

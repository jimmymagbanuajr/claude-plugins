# D-SOL team Claude Code plugins

A private marketplace of internal Claude Code plugins for the D-SOL team.

## detective-testing

A browser-driven QA kit for checking a change after you deploy it. It bundles four things:

- **the detective-testing method** — a skill that maps the change, writes expected-result ("oracle") test scenarios, drives the app in the browser, and gates findings by severity;
- **page-lint** — an automated page sweep (console errors, failed requests, overflow, clipped or invisible text, light-blocks-in-dark-mode, empty tooltips, raw translation keys) at 3 widths in light and dark;
- **qa-fresh-eyes** — a clean-context reviewer agent that re-opens the changed screens and reports obvious visual/functional bugs;
- **the evidence gate** — a hook that stops a "done / fixed / verified" claim after a UI edit unless a check actually ran.

---

## Install (two steps, once)

### 1. Let git remember your Bitbucket login

Claude Code clones the plugin quietly and never asks for a password, so git needs your Bitbucket credentials cached first. In a normal terminal, run this once and sign in when asked (use a Bitbucket **app password**, not your account password):

```
git ls-remote https://bitbucket.org/dsolcodereview/claude-plugins.git
```

You must be a member of the `dsol codereview` Bitbucket workspace. Ask to be added if that command says access denied.

### 2. Install it inside Claude Code

```
/plugin marketplace add https://bitbucket.org/dsolcodereview/claude-plugins.git
/plugin install detective-testing@dsol-team-plugins
```

The method skill, the fresh-eyes reviewer, and the evidence gate work right away after this.

---

## One-time setup for the automated checker (page-lint)

`page-lint` drives a real browser, so it needs its libraries and a browser installed once. Find the installed plugin folder (Claude Code prints the path after install; it's under `~/.claude/plugins/.../detective-testing/scripts`), then:

```
cd <that scripts folder>
npm install
npx playwright install chromium
```

### Your test login (never shared)

page-lint logs into the apps with a **test** account. Put your own test login in a file at `~/.claude/qa/.env` (this lives outside every repo and is never committed):

```
# ~/.claude/qa/.env
QA_EMAIL=your-test-admin@example.com
QA_PASSWORD=your-test-password
```

A template is in `scripts/.env.example`. Never commit real passwords.

---

## Using it

- `/detective-testing:detective-testing <what you deployed>` — run the full method.
- `/detective-testing:qa-fresh-eyes <what changed>` — dispatch the fresh-eyes reviewer.
- `node "<scripts folder>/page-lint.mjs" --base <app-url> --login <paths>` — run the sweep directly.

## Updating

When the plugin is improved in this repo:

```
/plugin marketplace update dsol-team-plugins
/reload-plugins
```

## Notes

- The `profiles.json` holds per-app settings (login URL, form fields, dark-mode class) keyed by hostname. Its `repo` paths are the author's local folders and are optional — pass `--base <url>` or edit them to your own.
- If you already had a personal copy of this skill/hook under `~/.claude/`, remove it after installing so it doesn't run twice.

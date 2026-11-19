---
description: Dispatch the qa-fresh-eyes subagent (clean context, Playwright, sibling oracle) to hunt obvious visual/functional bugs in a just-changed UI before the user sees it
argument-hint: [what changed and which screens, e.g. "training resources cards, /training/resources"]
---
Get a fresh pair of eyes on: $ARGUMENTS

1. Gather the handoff, do not make the reviewer dig for it:
   - the change: `git diff --stat` (and `git status --short` for uncommitted work),
     plus a two-line summary of the intent
   - the screens and flows it touches, as URL paths, with the roles needed to reach them
   - the base URL (`APP_URL` from `.env` unless the arguments say otherwise)
   - the latest `page-lint` report path if one was produced this session; if not, run
     `node "${CLAUDE_PLUGIN_ROOT}/scripts/page-lint.mjs" --base <url> --login <paths>` first
     and pass its report path
   - the repo's `docs/testing/defect-ledger.md` path

2. Dispatch the Agent tool with `subagent_type: "qa-fresh-eyes"` and that handoff in the
   prompt. Ask for the FRESH-EYES REPORT format. Do not review the screens yourself in
   parallel; the point is a context that has not seen the implementation.

3. When the report comes back, relay every finding verbatim (severity, oracle, observed,
   repro, screenshot name). Do not filter or soften. Add your own disposition per finding:
   fix (with file + change), ops hand-off, or product decision.

4. Persist: append confirmed findings to `docs/testing/defect-ledger.md` as `open` rows
   with a standing-check name.

5. End with exactly: `You want to apply my suggested changes?`
   On yes, fix on a dedicated branch, re-run page-lint on the same screens, mark the rows
   `fixed`. On "to all instances", apply the fix to every sibling occurrence of the
   pattern (and the paired repo if the standing port rule applies) without asking again.

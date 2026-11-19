---
name: detective-testing
description: Use when validating a just-deployed change or feature end-to-end through the browser — "test what we deployed", scenario/QA testing, regression sweeps, or hunting UI inconsistencies, bugs, and broken flows with Playwright. Fabricates its own throwaway data, gates findings by severity, and persists every defect as a standing regression check.
---

# Detective E2E Testing

A specialized, browser-driven QA methodology. Forked from the vault's agent-driven
[[Pentest Playbook (Strix-modeled)]] structure, but functional instead of offensive:
map the change → generate oracle-first scenarios → fabricate throwaway data → execute
with a detective's eye → gate findings by severity → sweep the blast radius → capture
every defect so it can never silently return.

**Core principle:** a finding you can't state an *oracle* for is not a finding — it's an
opinion. Every scenario declares its expected result BEFORE execution. The gap between
expected and observed is the only thing that counts as a bug.

Invoked as `/detective-test <what we deployed>`. Reusable across any repo.

## The Iron Rule

```
NO SCENARIO WITHOUT AN ORACLE. NO "PASS" WITHOUT COMPARING OBSERVED TO EXPECTED.
```

"It rendered / it didn't error" is not a pass. A pass is: observed result matched the
oracle, and the screens touched were consistent with their siblings. If you cannot
state what SHOULD happen, stop and derive it (from the spec, the FSM, or prior
behavior users rely on) before you touch the browser.

## When to use / not

- **Use** after any deploy or change you want proven through the real UI: "test the X we
  just shipped", scenario testing, pre-sign-off QA, regression after a fix, UI-consistency
  hunts.
- **Skip** for pure unit/logic verification (use test-driven-development + fix-until-green)
  or when there is no running UI to drive.

## The loop

| Stage | Do | Grounded in |
|---|---|---|
| 0 · Impact model | From the diff/deploy, name the **subject-under-test** AND its **blast radius** (modules/flows the change can reach). Rank what to test first. Load this repo's defect-ledger. | Regression impact analysis |
| 1 · Surface map | Enumerate the routes / views / components / states in scope. Note auth modes and who can reach each. | Recon |
| 2 · Scenario gen (oracle-first) | Per surface, write scenarios from the **FSM transition matrix** (\|States\|×\|Events\|, incl. illegal transitions) + **equivalence/boundary** partitioning. Each scenario states its **oracle** first. Re-assert every closed defect from the ledger as a scenario. | [[Finite State Machine]], [[Principle of Least Astonishment]] |
| 3 · Fabricate data | Build throwaway fixtures from full app knowledge (test-data builders). **Namespace them, idempotent teardown, dev-first, never destructive on shared/live.** | [[Builder]], [[Idempotency]] |
| 4 · Execute + observe | Drive Playwright. Detective pass: compare observed vs oracle, PLUS a UI-consistency sweep (casing / spacing / alignment / "off vs siblings") on every screen touched. **After any state-changing action (complete / publish / delete / submit), re-open the DERIVED surfaces — home hero, dashboards, counters, lists, "next up" prompts — and assert they advanced. Never stop at the immediate result page.** | [[Design & Behavior MOC]] |
| 4a · Mechanical sweep (MANDATORY) | Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/page-lint.mjs" --base <APP_URL> --login <every path touched>` (3 widths × light/dark: console + uncaught errors, failed requests, overflow, clipped text, invisible text, light-in-dark, broken images, empty tooltips, no accessible name, raw i18n keys). Every error is a finding; open the screenshots and confirm on screen. Never spend your own attention on what this catches. | [[Code Review]] (automate the automatable), [[Internal Controls]] (100% coverage, not a sample) |
| 4b · Fresh eyes (MANDATORY before stage 7) | Dispatch the `qa-fresh-eyes` subagent (Agent tool, `subagent_type: "qa-fresh-eyes"`) with the diff, the screens, the base URL and the lint report path. It has no memory of the implementation, so it sees what you cannot. Relay its findings verbatim. | [[Test Oracles & Defect Taxonomy]] (confirmation bias), [[Testing with Claude Code]] (separate the judge from the implementer) |
| 5 · Severity gate | See gate below. | [[Kaizen]], [[Internal Controls]] |
| 6 · Regression sweep | After SUT scenarios pass, re-test the stage-0 blast radius. Tie-out checks: did we silently change behavior users rely on? Any summary-vs-detail mismatch is a defect, never reconciled away. | [[Internal Controls]], [[Financial Statements]] |
| 7 · Report + capture | Ranked report. Persist every confirmed defect into the defect-ledger as a standing check. **The run is not finished until rows are written** (page-lint emits paste-ready rows; a clean run still gets a dated "no defects" line so the next run knows it happened). End with: `You want to apply my suggested changes?` | DRY over findings |

## Severity gate (stage 5)

Classify every finding, then interrupt by severity:

| Severity | Meaning | Gate behavior |
|---|---|---|
| **Blocker** | Flow broken, data loss, crash, security/auth regression | **Stop immediately.** Present it (oracle-violated + repro + screenshot), ask skip or address, wait. |
| **Major** | Wrong result — feature does not do what the oracle says | **Stop immediately**, same as blocker. |
| **Minor** | Works but degraded — off-by-one, edge mishandled, poor state | Collect; present in the end-of-scenario batch. |
| **Cosmetic** | Copy / casing / spacing / alignment / consistency | Collect; present in the end-of-scenario batch. |

Every finding, batched or not, carries: **oracle it violated · exact repro · screenshot ·
proposed severity**. On "address", resolve it via stage 5.5, re-run the scenario, then
continue. On "skip", record it in the ledger as `skipped` with the reason so it resurfaces
next run.

## Stage 5.5 — Disposition & reproduce-to-prove (on "address")

Finding the defect is half the job; the pass is only as good as what you do with it. A
capable agent already root-causes well (route non-trivial cases through
systematic-debugging) — the three moves below are the ones that don't happen by default,
and they're what separates "guessed a fix" from "resolved it."

**1. Reproduce-to-prove — before you change anything, and again after.** A fix on an
unproven hypothesis is a guess wearing a diff. Build the *smallest* thing that yields
decisive evidence, then re-run it post-fix to verify.
- **Can't reach the failing environment** (prod, a client's box, an iframe host)? Don't
  wait on it — **build a local harness or a one-layer probe** that isolates the suspect
  component. Prove the code is correct (or not) independently, so you know before you
  touch anything whether you're chasing a code bug or an environment problem.
- A probe is often a 5-line script, not a full rig: call the one function / one query the
  symptom points at and read what it actually returns. (This session: `organization.update
  ({data:{brandFont}})` in a `node -e` on the box printed `Unknown argument 'brandFont'` —
  which disproved "missing migration" and pinned "stale generated client" in one shot.)
- Hold hypotheses loosely. When evidence contradicts your first guess, **say so and pivot**
  — don't defend it. The disproof (`migrate status` = up to date) is itself evidence.

**2. Disposition fork — route the confirmed cause, don't reflexively edit code.** Once you
*know* the root cause, it belongs to exactly one of these:

| Cause is… | Do | Not |
|---|---|---|
| **A code defect you own** | Fix at the root (not the symptom), re-run the scenario, commit. | Patch the symptom / the test. |
| **Environment / ops** (deploy skew, unapplied migration, stale client, config, DNS, a stopped service) | Hand the human the **exact commands + a one-line verification**, and add the missing step to the deploy runbook / ledger standing-check. The code may be *correct* — prove it (move 1) before blaming it. | Rewrite correct code to paper over an env gap. |
| **A product / design decision** (should this even be here? which behavior is "right"?) | **Flag it with a recommendation and let the human decide.** | Decide it unilaterally by changing behavior. |

**3. Correct-the-record.** When a hypothesis flips after you've already written it down
(a ledger row, a memory, a message to the human), **go back and fix what you wrote.** A
confidently-wrong root cause in the ledger is worse than a blank — the next run trusts it.
Re-assert the *corrected* cause as the standing check.

### Reproduce-to-prove recipe — cross-boundary / embedded UI

For an iframe-embedded app (host↔iframe SSO, postMessage, content-sized height) you can
reproduce the *inside* without the host: `vite build` + `vite preview`, then Playwright:
- `page.route('**/api/**', …)` to stub endpoints. **Register the catch-all FIRST and the
  specific stubs AFTER** — Playwright matches routes in *reverse* registration order — and
  give each endpoint its **real response shape** (`/courses`→`{courses}`, not `{data:[]}`),
  or the view throws its own `.length`/property error that masquerades as an app bug.
- `page.addInitScript(…)` to play the host: reply to the app's `ready` message with the
  auth token it expects, so the real SSO/mount path runs.
- Collect `console`/`pageerror` into an array; assert the routed content is non-empty
  **and** the error array is empty. Re-run after the fix as the GREEN check.

## Throwaway data rules (stage 3)

- **Namespace everything** with an obvious throwaway tag (e.g. `qa-<date>-*`, a `detective:`
  sourceRef prefix) so it is trivially findable and never mistaken for real data.
- **Idempotent**: re-running the fabrication must not duplicate; teardown must be safe to
  run twice and must remove exactly what you made (match on the namespace tag).
- **Dev-first, non-destructive on shared/live.** Live/shared backends (HH prod, the shared
  Strapi used by mobile) are off-limits for destructive fixtures — prefer the dev env, and
  coordinate per [[feedback_team_coordination]]. Mirror the pentest "non-destructive on
  shared/live" gate.
- **Auth boundary holds.** Fabricate learners/consumers, never touch the auth/users module
  or print/commit credentials. A real login handed to you is used in-session only.

## Defect knowledge base

Two homes, cross-linked, so a bug found once becomes a permanent check:

- **Per-repo:** `docs/testing/defect-ledger.md`. One row per confirmed defect:
  `id · date · module · severity · oracle-violated · repro · fix-commit · standing-check`.
  Stage 0 loads it; stage 2 turns every non-open row into a regression scenario. This is
  DRY applied to findings — nothing we caught can silently come back.
- **Vault:** reusable patterns and taxonomy live in `Knowledge/Testing/` (hub + domain
  notes), parallel to the Security pentest family — so the method is consultable via
  `/consult-knowledge`, not just runnable. Back-port genuinely reusable lessons there.

## Calibration

Default to a **focused** pass: core happy paths + boundaries + the change's direct blast
radius. Scale to **exhaustive** only on "thorough" / "audit": full FSM matrix, a
`/loop-until-dry` finder pool for scenario discovery, regression across all affected
modules, adversarial verify per finding. Live client → dev-first; the visual "does it look
right" sign-off is always the user's, not yours ([[feedback_verify_ui_not_just_functionality]]).

## Running it (Playwright MCP)

- The `qa-evidence-gate` Stop hook (user level) will refuse a "done" claim after UI edits
  unless a page-lint run or a qa-fresh-eyes dispatch happened after the last edit. Do 4a
  and 4b; do not write around the gate. If the change cannot be rendered, say "not
  visually verified" and why, and hand the visual check to the user.
- Ad-hoc entry points: `/qa-lint <paths>` and `/fresh-eyes <what changed>`.

- Route throwaway screenshots to `%TEMP%\claude-shots\` and delete after analysis; never
  leave them in a repo tree, never delete a git-tracked image.
- Prefer `browser_snapshot` (accessibility tree) for assertions; screenshots for the human
  visual gate. Assert against the oracle, not against a prior screenshot.
- Clean up `.playwright-mcp` artifacts and stray screenshots when done
  ([[feedback_playwright_cleanup]]).
- For flows gated on real completion (video watch-time, server grading), fabricate the
  minimum that makes the gate pass legitimately — do not stub past the very thing under test.

## Related

[[Pentest Playbook (Strix-modeled)]] · [[Finite State Machine]] · [[Principle of Least Astonishment]] ·
[[Internal Controls]] · [[Idempotency]] · [[Builder]] · [[Design & Behavior MOC]] · engine-combo ·
systematic-debugging · fix-until-green · loop-until-dry

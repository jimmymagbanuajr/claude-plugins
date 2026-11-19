#!/usr/bin/env node
// Stop hook: qa-evidence-gate.
//
// If this session edited UI files and the final assistant message claims the work is
// done / fixed / verified / deployed, refuse to end the turn unless the transcript
// shows QA evidence AFTER the last UI edit:
//   - a page-lint run  (Bash/PowerShell command containing "page-lint"), or
//   - a qa-fresh-eyes subagent dispatch (Agent tool), or
//   - the /qa-lint or /fresh-eyes command (Skill tool).
// Escape hatch (so the gate forces honesty, never an infinite loop): the message may
// state plainly that the change is "not visually verified" and why.
//
// Mirrors ai-tells-check.mjs: reads the transcript JSONL, checks the LAST assistant
// message only, fails OPEN on any error so a hook bug can never brick a session.

import fs from 'node:fs'

const OK = () => process.exit(0)

const UI_EXT = /\.(vue|blade\.php|css|scss|sass|less|jsx|tsx|svelte|html?)$/i
const FE_JS = /\.(js|ts|mjs)$/i
const FE_JS_DIR = /(^|[\\/])(components|vue-components|views|screens|pages|ui-kit|ui|layouts?)[\\/]/i
const NOT_UI = /(^|[\\/])(\.claude|node_modules|vendor|docs|tests?|__tests__|tools|scripts|database|storage|dist|build)[\\/]/i

export function isUiFile(p) {
  if (!p || typeof p !== 'string') return false
  if (NOT_UI.test(p) || /\.(spec|test)\.[a-z]+$/i.test(p)) return false
  if (UI_EXT.test(p)) return true
  return FE_JS.test(p) && FE_JS_DIR.test(p)
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

export function isEvidence(name, input) {
  input = input || {}
  if ((name === 'Bash' || name === 'PowerShell') && /page-lint(\.mjs)?\b/.test(String(input.command || ''))) return true
  if (name === 'Agent') {
    if (input.subagent_type === 'qa-fresh-eyes') return true
    if (/qa-fresh-eyes|fresh[- ]eyes/i.test(String(input.description || '') + ' ' + String(input.prompt || '').slice(0, 400))) return true
  }
  if (name === 'Skill' && /^(qa-lint|fresh-eyes)$/.test(String(input.skill || ''))) return true
  return false
}

const CLAIM = /\b(done|completed?|finished|fixed|resolved|verified|tested|works|deployed|shipped|implemented|merged|green|pass(?:es|ed|ing)|ready for (?:your )?review)\b/i
const ESCAPE = /not (?:yet )?visually verified|unverified visually|visual(?:ly)? (?:not|un)verified|could(?: not|n't) (?:visually )?verify|no visual verification|visual verification (?:is )?pending|needs (?:your|a|the user'?s?) visual (?:check|sign-?off)/i

export function scan(raw) {
  const lines = raw.split(/\r?\n/).filter(Boolean)
  let idx = 0, lastEditIdx = -1, lastEvidenceIdx = -1, lastText = ''
  const files = []
  for (const line of lines) {
    let ev
    try { ev = JSON.parse(line) } catch { continue }
    const msg = ev && ev.message
    const role = (msg && msg.role) || ev.role
    if (ev.type !== 'assistant' && role !== 'assistant') continue
    const content = msg && msg.content
    if (typeof content === 'string') { if (content.trim()) lastText = content; continue }
    if (!Array.isArray(content)) continue
    const t = content.filter(b => b && b.type === 'text' && b.text).map(b => b.text).join('\n')
    if (t.trim()) lastText = t
    for (const b of content) {
      if (!b || b.type !== 'tool_use') continue
      idx++
      const inp = b.input || {}
      if (EDIT_TOOLS.has(b.name)) {
        const fp = inp.file_path || inp.notebook_path || ''
        if (isUiFile(fp)) { lastEditIdx = idx; if (!files.includes(fp)) files.push(fp) }
      } else if (isEvidence(b.name, inp)) {
        lastEvidenceIdx = idx
      }
    }
  }
  return { lastEditIdx, lastEvidenceIdx, lastText, files }
}

export function decide(raw) {
  const { lastEditIdx, lastEvidenceIdx, lastText, files } = scan(raw)
  if (lastEditIdx < 0) return null
  if (lastEvidenceIdx > lastEditIdx) return null
  const prose = lastText.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ')
  if (ESCAPE.test(prose)) return null
  if (!CLAIM.test(prose)) return null
  const shown = files.slice(-5).map(f => f.replace(/\\/g, '/').split('/').slice(-3).join('/'))
  return 'You edited UI files this session (' + shown.join(', ') + (files.length > 5 ? `, +${files.length - 5} more` : '') +
    ') and your message claims the work is done, but no QA evidence exists after the last edit. ' +
    'The user has asked, more than once, that obvious visual bugs be caught by you and not by them. Before finishing: ' +
    '(1) run the deterministic sweep on every screen the change touches, e.g. ' +
    'node "' + (process.env.CLAUDE_PLUGIN_ROOT || '<plugin>') + '/scripts/page-lint.mjs" --base <APP_URL> --login /path/one /path/two ' +
    '(3 widths x light/dark: console errors, failed requests, overflow, invisible text, light-in-dark, empty tooltips, raw i18n keys); ' +
    '(2) dispatch the qa-fresh-eyes subagent (Agent tool, subagent_type "qa-fresh-eyes") with the diff, the screens, and the report path, and relay its findings; ' +
    'then finish. If the change genuinely cannot be rendered right now, say so with the words "not visually verified" and the reason, and hand the visual check to the user.'
}

function run(input) {
  try {
    const payload = JSON.parse(input || '{}')
    if (payload.stop_hook_active) OK()
    const tp = payload.transcript_path
    if (!tp || !fs.existsSync(tp)) OK()
    const reason = decide(fs.readFileSync(tp, 'utf8'))
    if (!reason) OK()
    process.stdout.write(JSON.stringify({ decision: 'block', reason }))
    process.exit(0)
  } catch {
    OK()
  }
}

if (process.argv[1] && /qa-evidence-gate\.mjs$/.test(process.argv[1]) && !process.env.QA_GATE_NO_MAIN) {
  let input = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', c => { input += c })
  process.stdin.on('end', () => run(input))
  process.stdin.on('error', () => OK())
}

#!/usr/bin/env node
// page-lint: deterministic "obvious bug" scan of rendered pages.
//
// Renders each path at several widths and in both themes, then reports the class
// of defects that a functional test never asserts and a glance at a screenshot
// misses: console/page errors, failed requests, horizontal overflow, clipped text,
// invisible / low-contrast text, light blocks left behind in dark mode, broken
// images, empty tooltips, controls with no accessible name, raw i18n keys leaking
// into copy, duplicate ids, and odd-one-out spacing among sibling rows.
//
// Usage:
//   node page-lint.mjs --base https://host [paths...] [options]
//
// Options:
//   --base <url>          App origin (or file:///dir/ for fixtures). Required.
//   --auth <file>         Playwright storageState json. Default: auth/<host>.json if present.
//   --login               Log in with QA_EMAIL / QA_PASSWORD (env or ~/.claude/qa/.env),
//                         then save the session to auth/<host>.json for next time.
//   --login-url <path>    Default /login
//   --login-selectors <email,password,submit>   Default "#email,#password,#btn-login" (EA/HH)
//   --widths <csv>        Default 375,768,1440
//   --themes <csv>        Default light,dark   (dark = the `dark` class on <html>)
//   --dark-class <name>   Default dark
//   --out <dir>           Report + screenshots dir. Default %TEMP%\claude-shots\qa-lint\<stamp>
//   --no-shots            Skip screenshots
//   --downgrade <checks>  Comma list of checks to report as warnings instead of errors
//   --timeout <ms>        Per-navigation timeout. Default 25000
//   --headed              Show the browser
//   --json                Also print the JSON summary to stdout
//
// Exit codes: 0 clean · 1 findings at error severity · 2 fatal (auth, launch, bad args)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const HERE = path.dirname(fileURLToPath(import.meta.url))

// ---------- args ----------
function parseArgs(argv) {
  const a = { paths: [], widths: [375, 768, 1440], themes: ['light', 'dark'], darkClass: 'dark',
    loginUrl: '/login', loginSelectors: ['#email', '#password', '#btn-login'], timeout: 25000,
    shots: true, downgrade: new Set(), headed: false, json: false }
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]
    const next = () => argv[++i]
    switch (t) {
      case '--base': a.base = next(); break
      case '--auth': a.auth = next(); break
      case '--login': a.login = true; break
      case '--login-url': a.loginUrl = next(); break
      case '--login-selectors': a.loginSelectors = next().split(',').map(s => s.trim()); break
      case '--widths': a.widths = next().split(',').map(n => parseInt(n, 10)).filter(Boolean); break
      case '--themes': a.themes = next().split(',').map(s => s.trim()).filter(Boolean); break
      case '--dark-class': a.darkClass = next(); break
      case '--dark-attr': a.darkAttr = next(); break // e.g. data-theme=dark (apps that do not use a class)
      case '--out': a.out = next(); break
      case '--no-shots': a.shots = false; break
      case '--downgrade': next().split(',').forEach(c => a.downgrade.add(c.trim())); break
      case '--timeout': a.timeout = parseInt(next(), 10) || 25000; break
      case '--headed': a.headed = true; break
      case '--json': a.json = true; break
      case '--paths': next().split(',').forEach(p => a.paths.push(p.trim())); break
      case '-h': case '--help': printHelp(); process.exit(0)
      default:
        if (t.startsWith('--')) fatal(`Unknown option ${t}`)
        a.paths.push(t)
    }
  }
  if (!a.base) a.base = baseFromProfiles()
  if (!a.base) fatal('--base is required (e.g. --base https://your-app.example.com), or run from a repo listed in profiles.json')
  applyProfile(a, argv)
  if (!a.paths.length) a.paths.push('/')
  a.paths = a.paths.map(unmangleMsysPath)
  return a
}

// ---------- per-app profiles (profiles.json next to this file) ----------
// { "<host>": { "repo": "C:/path/to/checkout", "loginUrl": "/login",
//                "loginSelectors": ["#email", "#password", "#btn-login"], "darkClass": "dark" } }
// A profile fills in whatever the command line did not set, so `/qa-lint` works the same
// in every repo without remembering per-app flags.
function loadProfiles() {
  try { return JSON.parse(fs.readFileSync(path.join(HERE, 'profiles.json'), 'utf8')) } catch { return {} }
}
function baseFromProfiles() {
  const cwd = process.cwd().replace(/\\/g, '/').toLowerCase()
  for (const [host, p] of Object.entries(loadProfiles())) {
    const repos = [].concat(p.repo || []).map(r => String(r).replace(/\\/g, '/').toLowerCase().replace(/\/$/, ''))
    if (repos.some(r => cwd === r || cwd.startsWith(r + '/'))) return (p.base || `https://${host}`)
  }
  return undefined
}
function applyProfile(a, argv) {
  let host
  try { host = new URL(a.base).hostname } catch { return }
  const p = loadProfiles()[host]
  if (!p) return
  const given = new Set(argv.filter(t => t.startsWith('--')))
  if (!given.has('--login-url') && p.loginUrl) a.loginUrl = p.loginUrl
  if (!given.has('--login-selectors') && Array.isArray(p.loginSelectors)) a.loginSelectors = p.loginSelectors
  if (!given.has('--dark-class') && p.darkClass) a.darkClass = p.darkClass
  if (!given.has('--dark-attr') && p.darkAttr) a.darkAttr = p.darkAttr
  if (!given.has('--widths') && Array.isArray(p.widths)) a.widths = p.widths
  if (!given.has('--downgrade') && Array.isArray(p.downgrade)) p.downgrade.forEach(c => a.downgrade.add(c))
  a.profile = host
}
// Git Bash (MSYS) rewrites a bare "/login" argument into "C:/Program Files/Git/login".
// Undo that so the same command works from Bash and PowerShell alike.
function unmangleMsysPath(p) {
  if (!/^[A-Za-z]:[\\/]/.test(p)) return p
  const norm = p.replace(/\\/g, '/')
  const roots = [process.env.EXEPATH, process.env.MSYSTEM_PREFIX && path.dirname(process.env.MSYSTEM_PREFIX)].filter(Boolean).map(r => r.replace(/\\/g, '/').replace(/\/$/, ''))
  for (const r of roots) if (norm.toLowerCase().startsWith(r.toLowerCase() + '/')) return norm.slice(r.length)
  const m = norm.match(/^[A-Za-z]:\/Program Files(?: \(x86\))?\/Git(\/.*)$/i)
  return m ? m[1] : p
}
function printHelp() { process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 30).map(l => l.replace(/^\/\/ ?/, '')).join('\n') + '\n') }
function fatal(msg) { process.stderr.write(`page-lint: ${msg}\n`); process.exit(2) }

// ---------- env: QA_EMAIL / QA_PASSWORD ----------
// Priority: already-set process.env wins, then the per-user ~/.claude/qa/.env
// (survives plugin updates, never committed), then a .env next to this script.
function loadDotEnv() {
  const candidates = [
    path.join(os.homedir(), '.claude', 'qa', '.env'),
    path.join(HERE, '.env'),
  ]
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
}

// ---------- browser-side checks (serialized into page.evaluate) ----------
// Returns an array of { check, detail, selector, text }.
function browserChecks({ theme, darkClass }) {
  const out = []
  if (!document.body) return out
  const push = (check, detail, el) => out.push({ check, detail, selector: el ? cssPath(el) : '', text: el ? snippet(el) : '' })
  const vw = document.documentElement.clientWidth
  const docEl = document.documentElement

  function cssPath(el) {
    const parts = []
    let cur = el, depth = 0
    while (cur && cur.nodeType === 1 && depth < 4) {
      let s = cur.tagName.toLowerCase()
      if (cur.id) { s += '#' + cur.id; parts.unshift(s); break }
      const cls = Array.from(cur.classList).filter(c => !/^(intro-[xy]|dark:|hover:|focus:|group)/.test(c)).slice(0, 2)
      if (cls.length) s += '.' + cls.join('.')
      parts.unshift(s); cur = cur.parentElement; depth++
    }
    return parts.join(' > ')
  }
  function snippet(el) {
    const t = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title'))) || el.textContent || ''
    return t.replace(/\s+/g, ' ').trim().slice(0, 60)
  }
  function visible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return false
    let cur = el
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur)
      if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.05) return false
      if (cur.getAttribute('aria-hidden') === 'true' && cur !== el) return false
      cur = cur.parentElement
    }
    return true
  }
  function parseColor(str) {
    const m = String(str).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/)
    if (!m) return null
    const a = m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]))
    return [+m[1], +m[2], +m[3], a]
  }
  function lum([r, g, b]) {
    const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  function contrast(c1, c2) { const l1 = lum(c1), l2 = lum(c2); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) }
  function blend(fg, bg) { const a = fg[3]; return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1] }
  // Effective background: walk up composing semi-transparent layers; null if an image/gradient is in the way.
  function effectiveBg(el) {
    const layers = []
    let cur = el
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur)
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null
      const c = parseColor(cs.backgroundColor)
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 0.99) break }
      cur = cur.parentElement
    }
    let base = theme === 'dark' ? [15, 23, 42, 1] : [255, 255, 255, 1]
    const last = layers[layers.length - 1]
    if (last && last[3] >= 0.99) { base = last; layers.pop() }
    for (let i = layers.length - 1; i >= 0; i--) base = blend(layers[i], base)
    return base
  }
  function clippedByAncestor(el) {
    let cur = el.parentElement
    while (cur && cur !== document.body) {
      const ox = getComputedStyle(cur).overflowX
      if (ox === 'hidden' || ox === 'auto' || ox === 'scroll' || ox === 'clip') return true
      cur = cur.parentElement
    }
    return false
  }
  function isDisabled(el) {
    let cur = el
    while (cur && cur.nodeType === 1) {
      if (cur.disabled || cur.getAttribute('aria-disabled') === 'true' || cur.classList.contains('disabled')) return true
      cur = cur.parentElement
    }
    return false
  }
  function accName(el) {
    const al = el.getAttribute('aria-label'); if (al && al.trim()) return al.trim()
    const lb = el.getAttribute('aria-labelledby')
    if (lb) { const t = lb.split(/\s+/).map(id => document.getElementById(id)).filter(Boolean).map(n => n.textContent).join(' ').trim(); if (t) return t }
    const title = el.getAttribute('title'); if (title && title.trim()) return title.trim()
    const txt = (el.textContent || '').trim(); if (txt) return txt
    const img = el.querySelector('img[alt]'); if (img && img.getAttribute('alt').trim()) return img.getAttribute('alt').trim()
    const st = el.querySelector('svg title'); if (st && st.textContent.trim()) return st.textContent.trim()
    if (el.tagName === 'INPUT' && el.value && el.value.trim()) return el.value.trim()
    return ''
  }

  const all = Array.from(document.body.querySelectorAll('*')).slice(0, 6000)

  // 1. horizontal overflow
  if (docEl.scrollWidth > docEl.clientWidth + 1) {
    push('h-overflow', `document scrollWidth ${docEl.scrollWidth}px > viewport ${docEl.clientWidth}px (page scrolls sideways)`, null)
    const offenders = all.filter(el => visible(el) && el.getBoundingClientRect().right > vw + 1 && !clippedByAncestor(el))
      .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right).slice(0, 5)
    for (const el of offenders) push('h-overflow', `element extends to ${Math.round(el.getBoundingClientRect().right)}px (viewport ${vw}px)`, el)
  }

  // 2. clipped text (nowrap + overflow hidden + no ellipsis, content wider than box)
  let clipped = 0
  for (const el of all) {
    if (clipped >= 10) break
    const cs = getComputedStyle(el)
    if (cs.overflowX !== 'hidden' && cs.overflow !== 'hidden') continue
    if (cs.whiteSpace !== 'nowrap' || cs.textOverflow === 'ellipsis') continue
    if (!el.textContent || !el.textContent.trim() || !visible(el)) continue
    if (el.scrollWidth > el.clientWidth + 2) { push('clipped-text', `text is ${el.scrollWidth}px wide inside a ${el.clientWidth}px box with overflow hidden and no ellipsis (cut off)`, el); clipped++ }
  }

  // 3. invisible / low-contrast text
  let contrastCount = 0
  for (const el of all) {
    if (contrastCount >= 25) break
    if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|PATH|INPUT|TEXTAREA|SELECT|OPTION|IFRAME)$/.test(el.tagName)) continue
    let hasText = false
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim().length >= 2) { hasText = true; break }
    if (!hasText || !visible(el) || isDisabled(el)) continue
    const cs = getComputedStyle(el)
    const fill = parseColor(cs.webkitTextFillColor)
    if (fill && fill[3] === 0) continue // gradient text
    if (parseFloat(cs.fontSize) < 1) continue
    const fg = parseColor(cs.color); if (!fg) continue
    const bg = effectiveBg(el); if (!bg) continue
    const fgB = fg[3] < 1 ? blend(fg, bg) : fg
    const ratio = contrast(fgB, bg)
    if (fg[3] < 0.1 || ratio < 1.5) { push('invisible-text', `text color ${cs.color} on background rgb(${bg.slice(0, 3).map(Math.round).join(',')}) has contrast ${ratio.toFixed(2)}:1 (invisible)`, el); contrastCount++ }
    else if (ratio < 3) { push('low-contrast', `contrast ${ratio.toFixed(2)}:1 (WCAG wants 4.5:1 for body text, 3:1 for large)`, el); contrastCount++ }
  }

  // 4. light block left behind in dark theme
  if (theme === 'dark') {
    const reported = new Set(); let n = 0
    for (const el of [document.body, ...all]) {
      if (n >= 10) break
      if (/^(IMG|VIDEO|CANVAS|SVG|PICTURE|IFRAME)$/.test(el.tagName)) continue
      let anc = el.parentElement, skip = false
      while (anc) { if (reported.has(anc)) { skip = true; break } anc = anc.parentElement }
      if (skip || !visible(el)) continue
      const c = parseColor(getComputedStyle(el).backgroundColor)
      if (!c || c[3] < 0.9 || lum(c) < 0.85) continue
      const r = el.getBoundingClientRect()
      if (r.width * r.height < 20000) continue
      reported.add(el); n++
      push('light-in-dark', `${Math.round(r.width)}x${Math.round(r.height)} block with background ${getComputedStyle(el).backgroundColor} while the dark theme is on (missing dark variant)`, el)
    }
  }

  // 5. broken images
  for (const img of Array.from(document.images).slice(0, 300)) {
    if (!visible(img)) continue
    if (img.complete && img.naturalWidth === 0 && (img.currentSrc || img.src)) push('broken-image', `image failed to load: ${(img.currentSrc || img.src).slice(0, 120)}`, img)
  }

  // 6. empty tooltip / empty aria-label
  for (const el of all) {
    for (const attr of ['title', 'data-tippy-content', 'data-tooltip', 'data-bs-title', 'data-original-title']) {
      if (el.hasAttribute(attr) && !el.getAttribute(attr).trim() && visible(el)) push('empty-tooltip', `${attr}="" on a visible element (renders an empty tooltip)`, el)
    }
    if (el.hasAttribute('aria-label') && !el.getAttribute('aria-label').trim() && visible(el)) push('empty-aria-label', 'aria-label="" (announces nothing)', el)
  }

  // 7. controls without an accessible name
  let noName = 0
  for (const el of Array.from(document.querySelectorAll('button, a[href], [role="button"], input[type="button"], input[type="submit"]'))) {
    if (noName >= 15) break
    if (!visible(el)) continue
    if (!accName(el)) { push('no-accessible-name', `${el.tagName.toLowerCase()} has no text, aria-label, title, or img alt`, el); noName++ }
  }

  // 8. raw i18n keys leaking into copy
  const keyRe = /^[a-z][a-z0-9]*(?:[._][a-z0-9]+){1,}$/
  let rawKeys = 0
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (tw.nextNode() && rawKeys < 15) {
    const n = tw.currentNode, t = n.textContent.trim()
    if (t.length < 4 || t.length > 60 || !keyRe.test(t)) continue
    const el = n.parentElement
    if (!el || /^(SCRIPT|STYLE|CODE|PRE|KBD|SAMP)$/.test(el.tagName) || !visible(el)) continue
    push('raw-i18n-key', `text reads "${t}" (looks like an untranslated key)`, el); rawKeys++
  }
  for (const el of all) {
    if (rawKeys >= 15) break
    for (const attr of ['placeholder', 'title', 'aria-label', 'alt']) {
      const v = el.getAttribute && el.getAttribute(attr)
      if (v && v.length >= 4 && v.length <= 60 && keyRe.test(v.trim()) && visible(el)) { push('raw-i18n-key', `${attr}="${v}" (looks like an untranslated key)`, el); rawKeys++ }
    }
  }

  // 9. duplicate ids
  const ids = new Map()
  for (const el of document.querySelectorAll('[id]')) { const id = el.id; if (id) ids.set(id, (ids.get(id) || 0) + 1) }
  let dup = 0
  for (const [id, c] of ids) { if (c > 1 && dup < 10) { push('duplicate-id', `id="${id}" appears ${c} times (breaks label/for, anchors, aria-labelledby)`, document.getElementById(id)); dup++ } }

  // 10. odd-one-out spacing among sibling rows
  let odd = 0
  for (const parent of all) {
    if (odd >= 10) break
    const kids = Array.from(parent.children).filter(k => visible(k))
    if (kids.length < 4) continue
    const rows = kids.slice(0, -1) // last row commonly has no bottom margin by design
    if (new Set(rows.map(k => k.tagName)).size !== 1) continue
    const margins = rows.map(k => Math.round(parseFloat(getComputedStyle(k).marginBottom) || 0))
    const counts = new Map(); margins.forEach(m => counts.set(m, (counts.get(m) || 0) + 1))
    if (counts.size !== 2) continue
    const [[m1, c1], [m2, c2]] = [...counts.entries()]
    const mode = c1 >= c2 ? m1 : m2, oddM = c1 >= c2 ? m2 : m1
    if (Math.min(c1, c2) !== 1 || Math.max(c1, c2) < 3 || Math.abs(m1 - m2) < 4) continue
    const el = rows[margins.indexOf(oddM)]
    push('spacing-odd-one-out', `margin-bottom ${oddM}px while its ${Math.max(c1, c2)} siblings use ${mode}px`, el); odd++
  }

  return out
}

// ---------- severities ----------
const ERROR_CHECKS = new Set(['console-error', 'page-error', 'http-error', 'request-failed', 'h-overflow', 'invisible-text', 'light-in-dark', 'broken-image', 'empty-tooltip', 'empty-aria-label', 'no-accessible-name', 'raw-i18n-key', 'auth', 'clipped-text'])
const LEDGER_SEVERITY = { 'console-error': 'major', 'page-error': 'major', 'http-error': 'major', 'request-failed': 'major', 'h-overflow': 'minor', 'invisible-text': 'minor', 'light-in-dark': 'minor', 'clipped-text': 'minor', 'broken-image': 'minor', 'empty-tooltip': 'cosmetic', 'empty-aria-label': 'cosmetic', 'no-accessible-name': 'minor', 'raw-i18n-key': 'cosmetic', 'low-contrast': 'cosmetic', 'duplicate-id': 'minor', 'spacing-odd-one-out': 'cosmetic', 'http-error-external': 'cosmetic', 'request-failed-external': 'cosmetic', auth: 'major' }

function severityOf(check, downgrade) { return ERROR_CHECKS.has(check) && !downgrade.has(check) ? 'error' : 'warn' }

// ---------- main ----------
async function main() {
  loadDotEnv()
  const args = parseArgs(process.argv.slice(2))
  let playwright
  try { playwright = require('playwright') } catch { fatal('playwright is not installed here. Run: cd ~/.claude/qa && npm install') }

  const base = new URL(args.base)
  const isFile = base.protocol === 'file:'
  const host = base.hostname || 'file'
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const outDir = args.out || path.join(process.env.TEMP || os.tmpdir(), 'claude-shots', 'qa-lint', `${host}-${stamp}`)
  fs.mkdirSync(outDir, { recursive: true })

  // auth
  const authDir = path.join(HERE, 'auth')
  const authFile = args.auth || path.join(authDir, `${host}.json`)
  const storageState = fs.existsSync(authFile) ? authFile : undefined
  const creds = process.env.QA_EMAIL && process.env.QA_PASSWORD ? { email: process.env.QA_EMAIL, password: process.env.QA_PASSWORD } : null
  const wantLogin = !isFile && (args.login || (!storageState && !!creds))
  const ctxOpts = { ignoreHTTPSErrors: true, deviceScaleFactor: 1, reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } }

  const browser = await playwright.chromium.launch({ headless: !args.headed })
  const findings = []
  const pagesDone = []
  const addFinding = (f) => {
    const key = [f.check, f.page, f.detail, f.selector].join('|')
    const ex = findings.find(x => x.key === key)
    if (ex) { for (const w of f.where) if (!ex.where.includes(w)) ex.where.push(w); return }
    findings.push({ key, ...f })
  }

  async function doLogin(ctx) {
    if (!creds) fatal(`no session for ${host} and QA_EMAIL/QA_PASSWORD are not set. Either put them in ${path.join(os.homedir(), '.claude', 'qa', '.env')} or pass --auth <storageState.json>`)
    const p = await ctx.newPage()
    const [selE, selP, selS] = args.loginSelectors
    // Wait for DOM, not full `load`: an external tracker (e.g. seerwise) can keep a
    // page's `load` event pending indefinitely and time out the whole sweep.
    await p.goto(new URL(args.loginUrl, base).href, { waitUntil: 'domcontentloaded', timeout: args.timeout })
    await p.fill(selE, creds.email)
    await p.fill(selP, creds.password)
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: args.timeout }).catch(() => {}), p.click(selS)])
    await p.waitForTimeout(800)
    const after = new URL(p.url())
    if (after.pathname.startsWith(args.loginUrl)) fatal(`login did not leave ${args.loginUrl} (still at ${after.pathname}). Check QA_EMAIL/QA_PASSWORD or --login-selectors`)
    fs.mkdirSync(authDir, { recursive: true })
    await ctx.storageState({ path: authFile })
    await p.close()
    process.stderr.write(`page-lint: logged in as ${creds.email}, session saved to ${authFile}\n`)
  }

  let context
  try {
    context = await browser.newContext({ ...ctxOpts, storageState: wantLogin ? undefined : storageState })
    if (wantLogin) await doLogin(context)

    for (const rawPath of args.paths) {
      const url = new URL(rawPath, base).href
      const reqPath = new URL(url).pathname
      const slug = reqPath.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'root'
      const pageRec = { path: rawPath, url, slug, title: '', shots: [] }

      // Lint one width. Returns 'relogin' if the app bounced us to the login page.
      async function lintWidth(width) {
        const page = await context.newPage()
        await page.setViewportSize({ width, height: width < 500 ? 812 : 900 })
        const netErrors = [], consoleErrors = []
        page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
        page.on('pageerror', e => consoleErrors.push('Uncaught ' + (e && e.message ? e.message : String(e))))
        page.on('response', r => { const s = r.status(); if (s >= 400) netErrors.push({ url: r.url(), status: String(s) }) })
        page.on('requestfailed', r => { const f = r.failure(); const txt = f ? f.errorText : 'failed'; if (txt !== 'net::ERR_ABORTED') netErrors.push({ url: r.url(), status: txt }) })
        page.on('dialog', d => d.dismiss().catch(() => {}))
        try {
          try { await page.goto(url, { waitUntil: 'networkidle', timeout: args.timeout }) }
          catch (e) { if (!/Timeout/i.test(String(e))) throw e /* networkidle never settled (polling); use what loaded */ }
          const landed = new URL(page.url())
          if (!isFile && landed.pathname.startsWith(args.loginUrl) && !reqPath.startsWith(args.loginUrl)) return 'relogin'
          await settle(page)
          pageRec.title = pageRec.title || await page.title()
          for (const theme of args.themes) {
            await page.waitForSelector('body', { state: 'attached', timeout: 5000 }).catch(() => {})
            await setTheme(page, theme, args)
            await page.waitForTimeout(250)
            let res
            try { res = await page.evaluate(browserChecks, { theme, darkClass: args.darkClass }) }
            catch (e) {
              // the document was mid-navigation (redirect / reload); give it a moment and try once more
              await page.waitForLoadState('load', { timeout: 8000 }).catch(() => {})
              await page.waitForSelector('body', { state: 'attached', timeout: 5000 }).catch(() => {})
              await setTheme(page, theme, args).catch(() => {})
              res = await page.evaluate(browserChecks, { theme, darkClass: args.darkClass })
            }
            for (const f of res) addFinding({ check: f.check, severity: severityOf(f.check, args.downgrade), page: rawPath, where: [`${width}px/${theme}`], detail: f.detail, selector: f.selector, text: f.text })
            if (args.shots) {
              const file = path.join(outDir, `${slug}__${width}__${theme}.png`)
              await page.screenshot({ path: file, fullPage: true }).catch(() => {})
              pageRec.shots.push(file)
            }
          }
          for (const msg of dedupe(consoleErrors)) {
            const check = /^Uncaught /.test(msg) ? 'page-error' : 'console-error'
            addFinding({ check, severity: severityOf(check, args.downgrade), page: rawPath, where: [`${width}px`], detail: msg.slice(0, 300), selector: '', text: '' })
          }
          const seen = new Set()
          for (const ne of netErrors) {
            const k = `${ne.status} ${ne.url}`; if (seen.has(k)) continue; seen.add(k)
            let sameOrigin = true
            try { sameOrigin = isFile ? true : new URL(ne.url).origin === base.origin } catch {}
            const numeric = /^\d+$/.test(ne.status)
            const check = (numeric ? 'http-error' : 'request-failed') + (sameOrigin ? '' : '-external')
            addFinding({ check, severity: sameOrigin ? severityOf(check, args.downgrade) : 'warn', page: rawPath, where: [`${width}px`], detail: `${ne.status} ${ne.url.slice(0, 200)}`, selector: '', text: '' })
          }
          return 'ok'
        } catch (e) {
          const msg = String(e && e.message || e)
          if (/page\.evaluate|Execution context|Target closed/i.test(msg)) {
            // our own scan failed, not the page: report as a warning so it never lands in a ledger as a product defect
            addFinding({ check: 'lint-error', severity: 'warn', page: rawPath, where: [`${width}px`], detail: `scan could not run: ${msg.replace(/\s+/g, ' ').slice(0, 160)}`, selector: '', text: '' })
          } else {
            addFinding({ check: 'page-error', severity: 'error', page: rawPath, where: [`${width}px`], detail: `navigation failed: ${msg.replace(/\s+/g, ' ').slice(0, 200)}`, selector: '', text: '' })
          }
          return 'ok'
        } finally { await page.close().catch(() => {}) }
      }

      let reloggedIn = false
      for (const width of args.widths) {
        let r = await lintWidth(width)
        if (r === 'relogin' && !reloggedIn && creds) {
          reloggedIn = true
          await context.close().catch(() => {})
          context = await browser.newContext(ctxOpts)
          await doLogin(context)
          r = await lintWidth(width)
        }
        if (r === 'relogin') {
          addFinding({ check: 'auth', severity: 'error', page: rawPath, where: [`${width}px`], detail: `redirected to ${args.loginUrl}: session missing or expired (run with --login, or refresh auth/${host}.json)`, selector: '', text: '' })
          break
        }
      }
      pagesDone.push(pageRec)
    }
  } finally { await browser.close().catch(() => {}) }

  // ---------- report ----------
  const errors = findings.filter(f => f.severity === 'error')
  const warns = findings.filter(f => f.severity === 'warn')
  const md = []
  md.push(`# page-lint report`, ``)
  md.push(`- base: ${args.base}`)
  md.push(`- when: ${new Date().toISOString()}`)
  md.push(`- widths: ${args.widths.join(', ')} · themes: ${args.themes.join(', ')} · auth: ${storageState || wantLogin ? 'session' : 'none'}`)
  md.push(`- result: **${errors.length} error(s), ${warns.length} warning(s)** across ${pagesDone.length} page(s)`, ``)
  for (const p of pagesDone) {
    const mine = findings.filter(f => f.page === p.path)
    md.push(`## ${p.path}  ${p.title ? `(${p.title})` : ''}`, ``)
    if (!mine.length) md.push(`Clean.`)
    else {
      md.push(`| sev | check | where | what | element |`, `|---|---|---|---|---|`)
      for (const f of mine.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))) {
        md.push(`| ${f.severity} | ${f.check} | ${f.where.join(', ')} | ${esc(f.detail)} | ${esc([f.selector, f.text && `"${f.text}"`].filter(Boolean).join(' '))} |`)
      }
    }
    if (p.shots.length) md.push(``, `Screenshots: ${p.shots.map(s => path.basename(s)).join(', ')} (in ${outDir})`)
    md.push(``)
  }
  if (errors.length) {
    md.push(`## Ledger rows (paste into docs/testing/defect-ledger.md after confirming on screen)`, ``)
    const date = new Date().toISOString().slice(0, 10)
    errors.forEach((f, i) => {
      md.push(`| QL-${date.replace(/-/g, '')}-${String(i + 1).padStart(2, '0')} | ${date} | ${f.page} | ${LEDGER_SEVERITY[f.check] || 'minor'} | ${esc(oracleFor(f))} | open ${f.page} at ${f.where.join('/')}; ${esc(f.detail)} | open | | page-lint:${f.check} |`)
    })
    md.push(``)
  }
  const reportPath = path.join(outDir, 'report.md')
  fs.writeFileSync(reportPath, md.join('\n'))
  const summary = { base: args.base, pages: pagesDone.map(p => p.path), errors: errors.length, warnings: warns.length, report: reportPath, findings: findings.map(({ key, ...f }) => f) }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2))

  const byCheck = {}
  for (const f of findings) byCheck[f.check] = (byCheck[f.check] || 0) + 1
  process.stdout.write(`page-lint: ${errors.length} error(s), ${warns.length} warning(s) across ${pagesDone.length} page(s)\n`)
  for (const [c, n] of Object.entries(byCheck).sort((a, b) => b[1] - a[1])) {
    const sev = findings.find(f => f.check === c).severity
    process.stdout.write(`  ${sev === 'error' ? 'ERR ' : 'warn'} ${c}: ${n}\n`)
  }
  process.stdout.write(`report: ${reportPath}\n`)
  if (args.json) process.stdout.write(JSON.stringify(summary) + '\n')
  process.exit(errors.length ? 1 : 0)
}

function oracleFor(f) {
  switch (f.check) {
    case 'console-error': case 'page-error': return 'page loads with no console/uncaught errors'
    case 'http-error': case 'request-failed': return 'every request the page makes succeeds'
    case 'h-overflow': return 'no horizontal scroll at any supported width'
    case 'clipped-text': return 'labels fit their box or ellipsize'
    case 'invisible-text': return 'all visible text is readable against its background in both themes'
    case 'light-in-dark': return 'every surface re-binds to dark tokens in dark mode'
    case 'broken-image': return 'all images render'
    case 'empty-tooltip': case 'empty-aria-label': return 'tooltips/labels are never empty'
    case 'no-accessible-name': return 'every control has an accessible name'
    case 'raw-i18n-key': return 'every string is translated (key exists in en.json)'
    case 'auth': return 'authenticated pages render for a logged-in user'
    default: return 'consistent with siblings'
  }
}
// Force a theme the way the app expresses it: a class on <html> (Tailwind darkMode:"class",
// or an attribute like data-theme, whichever the app uses). Only the presentation flips; a component that
// reads a JS theme store will not re-render, which is a known limit.
async function setTheme(page, theme, args) {
  const dark = theme === 'dark'
  if (args.darkAttr) {
    const [name, value = 'dark'] = String(args.darkAttr).split('=')
    await page.evaluate(({ name, value, dark }) => { if (dark) document.documentElement.setAttribute(name, value); else document.documentElement.setAttribute(name, 'light') }, { name, value, dark })
  } else {
    await page.evaluate(({ dark, cls }) => { document.documentElement.classList.toggle(cls, dark) }, { dark, cls: args.darkClass })
  }
}
function esc(s) { return String(s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ') }
function dedupe(arr) { return Array.from(new Set(arr)) }
async function settle(page) {
  // Finish animations instantly rather than cancelling them: cancelling leaves entrance
  // animations (Enigma's intro-x/intro-y) stuck at their hidden, translated start frame,
  // which reads as invisible inputs and fake horizontal overflow.
  await page.addStyleTag({ content: '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}' }).catch(() => {})
  await page.evaluate(() => (document.fonts && document.fonts.ready) || true).catch(() => {})
  await page.waitForTimeout(400)
}

main().catch(e => { process.stderr.write(`page-lint: ${e && e.stack || e}\n`); process.exit(2) })

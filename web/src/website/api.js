// Data hooks for the public website. Two endpoints, both read-only:
//   /api/website/market  — every series, tile and board (libs/website/payload.py)
//   /api/website/issues  — the newsletter archive (libs/website/archive.py)
import { useCallback, useEffect, useState } from 'react'
import { here } from './route.js'
import { NEWSLETTER } from './flags.js'

// STALE-WHILE-REVALIDATE (2 Nov'26). A return visit used to wait on a ~1 MB payload before showing a
// single figure. The last good answer of each endpoint is now kept in the browser's Cache Storage:
// the page draws it at once (every figure still carries its own date, so it never pretends to be
// today's) and swaps in the fresh answer when it lands. Where Cache Storage is missing (an http://
// address other than localhost, a locked-down browser) it is simply skipped.
// WHERE THE API IS (16 Nov'26, the site's own repository): empty = this page's own server (the studio's /site/, the
// dev server's proxy); the bcx.market build sets VITE_API_BASE to the API's address (it answers any origin: CORS *)
export const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '')
export const apiUrl = path => `${API_BASE}${path}`

const SWR = 'bx-swr-v1'
const inflight = new Map()                  // url -> the request in flight, shared by a prefetch and the hook
async function cacheRead(url) {
  try {
    if (!('caches' in window)) return null
    const hit = await (await caches.open(SWR)).match(url)
    return hit ? await hit.json() : null
  } catch { return null }
}
async function cacheWrite(url, body) {
  try {
    if ('caches' in window) await (await caches.open(SWR)).put(url, new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }))
  } catch { /* quota, private mode: the next visit just waits for the network */ }
}

/** GET a JSON endpoint once: a prefetch and the hook that needs it share one request. */
export function fetchJson(url, refresh = false) {
  const key = refresh ? `${url}?refresh=1` : url
  if (!refresh && inflight.has(key)) return inflight.get(key)
  const p = (async () => {
    const r = await fetch(key, { credentials: 'same-origin' })
    const body = await r.json().catch(() => null)
    if (!r.ok) throw new Error((body && (body.detail || body.error)) || `HTTP ${r.status}`)
    cacheWrite(url, body)
    return body
  })()
  if (!refresh) {
    inflight.set(key, p)
    p.catch(() => {}).finally(() => setTimeout(() => inflight.delete(key), 30000))
  }
  return p
}

/** PREFETCH ON INTENT: start a heavy payload when the reader points at its door (or the page goes
 *  idle), so the page it opens draws at once instead of starting its request on arrival. */
export const prefetchJson = url => { fetchJson(url).catch(() => {}) }

// (no url: nothing is asked for — a payload the page does not show)
function useJson(url) {
  const [state, setState] = useState({ data: null, error: null, loading: !!url, stale: false })
  const load = useCallback(async (refresh = false) => {
    if (!url) return
    setState(s => ({ ...s, loading: true }))
    try {
      const body = await fetchJson(url, refresh)
      setState({ data: body, error: null, loading: false, stale: false })
    } catch (e) {
      setState(s => ({ data: s.data, error: e.message || String(e), loading: false, stale: s.stale }))
    }
  }, [url])
  useEffect(() => {
    if (!url) return undefined
    let live = true
    // the cached answer only fills an EMPTY page: it never overwrites a fresh one that won the race
    cacheRead(url).then(body => { if (live && body) setState(s => (s.data ? s : { ...s, data: body, stale: true })) })
    load()
    return () => { live = false }
  }, [load, url])
  return { ...state, reload: load }
}

export const useMarket = () => useJson(apiUrl('/api/website/market'))
//   /api/website/coalmap — the coal map: CEA's plants (monthly + the last week of daily), the
//                          mine layer and the coal companies (libs/website/coalmap.py)
export const useCoalmap = () => useJson(apiUrl('/api/website/coalmap'))
// the newsletter's issue list is asked for only where the newsletter is shown (flags.NEWSLETTER): every visit to
// bcx.market fetched it and showed none of it — one request a visitor saved in a crowd (v88)
export const useIssues = () => useJson(NEWSLETTER ? apiUrl('/api/website/issues') : null)

export const issueUrl = (edition, date) => apiUrl(`/api/website/issues/${edition}/${date}`)

// THE VISIT COUNTER (28 Oct'26, the user's call). ONE beacon per browser session (sessionStorage),
// from PRODUCTION BUILDS ONLY - the dev server never counts - carrying a random id this browser keeps
// (localStorage, no personal data) so the server can drop repeats. The server stores the visit with
// the visitor's IP (libs/website/visits.py) and the page shows only the total, in the Sources
// module's footer. Storage that is blocked (private windows) still sends once per page load; the
// server's 30-minute repeat guard absorbs that.
// ONE promise for this page's beacon, so the counter can wait for it (30 Oct'26): the Footer's effect
// runs BEFORE Website's (a child's effects run first), so both call sendVisit() and share this promise -
// whoever calls first sends, the other waits on the same request.
let visitSent = null
// TRACKING IS FOR THE BUILT SITE ONLY - the dev server never counts; `localStorage['bx-track'] = 'dev'` lets a
// developer watch it work on :5173 (scratch/dev/_probe_pageviews.py)
const TRACK = () => {
  if (!import.meta.env.DEV) return true
  try { return localStorage.getItem('bx-track') === 'dev' } catch { return false }
}
const newId = () => (crypto.randomUUID && crypto.randomUUID()) || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

/** This browser's random id (localStorage) - the same one for the visit and every page view; null when storage is
 *  blocked (a private window), and then a page-load id so its views still hang together. */
let pageLoadId = null
function visitorId() {
  try {
    let v = localStorage.getItem('bx-vid')
    if (!v) { v = newId(); localStorage.setItem('bx-vid', v) }
    return v
  } catch {
    pageLoadId = pageLoadId || newId()
    return pageLoadId
  }
}
/** This tab's random id (sessionStorage): every page view of one sitting carries it, and so does its visit. */
function sessionId() {
  try {
    let s = sessionStorage.getItem('bx-sid')
    if (!s) { s = newId(); sessionStorage.setItem('bx-sid', s) }
    return s
  } catch {
    pageLoadId = pageLoadId || newId()
    return pageLoadId
  }
}

export function sendVisit() {
  if (visitSent) return visitSent
  visitSent = Promise.resolve()
  if (!TRACK()) return visitSent
  try {
    if (sessionStorage.getItem('bx-visit')) return visitSent
    sessionStorage.setItem('bx-visit', '1')
  } catch { /* storage blocked */ }
  let visitor = null
  try { visitor = localStorage.getItem('bx-vid') || visitorId() } catch { /* storage blocked */ }
  try {
    visitSent = fetch(apiUrl('/api/website/visit'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, credentials: 'same-origin',
      body: JSON.stringify({ visitor, sid: sessionId(), path: here(), ref: document.referrer || '', ...campaign() }),
    }).catch(() => {})
    visitSent.then(() => sendDevice())               // the device, once the visit it describes is stored
  } catch { /* never let counting break the page */ }
  return visitSent
}

/** THE CAMPAIGN (23 Nov'26): ?utm_source / utm_medium / utm_campaign on the address the visit began on - the only
 *  way to tell which post or mail brought a reader (a link in an app sends no referrer). */
function campaign() {
  try {
    const q = new URLSearchParams(window.location.search)
    const out = {}
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
      const v = (q.get(k) || '').trim()
      if (v) out[k] = v.slice(0, 120)
    }
    return out
  } catch { return {} }
}

/** The browser's analytics id, for the "Write to us" form (so the studio sees what a lead read) - built site only. */
export function browserId() {
  return TRACK() ? visitorId() : null
}

// THE DEVICE (23 Nov'26, the user: "iPhone 16 Pro, not iPhone"). Sent ONCE a visit, after it: the user-agent no longer
// names a phone (Chrome freezes it at "Android 10; K", Apple never says), so the page asks the browser itself -
//   * Chrome / Edge / Samsung Internet: User-Agent Client Hints - the MODEL CODE ("SM-S918B"), the real OS version
//     (Windows 11 reports 13+) and the browser's full version. No prompt; other browsers simply have none;
//   * every browser: the screen in CSS pixels and its density, its refresh rate (counted over half a second - 120 Hz
//     tells an iPhone Pro from the rest of its size), the language, the time zone and Chrome's connection estimate.
// The server names the model (libs/website/devices.py). Used only for the studio's reports, never to recognise anyone.
async function sendDevice() {
  if (!TRACK()) return
  try {
    if (sessionStorage.getItem('bx-dev')) return
    sessionStorage.setItem('bx-dev', '1')
  } catch { /* storage blocked */ }
  const d = { t: 'device', vid: visitorId(), sid: sessionId() }
  try {
    const s = window.screen
    d.screen = `${s.width}x${s.height}@${Math.round((window.devicePixelRatio || 1) * 100) / 100}`
    d.lang = navigator.language || ''
    d.tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
    d.net = navigator.connection?.effectiveType || ''
  } catch { /* a browser that says less */ }
  // SENT ONCE, AND NEVER LOST TO A QUICK EXIT (2 Dec'26: a visit closed within a second - before the model was asked for
  // and the refresh rate counted - left no device at all): whatever is known goes the moment the page is hidden or
  // closed; otherwise the whole of it once both are in
  let sent = false
  const send = () => {
    if (sent) return
    sent = true
    document.removeEventListener('visibilitychange', onHide)
    window.removeEventListener('pagehide', send)
    try {                                            // HOW FAST THE PAGE CAME UP (1 Dec'26) - the browser's own timings
      const nav = performance.getEntriesByType?.('navigation')?.[0]
      if (nav) {
        d.ttfb_ms = Math.round(nav.responseStart)
        const end = nav.loadEventEnd > 0 ? nav.loadEventEnd : nav.domContentLoadedEventEnd
        if (end > 0) d.load_ms = Math.round(end)
      }
      if (lcpMs != null) d.lcp_ms = Math.round(lcpMs)
    } catch { /* an older browser */ }
    beacon(d)
  }
  const onHide = () => { if (document.visibilityState === 'hidden') send() }
  document.addEventListener('visibilitychange', onHide)
  window.addEventListener('pagehide', send)
  try {
    const ua = navigator.userAgentData
    if (ua?.getHighEntropyValues) {
      const h = await ua.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList'])
      d.model = h.model || ''
      d.os_ver = h.platformVersion || ''
      const b = (h.fullVersionList || []).find(x => !/not.?a.?brand|chromium/i.test(x.brand)) || (h.fullVersionList || [])[0]
      if (b) d.browser_ver = `${b.brand} ${b.version}`
    }
  } catch { /* no client hints */ }
  try { d.hz = await refreshRate() } catch { /* not measured */ }
  send()
}

// the largest picture or block of text drawn (LCP) - watched from the moment the script runs
let lcpMs = null
try {
  new PerformanceObserver(list => { const e = list.getEntries(); if (e.length) lcpMs = e[e.length - 1].startTime })
    .observe({ type: 'largest-contentful-paint', buffered: true })
} catch { /* not in this browser */ }

/** frames a second, counted over half a second while the page is on screen, rounded to a screen's real rate */
function refreshRate() {
  return new Promise(res => {
    if (document.hidden || !window.requestAnimationFrame) { res(null); return }
    let n = 0
    let t0 = null
    const step = t => {
      if (t0 == null) t0 = t
      n += 1
      if (t - t0 < 500) { requestAnimationFrame(step); return }
      const fps = ((n - 1) * 1000) / (t - t0)
      const near = [60, 75, 90, 120, 144, 165].reduce((a, b) => (Math.abs(b - fps) < Math.abs(a - fps) ? b : a))
      res(Math.abs(near - fps) < 12 ? near : Math.round(fps))
    }
    requestAnimationFrame(step)
  })
}

// ACTIONS (23 Nov'26): a "Write to us" message sent (ContactForm), and - from one click listener, nothing added to any
// page - a link out of the site, a document, a mail or a phone link. Name and a short label (host + path, no query).
export function trackEvent(name, label = '', ctx = '') {
  if (!TRACK() || !name) return
  beacon({ t: 'event', vid: visitorId(), sid: sessionId(), name, label: String(label || '').slice(0, 200),
    ctx: String(ctx || '').slice(0, 80), path: here() })
}

function onLinkClick(e) {
  const a = e.target.closest?.('a[href]')
  if (!a) return
  const href = a.getAttribute('href') || ''
  if (href.startsWith('mailto:')) { trackEvent('mail_link', href.slice(7).split('?')[0]); return }
  if (href.startsWith('tel:')) { trackEvent('phone_link', href.slice(4)); return }
  let u
  try { u = new URL(a.href, window.location.href) } catch { return }
  if (!/^https?:$/.test(u.protocol)) return
  const label = `${u.hostname.replace(/^www\./, '')}${u.pathname}`.slice(0, 200)
  if (/\.(pdf|docx?|xlsx?|pptx?|zip)$/i.test(u.pathname)) trackEvent('document', label)
  else if (u.hostname !== window.location.hostname) trackEvent('outbound', label)
}

// EVERYTHING ELSE A READER DOES (1 Dec'26, the user: "make it the best tracking method ever so I can track anything") -
// again from listeners on the document, nothing added to any page (libs/website/pageviews._NAMES):
//   click / rage_click  a button, link, tab, switch or tick box, by its OWN WORDS, with WHERE on the page (the section,
//                       the panel, header or footer); the same thing clicked 3 times in a second once more as "rage"
//   choose              a choice in a drop-down list (its label: the option chosen)
//   section             a part of the page on screen for a second (`section[id]`) - once a page view
//   form_start          the first field of a form entered - the form's name, NEVER what is typed
//   copy                text copied from the page (the first 100 characters)
//   js_error            an error in the page's own code (five a page load at most)
// The pages add only what a listener cannot see: a form sent or refused (Jobs, ContactForm), the search's words with
// the result chosen (CommandMenu), a choice on the coal map (CoalMap).
const clean = s => String(s || '').replace(/\s+/g, ' ').trim()
const CLICKABLE = 'a[href], button, [role=button], [role=tab], [role=option], [role=menuitem], [role=switch], [role=radio], summary, input[type=checkbox], input[type=radio]'

/** what a control says - its aria-label or title, else its words (a tick box: its label's), cut to 80 characters */
function nameOf(el) {
  let t = clean(el.getAttribute('aria-label') || el.getAttribute('title'))
  if (!t && el.tagName === 'INPUT') t = clean(el.closest('label')?.innerText || (el.id && document.querySelector(`label[for="${el.id}"]`)?.innerText))
  if (!t) t = clean(el.innerText || el.textContent)
  if (!t) t = clean(el.querySelector?.('img[alt]')?.alt)
  return t.slice(0, 80)
}

/** WHERE on the page: the nearest panel (a dialog's name), section (its id), or the header / footer */
function where(el) {
  for (let n = el, i = 0; n && n !== document.body && i < 25; n = n.parentElement, i += 1) {
    if (n.getAttribute?.('role') === 'dialog' || n.getAttribute?.('aria-modal') === 'true') {
      const l = clean(n.getAttribute('aria-label'))
      if (l) return `panel: ${l}`.slice(0, 80)
    }
    if (n.tagName === 'SECTION' && n.id) return n.id
    if (n.tagName === 'FOOTER') return 'footer'
    if (n.tagName === 'HEADER' && !n.closest('section, article')) return 'header'
    if (n.tagName === 'NAV') return 'navigation'
  }
  return ''
}

const lastSent = new Map()          // label|where -> when, so one click (a label and its box) is one event
const burst = new Map()             // the same control's recent clicks, for "rage"
function onAnyClick(e) {
  const el = e.target.closest?.(CLICKABLE)
  if (!el) return
  if (el.tagName === 'A') {                       // a link out, a document, a mail or phone link has its own event
    const href = el.getAttribute('href') || ''
    if (/^(mailto|tel):/i.test(href)) return
    try {
      const u = new URL(el.href, window.location.href)
      if (u.hostname !== window.location.hostname || /\.(pdf|docx?|xlsx?|pptx?|zip)$/i.test(u.pathname)) return
    } catch { return }
  }
  let label = nameOf(el)
  if (!label) return
  if (el.tagName === 'INPUT') label = `${label} (${el.checked ? 'on' : 'off'})`
  const ctx = where(el)
  const key = `${label}|${ctx}`
  const now = performance.now()
  if (now - (lastSent.get(key) || -1e9) < 450) return
  lastSent.set(key, now)
  const hits = (burst.get(key) || []).filter(t => now - t < 1200)
  hits.push(now)
  burst.set(key, hits)
  trackEvent(hits.length === 3 ? 'rage_click' : 'click', label, ctx)
}

function onChoose(e) {
  const el = e.target
  if (el?.tagName !== 'SELECT') return
  const name = clean(el.getAttribute('aria-label') || (el.closest('label')?.innerText || '').split('\n')[0] || el.id)
  trackEvent('choose', `${name ? `${name}: ` : ''}${clean(el.selectedOptions?.[0]?.textContent)}`.slice(0, 120), where(el))
}

const formsBegun = new WeakSet()
function onFocusIn(e) {
  const el = e.target
  const f = el?.closest?.('form')
  if (!f || formsBegun.has(f) || !el.matches?.('input, textarea, select') || ['hidden', 'submit'].includes(el.type)) return
  formsBegun.add(f)
  const name = clean(f.querySelector('h2, h3')?.innerText) || clean(f.getAttribute('aria-label')) || where(f) || 'a form'
  trackEvent('form_start', name.slice(0, 80), where(f))
}

function onCopy() {
  const t = clean(String(window.getSelection?.() || ''))
  if (t) trackEvent('copy', t.slice(0, 100), where(window.getSelection()?.anchorNode?.parentElement || document.body))
}

let errorsSent = 0
function onError(msg, file) {
  if (errorsSent >= 5) return
  errorsSent += 1
  trackEvent('js_error', clean(msg).slice(0, 160), clean(file).split('/').pop()?.slice(0, 80))
}

// SECTIONS READ: a `section[id]` that filled half the screen (or a third of itself) for a second, once a page view.
// Re-scanned when the page changes and as its parts mount (they load their data after the page is shown).
let secObs = null
let secSeen = new Set()
const secTimers = new Map()
function heading(el) { return clean(el.querySelector('h1, h2, h3')?.innerText).slice(0, 80) }
function watchSections() {
  if (!('IntersectionObserver' in window)) return
  if (!secObs) {
    secObs = new IntersectionObserver(entries => {
      for (const en of entries) {
        const id = en.target.id
        const shown = en.isIntersecting && (en.intersectionRatio >= 0.33 || en.intersectionRect.height >= window.innerHeight * 0.5)
        if (shown && !secSeen.has(id) && !secTimers.has(id)) {
          const target = en.target
          secTimers.set(id, setTimeout(() => {
            secTimers.delete(id)
            if (secSeen.has(id) || !document.contains(target)) return
            secSeen.add(id)
            trackEvent('section', id, heading(target))
          }, 1000))
        } else if (!shown && secTimers.has(id)) {
          clearTimeout(secTimers.get(id))
          secTimers.delete(id)
        }
      }
    }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) })
  }
  document.querySelectorAll('section[id]').forEach(s => secObs.observe(s))     // observing twice is a no-op
}
function resetSections() {
  secSeen = new Set()
  for (const t of secTimers.values()) clearTimeout(t)
  secTimers.clear()
  if (secObs) secObs.disconnect()
  setTimeout(watchSections, 400)
}
let rescan = null
function onMutate() {
  if (rescan) return
  rescan = setTimeout(() => { rescan = null; watchSections() }, 700)
}

// EVERY PAGE THE SITE SHOWS (23 Nov'26, the analytics pass - libs/website/pageviews.py). trackPage(name) is called
// by Website.show() for each page it puts on screen; the page before it is then CLOSED with the time it was on screen
// (a hidden tab does not count) and how far down it was read. A tab that is hidden or closed closes its page too.
// The beacons are text/plain - a "simple" request a closing tab can still send cross-site, with no preflight.
// { pv, path, shown: ms on screen so far, since: when it was last made visible, seen: the lowest pixel the reader has
//   had on screen }. DEPTH is worked out only when the page is closed - seen ÷ the page's height THEN - because a page
//   still loading its data is short at first, and a share taken then read 100% for a reader who never scrolled.
let cur = null

function beacon(body) {
  try {
    fetch(apiUrl('/api/website/pv'), {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, keepalive: true, credentials: 'omit', body: JSON.stringify(body),
    }).catch(() => {})
  } catch { /* never let counting break the page */ }
}

function onScreen() {
  if (!cur) return 0
  return cur.shown + (cur.since != null ? performance.now() - cur.since : 0)
}

function readSeen() {
  if (cur) cur.seen = Math.max(cur.seen, window.scrollY + window.innerHeight)
}

function depthNow() {
  const h = document.documentElement
  const full = Math.max(h.scrollHeight, document.body?.scrollHeight || 0)
  return full > 0 ? Math.min(100, Math.round((cur.seen / full) * 100)) : 100
}

function closePage() {
  if (!cur || cur.closed) return
  readSeen()
  beacon({ t: 'leave', pv: cur.pv, ms: Math.round(onScreen()), depth: depthNow() })
  cur.closed = true
}

let wired = false
function wire() {
  if (wired) return
  wired = true
  let ticking = false
  window.addEventListener('scroll', () => {
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => { ticking = false; readSeen() })
  }, { passive: true })
  document.addEventListener('visibilitychange', () => {
    if (!cur) return
    if (document.hidden) {
      if (cur.since != null) { cur.shown += performance.now() - cur.since; cur.since = null }
      closePage()                     // the tab may never come back: what was read so far is sent now …
    } else {
      cur.since = performance.now()   // … and if it does, the page goes on counting from here
      cur.closed = false
    }
  })
  window.addEventListener('pagehide', closePage)
  document.addEventListener('click', onLinkClick, { capture: true, passive: true })
  // everything else a reader does (above) - each listener is passive and sends at most one small beacon
  document.addEventListener('click', onAnyClick, { capture: true, passive: true })
  document.addEventListener('change', onChoose, { capture: true, passive: true })
  document.addEventListener('focusin', onFocusIn, { capture: true, passive: true })
  document.addEventListener('copy', onCopy, { passive: true })
  window.addEventListener('error', e => onError(e.message || 'error', e.filename))
  window.addEventListener('unhandledrejection', e => onError(e.reason?.message || String(e.reason || 'unhandled rejection'), ''))
  try { new MutationObserver(onMutate).observe(document.body, { childList: true, subtree: true }) } catch { /* old browser */ }
}

export function trackPage(name) {
  if (!TRACK() || !name) return
  if (cur && cur.path === name) return            // the same page shown again (a panel closing) is not a new view
  closePage()
  wire()
  cur = { pv: newId(), path: name, shown: 0, since: document.hidden ? null : performance.now(), seen: 0, closed: false }
  requestAnimationFrame(() => requestAnimationFrame(readSeen))    // once the new page is drawn: what a reader sees at once
  beacon({ t: 'view', vid: visitorId(), sid: sessionId(), pv: cur.pv, path: name })
  resetSections()                                                 // the new page's sections are read afresh
}

/** The visit total, read only where it is shown (the Sources module's footer) - AFTER this page's own
 *  visit is recorded and never from the browser's cache, so a visitor sees a total that counts them. */
export function useVisits(on) {
  const [n, setN] = useState(null)
  useEffect(() => {
    if (!on) return undefined
    let live = true
    sendVisit().then(() => fetch(apiUrl('/api/website/visits'), { credentials: 'same-origin', cache: 'no-store' }))
      .then(r => r.json()).then(d => {
        if (live && typeof d?.visits === 'number') setN(d.visits)
      }).catch(() => {})
    return () => { live = false }
  }, [on])
  return n
}

/** series id -> series, built once per payload. */
export function indexSeries(data) {
  const by = {}
  for (const s of data?.series || []) by[s.id] = s
  return by
}

/** [[iso, v]] -> [[epoch ms, v]] for a time axis. */
export const toTime = (points) => (points || []).map(([d, v]) => [Date.parse(d + 'T00:00:00Z'), v])

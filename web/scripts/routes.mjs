// CLEAN ADDRESSES ON GITHUB PAGES (16 Nov'26: bcx.market/insights, not bcx.market/#/insights — src/website/route.js).
// GitHub Pages has no rewrites: for /insights/supply to open the site, a file must answer there. After `vite build`
// this writes a copy of the page for every address the site names — dist/<address>/index.html, and
// dist/<address>.html beside it — and dist/404.html for everything else, so an address that cannot be listed in
// advance (a company's plants: /insights/stocks/<company>) still opens the site (with GitHub's 404 status).
// The page itself reads the address and draws the right module; every asset it loads is an absolute /assets/… path,
// so a copy works at any depth. A NEW PAGE OR MODULE ON THE SITE = A NEW LINE HERE.
//
// THE PAGE SAYS WHAT IT MAY LOAD (16 Nov'26 — "add some simple cybersecurity things so that no one can easily attack
// it"; the monorepo's ADR-0051). GitHub Pages sends no headers of ours, so the Content-Security-Policy rides in the
// page as a <meta>, written here into the built page before it is copied: scripts only from this site — the one
// inline script (the dark-theme painter) allowed by its own SHA-256, worked out from the built page, so editing it
// can never leave a stale hash — data only from this site and the API (VITE_API_BASE), no plugins, no <base>
// rewrites, forms only to this site. Images may come from any https address (a news story's picture); styles may be
// inline (React's and the map's style attributes). HTTPS itself is GitHub's (301 from http, HSTS).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ROUTES = [
  // the home page's sections (the header's links scroll to them; each has its own address)
  'about', 'coverage', 'vision', 'principles', 'careers', 'industry', 'chain', 'contact',
  // the pages
  'news', 'legal', 'legal/regulations',
  // careers (live since 26 Nov'26): the openings; a role's address is its JOB ID (27 Nov'26 - bcx.market/jobs/BCXJ-0003,
  // the same whatever its title), written below for IDs 1..JOB_IDS so a role published from the HR portal has a page
  // (and a 200 - a link shared on LinkedIn previews) without a rebuild; its first address stays too
  'jobs', 'jobs/research-strategy-manager',
  // Market Insights, module by module, and Plant stocks by status (the Overview's ring links there)
  'insights', 'insights/overview', 'insights/supply', 'insights/map', 'insights/mines', 'insights/stocks',
  'insights/power', 'insights/auction', 'insights/sources',
  'insights/stocks/critical', 'insights/stocks/low', 'insights/stocks/moderate', 'insights/stocks/comfortable',
  // old addresses the site still answers (each opens the page that replaced it)
  'resources', 'exchange', 'newsletter', 'research', 'explorer',
]
// every job ID the HR portal can hand out for a long while (career_job's ids; raise it when they pass it)
const JOB_IDS = 200
for (let i = 1; i <= JOB_IDS; i += 1) ROUTES.push(`jobs/BCXJ-${String(i).padStart(4, '0')}`)

const dist = 'dist'
let page = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')

// the API's origin: the CI's override, else .env.production — the same value the build itself used
const envFile = fs.existsSync('.env.production') ? fs.readFileSync('.env.production', 'utf8') : ''
const apiBase = process.env.VITE_API_BASE || (envFile.match(/^VITE_API_BASE=(.+)$/m) || [])[1]?.trim() || ''
const api = apiBase ? new URL(apiBase).origin : ''
const hashes = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(m => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`)
const csp = [
  "default-src 'self'",
  `script-src 'self' ${hashes.join(' ')}`.trim(),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${api}`.trim(),
  `frame-src 'self' ${api}`.trim(),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')
if (!page.includes('http-equiv="Content-Security-Policy"')) {
  page = page.replace(/(<meta charset="UTF-8"\s*\/?>)/i,
    `$1\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`)
  if (!page.includes('Content-Security-Policy')) throw new Error('routes.mjs: no <meta charset> to put the CSP after')
  fs.writeFileSync(path.join(dist, 'index.html'), page)
}
console.log(`✓ content security policy: ${hashes.length} inline script(s) by hash, data from ${api || 'this site only'}`)
// EACH PAGE NAMES ITS OWN ADDRESS (7 Dec'26): every page is this one file, so a canonical in its head would tell Google
// every page is the home page - it is written here, per page. The home page's own canonical, with the WebSite block's
// "url", is what Google reads to name the site "Bharat Coal Exchange (BCX)" instead of the bare domain. 404 has none.
const SITE = 'https://bcx.market/'
const withCanonical = url => page.replace(/(<meta charset="UTF-8"\s*\/?>)/i, `$1\n    <link rel="canonical" href="${url}" />`)
fs.writeFileSync(path.join(dist, 'index.html'), withCanonical(SITE))
for (const r of ROUTES) {
  const own = withCanonical(`${SITE}${r}`)
  fs.mkdirSync(path.join(dist, r), { recursive: true })
  fs.writeFileSync(path.join(dist, r, 'index.html'), own)
  fs.writeFileSync(path.join(dist, `${r}.html`), own)
}
fs.writeFileSync(path.join(dist, '404.html'), page)
console.log('✓ canonical: each page names its own address')

// THE SITEMAP (9 Dec'26): bcx.market/sitemap.xml was a 404, so Google had no list of the pages or of when they changed -
// the way a new site gets re-read. Only real pages people should land on: not the home page's section anchors, not the
// reserved job IDs (most are not published), not the old addresses that redirect. lastmod = the build's day.
const SITEMAP = ['', 'news', 'legal', 'jobs', 'insights/supply', 'insights/map', 'insights/stocks', 'insights/power',
  'insights/auction']
const today = new Date().toISOString().slice(0, 10)
fs.writeFileSync(path.join(dist, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + SITEMAP.map(r => `  <url><loc>${SITE}${r}</loc><lastmod>${today}</lastmod></url>`).join('\n') + '\n</urlset>\n')
fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`)
console.log(`✓ sitemap: ${SITEMAP.length} pages, robots.txt names it`)
console.log(`✓ clean addresses: ${ROUTES.length} pages written (+ 404.html for the rest)`)

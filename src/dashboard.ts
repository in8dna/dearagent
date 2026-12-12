/** Operator dashboard (GET /dashboard) and inbox / daily stats (GET /stats, /stats/daily). */
import type { Config } from './env';

export interface InboxStats {
	id: string;
	address: string;
	display_name: string | null;
	inbound: number;
	outbound: number;
	errors: number;
	last_message_at: string | null;
}

export interface StatsJson {
	domains: string[];
	inboxes: InboxStats[];
	totals: { inboxes: number; inbound: number; outbound: number; errors: number };
}

export interface DailyBucket {
	day: string;
	inbound: number;
	outbound: number;
}

export async function inboxStats(db: D1Database, config: Config): Promise<StatsJson> {
	const { results } = await db
		.prepare(
			`SELECT
				i.id,
				i.address,
				i.display_name,
				COALESCE(SUM(CASE WHEN m.direction = 'inbound' THEN 1 ELSE 0 END), 0) AS inbound,
				COALESCE(SUM(CASE WHEN m.direction = 'outbound' THEN 1 ELSE 0 END), 0) AS outbound,
				MAX(m.received_at) AS last_message_at,
				COALESCE((
					SELECT COUNT(*)
					FROM webhook_deliveries wd
					JOIN webhooks w ON w.id = wd.webhook_id
					LEFT JOIN messages msg ON msg.id = wd.message_id
					WHERE wd.status = 'failed'
						AND COALESCE(w.inbox_id, msg.inbox_id) = i.id
				), 0) AS errors
			FROM inboxes i
			LEFT JOIN messages m ON m.inbox_id = i.id
			GROUP BY i.id
			ORDER BY i.address ASC`,
		)
		.all<{
			id: string;
			address: string;
			display_name: string | null;
			inbound: number;
			outbound: number;
			errors: number;
			last_message_at: number | null;
		}>();

	const inboxes: InboxStats[] = (results ?? []).map((r) => ({
		id: r.id,
		address: r.address,
		display_name: r.display_name,
		inbound: Number(r.inbound) || 0,
		outbound: Number(r.outbound) || 0,
		errors: Number(r.errors) || 0,
		last_message_at: r.last_message_at == null ? null : new Date(r.last_message_at).toISOString(),
	}));
	return {
		domains: config.domains,
		inboxes,
		totals: {
			inboxes: inboxes.length,
			inbound: inboxes.reduce((n, i) => n + i.inbound, 0),
			outbound: inboxes.reduce((n, i) => n + i.outbound, 0),
			errors: inboxes.reduce((n, i) => n + i.errors, 0),
		},
	};
}

export async function dailyStats(db: D1Database, days: number): Promise<{ days: number; buckets: DailyBucket[] }> {
	const n = Math.min(90, Math.max(1, Math.floor(days)));
	const since = Date.now() - n * 86400000;
	const { results } = await db
		.prepare(
			`SELECT
				strftime('%Y-%m-%d', received_at / 1000, 'unixepoch') AS day,
				SUM(CASE WHEN direction = 'inbound' THEN 1 ELSE 0 END) AS inbound,
				SUM(CASE WHEN direction = 'outbound' THEN 1 ELSE 0 END) AS outbound
			FROM messages
			WHERE received_at >= ?
			GROUP BY day
			ORDER BY day ASC`,
		)
		.bind(since)
		.all<{ day: string; inbound: number; outbound: number }>();
	const byDay = new Map((results ?? []).map((r) => [r.day, { inbound: Number(r.inbound) || 0, outbound: Number(r.outbound) || 0 }]));
	const buckets: DailyBucket[] = [];
	for (let i = n - 1; i >= 0; i--) {
		const d = new Date(Date.now() - i * 86400000);
		const day = d.toISOString().slice(0, 10);
		const hit = byDay.get(day) ?? { inbound: 0, outbound: 0 };
		buckets.push({ day, ...hit });
	}
	return { days: n, buckets };
}

export function corsHeaders(): Record<string, string> {
	return {
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Headers': 'Authorization, Content-Type',
		'Access-Control-Allow-Methods': 'GET, OPTIONS',
	};
}

export function dashboardSources(env: Env, requestUrl: string): string[] {
	const extra = String((env as { DASHBOARD_SOURCES?: string }).DASHBOARD_SOURCES ?? '')
		.split(',')
		.map((s) => s.trim().replace(/\/$/, ''))
		.filter(Boolean);
	const origin = new URL(requestUrl).origin;
	const seen = new Set<string>();
	const out: string[] = [];
	for (const u of extra.length ? extra : [origin]) {
		if (seen.has(u)) continue;
		seen.add(u);
		out.push(u);
	}
	return out;
}

const ICON = {
	overview:
		'<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="2" y="2" width="6" height="6" rx="1"/><rect x="10" y="2" width="6" height="6" rx="1"/><rect x="2" y="10" width="6" height="6" rx="1"/><rect x="10" y="10" width="6" height="6" rx="1"/></svg>',
	inboxes:
		'<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 6h12l-1 9H4L3 6z"/><path d="M3 6l6 5 6-5"/></svg>',
	metrics:
		'<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 14V8M8 14V4M13 14v-5"/></svg>',
	domains:
		'<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="9" cy="9" r="7"/><path d="M2 9h14M9 2c2.5 2 3.5 5 3.5 7s-1 5-3.5 7c-2.5-2-3.5-5-3.5-7s1-5 3.5-7z"/></svg>',
	keys: '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="7" cy="9" r="3"/><path d="M10 9h6M14 9v3"/></svg>',
	eye: '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>',
};

export function renderDashboard(sources: string[]): string {
	return DASHBOARD_HTML.replace('__SOURCES__', JSON.stringify(sources));
}

export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DearAgent</title>
<link rel="icon" id="app-favicon" href="/favicon.ico" type="image/x-icon">
<style>
  :root { color-scheme: dark; --bg:#101010; --panel:#1c1c1c; --line:#2a2a2a; --text:#f3f3f3; --muted:#9a9a9a; --sent:#3b82f6; --recv:#4ade80; --err:#f87171; --hover:#242424; }
  * { box-sizing: border-box; }
  html, body { margin:0; min-height:100%; font: 14px/1.45 ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  #app { min-height:100%; }
  .app-head { display:flex; align-items:center; gap:.75rem; padding: 1rem 1.5rem .35rem; }
  .home-link { display:inline-flex; align-items:center; gap:.65rem; color:var(--text); text-decoration:none; font-weight:600; letter-spacing:.02em; cursor:pointer; }
  .home-link:hover { color:#fff; }
  .home-link .mark { width:30px; height:30px; border-radius:8px; display:block; flex-shrink:0; }
  .tabs { display:flex; gap:2px; padding: .35rem 1.5rem .85rem; overflow-x:auto; border-bottom:1px solid var(--line); }
  .tabs button { display:inline-flex; align-items:center; gap:.45rem; background:transparent; border:0; color:var(--muted); padding:.55rem .75rem; border-radius:8px; cursor:pointer; font: inherit; white-space:nowrap; }
  .tabs button svg { flex-shrink:0; opacity:.9; }
  .tabs button:hover { background: var(--hover); color: var(--text); }
  .tabs button.on { background: var(--hover); color: var(--text); }
  main { padding: 1.25rem 1.5rem 3rem; }
  .crumb { color: var(--muted); font-size:.8rem; margin-bottom: .85rem; }
  h1 { font-size: 1.15rem; font-weight: 600; margin: 0 0 1rem; }
  .stats { display:grid; grid-template-columns: repeat(auto-fit, minmax(140px,1fr)); border:1px solid var(--line); border-radius:10px; overflow:hidden; background: var(--panel); margin-bottom:1rem; }
  .stat { padding:1rem 1.1rem; border-right:1px solid var(--line); }
  .stat:last-child { border-right:0; }
  .stat b { display:block; font-size:1.6rem; font-weight:600; }
  .stat span { color:var(--muted); font-size:.8rem; display:flex; align-items:center; gap:.4rem; }
  .dot { width:8px; height:8px; border-radius:2px; }
  .chart { border:1px solid var(--line); border-radius:10px; background: var(--panel); padding:1rem 1rem .4rem; margin-bottom:1rem; }
  .pies { display:grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap:1.25rem; margin-bottom:1.25rem; }
  .pie-card { border:1px solid var(--line); border-radius:10px; background: var(--panel); padding:1.1rem 1.15rem; }
  .pie-card h2 { margin:0 0 .85rem; font-size:.85rem; font-weight:600; color:var(--muted); letter-spacing:.03em; text-transform:uppercase; }
  .pie-body { display:flex; flex-wrap:wrap; gap:1rem 1.25rem; align-items:center; }
  .pie-body svg { flex-shrink:0; width:224px; height:224px; max-width:100%; }
  .pie-legend { display:grid; grid-template-columns: auto auto auto; column-gap:.45rem; row-gap:.28rem; align-items:center; list-style:none; margin:0; padding:0; font-size:.86rem; color:var(--muted); width:max-content; max-width:100%; flex:0 1 auto; }
  .pie-legend li { display:contents; }
  .pie-legend .swatch { width:10px; height:10px; border-radius:2px; }
  .pie-legend .name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text); min-width:0; max-width:11rem; }
  .pie-legend .pct { text-align:right; font-variant-numeric:tabular-nums; color:var(--muted); white-space:nowrap; }
  .pie-empty { color:var(--muted); font-size:.85rem; padding:.5rem 0; }
  .table-wrap { width:100%; overflow-x:auto; -webkit-overflow-scrolling:touch; margin-bottom:1rem; }
  table { width:100%; min-width:520px; border-collapse:collapse; background:var(--panel); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  #page-domains table { min-width:360px; }
  th, td { text-align:left; padding:.7rem .9rem; border-bottom:1px solid var(--line); }
  th { color:var(--muted); font-size:.72rem; font-weight:600; letter-spacing:.04em; text-transform:uppercase; }
  th.sortable { cursor:pointer; user-select:none; white-space:nowrap; }
  th.sortable:hover { color:var(--text); }
  th.sortable .arrow { display:inline-block; min-width:.85em; margin-left:.2rem; color:var(--text); opacity:.6; font-size:.7rem; }
  .num { text-align:right; font-variant-numeric:tabular-nums; }
  tr:last-child td { border-bottom:0; }
  .pill { display:inline-flex; align-items:center; gap:.35rem; font-size:.8rem; color:#86efac; }
  .pill i { width:7px; height:7px; background:#4ade80; border-radius:1px; display:inline-block; }
  .sent { color: var(--sent); } .recv { color: var(--recv); }
  .err { color: var(--err); margin:.5rem 0 1rem; }
  form#gate { display:grid; gap:.55rem; max-width:640px; }
  .row { display:flex; gap:.5rem; align-items:center; }
  .row label { min-width:6.5rem; color:var(--muted); }
  input { flex:1; background:#141414; border:1px solid var(--line); color:var(--text); border-radius:8px; padding:.55rem .75rem; }
  .pw-wrap { flex:1; position:relative; display:flex; align-items:center; }
  .pw-wrap input { width:100%; padding-right:2.2rem; }
  .pw-eye { position:absolute; right:.35rem; top:50%; transform:translateY(-50%); background:transparent; border:0; color:var(--muted); cursor:pointer; padding:.25rem; border-radius:6px; opacity:0; transition: opacity .12s ease; display:grid; place-items:center; }
  .pw-wrap:hover .pw-eye, .pw-wrap:focus-within .pw-eye, .pw-eye:focus { opacity:1; }
  @media (hover: none) { .pw-eye { opacity:1; } }
  .pw-eye:hover { color:var(--text); background:var(--hover); }
  .actions { display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; margin:.25rem 0; }
  .go { background:#f4f4f5; color:#111; border:0; border-radius:8px; padding:.55rem .9rem; font-weight:600; cursor:pointer; }
  .ghost { background:transparent; border:1px solid var(--line); color:var(--muted); border-radius:8px; padding:.55rem .9rem; cursor:pointer; font:inherit; }
  .ghost:hover { color:var(--text); background:var(--hover); }
  th.act, td.act { width:2.4rem; text-align:right; padding-right:.55rem; }
  .kebab { position:relative; display:inline-flex; }
  .kebab > button { background:transparent; border:0; color:var(--muted); cursor:pointer; padding:.15rem .4rem; border-radius:6px; font: 1.05rem/1 ui-sans-serif, system-ui, sans-serif; letter-spacing:.08em; }
  .kebab > button:hover, .kebab.open > button { background:var(--hover); color:var(--text); }
  .menu { display:none; position:absolute; right:0; top:calc(100% + 2px); background:#1c1c1c; border:1px solid var(--line); border-radius:8px; min-width:148px; z-index:20; padding:.25rem; box-shadow:0 8px 24px #0008; }
  .kebab.open .menu { display:block; }
  .menu button { display:block; width:100%; text-align:left; background:0; border:0; color:var(--text); padding:.45rem .65rem; border-radius:6px; cursor:pointer; font: inherit; }
  .menu button:hover { background:var(--hover); }
  dialog { border:1px solid var(--line); border-radius:12px; background:var(--panel); color:var(--text); padding:1.1rem 1.2rem; width:min(480px, calc(100vw - 2rem)); }
  dialog::backdrop { background:#0009; }
  dialog h1 { margin-bottom:.35rem; }
  dialog .addr { color:var(--muted); margin:0 0 .85rem; font-size:.85rem; }
  dialog menu { display:flex; gap:.5rem; justify-content:flex-end; margin:1rem 0 0; padding:0; }
  dialog .preview-list { margin:.55rem 0 0; padding-left:1.1rem; color:var(--muted); font-size:.85rem; }
  dialog .preview-list li { margin:.2rem 0; }
  .check { display:flex; align-items:center; gap:.5rem; margin:.75rem 0 .25rem; color:var(--text); font-size:.9rem; }
  .page { display:none; }
  .page.on { display:block; }
  .empty { color:var(--muted); padding:1.5rem; }
  #folder-picker { display:none; }
</style>
<script>
try {
  if (localStorage.getItem('in_sidebar') === 'open'
      && !window.matchMedia('(max-width: 640px)').matches) {
    document.documentElement.classList.add('rail-open');
  }
} catch (e) {}
</script>
<script>
(function () {
  var onAsxer = /(?:^|\\.)asxer\\.app$/i.test(location.hostname);
  var base = onAsxer ? '' : 'https://in.asxer.app';
  window.__IN_SHELL_BASE__ = base;
  window.__IN_HOME__ = onAsxer ? '/' : 'https://in.asxer.app/';
  var icon = document.createElement('link');
  icon.rel = 'icon';
  icon.href = base + '/in-icon.png';
  document.head.appendChild(icon);
  var apple = document.createElement('link');
  apple.rel = 'apple-touch-icon';
  apple.href = base + '/apple-touch-icon.png';
  document.head.appendChild(apple);
  var s = document.createElement('script');
  s.src = base + '/_shell/sidebar.js';
  s.defer = true;
  document.head.appendChild(s);
  var css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = base + '/_shell/rail.css';
  css.id = 'in-shell-rail-css';
  document.head.appendChild(css);
})();
</script>
</head>
<body>
<div id="app">
  <div class="app-head">
    <a class="home-link" id="home-link" href="/" title="Home">
      <img class="mark" id="home-mark" src="/in-icon.png" alt="" width="30" height="30">
      <span>DearAgent</span>
    </a>
  </div>
  <nav class="tabs" id="tabs" aria-label="DearAgent sections">
    <button type="button" data-page="overview" class="on">` +
	ICON.overview +
	`<span>Overview</span></button>
    <button type="button" data-page="inboxes">` +
	ICON.inboxes +
	`<span>Inboxes</span></button>
    <button type="button" data-page="metrics">` +
	ICON.metrics +
	`<span>Metrics</span></button>
    <button type="button" data-page="domains">` +
	ICON.domains +
	`<span>Domains</span></button>
    <button type="button" data-page="keys">` +
	ICON.keys +
	`<span>Keys</span></button>
  </nav>
  <main>
    <div class="crumb" id="crumb">Dashboard · Overview</div>
    <p class="err" id="err" hidden></p>
    <section class="page on" id="page-overview">
      <div class="stats" id="ov-stats"></div>
      <div class="chart" id="ov-chart"></div>
      <h1>Top 10 agents</h1>
      <div class="pies" id="ov-pies"></div>
    </section>
    <section class="page" id="page-inboxes">
      <div class="table-wrap"><table>
        <thead><tr>
          <th class="sortable" data-sort-group="inbox" data-sort="address">Email</th>
          <th class="sortable num" data-sort-group="inbox" data-sort="inbound">In</th>
          <th class="sortable num" data-sort-group="inbox" data-sort="outbound">Out</th>
          <th class="sortable" data-sort-group="inbox" data-sort="grain">Grain</th>
          <th class="sortable" data-sort-group="inbox" data-sort="last">Last message</th>
          <th class="act"></th>
        </tr></thead>
        <tbody id="tb-inboxes"></tbody>
      </table></div>
    </section>
    <section class="page" id="page-metrics">
      <div class="stats" id="mx-stats"></div>
      <div class="chart" id="mx-chart"></div>
      <h1>Share by agent</h1>
      <div class="pies" id="mx-pies"></div>
      <h1>By address</h1>
      <div class="table-wrap"><table>
        <thead><tr>
          <th class="sortable" data-sort-group="inbox" data-sort="address" aria-sort="ascending">Email</th>
          <th class="sortable num" data-sort-group="inbox" data-sort="inbound">In</th>
          <th class="sortable num" data-sort-group="inbox" data-sort="inPct">In %</th>
          <th class="sortable num" data-sort-group="inbox" data-sort="outbound">Out</th>
          <th class="sortable num" data-sort-group="inbox" data-sort="outPct">Out %</th>
          <th class="sortable" data-sort-group="inbox" data-sort="grain">Grain</th>
          <th class="sortable" data-sort-group="inbox" data-sort="last">Last message</th>
          <th class="act"></th>
        </tr></thead>
        <tbody id="tb-metrics"></tbody>
      </table></div>
    </section>
    <section class="page" id="page-domains">
      <div class="table-wrap"><table>
        <thead><tr>
          <th class="sortable" data-sort-group="domain" data-sort="domain" aria-sort="ascending">Domain</th>
          <th class="sortable" data-sort-group="domain" data-sort="grain">Grain</th>
          <th class="sortable" data-sort-group="domain" data-sort="status">Status</th>
          <th class="sortable num" data-sort-group="domain" data-sort="n">Inboxes</th>
        </tr></thead>
        <tbody id="tb-domains"></tbody>
      </table></div>
    </section>
    <section class="page" id="page-keys">
      <h1>Keys</h1>
      <p class="crumb" style="margin-top:0">One Bearer token per Worker. Stored in this browser (localStorage) so new tabs keep them. Import never uploads keys.</p>
      <form id="gate"></form>
      <input id="folder-picker" type="file" webkitdirectory multiple tabindex="-1" aria-hidden="true">
    </section>
  </main>
</div>
<dialog id="edit-inbox">
  <form id="edit-inbox-form">
    <h1>Edit label</h1>
    <p class="addr" id="edit-inbox-addr"></p>
    <div class="row"><label for="edit-inbox-name">Label</label><input id="edit-inbox-name" maxlength="200" placeholder="Display name"></div>
    <menu>
      <button class="ghost" type="button" id="edit-inbox-cancel">Cancel</button>
      <button class="go" type="submit">Save</button>
    </menu>
  </form>
</dialog>
<dialog id="import-preview">
  <form id="import-preview-form">
    <h1>Import keys from folder</h1>
    <p class="addr" id="import-summary"></p>
    <label class="check"><input type="checkbox" id="import-keep" checked> Keep existing filled keys (skip replace)</label>
    <ul class="preview-list" id="import-details"></ul>
    <menu>
      <button class="ghost" type="button" id="import-cancel">Cancel</button>
      <button class="go" type="submit">Fill boxes</button>
    </menu>
  </form>
</dialog>
<script>
const SOURCES = __SOURCES__;
const STORE = 'dearagent_keys';
const err = document.getElementById('err');
const EYE_SVG = ` +
	JSON.stringify(ICON.eye) +
	`;
let STATE = { stats: [], buckets: [], domains: [] };
let SORT = { key: 'address', dir: 1 };
let SORT_DOMAIN = { key: 'domain', dir: 1 };
let PENDING_IMPORT = null;
const PIE_COLORS = ['#3b82f6','#4ade80','#f59e0b','#f87171','#22d3ee','#a3e635','#fb7185','#38bdf8','#fbbf24','#94a3b8','#64748b'];
(function bootHome() {
  const home = window.__IN_HOME__ || '/';
  const base = window.__IN_SHELL_BASE__ || '';
  const link = document.getElementById('home-link');
  const mark = document.getElementById('home-mark');
  link.href = home;
  link.title = 'Home';
  mark.src = base + '/in-icon.png';
})();
function grainName(url) {
  const h = new URL(url).hostname;
  const m = /^dearagent(?:-(.+))?\\.dnafractals\\.workers\\.dev$/.exec(h);
  if (m) return (m[1]) ? m[1] : 'arnie';
  const m2 = /^dearagent(?:-([a-z0-9]+))?\\./i.exec(h);
  return (m2 && m2[1]) ? m2[1] : 'arnie';
}
function normName(s) {
  return String(s || '').toLowerCase().replace(/[\\s\\-_]+/g, '');
}
function keys() {
  try {
    const local = JSON.parse(localStorage.getItem(STORE) || '{}');
    if (local && Object.keys(local).length) return local;
    const sess = JSON.parse(sessionStorage.getItem(STORE) || '{}');
    if (sess && Object.keys(sess).length) {
      localStorage.setItem(STORE, JSON.stringify(sess));
      return sess;
    }
    return {};
  } catch { return {}; }
}
function saveKeys(map) { localStorage.setItem(STORE, JSON.stringify(map)); }
function showErr(m) { err.hidden = !m; err.textContent = m || ''; }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function keyActionsHtml() {
  return '<div class="actions">' +
    '<button class="go" type="submit">Save keys</button>' +
    '<button class="ghost" type="button" data-act="import-folder">Import keys from folder</button>' +
    '</div>';
}
function pwRow(url, i, value) {
  return '<div class="row"><label for="k' + i + '">' + escapeHtml(grainName(url)) + '</label>' +
    '<div class="pw-wrap">' +
    '<input id="k' + i + '" data-url="' + escapeHtml(url) + '" type="password" autocomplete="off" spellcheck="false" placeholder="API_KEY" value="' + escapeHtml(value || '') + '">' +
    '<button type="button" class="pw-eye" aria-label="Show key" title="Show key">' + EYE_SVG + '</button>' +
    '</div></div>';
}
function drawGate() {
  const stored = keys();
  document.getElementById('gate').innerHTML =
    keyActionsHtml() +
    SOURCES.map((url, i) => pwRow(url, i, stored[url] || '')).join('') +
    keyActionsHtml();
}
function extractKeyText(raw) {
  const text = String(raw || '').replace(/^\\uFEFF/, '');
  const lines = text.split(/\\r?\\n/);
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.charAt(0) === '#') continue;
    return t;
  }
  return '';
}
function isLikelyTextFile(file) {
  if (file.size >= 4096) return false;
  const name = file.name || '';
  if (name.startsWith('.')) return false;
  const type = (file.type || '').toLowerCase();
  if (type && !(type.startsWith('text/') || type === 'application/json' || type === 'application/octet-stream' || type === '')) return false;
  if (/\\.(png|jpe?g|gif|webp|pdf|zip|gz|tar|woff2?|ttf|eot|mp[34]|mov|webm|exe|dll|so|dylib)$/i.test(name)) return false;
  return true;
}
function stemOf(path) {
  const base = String(path || '').split(/[/\\\\]/).pop() || '';
  return base.replace(/\\.[^.]+$/, '');
}
function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsText(file);
  });
}
async function planImport(fileList) {
  const agents = SOURCES.map((url) => ({ url, name: grainName(url), norm: normName(grainName(url)) }));
  const byNorm = new Map();
  for (const a of agents) {
    if (!byNorm.has(a.norm)) byNorm.set(a.norm, a);
  }
  const stored = keys();
  const fill = [];
  const replace = [];
  const unmatchedFiles = [];
  const matchedNorms = new Set();
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (!isLikelyTextFile(file)) continue;
    const stem = stemOf(file.webkitRelativePath || file.name);
    const norm = normName(stem);
    if (!norm) continue;
    const agent = byNorm.get(norm);
    if (!agent) {
      unmatchedFiles.push(stem);
      continue;
    }
    let raw;
    try { raw = await readFileText(file); } catch { continue; }
    const key = extractKeyText(raw);
    if (!key) continue;
    matchedNorms.add(agent.norm);
    const existing = !!(stored[agent.url] || '').trim();
    const item = { url: agent.url, name: agent.name, key: key, existing: existing };
    if (existing) replace.push(item); else fill.push(item);
  }
  const unmatchedAgents = agents.filter((a) => !matchedNorms.has(a.norm)).map((a) => a.name);
  return { fill, replace, unmatchedAgents, unmatchedFiles };
}
function openImportPreview(plan) {
  PENDING_IMPORT = plan;
  const fillN = plan.fill.length;
  const replaceN = plan.replace.length;
  document.getElementById('import-summary').textContent =
    'Will fill ' + fillN +
    (replaceN ? '; already filled will replace ' + replaceN : '') +
    '.';
  const keep = document.getElementById('import-keep');
  keep.checked = true;
  const ul = document.getElementById('import-details');
  ul.innerHTML = '';
  function add(label, names) {
    if (!names.length) return;
    const li = document.createElement('li');
    li.textContent = label + names.join(', ');
    ul.appendChild(li);
  }
  add('Will fill: ', plan.fill.map((x) => x.name));
  add('Will replace: ', plan.replace.map((x) => x.name));
  add('No file for: ', plan.unmatchedAgents);
  add('Files matched no agent: ', plan.unmatchedFiles);
  if (!fillN && !replaceN) {
    document.getElementById('import-summary').textContent = 'No matching key files found.';
  }
  document.getElementById('import-preview').showModal();
}
function applyImport() {
  if (!PENDING_IMPORT) return;
  const keepExisting = document.getElementById('import-keep').checked;
  const byUrl = new Map();
  for (const item of PENDING_IMPORT.fill) byUrl.set(item.url, item.key);
  for (const item of PENDING_IMPORT.replace) {
    if (keepExisting) continue;
    byUrl.set(item.url, item.key);
  }
  for (const input of document.querySelectorAll('#gate input[data-url]')) {
    if (!byUrl.has(input.dataset.url)) continue;
    input.value = byUrl.get(input.dataset.url);
  }
  PENDING_IMPORT = null;
  document.getElementById('import-preview').close();
  showErr('Boxes filled from folder. Review, then Save keys.');
}
function niceMax(raw) {
  const n = Math.max(1, Number(raw) || 1);
  if (n <= 4) return 4;
  const exp = Math.pow(10, Math.floor(Math.log10(n)));
  const m = n / exp;
  const nice = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return nice * exp;
}
function drawChart(el, buckets, title) {
  const w = 920, h = 220, padL = 48, padR = 12, padT = 12, padB = 28;
  const n = buckets.length || 1;
  const slot = (w - padL - padR) / n;
  const bar = Math.max(2, (slot - 3) / 2);
  let rawMax = 1;
  for (const b of buckets) rawMax = Math.max(rawMax, b.inbound, b.outbound);
  const max = niceMax(rawMax);
  const plot = h - padT - padB;
  let grid = '';
  let yLabels = '';
  for (let g = 0; g <= 4; g++) {
    const y = padT + (plot * g) / 4;
    const val = Math.round((max * (4 - g)) / 4);
    grid += '<line x1="' + padL + '" x2="' + (w - padR) + '" y1="' + y + '" y2="' + y + '" stroke="#1c1c1c"/>';
    yLabels += '<text x="' + (padL - 8) + '" y="' + (y + 4) +
      '" text-anchor="end" fill="#9a9a9a" font-size="11">' + val + '</text>';
  }
  let bars = '';
  buckets.forEach((b, i) => {
    const x = padL + i * slot;
    const inH = (b.inbound / max) * plot;
    const outH = (b.outbound / max) * plot;
    bars += '<rect x="' + x + '" y="' + (h - padB - outH) + '" width="' + bar + '" height="' + outH + '" fill="#3b82f6" rx="1"/>';
    bars += '<rect x="' + (x + bar + 1) + '" y="' + (h - padB - inH) + '" width="' + bar + '" height="' + inH + '" fill="#4ade80" rx="1"/>';
  });
  const ticks = [0, Math.floor((n - 1) / 3), Math.floor((2 * (n - 1)) / 3), n - 1];
  let labels = '';
  for (const i of ticks) {
    const b = buckets[i]; if (!b) continue;
    const x = padL + i * slot;
    const t = b.day.slice(5);
    labels += '<text x="' + x + '" y="' + (h - 8) + '" fill="#737373" font-size="11">' + escapeHtml(t) + '</text>';
  }
  el.innerHTML = '<div style="color:#737373;font-size:.78rem;margin:0 0 .5rem">' + escapeHtml(title) +
    ' · <span style="color:#3b82f6">■ sent</span> · <span style="color:#4ade80">■ received</span></div>' +
    '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="240">' + grid + yLabels + bars + labels + '</svg>';
}
function statBox(n, label, color) {
  return '<div class="stat"><span><i class="dot" style="background:' + color + '"></i>' + label + '</span><b>' + n + '</b></div>';
}
function fmtPct(n) {
  if (!Number.isFinite(n) || n <= 0) return '0%';
  if (n >= 10) return Math.round(n) + '%';
  return (Math.round(n * 10) / 10) + '%';
}
function agentRows() {
  const map = new Map();
  for (const s of STATE.stats) {
    const cur = map.get(s.grain) || { name: s.grain, inbound: 0, outbound: 0, errors: 0 };
    for (const i of s.data.inboxes || []) {
      cur.inbound += i.inbound || 0;
      cur.outbound += i.outbound || 0;
      cur.errors += i.errors || 0;
    }
    map.set(s.grain, cur);
  }
  return [...map.values()];
}
function topSlices(rows, key, limit) {
  const sorted = [...rows].sort((a, b) => (b[key] - a[key]));
  const positive = sorted.filter((r) => (r[key] || 0) > 0);
  const top = positive.slice(0, limit);
  const total = sorted.reduce((n, r) => n + (r[key] || 0), 0);
  const topSum = top.reduce((n, r) => n + (r[key] || 0), 0);
  const slices = top.map((r) => ({ label: r.name, value: r[key] || 0 }));
  const other = total - topSum;
  if (other > 0) slices.push({ label: 'Other', value: other });
  // Legend + arcs: highest % first; Other sits in true % order, not pinned last.
  slices.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return { slices: slices, total: total };
}
function drawPie(container, title, slices, total) {
  const card = document.createElement('div');
  card.className = 'pie-card';
  card.innerHTML = '<h2>' + escapeHtml(title) + '</h2>';
  if (!total || !slices.length) {
    card.innerHTML += '<div class="pie-empty">No data yet</div>';
    container.appendChild(card);
    return;
  }
  const size = 224, r = 88, cx = 112, cy = 112, stroke = 36;
  const c = 2 * Math.PI * r;
  let offset = 0;
  let arcs = '';
  slices.forEach((s, i) => {
    const frac = s.value / total;
    const len = Math.max(0.01, frac * c);
    const color = PIE_COLORS[i % PIE_COLORS.length];
    arcs += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r +
      '" fill="none" stroke="' + color + '" stroke-width="' + stroke + '" stroke-dasharray="' +
      len.toFixed(2) + ' ' + (c - len).toFixed(2) +
      '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')"/>';
    offset += len;
  });
  const body = document.createElement('div');
  body.className = 'pie-body';
  body.innerHTML = '<svg viewBox="0 0 ' + size + ' ' + size + '" width="224" height="224" aria-hidden="true">' +
    '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#1c1c1c" stroke-width="' + stroke + '"/>' +
    arcs + '</svg>';
  const ul = document.createElement('ul');
  ul.className = 'pie-legend';
  slices.forEach((s, i) => {
    const li = document.createElement('li');
    const pct = (s.value / total) * 100;
    li.innerHTML = '<span class="swatch" style="background:' + PIE_COLORS[i % PIE_COLORS.length] +
      '"></span><span class="name" title="' + escapeHtml(s.label) + '">' + escapeHtml(s.label) +
      '</span><span class="pct">' + fmtPct(pct) + '</span>';
    ul.appendChild(li);
  });
  body.appendChild(ul);
  card.appendChild(body);
  container.appendChild(card);
}
function paintPies(el, includeErrors) {
  el.innerHTML = '';
  const agents = agentRows();
  const recv = topSlices(agents, 'inbound', 10);
  const sent = topSlices(agents, 'outbound', 10);
  drawPie(el, 'Receiving', recv.slices, recv.total);
  drawPie(el, 'Sending', sent.slices, sent.total);
  if (includeErrors) {
    const err = topSlices(agents, 'errors', 10);
    drawPie(el, 'Errors', err.slices, err.total);
  }
}
function inboxRows() {
  let sent = 0, recv = 0;
  const rows = [];
  for (const s of STATE.stats) {
    for (const i of s.data.inboxes || []) {
      sent += i.outbound || 0;
      recv += i.inbound || 0;
      rows.push({
        url: s.url,
        grain: s.grain,
        address: i.address,
        display_name: i.display_name || '',
        label: i.display_name ? i.display_name + ' · ' + i.address : i.address,
        inbound: i.inbound || 0,
        outbound: i.outbound || 0,
        errors: i.errors || 0,
        last: i.last_message_at || ''
      });
    }
  }
  for (const r of rows) {
    r.inPct = recv ? (r.inbound / recv) * 100 : 0;
    r.outPct = sent ? (r.outbound / sent) * 100 : 0;
  }
  const key = SORT.key, dir = SORT.dir;
  rows.sort(function (a, b) {
    if (key === 'inbound' || key === 'outbound' || key === 'inPct' || key === 'outPct' || key === 'errors') {
      return ((a[key] || 0) - (b[key] || 0)) * dir;
    }
    return String(a[key] || '').localeCompare(String(b[key] || ''), undefined, { sensitivity: 'base' }) * dir;
  });
  return { rows: rows, sent: sent, recv: recv };
}
function paintInboxTable(tbody, withPct) {
  tbody.innerHTML = '';
  const packed = inboxRows();
  const rows = packed.rows;
  const cols = withPct ? 8 : 6;
  if (!rows.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td colspan="' + cols + '" class="empty">No inboxes yet</td>';
    tbody.appendChild(tr);
    return;
  }
  for (const i of rows) {
    const last = i.last ? new Date(i.last).toISOString().replace('T',' ').slice(0,16)+'Z' : '—';
    const tr = document.createElement('tr');
    let html = '<td>' + escapeHtml(i.label) + '</td><td class="recv num">' + i.inbound + '</td>';
    if (withPct) html += '<td class="recv num">' + fmtPct(i.inPct) + '</td>';
    html += '<td class="sent num">' + i.outbound + '</td>';
    if (withPct) html += '<td class="sent num">' + fmtPct(i.outPct) + '</td>';
    html += '<td>' + escapeHtml(i.grain) + '</td><td>' + last +
      '</td><td class="act"><div class="kebab">' +
      '<button type="button" aria-label="Actions" data-act="menu">⋮</button>' +
      '<div class="menu"><button type="button" data-act="edit">Edit label</button></div></div></td>';
    tr.innerHTML = html;
    const kebab = tr.querySelector('.kebab');
    kebab.dataset.url = i.url;
    kebab.dataset.address = i.address;
    kebab.dataset.name = i.display_name;
    tbody.appendChild(tr);
  }
}
function markSortHeaders() {
  document.querySelectorAll('th.sortable').forEach(function (th) {
    const group = th.getAttribute('data-sort-group') || 'inbox';
    const state = group === 'domain' ? SORT_DOMAIN : SORT;
    const on = th.getAttribute('data-sort') === state.key;
    th.setAttribute('aria-sort', on ? (state.dir === 1 ? 'ascending' : 'descending') : 'none');
    let arrow = th.querySelector('.arrow');
    if (!arrow) {
      arrow = document.createElement('span');
      arrow.className = 'arrow';
      th.appendChild(arrow);
    }
    arrow.textContent = on ? (state.dir === 1 ? '▲' : '▼') : '';
  });
}
function paintDomains() {
  const db = document.getElementById('tb-domains');
  db.innerHTML = '';
  const key = SORT_DOMAIN.key, dir = SORT_DOMAIN.dir;
  const rows = [...STATE.domains].sort(function (a, b) {
    if (key === 'n') return (a.n - b.n) * dir;
    return String(a[key] || '').localeCompare(String(b[key] || ''), undefined, { sensitivity: 'base' }) * dir;
  });
  for (const d of rows) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td>' + escapeHtml(d.domain) + '</td><td>' + escapeHtml(d.grain) +
      '</td><td><span class="pill"><i></i>' + escapeHtml(d.status) + '</span></td><td class="num">' + d.n + '</td>';
    db.appendChild(tr);
  }
}
function render() {
  const stats = STATE.stats;
  const buckets = STATE.buckets;
  let sent = 0, recv = 0, errs = 0, n = 0;
  const domainMap = new Map();
  for (const s of stats) {
    for (const d of s.data.domains || []) {
      const cur = domainMap.get(d) || { domain: d, grain: s.grain, status: 'Verified', n: 0 };
      domainMap.set(d, cur);
    }
    for (const i of s.data.inboxes || []) {
      n++; sent += i.outbound || 0; recv += i.inbound || 0; errs += i.errors || 0;
      const dom = (i.address.split('@')[1] || '').toLowerCase();
      if (dom) {
        const cur = domainMap.get(dom) || { domain: dom, grain: s.grain, status: 'Verified', n: 0 };
        cur.n++; domainMap.set(dom, cur);
      }
    }
  }
  STATE.domains = [...domainMap.values()];
  paintInboxTable(document.getElementById('tb-inboxes'), false);
  paintInboxTable(document.getElementById('tb-metrics'), true);
  paintDomains();
  markSortHeaders();
  document.getElementById('ov-stats').innerHTML =
    statBox(sent, 'Messages sent', '#3b82f6') + statBox(recv, 'Messages received', '#4ade80') +
    statBox(n, 'Inboxes', '#a1a1aa') + statBox(stats.length, 'Workers', '#a1a1aa');
  document.getElementById('mx-stats').innerHTML =
    statBox(sent, 'Sent', '#3b82f6') + statBox(recv, 'Received', '#4ade80') +
    statBox(errs, 'Errors', '#f87171') + statBox(stats.length, 'Workers', '#a1a1aa');
  const last14 = buckets.slice(-14);
  drawChart(document.getElementById('ov-chart'), last14, 'Last 14 days');
  drawChart(document.getElementById('mx-chart'), buckets, 'Last 30 days');
  paintPies(document.getElementById('ov-pies'), true);
  paintPies(document.getElementById('mx-pies'), true);
}
function showPage(id) {
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.id === 'page-' + id));
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.page === id));
  const names = { overview:'Overview', inboxes:'Inboxes', metrics:'Metrics', domains:'Domains', keys:'Keys' };
  document.getElementById('crumb').textContent = 'Dashboard · ' + (names[id] || id);
}
async function load() {
  const stored = keys();
  const missing = SOURCES.filter((u) => !stored[u]);
  drawGate();
  showErr('Loading…');
  const stats = [];
  const days = [];
  const problems = missing.map((url) => grainName(url) + ': missing key');
  const bad = [];
  await Promise.all(SOURCES.map(async (url) => {
    if (!stored[url]) return;
    const hdr = { Authorization: 'Bearer ' + stored[url] };
    const signal = AbortSignal.timeout(20000);
    try {
      const [sRes, dRes] = await Promise.all([
        fetch(url + '/stats', { headers: hdr, signal: signal }),
        fetch(url + '/stats/daily?days=30', { headers: hdr, signal: signal }),
      ]);
      if (sRes.status === 401 || dRes.status === 401) {
        bad.push(url);
        problems.push(grainName(url) + ': bad key');
        return;
      }
      if (!sRes.ok || !dRes.ok) { problems.push(grainName(url) + ': HTTP ' + sRes.status); return; }
      const data = await sRes.json();
      const daily = await dRes.json();
      stats.push({ grain: grainName(url), url: url, data: data });
      days.push(daily);
    } catch (e) {
      problems.push(grainName(url) + ': no response');
    }
  }));
  if (bad.length) {
    for (const url of bad) delete stored[url];
    saveKeys(stored);
    drawGate();
  }
  if (!stats.length) { showPage('keys'); showErr(problems.join(' · ') || 'Paste each Worker API_KEY, then Save keys.'); return; }
  showErr(problems.join(' · '));
  const merged = new Map();
  for (const d of days) {
    for (const b of d.buckets || []) {
      const cur = merged.get(b.day) || { day: b.day, inbound: 0, outbound: 0 };
      cur.inbound += b.inbound; cur.outbound += b.outbound;
      merged.set(b.day, cur);
    }
  }
  STATE = { stats, buckets: [...merged.values()].sort((a,b) => a.day.localeCompare(b.day)) };
  render();
  if (document.querySelector('#tabs button.on').dataset.page === 'keys') showPage('overview');
}
document.getElementById('gate').addEventListener('submit', (e) => {
  e.preventDefault();
  const map = {};
  for (const input of document.querySelectorAll('#gate input[data-url]')) {
    const k = input.value.trim();
    if (k) map[input.dataset.url] = k;
  }
  saveKeys(map);
  load();
});
document.getElementById('gate').addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('[data-act="import-folder"]');
  if (!btn) return;
  e.preventDefault();
  const picker = document.getElementById('folder-picker');
  picker.value = '';
  picker.click();
});
document.getElementById('gate').addEventListener('mouseover', (e) => {
  const eye = e.target.closest && e.target.closest('.pw-eye');
  if (!eye) return;
  const input = eye.parentElement && eye.parentElement.querySelector('input[data-url]');
  if (input) input.type = 'text';
});
document.getElementById('gate').addEventListener('mouseout', (e) => {
  const eye = e.target.closest && e.target.closest('.pw-eye');
  if (!eye) return;
  const related = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.pw-eye') : null;
  if (related === eye) return;
  const input = eye.parentElement && eye.parentElement.querySelector('input[data-url]');
  if (input) input.type = 'password';
});
document.getElementById('folder-picker').addEventListener('change', async (e) => {
  const files = e.target.files;
  if (!files || !files.length) return;
  try {
    const plan = await planImport(files);
    openImportPreview(plan);
  } catch {
    showErr('Could not read folder locally.');
  } finally {
    e.target.value = '';
  }
});
document.getElementById('import-cancel').addEventListener('click', () => {
  PENDING_IMPORT = null;
  document.getElementById('import-preview').close();
});
document.getElementById('import-preview-form').addEventListener('submit', (e) => {
  e.preventDefault();
  applyImport();
});
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showPage(b.dataset.page)));
function closeKebabs() {
  document.querySelectorAll('.kebab.open').forEach((el) => el.classList.remove('open'));
}
function openEditInbox(url, address, name) {
  closeKebabs();
  const dlg = document.getElementById('edit-inbox');
  dlg.dataset.url = url;
  dlg.dataset.address = address;
  document.getElementById('edit-inbox-addr').textContent = address;
  document.getElementById('edit-inbox-name').value = name || '';
  dlg.showModal();
  document.getElementById('edit-inbox-name').focus();
}
document.addEventListener('click', function (e) {
  const btn = e.target.closest && e.target.closest('[data-act]');
  if (btn) {
    const act = btn.getAttribute('data-act');
    if (act === 'import-folder') return;
    e.preventDefault();
    e.stopPropagation();
    const kebab = btn.closest('.kebab');
    if (act === 'menu') {
      const open = kebab.classList.contains('open');
      closeKebabs();
      if (!open) kebab.classList.add('open');
      return;
    }
    if (act === 'edit' && kebab) {
      openEditInbox(kebab.dataset.url, kebab.dataset.address, kebab.dataset.name);
      return;
    }
  }
  closeKebabs();
  const th = e.target.closest && e.target.closest('th.sortable');
  if (!th) return;
  const key = th.getAttribute('data-sort');
  const group = th.getAttribute('data-sort-group') || 'inbox';
  const state = group === 'domain' ? SORT_DOMAIN : SORT;
  if (state.key === key) state.dir *= -1;
  else {
    state.key = key;
    state.dir = (key === 'inbound' || key === 'outbound' || key === 'inPct' || key === 'outPct' || key === 'last' || key === 'n' || key === 'errors') ? -1 : 1;
  }
  render();
});
document.getElementById('edit-inbox-cancel').addEventListener('click', () => document.getElementById('edit-inbox').close());
document.getElementById('edit-inbox-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const dlg = document.getElementById('edit-inbox');
  const url = dlg.dataset.url;
  const address = dlg.dataset.address;
  const name = document.getElementById('edit-inbox-name').value.trim();
  const key = keys()[url];
  if (!url || !address || !key) { showErr('Missing grain key for this inbox'); return; }
  const res = await fetch(url + '/inboxes/' + encodeURIComponent(address), {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ display_name: name || null })
  });
  if (!res.ok) { showErr('Could not save label (' + res.status + ')'); return; }
  showErr('');
  for (const s of STATE.stats) {
    if (s.url !== url) continue;
    for (const i of s.data.inboxes || []) {
      if (i.address === address) i.display_name = name || null;
    }
  }
  dlg.close();
  render();
});
function rewriteShellAssets() {
  const base = window.__IN_SHELL_BASE__ || '';
  if (!base) return;
  document.querySelectorAll('#roomRail img[src^="/"], img.footer-in-icon[src^="/"]').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (src.startsWith('/') && !src.startsWith('//')) img.setAttribute('src', base + src);
  });
  document.querySelectorAll('link[href="/_shell/rail.css"]').forEach((link) => {
    if (link.id === 'in-shell-rail-css-local') return;
    link.remove();
  });
}
rewriteShellAssets();
const railWatch = new MutationObserver(rewriteShellAssets);
railWatch.observe(document.documentElement, { childList: true, subtree: true });
setTimeout(() => railWatch.disconnect(), 8000);
drawGate();
load();
</script>
</body>
</html>
`;

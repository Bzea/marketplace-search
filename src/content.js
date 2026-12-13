// Marketplace Search: content script. Runs on facebook.com pages in the extension's own sandbox.
// It upgrades Facebook's own Marketplace search results, in place:
//   - looks up each listing shown for its map location, description and condition
//     (cached for 24 hours in the extension's storage, so it's fast the second time);
//   - adds the real distance from you, the condition and warning flags under each card;
//   - puts the cards nearest first and hides ones beyond your max distance, sold ones,
//     and flagged ones you choose to hide.
// A settings bar sits above the results. fixer.js (title words, ads) and page.js (request
// format) run inside the page.
//
// Uses your logged-in Facebook session, only on Marketplace search pages, at a measured pace.
// Built against Facebook's web app as of 2026-11-16. Facebook changes these internals without notice.

(function () {
  'use strict';
  const de = document.documentElement;
  if (!de || de.dataset.mpSearch) return;
  de.dataset.mpSearch = '1';

  class FbError extends Error {} // problems worth showing the user as-is

  // ---------- fixer.js settings (options page; defaults in fixer-settings.js) ----------
  // fixer.js runs inside Facebook's page, which can't read the extension's storage. Its settings
  // are read here, at the start of page load, and handed over in a DOM event as soon as they're in.
  // fixer.js sends "mp-fix:ask" when it starts, in case it starts after that.
  let fixerMsg = null;
  const sendFixer = () => { if (fixerMsg) document.dispatchEvent(new CustomEvent('mp-fix:cfg', { detail: fixerMsg })); };
  document.addEventListener('mp-fix:ask', sendFixer);
  (async () => MP_FIXER_SETTINGS.load())()
    .catch(() => ({ enabled: false })) // unreadable: leave Facebook's page alone
    .then((f) => { fixerMsg = JSON.stringify(f); sendFixer(); });
  // Content scripts can't open the options page themselves; background.js does it.
  const openOptions = async () => chrome.runtime.sendMessage({ type: 'mp-search:options' });

  // ---------- Facebook request details (captured live when possible; these are fallbacks) ----------
  const PDP_NAME = 'MarketplacePDPContainerQuery';
  const FALLBACK = {
    pdpDoc: '29715348421382972',
    pdpVars: {"enableJobEmployerActionBar":false,"enableJobSeekerActionBar":false,"feedbackSource":56,"feedLocation":"MARKETPLACE_MEGAMALL","referralCode":"null","referralSurfaceString":"search","scale":1,"shouldFetchLoggedOutSimilarListings":false,"targetId":"","useDefaultActor":false,"__relay_internal__pv__MarketplacePDPShouldUseListingRevamprelayprovider":false,"__relay_internal__pv__MarketplacePDPCometSimilarListingsrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowRelatedSearchesrelayprovider":true,"__relay_internal__pv__MarketplacePDPShouldShowLoggedOutSellerTrustrelayprovider":false,"__relay_internal__pv__ShouldUpdateMarketplaceBoostListingBoostedStatusrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldFetchSellerInforelayprovider":false,"__relay_internal__pv__MarketplacePDPIsLoggedOutrelayprovider":false,"__relay_internal__pv__GeminiUFISaveToKnowledgeHubGKrelayprovider":false,"__relay_internal__pv__CometUFIShareActionMigrationrelayprovider":true,"__relay_internal__pv__GHLShouldChangeSponsoredDataFieldNamerelayprovider":true,"__relay_internal__pv__GHLShouldChangeAdIdFieldNamerelayprovider":true,"__relay_internal__pv__CometUFI_dedicated_comment_routable_dialog_gkrelayprovider":true,"__relay_internal__pv__CometUFICommentAutoTranslationTyperelayprovider":"AUTO_TRANSLATE","__relay_internal__pv__IsWorkUserrelayprovider":false,"__relay_internal__pv__CometUFICommentAvatarStickerAnimatedImagerelayprovider":false,"__relay_internal__pv__CometUFICommentActionLinksRewriteEnabledrelayprovider":false,"__relay_internal__pv__CometUFICommentActionLinkStableIDsrelayprovider":false,"__relay_internal__pv__CometUFIReactionsEnableShortNamerelayprovider":false,"__relay_internal__pv__CometUFISingleLineUFIrelayprovider":true,"__relay_internal__pv__MarketplacePDPShouldShowBSGRecommendationsrelayprovider":false,"__relay_internal__pv__MarketplacePDPJobShouldShowSharedGroupsSectionrelayprovider":false,"__relay_internal__pv__MarketplacePDPJobIsShareToGroupsEnabledOnCometrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowFAQrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowRelatedCategoriesrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowSupportFooterrelayprovider":false},
  };
  const CACHE_MS = 24 * 3600 * 1000;      // listing details are re-checked after a day
  const PRUNE_MS = 7 * 24 * 3600 * 1000;  // and deleted from storage after a week
  const LOOKUP_DELAY_MS = 350;            // between listing lookups, per worker
  const LOOKUP_WORKERS = 2;

  // ---------- storage (the extension's own; Facebook can't clear it) ----------
  // After the extension is updated or reloaded, content scripts already in open tabs lose access to it.
  const RELOAD_MSG = 'Marketplace Search was updated or reloaded. Reload this page to keep using it.';
  const area = () => {
    if (!chrome.runtime || !chrome.runtime.id) throw new FbError(RELOAD_MSG);
    return chrome.storage.local;
  };
  const store = {
    get: async (k) => (await area().get(k))[k],
    put: async (k, v) => area().set({ [k]: v }),
    del: async (k) => area().remove(k),
  };
  let pruned = false;
  async function pruneCache() {
    if (pruned) return; pruned = true;
    try {
      const all = await area().get(null), now = Date.now();
      const old = Object.keys(all).filter((k) => k.indexOf('L:') === 0 && (!all[k] || now - all[k].at > PRUNE_MS));
      if (old.length) await area().remove(old);
    } catch (e) { /* not important */ }
  }

  // ---------- Facebook's own requests, as reported by page.js ----------
  let commonBody = null;
  document.addEventListener('mp-search:seen', (ev) => {
    try {
      const body = JSON.parse(ev.detail).body;
      if (typeof body !== 'string') return;
      const p = new URLSearchParams(body);
      if (p.get('fb_dtsg')) commonBody = body;
      const name = p.get('fb_api_req_friendly_name'), doc = p.get('doc_id') || '';
      if (name === PDP_NAME && /^\d+$/.test(doc)) {
        store.put('pdpTpl', { doc, vars: JSON.parse(p.get('variables')), at: Date.now() }).catch(() => {});
      }
    } catch (e) { /* ignore anything malformed */ }
  });

  // Session token read from the page itself, for when page.js hasn't seen a request yet.
  function fallbackBody() {
    const html = [...document.querySelectorAll('script[type="application/json"]')].map((s) => s.textContent).join('\n');
    const dtsg = (html.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/) || [])[1];
    const lsd = (html.match(/"LSD",\[\],\{"token":"([^"]+)"/) || [])[1];
    const user = (document.cookie.match(/c_user=(\d+)/) || [])[1];
    if (!dtsg || !user) return null;
    return new URLSearchParams({ av: user, __user: user, __a: '1', fb_dtsg: dtsg, lsd: lsd || '', __comet_req: '15' }).toString();
  }

  const GQL_URL = location.origin + '/api/graphql/';
  const NET_MSG = 'Could not reach Facebook. Check your connection and try again.';

  // Same-site request from here first (it carries your Facebook cookies like any request from the page);
  // if that fails, ask page.js to send it from inside the page.
  async function post(name, body) {
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', 'X-FB-Friendly-Name': name };
    try {
      const f = (typeof content !== 'undefined' && content && typeof content.fetch === 'function') ? content.fetch.bind(content) // Firefox: request as the page
        : fetch;
      const r = await f(GQL_URL, { method: 'POST', credentials: 'include', headers, body });
      return { status: r.status, text: await r.text() };
    } catch (e) {
      return postViaPage(name, body);
    }
  }
  const waiting = new Map();
  let reqSeq = 0;
  document.addEventListener('mp-search:res', (ev) => {
    try {
      const m = JSON.parse(ev.detail), done = waiting.get(m.id);
      if (done) { waiting.delete(m.id); done(m); }
    } catch (e) { /* ignore */ }
  });
  function postViaPage(name, body) {
    return new Promise((res, rej) => {
      const id = 'r' + (++reqSeq) + '-' + Math.random().toString(36).slice(2);
      const timer = setTimeout(() => { waiting.delete(id); rej(new FbError(NET_MSG)); }, 60000);
      waiting.set(id, (m) => { clearTimeout(timer); if (m.error) rej(new FbError(NET_MSG)); else res({ status: m.status, text: m.text }); });
      document.dispatchEvent(new CustomEvent('mp-search:req', { detail: JSON.stringify({ id, name, body }) }));
    });
  }

  async function gql(name, doc, variables) {
    const base = commonBody || fallbackBody();
    if (!base) throw new FbError('Could not find your Facebook session on this page. Reload and try again.');
    const p = new URLSearchParams(base);
    p.set('fb_api_caller_class', 'RelayModern');
    p.set('fb_api_req_friendly_name', name);
    p.set('server_timestamps', 'true');
    p.set('doc_id', doc);
    p.set('variables', JSON.stringify(variables));
    const r = await post(name, p.toString());
    const txt = r.text.replace(/^for \(;;\);/, '');
    let j; try { j = JSON.parse(txt.split('\n')[0]); } catch (e) { throw new FbError('Facebook sent an unreadable reply (HTTP ' + r.status + ').'); }
    if (j.error || (j.errors && !j.data)) {
      const msg = j.errorSummary || (j.errors && j.errors[0] && j.errors[0].message) || 'unknown error';
      throw new FbError('Facebook refused the request: ' + msg);
    }
    return j;
  }

  // ---------- listing lookup ----------
  async function lookup(id) {
    const cached = await store.get('L:' + id);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached;
    const tpl = (await store.get('pdpTpl')) || { doc: FALLBACK.pdpDoc, vars: FALLBACK.pdpVars };
    const v = JSON.parse(JSON.stringify(tpl.vars)); v.targetId = id;
    let j;
    try { j = await gql(PDP_NAME, tpl.doc, v); }
    catch (e) { if (tpl.at) await store.del('pdpTpl'); throw e; }
    const d = j.data && j.data.viewer && j.data.viewer.marketplace_product_details_page;
    if (!d) throw new FbError('Facebook changed its listing reply. Open any listing once, then try again.');
    const t = d.target || {}, r = d.marketplace_listing_renderable_target || {};
    const loc = r.location || t.location || {};
    const cond = (t.attribute_data || []).find((a) => a.attribute_name === 'Condition');
    const rec = {
      at: Date.now(), lat: typeof loc.latitude === 'number' ? loc.latitude : null, lng: typeof loc.longitude === 'number' ? loc.longitude : null,
      desc: (t.redacted_description && t.redacted_description.text) || '', cond: cond ? cond.label : '',
      created: t.creation_time || null, sold: !!t.is_sold, pending: !!t.is_pending,
    };
    await store.put('L:' + id, rec);
    return rec;
  }

  // ---------- distance, flags ----------
  function km(a, b, c, d) {
    const R = 6371, rad = Math.PI / 180, dLat = (c - a) * rad, dLng = (d - b) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const FLAGS = [
    // also "for/fits/suits Makita battery": usually an unbranded tool that takes that brand's batteries
    { key: 'compat', label: 'Not genuine?', re: /\b(compatible|aftermarket|replacement for|generic|non[- ]?genuine|not genuine|knock[- ]?off|replica)\b|\b(for|fits?|suits?)\s+[a-z]+\s+(\d+v\s+|lxt\s+)?batter(y|ies)\b/i },
    { key: 'refurb', label: 'Refurbished', re: /\brefurb/i },
    { key: 'skin', label: 'Skin only', re: /\b(skin[- ]?only|tool[- ]?only|bare[- ]?tool|body[- ]?only|no batter(y|ies)|without batter(y|ies)|batter(y|ies) not included)/i },
    { key: 'faulty', label: 'Faulty/parts', re: /\b(for parts|parts only|not working|faulty|broken|doesn'?t work|needs repair|spares)\b/i },
  ];

  // ---------- page location ----------
  function pageLocation() {
    const html = [...document.querySelectorAll('script[type="application/json"]')].map((s) => s.textContent).join('\n');
    const m = html.match(/"filter_location_latitude":(-?[\d.]+),"filter_location_longitude":(-?[\d.]+)/)
      || html.match(/"buyLocation":\{"latitude":(-?[\d.]+),"longitude":(-?[\d.]+)/);
    return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
  }

  // ---------- Facebook's own search page: distance, flags, nearest first ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const SEARCH_RE = /\/marketplace\/(?:[^/]+\/)?search/;
  const isSearchPage = () => SEARCH_RE.test(location.pathname);
  const MAX_LOOKUPS_PER_PAGE = 300;
  const LAST = 9000000; // display order for cards not checked yet (they go to the end)

  const DEFAULTS = { loc: '', maxKm: '', order: 'dist', hideCompat: false, hideSkin: false, hideFaulty: true };
  const settings = Object.assign({}, DEFAULTS);
  let origin = null;           // { lat, lng } that distances are measured from
  const details = new Map();   // listing id -> lookup record, or null if it couldn't be looked up
  const queued = new Set();
  const queue = [];
  let workers = 0, lookupsThisPage = 0, pageKey = '', problem = '';

  function parseLoc(s) {
    const ll = String(s || '').split(',').map((x) => Number(x.trim()));
    return ll.length === 2 && ll.every((x) => x !== 0 && isFinite(x)) && Math.abs(ll[0]) <= 90 && Math.abs(ll[1]) <= 180
      ? { lat: ll[0], lng: ll[1] } : null;
  }
  async function loadSettings() {
    try {
      const saved = await store.get('enh');
      if (saved) Object.assign(settings, saved);
      else {
        const form = await store.get('form'); // carried over from the old search panel
        if (form) { settings.loc = form.loc || ''; settings.maxKm = form.maxKm || ''; }
      }
    } catch (e) { problem = e.message; }
  }
  const saveSettings = () => store.put('enh', settings).catch((e) => { problem = e.message; });
  const updateOrigin = () => { origin = parseLoc(settings.loc) || pageLocation(); };

  // ---------- lookups (2 at a time, cached) ----------
  let cardById = new Map();     // cards on screen at the last pass
  const firstSeen = new Map();  // listing id -> when its card first appeared
  const SETTLE_MS = 800;        // give fixer.js time to hide non-matching cards before looking them up
  function enqueue(id) {
    if (queued.has(id) || problem || lookupsThisPage >= MAX_LOOKUPS_PER_PAGE) return;
    queued.add(id); queue.push(id); lookupsThisPage++;
    while (workers < LOOKUP_WORKERS && queue.length) { workers++; work(); }
  }
  async function work() {
    try {
      while (queue.length && !problem) {
        const id = queue.shift();
        const c = cardById.get(id);
        if (c && hiddenByFixer(c.cell)) { queued.delete(id); lookupsThisPage--; continue; } // hidden since it was queued
        let rec = null;
        try { rec = await lookup(id); } catch (e) { if (e instanceof FbError) { problem = e.message; schedule(); return; } }
        details.set(id, rec);
        schedule();
        if (!(rec && Date.now() - rec.at > 2000)) await sleep(LOOKUP_DELAY_MS); // no wait after a cache hit
      }
    } finally { workers--; }
  }

  // ---------- Facebook's cards ----------
  // A card is the child of Facebook's results grid that holds a listing link.
  function gridCell(el) {
    while (el && el.parentElement && el.parentElement.children.length < 8) el = el.parentElement;
    return el && el.parentElement ? el : null;
  }
  function listingCards() {
    const out = new Map();
    document.querySelectorAll('a[href*="/marketplace/item/"]').forEach((a) => {
      const m = a.getAttribute('href').match(/\/marketplace\/item\/(\d+)/);
      if (!m || out.has(m[1])) return;
      const cell = gridCell(a);
      if (cell) out.set(m[1], { id: m[1], a, cell });
    });
    return [...out.values()];
  }
  // fixer.js hides cards that fail the title words; those are left alone.
  const hiddenByFixer = (cell) => !!cell.dataset.mpFix || (cell.style.display === 'none' && !cell.dataset.mpHidden);
  const cardText = (a) => [...a.querySelectorAll('span')].filter((s) => s.childElementCount === 0 && !s.closest('[data-mp-badge]')).map((s) => s.textContent).join('\n');

  function setHidden(cell, reason) {
    if (reason) { if (cell.dataset.mpHidden !== reason) { cell.dataset.mpHidden = reason; cell.style.display = 'none'; } }
    else if (cell.dataset.mpHidden) { delete cell.dataset.mpHidden; if (!cell.dataset.mpFix) cell.style.display = ''; }
  }
  function setOrder(cell, n) { const v = n == null ? '' : String(n); if (cell.style.order !== v) cell.style.order = v; }
  // Facebook's cards grow to fill their row, so a card left alone in a row (its neighbours hidden)
  // would stretch to full width. Cap it at Facebook's own maximum card width, from the grid's style rules.
  function cardCap(grid) {
    const css = [...grid.children].filter((el) => el.tagName === 'STYLE').map((el) => el.textContent).join('\n');
    const m = css.match(/max-inline-size:([\d.]+)px/);
    return m ? m[1] + 'px' : '';
  }

  const CHIP = 'display:inline-block;font-size:11px;line-height:16px;padding:0 6px;border-radius:9px;';
  const CHIP_STYLE = { compat: 'background:rgba(255,124,116,.18);color:var(--negative,#c0392b);', faulty: 'background:rgba(255,124,116,.18);color:var(--negative,#c0392b);',
    refurb: 'background:rgba(175,143,0,.2);color:var(--warning,#8a5300);', skin: 'background:rgba(175,143,0,.2);color:var(--warning,#8a5300);' };
  function badgeHtml(d, dist, flags) {
    if (d === undefined) return '<span style="color:var(--secondary-text,#65676b)">… km</span>';
    if (d === null) return '';
    const parts = [dist == null
      ? '<span style="color:var(--secondary-text,#65676b)" title="Facebook gave no map location for this listing">? km</span>'
      : `<b style="color:var(--blue-link,#1b74e4);font-weight:600">${dist < 10 ? dist.toFixed(1) : Math.round(dist)} km</b>`];
    if (d.cond) parts.push(`<span style="color:var(--secondary-text,#65676b)">${esc(d.cond)}</span>`);
    flags.forEach((f) => parts.push(`<span style="${CHIP}${CHIP_STYLE[f]}">${esc(FLAGS.find((x) => x.key === f).label)}</span>`));
    return parts.join('<span style="color:var(--secondary-text,#65676b)">·</span>');
  }
  function setBadge(a, html) {
    let b = a.querySelector('[data-mp-badge]');
    if (!b) {
      if (!html) return;
      const leaves = [...a.querySelectorAll('span')].filter((s) => s.childElementCount === 0 && s.textContent.trim());
      const last = leaves[leaves.length - 1];
      if (!last) return;
      const block = last.closest('div');
      b = document.createElement('div');
      b.dataset.mpBadge = '1';
      b.style.cssText = 'display:flex;flex-wrap:wrap;gap:2px 5px;align-items:center;margin-top:2px;font-size:13px;line-height:18px;font-family:inherit;';
      if (block && a.contains(block)) block.after(b); else a.appendChild(b);
    }
    if (b.dataset.html !== html) { b.dataset.html = html; b.innerHTML = html; }
  }

  // ---------- settings bar above the results ----------
  let bar = null;
  function buildBar() {
    const host = document.createElement('div');
    host.id = 'mp-search-bar';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host { all: initial; display: block; margin: 0 8px 12px; }
      * { box-sizing: border-box; font-family: var(--font-family-default, system-ui, sans-serif); }
      .bar { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 10px 12px; border-radius: 8px;
        background: var(--card-background, #fff); color: var(--primary-text, #1c1e21); font-size: 13px; }
      .t { font-weight: 600; font-size: 14px; }
      label { display: flex; align-items: center; gap: 6px; color: var(--secondary-text, #65676b); }
      input, select { font: inherit; color: var(--primary-text, #1c1e21); background: var(--comment-background, #f0f2f5);
        border: 1px solid var(--input-border-color, #ccd0d5); border-radius: 6px; padding: 4px 8px; }
      input.loc { width: 210px; } input.km { width: 64px; }
      input[type=checkbox] { padding: 0; accent-color: var(--accent, #1b74e4); }
      button { font: inherit; color: var(--secondary-button-text, #050505); background: var(--secondary-button-background, #e4e6eb);
        border: 0; border-radius: 6px; padding: 5px 10px; cursor: pointer; }
      .st { margin-left: auto; color: var(--secondary-text, #65676b); }
      .st.err { color: var(--negative, #c0392b); }
    </style>
    <div class="bar">
      <span class="t">Marketplace Search</span>
      <label>From <input class="loc" placeholder="Facebook's search location"> <button class="usefb" type="button" title="Measure from the location set in Facebook's filters">Use Facebook's</button></label>
      <label>Max <input class="km" type="number" min="0" step="1" placeholder="any"> km</label>
      <label>Order <select class="order"><option value="dist">Nearest first</option><option value="fb">Facebook's</option></select></label>
      <label><input type="checkbox" class="hideCompat"> Hide "not genuine?"</label>
      <label><input type="checkbox" class="hideSkin"> Hide skin only</label>
      <label><input type="checkbox" class="hideFaulty"> Hide faulty</label>
      <span class="st"></span>
      <button class="opts" type="button" title="Quoted words, ads, pickup only, and turning the search-page cleanup on or off" style="background:none;padding:0;text-decoration:underline;color:var(--secondary-text,#65676b)">More settings</button>
    </div>`;
    const $ = (s) => root.querySelector(s);
    const fill = () => {
      $('.loc').value = settings.loc; $('.km').value = settings.maxKm; $('.order').value = settings.order;
      ['hideCompat', 'hideSkin', 'hideFaulty'].forEach((k) => { $('.' + k).checked = !!settings[k]; });
    };
    const changed = () => { saveSettings(); updateOrigin(); schedule(); };
    $('.loc').onchange = () => {
      const v = $('.loc').value.trim();
      if (v && !parseLoc(v)) { $('.loc').value = settings.loc; flash('Location must be lat, lng, e.g. 40.71, -74.01 (right-click a spot in Google Maps to copy it).'); return; }
      settings.loc = v; changed();
    };
    $('.usefb').onclick = () => { settings.loc = ''; fill(); changed(); };
    $('.km').onchange = () => { const n = Number($('.km').value); settings.maxKm = n > 0 ? n : ''; fill(); changed(); };
    $('.order').onchange = () => { settings.order = $('.order').value; changed(); };
    ['hideCompat', 'hideSkin', 'hideFaulty'].forEach((k) => { $('.' + k).onchange = () => { settings[k] = $('.' + k).checked; changed(); }; });
    let flashUntil = 0;
    const flash = (msg) => { flashUntil = Date.now() + 6000; const st = $('.st'); st.textContent = msg; st.className = 'st err'; };
    const status = (msg, isErr) => { if (Date.now() < flashUntil) return; const st = $('.st'); if (st.textContent !== msg) st.textContent = msg; st.className = 'st' + (isErr ? ' err' : ''); };
    $('.opts').onclick = () => openOptions().catch(() => flash(RELOAD_MSG));
    fill();
    return { host, root, status, focus: () => $('.loc').focus() };
  }
  function placeBar(grid) {
    if (!bar) bar = buildBar();
    if (bar.host.parentElement !== grid.parentElement || bar.host.nextElementSibling !== grid) grid.parentElement.insertBefore(bar.host, grid);
  }

  // ---------- apply everything to the cards on screen ----------
  function apply() {
    if (!isSearchPage()) { if (bar && bar.host.isConnected) bar.host.remove(); return; }
    const key = location.pathname + location.search;
    if (key !== pageKey) { pageKey = key; lookupsThisPage = 0; updateOrigin(); }
    const cards = listingCards();
    cardById = new Map(cards.map((c) => [c.id, c]));
    if (!cards.length) return;
    const now = Date.now();
    let waiting = false;
    const grid = cards[0].cell.parentElement;
    const gridOk = getComputedStyle(grid).display === 'flex'; // only reorder or hide inside Facebook's normal results grid
    placeBar(grid);
    const cap = gridOk ? cardCap(grid) : '';
    const maxKm = Number(settings.maxKm) || 0;
    const n = { cards: 0, checked: 0, far: 0, flag: 0, sold: 0 };
    for (const c of cards) {
      if (hiddenByFixer(c.cell)) continue;
      n.cards++;
      if (!firstSeen.has(c.id)) firstSeen.set(c.id, now);
      if (!details.has(c.id)) { if (now - firstSeen.get(c.id) >= SETTLE_MS) enqueue(c.id); else waiting = true; }
      const d = details.get(c.id);
      let hide = '', dist = null, flags = [];
      if (d !== undefined) n.checked++;
      if (d) {
        dist = d.lat != null && origin ? km(origin.lat, origin.lng, d.lat, d.lng) : null;
        const text = cardText(c.a) + '\n' + (d.desc || '');
        flags = FLAGS.filter((f) => f.re.test(text)).map((f) => f.key);
        if (d.sold || d.pending) hide = 'sold';
        else if (maxKm && dist != null && dist > maxKm) hide = 'far';
        else if (flags.some((f) => (f === 'compat' && settings.hideCompat) || (f === 'skin' && settings.hideSkin) || (f === 'faulty' && settings.hideFaulty))) hide = 'flag';
      }
      if (gridOk) {
        setHidden(c.cell, hide);
        setOrder(c.cell, settings.order !== 'dist' ? null : d === undefined ? LAST : dist == null ? LAST - 1 : 1 + Math.round(dist * 100));
        if (c.cell.style.maxWidth !== cap) c.cell.style.maxWidth = cap;
      }
      if (hide) n[hide]++;
      setBadge(c.a, badgeHtml(d, dist, flags));
    }
    if (gridOk && settings.order === 'dist') {
      // anything else in the grid (e.g. Facebook's "loading more" placeholder) stays after the cards
      const isCard = new Set(cards.map((c) => c.cell));
      for (const el of grid.children) if (!isCard.has(el) && el.tagName !== 'STYLE') setOrder(el, LAST + 1);
    } else if (gridOk) for (const el of grid.children) if (el.style.order) setOrder(el, null);
    if (waiting) setTimeout(schedule, SETTLE_MS);
    const hidden = [n.far && `${n.far} too far`, n.flag && `${n.flag} flagged`, n.sold && `${n.sold} sold`].filter(Boolean).join(', ');
    if (problem) bar.status(problem, true);
    else bar.status(`${n.checked} of ${n.cards} checked` + (hidden ? ` · hidden: ${hidden}` : '') + (origin ? '' : ' · set your location for distances'));
  }

  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; try { apply(); } catch (e) { /* never break Facebook */ } }, 250);
  }

  async function start() {
    await loadSettings();
    if (bar) { bar.host.remove(); bar = null; } // rebuild with the loaded settings
    updateOrigin();
    pruneCache();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    setInterval(schedule, 1500); // Facebook changes pages without reloading
    schedule();
  }

  // Toolbar button (see background.js): show the settings bar, or go to Marketplace.
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (!m || m.type !== 'mp-search:open') return;
      if (isSearchPage() && bar && bar.host.isConnected) { bar.host.scrollIntoView({ block: 'center' }); bar.focus(); }
      else location.href = '/marketplace/';
    });
  } catch (e) { /* not important */ }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();

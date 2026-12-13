// Marketplace Search: content script. Runs on facebook.com pages in the extension's own sandbox
// and draws the search panel. page.js (inside the page) reports Facebook's request format to it.
//
// How it works:
//   1. Runs each of your search lines through Facebook's own search, in "Suggested" order
//      (tested: far more relevant than "nearest first"), local pickup only.
//   2. Keeps listings whose title matches your rule (comma = and, | = or); drops excluded words.
//   3. Looks up each remaining listing for its map location, description and condition
//      (cached for 24 hours in the extension's storage, so repeat searches are fast).
//   4. Sorts by real distance from you and flags "compatible"/refurbished, skin-only and faulty listings.
//
// Uses your logged-in Facebook session. Runs only when you press Search.
// Built against Facebook's web app as of 2026-11-16. Facebook changes these internals without notice.

(function () {
  'use strict';
  const de = document.documentElement;
  if (!de || de.dataset.mpSearch) return;
  de.dataset.mpSearch = '1';

  class FbError extends Error {} // problems worth showing the user as-is

  // ---------- Facebook request details (captured live when possible; these are fallbacks) ----------
  const SEARCH_NAME = 'CometMarketplaceSearchContentPaginationQuery';
  const PDP_NAME = 'MarketplacePDPContainerQuery';
  const FALLBACK = {
    searchDoc: '29524051190535018',
    pdpDoc: '29715348421382972',
    pdpVars: {"enableJobEmployerActionBar":false,"enableJobSeekerActionBar":false,"feedbackSource":56,"feedLocation":"MARKETPLACE_MEGAMALL","referralCode":"null","referralSurfaceString":"search","scale":1,"shouldFetchLoggedOutSimilarListings":false,"targetId":"","useDefaultActor":false,"__relay_internal__pv__MarketplacePDPShouldUseListingRevamprelayprovider":false,"__relay_internal__pv__MarketplacePDPCometSimilarListingsrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowRelatedSearchesrelayprovider":true,"__relay_internal__pv__MarketplacePDPShouldShowLoggedOutSellerTrustrelayprovider":false,"__relay_internal__pv__ShouldUpdateMarketplaceBoostListingBoostedStatusrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldFetchSellerInforelayprovider":false,"__relay_internal__pv__MarketplacePDPIsLoggedOutrelayprovider":false,"__relay_internal__pv__GeminiUFISaveToKnowledgeHubGKrelayprovider":false,"__relay_internal__pv__CometUFIShareActionMigrationrelayprovider":true,"__relay_internal__pv__GHLShouldChangeSponsoredDataFieldNamerelayprovider":true,"__relay_internal__pv__GHLShouldChangeAdIdFieldNamerelayprovider":true,"__relay_internal__pv__CometUFI_dedicated_comment_routable_dialog_gkrelayprovider":true,"__relay_internal__pv__CometUFICommentAutoTranslationTyperelayprovider":"AUTO_TRANSLATE","__relay_internal__pv__IsWorkUserrelayprovider":false,"__relay_internal__pv__CometUFICommentAvatarStickerAnimatedImagerelayprovider":false,"__relay_internal__pv__CometUFICommentActionLinksRewriteEnabledrelayprovider":false,"__relay_internal__pv__CometUFICommentActionLinkStableIDsrelayprovider":false,"__relay_internal__pv__CometUFIReactionsEnableShortNamerelayprovider":false,"__relay_internal__pv__CometUFISingleLineUFIrelayprovider":true,"__relay_internal__pv__MarketplacePDPShouldShowBSGRecommendationsrelayprovider":false,"__relay_internal__pv__MarketplacePDPJobShouldShowSharedGroupsSectionrelayprovider":false,"__relay_internal__pv__MarketplacePDPJobIsShareToGroupsEnabledOnCometrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowFAQrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowRelatedCategoriesrelayprovider":false,"__relay_internal__pv__MarketplacePDPShouldShowSupportFooterrelayprovider":false},
  };
  const RADII = [1, 2, 5, 10, 20, 40, 60, 80, 100, 250, 500];
  const CACHE_MS = 24 * 3600 * 1000;      // listing details are re-checked after a day
  const PRUNE_MS = 7 * 24 * 3600 * 1000;  // and deleted from storage after a week
  const SEARCH_DELAY_MS = 700;            // between search pages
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
      if ((name === SEARCH_NAME || name === PDP_NAME) && /^\d+$/.test(doc)) {
        store.put(name === SEARCH_NAME ? 'searchTpl' : 'pdpTpl', { doc, vars: JSON.parse(p.get('variables')), at: Date.now() }).catch(() => {});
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

  // ---------- search ----------
  function findParent(o, key, d = 0) {
    if (!o || typeof o !== 'object' || d > 8) return null;
    if (key in o) return o;
    for (const k in o) { const r = findParent(o[k], key, d + 1); if (r) return r; }
    return null;
  }
  function defaultSearchVars() {
    return { count: 24, cursor: null, params: { bqf: { callsite: 'COMMERCE_MKTPLACE_WWW', query: '' }, browse_request_params: {
      commerce_enable_local_pickup: true, commerce_enable_shipping: false, commerce_search_and_rp_available: true,
      commerce_search_and_rp_category_id: [], commerce_search_and_rp_condition: null, commerce_search_and_rp_ctime_days: null,
      filter_location_latitude: 0, filter_location_longitude: 0, filter_price_lower_bound: 0, filter_price_upper_bound: 214748364700, filter_radius_km: 20 },
      custom_request_params: { browse_context: null, contextual_filters: [], job_filters: null, referral_code: null, referral_ui_component: null,
        saved_search_strid: null, search_vertical: 'C2C', seo_url: null, serp_landing_settings: { virtual_category_id: '' }, surface: 'SEARCH', virtual_contextual_filters: [] } },
      scale: 1, __relay_internal__pv__GHLShouldChangeMarketplaceSponsoredDataFieldNamerelayprovider: true };
  }
  async function searchPage(query, cfg, cursor) {
    const tpl = (await store.get('searchTpl')) || { doc: FALLBACK.searchDoc, vars: defaultSearchVars() };
    const v = JSON.parse(JSON.stringify(tpl.vars));
    v.cursor = cursor; v.count = 24;
    findParent(v, 'bqf').bqf.query = query;
    const bp = findParent(v, 'filter_radius_km');
    delete bp.commerce_search_sort_by; delete bp.search_exact_match;
    bp.commerce_enable_shipping = false; bp.commerce_enable_local_pickup = true;
    bp.filter_location_latitude = cfg.lat; bp.filter_location_longitude = cfg.lng;
    bp.filter_radius_km = RADII.find((r) => r >= cfg.maxKm) || 500;
    bp.filter_price_lower_bound = cfg.minPrice ? Math.round(cfg.minPrice * 100) : 0;
    bp.filter_price_upper_bound = cfg.maxPrice ? Math.round(cfg.maxPrice * 100) : 214748364700;
    let j;
    try { j = await gql(SEARCH_NAME, tpl.doc, v); }
    catch (e) { if (tpl.at) await store.del('searchTpl'); throw e; }
    const fu = j.data && j.data.marketplace_search && j.data.marketplace_search.feed_units;
    if (!fu) throw new FbError('Facebook changed its search reply. Scroll any Marketplace search once, then try again.');
    const items = [];
    for (const e of fu.edges || []) {
      const l = e && e.node && e.node.listing;
      if (!l || !l.id || typeof l.marketplace_listing_title !== 'string') continue; // skips sponsored results
      items.push({
        id: String(l.id), title: l.marketplace_listing_title,
        price: l.listing_price ? Number(l.listing_price.amount) : null,
        priceText: l.listing_price ? l.listing_price.formatted_amount : '',
        city: l.location && l.location.reverse_geocode ? l.location.reverse_geocode.city : '',
        photo: l.primary_listing_photo && l.primary_listing_photo.image ? l.primary_listing_photo.image.uri : '',
        created: l.creation_time || null, sold: !!l.is_sold, pending: !!l.is_pending,
      });
    }
    const pi = fu.page_info || {};
    return { items, next: pi.has_next_page ? pi.end_cursor : null };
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

  // ---------- matching, distance, flags ----------
  const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const stem = (w) => w.replace(/ies$/, 'y').replace(/(ing|es|s)$/, '');
  const words = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
  const splitList = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);
  // req is a list of groups (comma-separated in the form); every group must match.
  // A group can hold alternatives separated by "|"; one alternative is enough.
  // e.g. "makita, mitre|miter|drop saw|ls0" = makita AND (mitre OR miter OR "drop saw" OR a model starting LS0).
  function hasAll(text, req) {
    if (!req.length) return true;
    const ts = words(text).map(stem);
    const phraseOk = (phrase) => words(phrase).map(stem).every((w) => ts.some((t) => t === w || (w.length >= 3 && t.startsWith(w))));
    return req.every((group) => group.split('|').map((s) => s.trim()).filter(Boolean).some(phraseOk));
  }
  const hasAny = (text, list) => { const t = norm(text); return list.some((w) => t.includes(norm(w))); };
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

  // ---------- run ----------
  let stopFlag = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function run(cfg, ui) {
    stopFlag = false;
    pruneCache();
    const terms = cfg.terms.split('\n').map((s) => s.trim()).filter(Boolean);
    const req = splitList(cfg.required), exc = splitList(cfg.exclude);
    const found = new Map();
    let pagesDone = 0; const pagesTotal = terms.length * cfg.pages;
    for (const term of terms) {
      let cursor = null;
      for (let p = 0; p < cfg.pages; p++) {
        if (stopFlag) break;
        ui.status(`Searching "${term}" (page ${p + 1})… ${found.size} listings so far`, pagesDone / pagesTotal * 0.4);
        const res = await searchPage(term, cfg, cursor);
        res.items.forEach((it) => { if (!found.has(it.id)) found.set(it.id, it); });
        pagesDone++;
        if (!res.next) { pagesDone += cfg.pages - p - 1; break; }
        cursor = res.next;
        await sleep(SEARCH_DELAY_MS);
      }
    }
    const all = [...found.values()].filter((l) => !l.sold && !l.pending && !hasAny(l.title, exc));
    const titleMatch = all.filter((l) => hasAll(l.title, req));
    const others = cfg.descMatch ? all.filter((l) => !hasAll(l.title, req)) : [];
    const queue = titleMatch.concat(others).slice(0, cfg.maxLookups);
    const skipped = titleMatch.length + others.length - queue.length;
    const total = queue.length;
    let done = 0;
    const worker = async () => {
      while (queue.length && !stopFlag) {
        const l = queue.shift();
        try { l.detail = await lookup(l.id); } catch (e) { if (e instanceof FbError) { stopFlag = true; throw e; } l.detail = null; }
        done++;
        ui.status(`Checking listings… ${done} of ${total}`, 0.4 + 0.6 * done / total);
        if (!(l.detail && Date.now() - l.detail.at > 2000)) await sleep(LOOKUP_DELAY_MS); // no wait for cache hits
      }
    };
    await Promise.all(Array.from({ length: LOOKUP_WORKERS }, worker));
    const results = [];
    for (const l of titleMatch.concat(others)) {
      if (l.detail === undefined) continue; // not looked up (stopped or over the limit)
      const d = l.detail || {};
      const full = l.title + '\n' + (d.desc || '');
      if (d.sold || d.pending) continue;
      if (!hasAll(l.title, req) && !(cfg.descMatch && hasAll(full, req))) continue;
      if (hasAny(full, exc)) continue;
      const dist = d.lat != null && cfg.lat != null ? km(cfg.lat, cfg.lng, d.lat, d.lng) : null;
      if (dist != null && dist > cfg.maxKm) continue;
      results.push({ ...l, dist, cond: d.cond || '', desc: d.desc || '', created: d.created || l.created,
        flags: FLAGS.filter((f) => f.re.test(full)).map((f) => f.key) });
    }
    // mark what's new since the last run of this search
    const key = 'seen:' + norm(terms.join('|') + '#' + req.join(','));
    const seen = new Set((await store.get(key)) || []);
    const firstRun = seen.size === 0;
    results.forEach((r) => { r.isNew = !firstRun && !seen.has(r.id); seen.add(r.id); });
    await store.put(key, [...seen].slice(-5000));
    return { results, stats: { found: found.size, titleMatch: titleMatch.length, looked: done, skipped, stopped: stopFlag } };
  }

  // ---------- page location ----------
  function pageLocation() {
    const html = [...document.querySelectorAll('script[type="application/json"]')].map((s) => s.textContent).join('\n');
    const m = html.match(/"filter_location_latitude":(-?[\d.]+),"filter_location_longitude":(-?[\d.]+)/)
      || html.match(/"buyLocation":\{"latitude":(-?[\d.]+),"longitude":(-?[\d.]+)/);
    return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
  }

  // ---------- UI ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    .fab { position: fixed; right: 18px; bottom: 18px; z-index: 2147483000; background: #1b74e4; color: #fff; border: 0; border-radius: 22px;
      padding: 10px 16px; font-size: 14px; font-weight: 600; cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.3); }
    .panel { position: fixed; top: 0; right: 0; width: min(780px, 100vw); height: 100vh; z-index: 2147483001; background: #fff; color: #1c1e21;
      box-shadow: -4px 0 20px rgba(0,0,0,.25); display: flex; flex-direction: column; font-size: 14px; }
    .panel[hidden] { display: none; }
    header { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid #dddfe2; }
    header b { font-size: 16px; }
    .x { border: 0; background: none; font-size: 22px; cursor: pointer; color: #65676b; }
    .body { overflow: auto; padding: 12px 16px 24px; }
    form { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; }
    label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #65676b; }
    label.full { grid-column: 1 / -1; }
    label.check { flex-direction: row; align-items: center; gap: 6px; font-weight: 500; color: #1c1e21; }
    input, textarea, select { font-size: 14px; padding: 7px 9px; border: 1px solid #ccd0d5; border-radius: 6px; color: #1c1e21; background: #fff; }
    textarea { min-height: 70px; resize: vertical; }
    .row { display: flex; gap: 8px; align-items: center; }
    .row input { flex: 1; min-width: 0; }
    .actions { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    button.go { background: #1b74e4; color: #fff; border: 0; border-radius: 6px; padding: 9px 18px; font-weight: 600; cursor: pointer; }
    button.sec { background: #e4e6eb; color: #1c1e21; border: 0; border-radius: 6px; padding: 8px 12px; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
    .status { margin: 12px 0 4px; color: #65676b; min-height: 18px; }
    .err { color: #c0392b; }
    .bar { height: 4px; background: #e4e6eb; border-radius: 2px; overflow: hidden; }
    .bar i { display: block; height: 100%; width: 0; background: #1b74e4; transition: width .2s; }
    .tools { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin: 12px 0 8px; font-size: 13px; }
    .tools label { flex-direction: row; align-items: center; color: #1c1e21; font-weight: 500; }
    .item { display: grid; grid-template-columns: 72px 1fr auto; gap: 10px; padding: 10px 0; border-top: 1px solid #eceef1; }
    .item img { width: 72px; height: 72px; object-fit: cover; border-radius: 6px; background: #eee; }
    .item a { color: #1c1e21; font-weight: 600; text-decoration: none; }
    .item a:hover { text-decoration: underline; }
    .meta { color: #65676b; font-size: 12px; margin-top: 3px; }
    .desc { color: #444; font-size: 12px; margin-top: 4px; max-height: 3.2em; overflow: hidden; }
    .right { text-align: right; white-space: nowrap; }
    .price { font-weight: 700; }
    .dist { color: #1b74e4; font-weight: 600; font-size: 13px; }
    .chip { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 9px; margin: 3px 4px 0 0; background: #fdecea; color: #a8321e; }
    .chip.new { background: #e7f3ff; color: #1b74e4; }
    .chip.refurb, .chip.skin { background: #fff4e0; color: #8a5300; }
    .note { color: #65676b; font-size: 12px; }
    @media (max-width: 560px) { form { grid-template-columns: 1fr; } }
  `;
  const FORM_DEFAULTS = { terms: '', required: '', exclude: '', descMatch: false, loc: '', maxKm: 20, minPrice: '', maxPrice: '', pages: 3, maxLookups: 150 };

  let openPanel = () => {};
  function buildUi() {
    const host = document.createElement('div');
    host.id = 'mp-search-host';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style>
      <button class="fab">Marketplace Search</button>
      <div class="panel" hidden>
        <header><b>Marketplace Search</b><button class="x" title="Close">×</button></header>
        <div class="body">
          <form>
            <label class="full">Searches, one per line (try other names too, e.g. mitre saw / drop saw)
              <textarea name="terms" placeholder="makita mitre saw&#10;makita drop saw&#10;makita LS0815"></textarea></label>
            <label>Title must contain (comma = and, | = or)<input name="required" placeholder="makita, mitre|miter|drop saw|ls0"></label>
            <label>Exclude words (title or description)<input name="exclude" placeholder="ryobi, for parts"></label>
            <label class="full check"><input type="checkbox" name="descMatch"> Also accept listings where only the description has the required words (slower)</label>
            <label>Your location (lat, lng)<span class="row"><input name="loc" placeholder="40.71, -74.01"><button type="button" class="sec useloc">Use page</button></span></label>
            <label>Max distance (km)<input name="maxKm" type="number" min="1" step="1"></label>
            <label>Min price<input name="minPrice" type="number" min="0"></label>
            <label>Max price<input name="maxPrice" type="number" min="0"></label>
            <label>Pages per search (24 listings each)<input name="pages" type="number" min="1" max="8"></label>
            <label>Max listing lookups<input name="maxLookups" type="number" min="10" max="500"></label>
            <div class="actions"><button class="go" type="submit">Search</button><button class="sec stop" type="button" disabled>Stop</button>
              <span class="note">Tip: right-click your spot in Google Maps to copy its lat, lng.</span></div>
          </form>
          <div class="status"></div><div class="bar"><i></i></div>
          <div class="tools" hidden>
            <span class="count"></span>
            <label>Sort <select class="sort"><option value="dist">Nearest</option><option value="price">Cheapest</option><option value="new">Newest</option></select></label>
            <label><input type="checkbox" class="hcompat"> Hide "not genuine?"</label>
            <label><input type="checkbox" class="hskin"> Hide skin only</label>
            <label><input type="checkbox" class="hfaulty" checked> Hide faulty</label>
          </div>
          <div class="list"></div>
        </div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const panel = $('.panel'), form = $('form'), fab = $('.fab');
    let results = [];

    const show = (on) => { panel.hidden = !on; fab.hidden = on; };
    openPanel = async () => {
      let saved = Object.assign({}, FORM_DEFAULTS);
      try { Object.assign(saved, (await store.get('form')) || {}); } catch (e) { status(e.message, null, true); }
      if (!saved.loc) { const pl = pageLocation(); if (pl) saved.loc = pl.lat.toFixed(4) + ', ' + pl.lng.toFixed(4); }
      for (const [k, v] of Object.entries(saved)) { const el = form.elements[k]; if (!el) continue; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; }
      show(true);
    };
    fab.onclick = openPanel;
    $('.x').onclick = () => show(false);
    $('.useloc').onclick = () => {
      const pl = pageLocation();
      if (pl) form.elements.loc.value = pl.lat.toFixed(4) + ', ' + pl.lng.toFixed(4);
      else status('No location on this page. Open a Marketplace search first, or paste lat, lng.', null, true);
    };
    const status = (msg, frac, isErr) => {
      const s = $('.status'); s.textContent = msg; s.className = 'status' + (isErr ? ' err' : '');
      if (frac != null) $('.bar i').style.width = Math.round(frac * 100) + '%';
    };
    $('.stop').onclick = () => { stopFlag = true; status('Stopping…'); };

    const ageText = (sec) => {
      if (!sec) return '';
      const d = (Date.now() / 1000 - sec) / 86400;
      return d < 1 ? 'today' : d < 2 ? '1 day ago' : d < 30 ? Math.floor(d) + ' days ago' : Math.floor(d / 30) + ' mo ago';
    };
    function render() {
      const hide = { compat: $('.hcompat').checked, skin: $('.hskin').checked, faulty: $('.hfaulty').checked };
      const sort = $('.sort').value;
      const list = results.filter((r) => !r.flags.some((f) => hide[f]));
      const inf = (x) => (x == null ? Infinity : x);
      list.sort(sort === 'price' ? (a, b) => inf(a.price) - inf(b.price) : sort === 'new' ? (a, b) => (b.created || 0) - (a.created || 0) : (a, b) => inf(a.dist) - inf(b.dist));
      $('.count').textContent = list.length + ' listing' + (list.length === 1 ? '' : 's') + (list.length < results.length ? ` (${results.length - list.length} hidden)` : '');
      $('.list').innerHTML = list.map((r) => `
        <div class="item">
          <img src="${esc(r.photo)}" alt="" loading="lazy">
          <div>
            <a href="/marketplace/item/${esc(r.id)}/" target="_blank" rel="noopener">${esc(r.title)}</a>
            <div class="meta">${esc([r.cond, ageText(r.created), r.city].filter(Boolean).join(' · '))}</div>
            <div>${r.isNew ? '<span class="chip new">New</span>' : ''}${r.flags.map((f) => `<span class="chip ${f}">${esc(FLAGS.find((x) => x.key === f).label)}</span>`).join('')}</div>
            <div class="desc" title="${esc(r.desc)}">${esc(r.desc.slice(0, 220))}</div>
          </div>
          <div class="right"><div class="price">${esc(r.priceText)}</div><div class="dist">${r.dist == null ? '? km' : r.dist.toFixed(1) + ' km'}</div></div>
        </div>`).join('');
    }
    ['.sort', '.hcompat', '.hskin', '.hfaulty'].forEach((s) => { $(s).onchange = render; });

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const f = form.elements;
      const ll = f.loc.value.split(',').map((x) => Number(x.trim()));
      const cfg = {
        terms: f.terms.value, required: f.required.value, exclude: f.exclude.value, descMatch: f.descMatch.checked,
        loc: f.loc.value, lat: ll[0], lng: ll[1], maxKm: Number(f.maxKm.value) || 20,
        minPrice: Number(f.minPrice.value) || 0, maxPrice: Number(f.maxPrice.value) || 0,
        pages: Math.min(8, Math.max(1, Number(f.pages.value) || 3)), maxLookups: Math.min(500, Math.max(10, Number(f.maxLookups.value) || 150)),
      };
      if (!cfg.terms.trim()) return status('Enter at least one search.', null, true);
      if (ll.length !== 2 || !isFinite(cfg.lat) || !isFinite(cfg.lng)) return status('Enter your location as lat, lng (e.g. 40.71, -74.01).', null, true);
      const { lat, lng, ...toSave } = cfg; store.put('form', toSave).catch(() => {}); // a failure here shows up in the search itself
      $('.go').disabled = true; $('.stop').disabled = false; $('.tools').hidden = true; $('.list').innerHTML = '';
      const t0 = Date.now();
      try {
        const out = await run(cfg, { status });
        results = out.results;
        const s = out.stats, secs = Math.round((Date.now() - t0) / 1000);
        status(`${s.found} listings found, ${s.titleMatch} matched the title, ${s.looked} checked, ${results.length} within ${cfg.maxKm} km. ${secs}s.` +
          (s.skipped ? ` ${s.skipped} not checked (lookup limit).` : '') + (s.stopped ? ' Stopped early.' : ''), 1);
        $('.tools').hidden = false; render();
      } catch (e) {
        status((e instanceof FbError ? '' : 'Error: ') + e.message, null, true);
      } finally { $('.go').disabled = false; $('.stop').disabled = true; }
    };

    const mount = () => { if (!host.isConnected && document.body) document.body.appendChild(host); };
    const sync = () => { mount(); host.style.display = location.pathname.startsWith('/marketplace') ? '' : 'none'; };
    setInterval(sync, 1000); sync();
  }

  // Toolbar button (see background.js): open the panel here, or go to Marketplace first.
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (!m || m.type !== 'mp-search:open') return;
      if (location.pathname.startsWith('/marketplace')) openPanel(); else location.href = '/marketplace/';
    });
  } catch (e) { /* not important */ }
  if (document.body) buildUi(); else document.addEventListener('DOMContentLoaded', buildUi);
})();

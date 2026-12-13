// Marketplace fixer: cleans up Facebook's own Marketplace search page, in place.
// Runs inside Facebook's page (main world) from the very start of page load, so it can
// adjust Facebook's search requests and filter the results before they're shown.
// Settings are in CFG below: edit, then click the reload arrow on the extension's card
// in chrome://extensions and reload Facebook.
//
// What it does on Marketplace search:
//   1. Required words: put a word in quotes, e.g.  "makita" 18v battery , and only listings with
//      "makita" in the title are kept. The quotes are removed before Facebook sees the search.
//   2. Removes sponsored results.
//   3. Optionally keeps only listings from towns you list (drops far-off outliers).
//   4. Optionally turns off shipped listings.
//   5. Applies the same filtering to the first screen of results, which arrives inside the page HTML.
//
// Why the default sort is Facebook's "Suggested" and not "Distance: nearest first":
// tested on 2026-11-16, nearest-first returns a much looser set of results. For
// "makita 18v battery" it found 1 Makita battery in the first 72 results; Suggested found 24.
// Search results carry no coordinates, so this page can't be re-sorted by real distance.
// The search panel (content.js) does that by looking up each listing.
//
// Built against Facebook's web app as of 2026-11-16. Facebook changes these internals without notice.

(function () {
  'use strict';
  if (window.__mpFixLoaded) return;
  window.__mpFixLoaded = true;

  // ---------------- Settings ----------------
  const CFG = {
    titleMatch: 'quoted',        // 'quoted' = only "quoted" words are required in the title
                                 // 'all'    = every search word is required (strict; drops e.g. "Makita Battery 6a" for "makita 18v battery")
                                 // 'off'    = no title filtering
    hideAds: true,               // remove sponsored listings
    excludeWords: [],            // drop titles containing any of these, e.g. ['ryobi', 'skin only']
    allowCities: [],             // e.g. ['Springfield']; empty = keep all. Listings show a city, not a suburb.
    localPickupOnly: true,       // drop shipped-only listings
    sort: null,                  // null = Facebook's "Suggested" (recommended). Or 'DISTANCE_ASCEND', 'CREATION_TIME_DESCEND', 'PRICE_ASCEND'
    radiusKm: null,              // e.g. 20. Facebook treats this loosely: a 2 km search still returned listings 40+ km away
    exactMatch: true,            // Facebook's own exact-match setting. Tested: changed results in 1 of 13 searches; harmless
    debug: false,                // log what was removed to the console
  };
  // -------------------------------------------

  const URL_SORT = {
    DISTANCE_ASCEND: 'distance_ascend',
    CREATION_TIME_DESCEND: 'creation_time_descend',
    PRICE_ASCEND: 'price_ascend',
  };
  const REQ_PARAM = 'mpreq'; // our own URL param holding the required (quoted) words

  const log = (...a) => { if (CFG.debug) console.log('[mp-fix]', ...a); };
  const SEARCH_RE = /\/marketplace\/(?:[^/]+\/)?search/;
  const isSearchPath = () => SEARCH_RE.test(location.pathname);

  // ---------- URL: page 1 is rendered server-side from the URL ----------
  function wantedUrl(href) {
    const u = new URL(href, location.origin);
    if (!SEARCH_RE.test(u.pathname)) return null;
    let changed = false;
    const set = (k, v) => { if (u.searchParams.get(k) !== v) { u.searchParams.set(k, v); changed = true; } };
    const q = u.searchParams.get('query') || '';
    if (/["“”]/.test(q)) {
      // Move quoted words out of the query Facebook sees and into our own param.
      const req = [...q.matchAll(/["“”]([^"“”]+)["“”]/g)].map((m) => m[1].trim()).filter(Boolean);
      set('query', q.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim());
      if (req.length) set(REQ_PARAM, req.join('|'));
      else u.searchParams.delete(REQ_PARAM);
    }
    if (CFG.exactMatch) set('exact', 'true');
    if (CFG.sort && URL_SORT[CFG.sort]) set('sortBy', URL_SORT[CFG.sort]);
    if (CFG.localPickupOnly) set('deliveryMethod', 'local_pick_up');
    return changed ? u.toString() : null;
  }
  const first = wantedUrl(location.href);
  if (first) {
    // Guard against a redirect loop if Facebook ever strips one of these params server-side.
    let tried = null;
    try { tried = sessionStorage.getItem('mpFixRedirect'); sessionStorage.setItem('mpFixRedirect', first); } catch (e) {}
    if (tried !== first) { location.replace(first); return; }
  }

  // ---------- matching ----------
  const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const stem = (w) => w.replace(/ies$/, 'y').replace(/(ing|es|s)$/, '');
  const words = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
  const hasWord = (tStems, w) => tStems.some((t) => t === w || (w.length >= 3 && t.startsWith(w)));

  function requiredWords(query) {
    if (CFG.titleMatch === 'off') return [];
    if (CFG.titleMatch === 'all') return words(query).map(stem).filter((w) => w.length >= 2);
    // Quoted words come from our own URL param after a full page load, or straight from the
    // search in the URL when Facebook switched to a new search without reloading the page.
    const sp = new URLSearchParams(location.search);
    const req = sp.get(REQ_PARAM)
      || [...(sp.get('query') || '').matchAll(/["“”]([^"“”]+)["“”]/g)].map((m) => m[1]).join('|');
    return req.split('|').flatMap(words).map(stem).filter((w) => w.length >= 2);
  }

  function keepListing(l, query) {
    const title = l.marketplace_listing_title;
    const t = norm(title);
    if (CFG.excludeWords.some((w) => w && t.includes(norm(w)))) return false;
    if (CFG.allowCities.length) {
      const city = norm(l.location && l.location.reverse_geocode && l.location.reverse_geocode.city);
      if (city && !CFG.allowCities.some((c) => norm(c) === city)) return false;
    }
    const req = requiredWords(query);
    if (!req.length) return true;
    const tStems = words(title).map(stem);
    return req.every((w) => hasWord(tStems, w));
  }

  // Returns true if an edge should be kept.
  function keepEdge(edge, query) {
    const n = edge && edge.node;
    if (!n) return true;
    if (n.__typename === 'MarketplaceFeedAdStory' || n.story_type === 'AD') return !CFG.hideAds;
    const l = n.listing;
    if (!l || typeof l.marketplace_listing_title !== 'string') return true;
    return keepListing(l, query);
  }

  // Find the object that holds the search filters, wherever Facebook nests it.
  function findBrowseParams(o, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 8) return null;
    if ('filter_radius_km' in o || 'commerce_enable_shipping' in o) return o;
    for (const k in o) { const r = findBrowseParams(o[k], depth + 1); if (r) return r; }
    return null;
  }
  function findBqf(o, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 8) return null;
    if (o.bqf && typeof o.bqf.query === 'string') return o.bqf;
    for (const k in o) { const r = findBqf(o[k], depth + 1); if (r) return r; }
    return null;
  }

  // ---------- Rewrite Facebook's search requests ----------
  let currentQuery = new URLSearchParams(location.search).get('query') || '';
  function rewriteBody(body) {
    if (typeof body !== 'string' || body.indexOf('variables=') === -1) return null;
    const p = new URLSearchParams(body);
    const raw = p.get('variables');
    if (!raw || raw.indexOf('bqf') === -1) return null;
    let v; try { v = JSON.parse(raw); } catch (e) { return null; }
    const bp = findBrowseParams(v);
    if (!bp) return null;
    const bqf = findBqf(v);
    if (bqf && /["“”]/.test(bqf.query)) bqf.query = bqf.query.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim();
    const q = bqf ? bqf.query : '';
    if (CFG.exactMatch) bp.search_exact_match = true;
    // Only fill in a sort when the page didn't ask for one, so picking a sort in Facebook's menu still works.
    if (CFG.sort && !bp.commerce_search_sort_by) bp.commerce_search_sort_by = CFG.sort;
    if (CFG.localPickupOnly) { bp.commerce_enable_shipping = false; bp.commerce_enable_local_pickup = true; }
    if (CFG.radiusKm) bp.filter_radius_km = CFG.radiusKm;
    p.set('variables', JSON.stringify(v));
    return { body: p.toString(), query: q };
  }

  // ---------- Filter Facebook's search responses ----------
  function filterText(text, query) {
    if (!text || text.indexOf('marketplace_search') === -1) return text;
    let removed = 0;
    const out = text.split('\n').map((line) => {
      if (line.indexOf('feed_units') === -1) return line;
      let j; try { j = JSON.parse(line); } catch (e) { return line; }
      const fu = j && j.data && j.data.marketplace_search && j.data.marketplace_search.feed_units;
      if (!fu || !Array.isArray(fu.edges)) return line;
      const before = fu.edges.length;
      fu.edges = fu.edges.filter((e) => keepEdge(e, query));
      removed += before - fu.edges.length;
      return JSON.stringify(j);
    }).join('\n');
    if (removed) log('removed', removed, 'results for', JSON.stringify(query));
    return out;
  }

  const P = XMLHttpRequest.prototype;
  const origOpen = P.open, origSend = P.send;
  const rtDesc = Object.getOwnPropertyDescriptor(P, 'responseText');
  const rDesc = Object.getOwnPropertyDescriptor(P, 'response');

  P.open = function (method, url) { this.__mpUrl = String(url); return origOpen.apply(this, arguments); };
  P.send = function (body) {
    if (this.__mpUrl && this.__mpUrl.indexOf('/api/graphql') !== -1) {
      const r = rewriteBody(body);
      if (r) {
        body = r.body;
        currentQuery = r.query || currentQuery;
        const xhr = this, query = r.query;
        let cache = null;
        // Hold back partial reads; hand over the filtered result once the response is complete.
        const get = () => {
          if (xhr.readyState !== 4) return '';
          if (cache === null) {
            const raw = rtDesc.get.call(xhr);
            try { cache = filterText(raw, query); } catch (e) { cache = raw; }
          }
          return cache;
        };
        Object.defineProperty(xhr, 'responseText', { configurable: true, get });
        Object.defineProperty(xhr, 'response', {
          configurable: true,
          get() { return (xhr.responseType === '' || xhr.responseType === 'text') ? get() : rDesc.get.call(xhr); },
        });
        return origSend.call(this, body);
      }
    }
    return origSend.apply(this, arguments);
  };

  // ---------- First screen of results (embedded in the page HTML) ----------
  const rejectIds = new Set();
  function scanEmbedded() {
    document.querySelectorAll('script[type="application/json"]').forEach((s) => {
      if (s.__mpSeen) return;
      const t = s.textContent;
      if (t.indexOf('marketplace_search') === -1) return;
      let j; try { j = JSON.parse(t); } catch (e) { return; } // still streaming in; try again next pass
      s.__mpSeen = true;
      (function walk(o, d) {
        if (!o || typeof o !== 'object' || d > 40) return;
        if (o.marketplace_search && o.marketplace_search.feed_units && Array.isArray(o.marketplace_search.feed_units.edges)) {
          o.marketplace_search.feed_units.edges.forEach((e) => {
            const l = e && e.node && e.node.listing;
            if (l && l.id && !keepEdge(e, currentQuery)) rejectIds.add(String(l.id));
          });
          return;
        }
        for (const k in o) walk(o[k], d + 1);
      })(j, 0);
    });
  }
  function gridCell(el) {
    while (el && el.parentElement && el.parentElement.children.length < 8) el = el.parentElement;
    return el && el.parentElement ? el : null;
  }
  // Card text as shown (price, title, place), without the line content.js adds.
  const cardText = (a) => [...a.querySelectorAll('span')].filter((s) => s.childElementCount === 0 && !s.closest('[data-mp-badge]')).map((s) => s.textContent).join(' ');
  function cleanDom() {
    if (!isSearchPath()) return;
    scanEmbedded();
    // Also check each card on screen: when Facebook switches to a new search without reloading,
    // the first results arrive in its page-navigation data, which the request filter above never sees.
    const req = requiredWords(currentQuery);
    document.querySelectorAll('a[href*="/marketplace/item/"]').forEach((a) => {
      const c = gridCell(a);
      if (!c) return;
      const m = a.getAttribute('href').match(/\/marketplace\/item\/(\d+)/);
      let reject = !!(m && rejectIds.has(m[1]));
      const text = cardText(a);
      if (!reject && text.trim()) {
        const t = norm(text), tStems = words(text).map(stem);
        reject = CFG.excludeWords.some((w) => w && t.includes(norm(w))) || !req.every((w) => hasWord(tStems, w));
      }
      // data-mp-fix marks cards hidden here; content.js marks its own with data-mp-hidden.
      if (reject) { if (!c.dataset.mpFix) c.dataset.mpFix = '1'; if (c.style.display !== 'none') c.style.display = 'none'; }
      else if (c.dataset.mpFix) { delete c.dataset.mpFix; if (!c.dataset.mpHidden) c.style.display = ''; } // a reused card that now matches
    });
    if (CFG.hideAds) {
      document.querySelectorAll('span, div').forEach((e) => {
        if (e.childElementCount === 0 && /^​?\s*(Ad|Sponsored)$/.test(e.textContent.trim())) {
          const c = gridCell(e);
          if (c && !c.querySelector('a[href*="/marketplace/item/"]')) c.style.display = 'none';
        }
      });
    }
  }
  let pending = false;
  const schedule = () => { if (!pending) { pending = true; setTimeout(() => { pending = false; cleanDom(); }, 300); } };
  const startObserver = () => new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  if (document.documentElement) startObserver(); else document.addEventListener('DOMContentLoaded', startObserver);

  log('loaded', CFG);
})();

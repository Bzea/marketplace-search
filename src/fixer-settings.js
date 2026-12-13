// Marketplace Search: settings for fixer.js (Facebook's own search page), shared by the options page
// (options.js) and content.js. Saved in the extension's own storage under the key "fixer". fixer.js
// runs inside Facebook's page and can't read that storage, so content.js hands them over to it.
// (The distance, order and hide settings in the bar above the results are content.js's own, under "enh".)

(function () {
  'use strict';
  if (globalThis.MP_FIXER_SETTINGS) return;

  const KEY = 'fixer';
  const TITLE_MATCH = ['quoted', 'all', 'off'];
  const SORTS = ['DISTANCE_ASCEND', 'CREATION_TIME_DESCEND', 'PRICE_ASCEND'];
  const DEFAULTS = {
    enabled: true,           // off = Facebook's search page is left exactly as Facebook made it
    titleMatch: 'quoted',    // 'quoted' = only "quoted" words are required in the title
                             // 'all'    = every search word is required (strict; drops e.g. "Makita Battery 6a" for "makita 18v battery")
                             // 'off'    = no title filtering
    hideAds: true,           // remove sponsored listings
    excludeWords: [],        // drop titles containing any of these, e.g. ['ryobi', 'skin only']
    allowCities: [],         // e.g. ['Springfield']; empty = keep all. Listings show a city, not a suburb.
    localPickupOnly: true,   // drop shipped-only listings
    sort: null,              // null = Facebook's "Suggested" (recommended), or one of SORTS
    radiusKm: null,          // e.g. 20. Facebook treats this loosely: a 2 km search still returned listings 40+ km away
    exactMatch: true,        // Facebook's own exact-match setting. Tested: changed results in 1 of 13 searches; harmless
    debug: false,            // log what was removed to the console
  };

  const bool = (v, d) => (typeof v === 'boolean' ? v : d);
  // A list can arrive as an array or as comma-separated text from the options page.
  const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
    .map((s) => String(s).trim()).filter(Boolean);

  // Fill in anything missing or invalid with its default. Always returns a complete, fresh object.
  function normalize(f) {
    f = f && typeof f === 'object' ? f : {};
    const D = DEFAULTS;
    const r = Math.round(Number(f.radiusKm));
    return {
      enabled: bool(f.enabled, D.enabled),
      titleMatch: TITLE_MATCH.includes(f.titleMatch) ? f.titleMatch : D.titleMatch,
      hideAds: bool(f.hideAds, D.hideAds),
      excludeWords: list(f.excludeWords),
      allowCities: list(f.allowCities),
      localPickupOnly: bool(f.localPickupOnly, D.localPickupOnly),
      sort: SORTS.includes(f.sort) ? f.sort : D.sort,
      radiusKm: f.radiusKm !== '' && f.radiusKm != null && r >= 1 ? r : D.radiusKm,
      exactMatch: bool(f.exactMatch, D.exactMatch),
      debug: bool(f.debug, D.debug),
    };
  }

  globalThis.MP_FIXER_SETTINGS = {
    KEY,
    defaults: () => normalize({}),
    normalize,
    load: async () => normalize((await chrome.storage.local.get(KEY))[KEY]),
    save: (f) => chrome.storage.local.set({ [KEY]: normalize(f) }),
  };
})();

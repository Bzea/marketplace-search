# Marketplace tools: Requestly setup

Two separate scripts. Use either or both.

- **Marketplace Search** (`fb-marketplace-search.js`): a search panel that finds listings, checks each one's map location and description, and sorts by real distance. This is the accurate one.
- **Marketplace fixer** (`fb-marketplace-fix.js`): cleans up Facebook's normal search page (ads, quoted required words). Lighter, but limited to what the search results show.

# Part A: Marketplace Search

## Install with Violentmonkey (recommended)

Use `marketplace-search.user.js`. It's the same search panel, adapted for Violentmonkey:
- **Storage:** uses Violentmonkey's storage, so Facebook can't wipe the cache.
- **Runs where it's allowed:** inside the page if Facebook's security policy permits, otherwise in Violentmonkey's sandbox.
- **Menu entry:** **Open Marketplace Search**.

1. Install Violentmonkey. On **Firefox**, use the regular release. On **Chrome**, only the beta works; the regular release no longer runs there.
2. Violentmonkey dashboard → **+** → **New**. Replace everything with the contents of `marketplace-search.user.js` and save. Or drag the file onto the dashboard.
3. Open facebook.com/marketplace. The blue **Marketplace Search** button appears bottom-right, or use Violentmonkey's toolbar menu → **Open Marketplace Search**.

Also works in Tampermonkey; that's untested. On Chrome, turn on **Allow User Scripts** in Tampermonkey's extension details.

Tested in a Facebook page with stand-ins for Violentmonkey's functions, in its stricter sandbox mode: menu entry, location fill-in, storage and a full search all worked. Not tested inside Violentmonkey itself.

## Install with Requestly

Requestly → **New Rule** → **Insert Scripts**

- **If request URL** → **Contains** → `facebook.com`
- Language **JavaScript**, source **Custom code**
- Paste all of `fb-marketplace-search.js`

Open any Marketplace page. A blue **Marketplace Search** button should appear bottom-right.

**If the button doesn't appear,** Facebook's security policy probably blocked the injection. Tested on facebook.com: a plain inline `<script>` is blocked; a `blob:` script or one carrying the page's nonce runs. Whether Requestly's Insert Script works depends on which way it injects, which I couldn't test. Fallbacks, in order:
1. Tampermonkey on Chrome (turn on "Allow User Scripts" for it), or Violentmonkey on Firefox. Header:
   ```
   // ==UserScript==
   // @name         Marketplace Search
   // @match        https://www.facebook.com/*
   // @run-at       document-start
   // @grant        none
   // ==/UserScript==
   ```
2. A Requestly **Modify Headers** rule that removes the `content-security-policy` response header on `facebook.com`. This switches off one of Facebook's protections against malicious scripts in your browser, so I'd use option 1 first.

## Use

| Field | Example | Notes |
|---|---|---|
| Searches, one per line | `makita mitre saw` / `makita drop saw` / `makita compound saw` / `makita LS0815` | Each line is a separate Facebook search. Other names find listings the first one misses. |
| Title must contain | `makita, mitre\|miter\|drop saw\|compound\|ls0\|ls1` | Comma = and, `\|` = or. Model prefixes work (`ls0` matches LS0815FL). |
| Exclude words | `for parts, ryobi` | Checked against title and description. |
| Also accept description matches | off | Finds listings like "Drop saw" whose description says Makita. Costs one lookup per listing. |
| Your location | `40.7128, -74.0060` | Filled from the page; right-click a spot in Google Maps to copy yours. |
| Max distance | 20 km | Real distance from each listing's map location. |
| Pages per search | 3 | 24 listings each. |
| Max listing lookups | 150 | Cap on per-listing checks per run. |

Results show distance, price, condition, listing age and a description preview. **Not genuine?** also catches "for/fits Makita battery" (usually an unbranded tool that takes Makita batteries); it can flag a genuine charger described that way, hence the question mark. They can be sorted by nearest, cheapest or newest, and have flags for **Not genuine?** ("compatible", "aftermarket"…), **Refurbished**, **Skin only** and **Faulty/parts**. **New** marks listings that weren't there the last time you ran the same search.

Keep the tab in front while it runs. Chrome slows timers in background tabs: a test run took 5 minutes in a hidden tab. Measured in a visible tab: 26 s for 4 searches × 3 pages plus 58 listing checks, and 18 s for the same search repeated (listing details are cached for 24 hours, so a repeat mostly costs the search pages).

## Test run (2026-11-16)

Four searches (mitre / drop / compound saw / LS0815), "makita" required, 20 km:
- 84 unique listings found, 57 with Makita in the title.
- With `makita, mitre|miter|drop saw|compound|ls0|ls1|dls` as the required rule: 11 listings passed, and all 11 were Makita mitre or drop saws. No Makita saw among the 84 was missed.
- 8 of those were within 20 km by their map location (5.8 to 15.2 km). Two more, at 21 and 24 km, were correctly dropped.
- It flagged a "makita batteries" listing whose description says "Makita-Compatible… Refurbished".

Second round, run through the panel itself in a visible tab:

| Test | Result |
|---|---|
| `makita grinder` / `makita angle grinder`, rule `makita, grinder`, 20 km | 9 results, all Makita angle grinders, 4.1–17.6 km |
| Mitre saw search again with `makita, mitre\|miter\|drop saw\|compound\|ls0\|ls1\|dls` and description matching on | 10 results, all Makita mitre/drop saws, 5.8–15.2 km, 26 s |
| Same search repeated after removing 2 listings from the seen list | exactly those 2 marked **New**; 18 s |
| Sort by price, form remembered across page loads, location filled from the page | all worked |

Facebook's results vary between runs: the same four searches returned 84 listings the first time and 58 the second. Known gap: the faulty flag missed "doesn't cut 45 degree angle", since it only looks for set phrases.

Not measured: listings Facebook never returned for any of the four searches. Repeating a search with more name variants is the main lever on that.

## Risks

It uses your logged-in session and sends requests at a measured pace (0.7 s between search pages, 2 lookups at a time). That's automated access, which is against Facebook's terms. Heavy use could get the account rate-limited or asked to verify. It only runs when you press Search.

# Part B: Marketplace fixer

## How to search with it

Put the word that must be in the title in quotes:

```
"makita" 18v battery
"makita" mitre saw
```

Only listings with "makita" in the title are kept. The rest of the search is passed to Facebook as normal, with the quotes removed (Facebook treats quoted searches differently and returns fewer results). Searches without quotes are filtered only for ads and the other settings.

Leave the sort on Facebook's default, **Suggested**. See "What the testing showed" for why.

## Rule 1: Query Param (optional, saves a reload)

Requestly → **New Rule** → **Query Param**

- **If request URL** → **Matches (Regex)**:
  `/facebook\.com\/marketplace\/([^\/]+\/)?search/`
- Actions (**Add / Replace**):
  | Param | Value |
  |---|---|
  | `deliveryMethod` | `local_pick_up` |
  | `exact` | `true` |

Without this rule the script adds these itself, at the cost of one extra reload per search.

## Rule 2: Insert Script (does the actual filtering)

Requestly → **New Rule** → **Insert Scripts**

- **If request URL** → **Contains** → `facebook.com`
- Language **JavaScript**, source **Custom code**
- Inject **before page load**
- Paste all of `fb-marketplace-fix.js`

Settings are in the `CFG` block at the top of the script:

| Setting | Default | What it does |
|---|---|---|
| `titleMatch` | `'quoted'` | `'quoted'`: quoted words required. `'all'`: every search word required (strict; drops "Makita Battery 6a" for "makita 18v battery"). `'off'` |
| `hideAds` | `true` | Removes sponsored results |
| `excludeWords` | `[]` | e.g. `['skin only', 'parts only']` |
| `allowCities` | `[]` | e.g. `['Springfield']`. Drops far-off outliers from other towns. Facebook labels a whole metro area with the main city's name, so this can't narrow it to nearby suburbs |
| `localPickupOnly` | `true` | Removes shipped-only listings |
| `sort` | `null` | `null` = Suggested (recommended). `'DISTANCE_ASCEND'` = nearest first, which makes results much looser (see below) |
| `radiusKm` | `null` | Facebook treats this loosely (see below) |
| `exactMatch` | `true` | Facebook's exact-match setting. Changed results in 1 of 13 test searches; harmless |
| `debug` | `false` | Logs what was removed to the console |

## Without Requestly

The same file works in Violentmonkey or Tampermonkey. Add this header:

```
// ==UserScript==
// @name         Marketplace fixer
// @match        https://www.facebook.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==
```

## What the testing showed (2026-11-16)

Searches replayed through Facebook's own search request, from a logged-in page, with local pickup only. Repeat runs returned identical results, so the differences below come from the setting being tested, not chance.

**"Distance: nearest first" makes results much worse.** Same radius (10 km), first 72 results:

| Search | Titles with "Makita" and the item type: nearest first | Suggested |
|---|---|---|
| makita 18v battery | 1 | 24 |
| makita mitre saw | 1 | 11 |
| makita drill | 3 | 10 |
| makita (titles with "Makita") | 34 | 63 |

With nearest first, Facebook seems to ignore most of the search and returns nearby power tools of any brand in distance order. "makita mitre saw" and "makita 18v battery" got mostly the same listings.

**Real distance sorting isn't possible from search results alone.** Listings carry only a city name, with no coordinates, and a whole metro area shows as one city. (The search panel in Part A gets coordinates by looking up each listing.)

**Radius isn't a hard limit.** A 2 km search still returned listings from towns 40 to 70 km away, and the 2 km and 5 km results barely overlapped (9 of 72).

**Exact match barely matters.** It changed results in only 1 of 13 test searches ("road bike"), and in none of 8 Makita searches.

**Sponsored results:** 0 to 4 per 72 to 120 results.

Facebook changes these internals without notice. If results look unfiltered, set `debug: true` and check the console for `[mp-fix]` lines.

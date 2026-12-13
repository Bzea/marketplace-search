# Marketplace Search

A Chrome/Edge extension that makes Facebook Marketplace search usable:

- **Several searches at once.** Each line is its own Facebook search, so other names for the same thing (mitre saw / drop saw / model number) are all covered.
- **Strict title rules.** Comma = and, `|` = or. Fuzzy matches and other brands are dropped.
- **Real distance.** Each listing's map location is looked up, so results sort by actual distance from you, and the max distance is a hard limit.
- **No ads.** Sponsored results are skipped.
- **Cleans up Facebook's own search page too:** quote the words that must be in the title, e.g. `"vw polo gti"`, and the rest (and every ad) is hidden.
- **Flags** for knockoffs ("compatible", "for Makita battery"), refurbished, skin-only and faulty listings, plus **New** for listings that weren't there the last time you ran the same search.

## Install

1. Download this repo (green **Code** button → **Download ZIP**, then unzip), or `git clone` it.
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the folder that contains `manifest.json`.
5. Optional: pin it with the puzzle-piece icon in the toolbar.

To update after pulling new code, click the reload arrow on the extension's card, then reload any open Facebook tabs.

Chrome may show a banner about developer-mode extensions when it starts; that's expected for an extension that isn't from the Web Store.

## Open it

- On any facebook.com/marketplace page, click the blue **Marketplace Search** button (bottom right), or
- click the extension's toolbar icon. It opens the panel, or takes you to Marketplace first.

You need to be logged in to Facebook in that browser.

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

## Facebook's own search page

The extension also cleans up Facebook's normal Marketplace search page, in place, with no panel involved:

- **Required words:** put the words that must be in the title in quotes, e.g. `"vw polo gti"` or `"makita" 18v battery`. Listings without them in the title are hidden. The quotes are removed before Facebook sees the search (Facebook returns fewer results for quoted searches). Searches without quotes are only cleaned of ads.
- **No ads:** sponsored results are removed.
- **Local pickup only:** shipped-only listings are removed.

The first search after typing takes one extra reload while it moves the quoted words into the page address (`mpreq=`) and adds `exact=true&deliveryMethod=local_pick_up`.

Leave the sort on Facebook's default, **Suggested**; see "Why it searches this way" below.

With strict words, few listings may be left, and Facebook keeps loading more pages in the background as you scroll. That's normal; it stops when Facebook runs out of results.

**Settings** are in the `CFG` block at the top of `src/fixer.js`. After changing one, click the reload arrow on the extension's card in `chrome://extensions`, then reload Facebook.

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

**Tested 2026-12-13** on the real search page for `"vw polo gti"`. Of Facebook's 24 first-screen results, 2 stayed, both with VW Polo GTI in the title (the Golfs were hidden). Facebook then loaded 11 more pages while scrolling; the fixer removed every listing in them, so no non-matching listings or ads appeared.

## How it works

| File | Runs | Does |
|---|---|---|
| `manifest.json` | | Extension settings. Only asks for access to `www.facebook.com` and its own storage. |
| `src/content.js` | on facebook.com, in the extension's sandbox | The panel, the searches, matching, distance and flags. Saves the form and a 24-hour cache of listing details in the extension's storage (Facebook can't clear it; entries older than a week are deleted). |
| `src/page.js` | inside Facebook's page | Watches Facebook's own requests for the current request format, so the panel keeps working when Facebook changes it. Also sends requests from the page if the panel can't send them itself. |
| `src/fixer.js` | inside Facebook's page, from the start of page load | Cleans up Facebook's own search page: quoted required words, no ads, local pickup only. |
| `src/background.js` | in the background | The toolbar button. |

Requests go only to `www.facebook.com`, using your logged-in session, and only when you press **Search**. Nothing is sent anywhere else.

**Tested 2026-12-13** in a logged-in Marketplace page, with `page.js` and `content.js` loaded into it and a stand-in for the extension's storage. Everything below worked:
- The panel button appeared and the toolbar message opened the panel.
- The location was filled in from the page.
- `page.js` picked up Facebook's current search request, which had changed since November.
- A 2-search run found 34 listings; 13 matched, all of them Makita drills, sorted by distance, in 14 s.
- The same run with every request sent through `page.js` gave the same 13 results.
- The "reload this page" message showed when the extension's storage was cut off.

Not yet tested as an installed extension: that needs Chrome's Load unpacked, which the test browser can't do.

Built against Facebook's web app as of 2026-11-16. Facebook changes these internals without notice; if searches start failing, open any Marketplace search and any listing once (the extension picks up the new format), then try again.

## Why it searches this way (tests from 2026-11-16)

Searches replayed through Facebook's own search request, from a logged-in page, with local pickup only. Repeat runs returned identical results, so the differences below come from the setting being tested, not chance.

**"Distance: nearest first" makes results much worse.** Same radius (10 km), first 72 results:

| Search | Titles with "Makita" and the item type: nearest first | Suggested |
|---|---|---|
| makita 18v battery | 1 | 24 |
| makita mitre saw | 1 | 11 |
| makita drill | 3 | 10 |
| makita (titles with "Makita") | 34 | 63 |

With nearest first, Facebook seems to ignore most of the search and returns nearby power tools of any brand in distance order. "makita mitre saw" and "makita 18v battery" got mostly the same listings.

**Real distance sorting isn't possible from search results alone.** Listings carry only a city name, with no coordinates, and a whole metro area shows as one city. That's why the extension looks up each listing for its map location.

**Radius isn't a hard limit.** A 2 km search still returned listings from towns 40 to 70 km away, and the 2 km and 5 km results barely overlapped (9 of 72).


**Sponsored results:** 0 to 4 per 72 to 120 results.

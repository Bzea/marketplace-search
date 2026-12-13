# Marketplace Search

A Chrome/Edge extension that upgrades Facebook Marketplace's own search page, in place:

- **Required words.** Put the words that must be in the title in quotes, e.g. `"polo gti"` or `"makita" 18v battery`. Listings without them are hidden.
- **Real distance on every card.** Each listing's map location is looked up, and its card shows the distance from you, e.g. **2.1 km** · Used - Good.
- **Nearest first**, with an optional max distance that really is a limit (Facebook's own radius isn't).
- **No ads**, and no shipped-only listings.
- **Flags** on cards: **Not genuine?** ("compatible", "aftermarket", "for Makita battery"), **Refurbished**, **Skin only**, **Faulty/parts**. Faulty listings are hidden by default.

## Install

1. Download this repo (green **Code** button → **Download ZIP**, then unzip), or `git clone` it.
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the folder that contains `manifest.json`.

To update after pulling new code, click the reload arrow on the extension's card, then reload any open Facebook tabs.

Chrome may show a banner about developer-mode extensions when it starts; that's expected for an extension that isn't from the Web Store. You need to be logged in to Facebook in that browser.

## Use

Search in Facebook's own **Search Marketplace** box, as normal, with must-have words in quotes:

```
"polo gti"
"makita" 18v battery
"ryobi" drill
```

A **Marketplace Search** bar appears above the results:

| Setting | What it does |
|---|---|
| From | Where distances are measured from, as `lat, lng`. Right-click your spot in Google Maps to copy it. Blank = the location in Facebook's filters, which is usually the city centre, so set your own for real distances. |
| Max … km | Hides listings further away. Blank = no limit. |
| Order | **Nearest first** or **Facebook's** order. |
| Hide "not genuine?" / skin only / faulty | Hides cards with that flag. |
| (right side) | How many cards have been checked, and how many are hidden and why. |

Settings are saved and apply to every search. Each card gets a line under its location with distance, condition and flags; **… km** means it's still being checked, **? km** means Facebook gave no map location.

Cards are checked 2 at a time as they appear, about 5 s for a screen of results. Details are cached for 24 hours, so going back to a search is instant. At most 300 listings are checked per search page. Keep the tab in front: Chrome slows background tabs down.

Leave Facebook's **Sort by** on its default, **Suggested**: "nearest first" makes Facebook's matching much looser (see the tests below), and the extension sorts by real distance anyway.

The toolbar icon takes you to Marketplace, or on a search page, to the settings bar.

### More settings (in code)

`src/fixer.js` has a `CFG` block for how Facebook's search itself is cleaned up. After changing one, click the reload arrow on the extension's card in `chrome://extensions`, then reload Facebook.

| Setting | Default | What it does |
|---|---|---|
| `titleMatch` | `'quoted'` | `'quoted'`: quoted words required. `'all'`: every search word required (strict; drops "Makita Battery 6a" for "makita 18v battery"). `'off'` |
| `hideAds` | `true` | Removes sponsored results |
| `excludeWords` | `[]` | e.g. `['skin only', 'parts only']` |
| `allowCities` | `[]` | e.g. `['Springfield']`. Drops far-off outliers from other towns. Facebook labels a whole metro area with the main city's name |
| `localPickupOnly` | `true` | Removes shipped-only listings |
| `sort` | `null` | `null` = Suggested (recommended). `'DISTANCE_ASCEND'` = Facebook's nearest first, which makes results much looser |
| `radiusKm` | `null` | Facebook treats this loosely; use the bar's Max km instead |
| `exactMatch` | `true` | Facebook's exact-match setting. Changed results in 1 of 13 test searches; harmless |
| `debug` | `false` | Logs what was removed to the console |

When you open a search page directly (a link, or a reload), the fixer reloads it once to move the quoted words out of the search Facebook sees (`mpreq=`) and to add `exact=true&deliveryMethod=local_pick_up`. A search typed into the box while you're already on Marketplace doesn't reload, and Facebook gets the quotes as typed, which can return a few fewer results.

## Tested 2026-12-13

In a logged-in Marketplace search page, with the extension's three page scripts loaded into it and a stand-in for the extension's storage:

- **`"polo gti"`, opened directly:** 24 cards → 5 left with Polo GTI in the title. All 5 checked in 5 s and put nearest first (6.9, 6.9, 7.2, 7.5, 8.2 km from Facebook's city-centre location), with conditions shown.
  - **Max 7 km:** hid 3 cards ("hidden: 3 too far").
  - **Order "Facebook's":** put Facebook's order back.
  - **Bad location:** typing a nonsense location was refused with a hint.
- **`"ryobi" drill`, typed into the box after a plain "drill" search:** no page reload. All visible cards were Ryobi; 16 of 16 checked, nearest first (3.0 km first). Skin-only cards were flagged, and a faulty one was hidden.
- **Scrolling `"vw polo gti"`:** Facebook loaded 11 more pages, and every non-matching listing and ad in them was removed.
- **Lone cards:** a card left alone in a row keeps its normal size, instead of stretching to full width.

Not tested as an installed extension; that needs Chrome's Load unpacked, which the test browser can't do. An earlier version, with the same request code, ran fine when installed.

## Risks

It uses your logged-in session to look up each listing you're shown, 2 at a time, on Marketplace search pages only. That's automated access, which is against Facebook's terms. Heavy use could get the account rate-limited or asked to verify.

## How it works

| File | Runs | Does |
|---|---|---|
| `manifest.json` | | Extension settings. Only asks for access to `www.facebook.com` and its own storage. |
| `src/fixer.js` | inside Facebook's page, from the start of page load | Cleans up Facebook's search: quoted required words (in Facebook's replies and on the cards shown), no ads, local pickup only. |
| `src/content.js` | on facebook.com, in the extension's sandbox | Looks up the cards shown, adds the distance line, orders and hides cards, and draws the settings bar. Keeps settings and a 24-hour cache of listing details in the extension's storage (Facebook can't clear it; entries older than a week are deleted). |
| `src/page.js` | inside Facebook's page | Picks up Facebook's current listing-request format, so lookups keep working when Facebook changes it, and sends requests from the page if the extension can't send them itself. |
| `src/background.js` | in the background | The toolbar button. |

Requests go only to `www.facebook.com`. Nothing is sent anywhere else.

Built against Facebook's web app as of 2026-11-16 (checked again 2026-12-13). Facebook changes these internals without notice. If cards stop getting distances, open any listing once (the extension picks up the new format) and reload.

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

The earlier version's separate search panel (several searches at once, title rules with and/or) is in the git history at commit `3004241`.

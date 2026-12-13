# Handoff: Marketplace Search

Updated 2026-12-13 (2.1.1).

## State

- Chrome/Edge MV3 extension, version 2.0.0. It upgrades Facebook's own Marketplace search page in place; the separate search panel is gone (D-007). Private repo: https://github.com/Bzea/marketplace-search (branch `main`, pushed). Local copy: `D:\Projects\marketplace-search`.
- The user has it installed with **Load unpacked**. Version 1.1.0 (with the panel) ran fine in their Chrome; 2.0.0 is untested as installed.
- Version 2.1.1: 2.1.0 (options page for the fixer, D-010) plus the loop fix in D-011. Merged into `main` and pushed.
- Files:
  - `manifest.json`
  - `src/content.js`: isolated world. Looks up the cards on Facebook's search page, adds a distance/condition/flags line to each, orders them with CSS `order` (nearest first), hides far/sold/flagged ones (`data-mp-hidden`), and draws a settings bar (shadow DOM) above Facebook's results grid. Settings are in storage key `enh`.
  - `src/page.js`: main world. Reports Facebook's request format and sends requests from the page as a backup.
  - `src/fixer.js`: main world, `document_start`. Cleans up Facebook's own search page: filters search replies, plus a card-by-card text check (`data-mp-fix`) for searches typed in-page. From 2.1.0 its settings come from the options page through `content.js` (D-010).
  - `src/fixer-settings.js` (2.1.0): the fixer settings' defaults and validation, shared by `content.js` and the options page. Storage key `fixer`.
  - `src/options.html`, `src/options.js` (2.1.0): the options page ("More settings").
  - `src/background.js`: the toolbar button. From 2.1.0 it also opens the options page for the bar's "More settings" link.
  - `icons/`, `README.md`.
- Earlier versions are only in git history: Requestly scripts and the Violentmonkey userscript at `01f0c3f`, the search panel at `3004241`.

## How things were tested

- The built-in browser pane can't load extensions. Script files were passed into a logged-in Facebook page in the URL `#` part:
  1. A relay page on `127.0.0.1:8765` (python `http.server`) reads the files and navigates to a facebook.com URL with `#mptest=<json>`.
  2. In the page, the JSON is read back from `performance.getEntriesByType('navigation')[0].name`.
  3. The files are injected as `blob:` scripts, which Facebook's security policy allows.
- Popups don't work in the pane: `window.open` navigates the same tab.
- `content.js` was tested by wrapping it as `(function (chrome) { ... })(shim)`, with an in-memory `chrome.storage` stand-in.
- Open the test address with `exact=true&deliveryMethod=local_pick_up` already in it, or the fixer reloads the page and wipes the injected scripts.
- Another session may already run a test server on port 8765; use another port.
- 2.1.0 settings handoff: checked in Node with stubbed DOM/XHR (`vm` contexts for the two worlds, running the real `fixer-settings.js`, `content.js` and `fixer.js`). 14 checks passed: both load orders, a search request held until settings arrive and then rewritten, response filtering, the loop guard, switched off (hooks removed, request untouched), and the 5 s give-up.
- 2.1.0 options page: tested in the pane from `127.0.0.1`. A wrapper page defined a localStorage-backed `chrome.storage` and then loaded `options.html`'s body and scripts. Saving, list clean-up, the on/off switch greying the fields, reload, and Restore defaults all worked.
- 2.1.0 on Facebook (scripts injected into a logged-in search page, as for 2.0.0): the settings reached the fixer, a `ryobi` search showed only Ryobi cards (9 of 9 checked), and the "More settings" link was in the bar.
- 2.1.1 loop fix, on Facebook (scripts injected): with a stand-in for another extension's XHR hook, 2.1.0 overflowed the stack and 2.1.1 didn't; without it, 2.1.1 filtered all 6 search replies while scrolling, with no errors (D-011).
- 2.1.0 stub search page: a page served from `127.0.0.1:8765/marketplace/search/`. It had 9 listing cards in a flex grid, an ad cell, and Facebook-style embedded JSON. It loaded the real `page.js`, `fixer.js`, `fixer-settings.js` and `content.js` in manifest order, with a localStorage-backed `chrome` stand-in (5 ms async get), all in one world. Results:
  - Defaults, opened with `query="vw polo gti"`: one redirect to `?query=vw+polo+gti&mpreq=vw+polo+gti&exact=true&deliveryMethod=local_pick_up` (2 page loads, no loop). Settings reached the fixer 6 ms after `mp-fix:ask`. The 5 non-Polo cards and the ad were hidden.
  - The bar's **More settings** link sent `mp-search:options`.
  - Fixer off: no redirect, all 10 cells shown, nothing marked `data-mp-fix`, XHR `open`/`send` back to `page.js`'s, and the bar still drawn.
  - `excludeWords: ['parts only']`, sort price, pickup off: `sortBy=price_ascend` added, `deliveryMethod` not, and the "parts only" card hidden.
- The live test on Facebook was skipped at the user's choice (2026-12-13); the pane's Facebook tab was logged out. The user will test the installed extension after the merge.

## Decisions

- **D-001** Standalone MV3 extension instead of Requestly/Violentmonkey scripts.
  - Why: no host extension needed; stable Violentmonkey no longer runs on Chrome; extension scripts aren't blocked by Facebook's security policy.
  - Replaces: the Requestly scripts and `marketplace-search.user.js`.
- **D-002** Panel in the isolated world with `chrome.storage.local`. `page.js` in the main world watches Facebook's XHRs and passes them over through DOM CustomEvents (`mp-search:seen`). It also sends requests on request (`mp-search:req` / `mp-search:res`) when the panel's own `fetch` throws.
  - Why: storage Facebook can't clear; only the main world can see Facebook's requests.
  - Replaces: GM_* storage and the in-page XHR snooping.
- **D-003** The in-page fixer is restored as `src/fixer.js` (main world, `document_start`, listed after `page.js`). Settings stay in its `CFG` block; edit, then reload the extension.
  - Why: the user wants filtering on Facebook's own search page, not only results in the panel.
  - Replaces: the Requestly Insert Script rule.
- **D-004** Search uses Facebook's "Suggested" order, not nearest-first; real distance comes from looking up each listing.
  - Why: nearest-first returned far looser results in the 2026-11-16 tests.
- **D-005** Repo is private. Location details were scrubbed from files and history (history rewritten once, force-pushed on 2026-12-13). Commits use GitHub's noreply address.
  - Why: the user asked for nothing identifying.
- **D-006** The panel's "Title must contain" stays opt-in. A blank rule does not default to the search-line words.
  - Why: the user declined the change on 2026-12-13.

- **D-007** The separate search panel is replaced by upgrading Facebook's own search page in place: distance line on each card, nearest first via CSS `order`, max distance, flag hiding, and a settings bar inside the page above the results.
  - Why: the user wants results physically on Facebook's page, not in a panel or overlay (2026-12-13). They chose this over moving the panel's multi-search into the page.
  - Replaces: the panel UI and multi-search in `content.js`, and D-006, which no longer applies.
- **D-008** `fixer.js` also checks each card's visible text for the quoted words.
  - Why: when a search is typed while already on Marketplace, Facebook delivers the first results in its page-navigation data (`/ajax/navigation/`), not the search request the fixer filters.
  - Replaces: filtering only Facebook's search replies.
- **D-009** Cards get `max-width` = Facebook's own maximum card width, read from the grid's `<style>` children.
  - Why: Facebook's cards stretch to fill their row, so a card left alone after hiding grew to full width.
- **D-010** (2.1.0) The fixer's `CFG` block is replaced by an options page (`options_ui`, opens in a tab; "More settings" link at the right end of the bar, or right-click the toolbar icon → Options). Settings are saved in `chrome.storage.local` under `fixer` = `{ enabled, titleMatch, hideAds, excludeWords, allowCities, localPickupOnly, sort, radiusKm, exactMatch, debug }`. Defaults are unchanged from the old `CFG`; they and the validation live in `src/fixer-settings.js`.
  - Handoff to the main world: `content.js` reads the settings at `document_start` and sends them as JSON in a `mp-fix:cfg` DOM event. `fixer.js` sends `mp-fix:ask` when it starts, in case `content.js` loaded first. Only the first `mp-fix:cfg` counts. Until it arrives, the fixer does no redirect and no filtering, and holds any async search XHR. Then it either redirects once (same URL rewrite and sessionStorage loop guard as before), or releases held requests and starts filtering. If switched off, or nothing arrives within 5 s, it puts back `XMLHttpRequest.prototype.open/send` (when still its own) and stays out of the way. If `content.js` can't read storage, it sends `{enabled:false}`. Switched off means Facebook's searches and results are untouched by the fixer; `content.js`'s bar and distance lines still run.
  - `content.js` footprint: one block after `class FbError`, plus the "More settings" button and its click line in `buildBar()`.
  - Why: the user had to edit code and reload the extension to change a setting (O-005). The fixer runs in the main world and can't read `chrome.storage`.
  - Considered and not used: a copy in facebook.com `localStorage` (stale for one page load, and Facebook can clear it), and dynamically registered scripts (MV3 can't register inline code). A floating-button switch was built against 1.1.0 and dropped with the panel.
  - Trade-off: the redirect now happens a few ms into the page load instead of synchronously. The settings are visible to Facebook's page through the event (noted in the README under Risks).
  - Replaces: D-003's "settings stay in its `CFG` block".

- **D-011** (2.1.1) The fixer's `response`/`responseText` override reads the real value by taking its own property off the request for the moment it reads, and a read that comes back in while one is running gets the plain value.
  - Why: the installed 2.1.0 hit "Uncaught RangeError: Maximum call stack size exceeded" at `fixer.js` line 200 (the `response` getter) on a search page in the user's Chrome. Facebook's own code only reads `responseText`, so another extension's XHR hook was almost certainly in the loop. Which one is not known. A stand-in hook that loads first and whose `responseText` returns `this.response` reproduced the error with the 2.1.0 code: 9712 nested reads, and scrolling stopped loading results. With the fix there were no errors, the hook was never re-entered, and all 6 search replies were still filtered.
  - Replaces: reading through descriptors copied from `XMLHttpRequest.prototype` at start-up, which may already be another script's getters.

## Open questions

- **O-001** Car listings showed 0.3 km from the city-centre point. Do vehicle listings only carry a city-level location? If so, the panel's distances for cars are meaningless and should be marked as approximate.
- **O-002** 2.0.0 is untested as an installed extension; it was only tested by injecting `page.js`, `fixer.js` and `content.js` into an already-loaded page.
- **O-003** Closed in 2.0.0: the extension no longer runs its own searches, so Facebook's search request ID doesn't matter. Only the listing-lookup fallback ID (`29715348421382972`, still working on 2026-12-13) does; `page.js` picks up the current one when you open any listing.
- **O-004** The flags are tuned for power tools. "Not genuine?" fires on "aftermarket" car parts. "Faulty" misses wording like "doesn't cut 45 degree angle".
- **O-005** Closed 2026-12-13 by D-010 (options page, 2.1.0).
- **O-006** A search typed while already on Marketplace sends the quotes to Facebook as typed (no reload to strip them), so Facebook may return a few fewer results. The cards are still filtered correctly.

- **O-007** 2.1.0 is untested as an installed extension and on real Facebook (the live test was skipped; see "How things were tested"). Also unmeasured: how long `chrome.storage.local.get` takes at `document_start`, which sets how far into the page load the fixer's one redirect happens.
- **O-008** Closed 2026-12-13: `fixer.js` now forgets its rejected listings and re-checks the page's listing data when the search in the address changes (`checkSearchChange`). Tested on Facebook: after a first search for `ryobi`, typing `"makita" drill` showed 4 of the 5 Makita listings the first search had hidden (the fifth was hidden by its own flag), and no Makita card stayed hidden by the fixer.

## Ideas not started

- Saved searches with new-listing alerts. Higher risk to the Facebook account, because requests would run without the user pressing Search.
- Price-drop marks, using the listing cache.
- Category-aware flags (O-004).

# Handoff: Marketplace Search

Updated 2026-12-13 (2.0.0).

## State

- Chrome/Edge MV3 extension, version 2.0.0. It upgrades Facebook's own Marketplace search page in place; the separate search panel is gone (D-007). Private repo: https://github.com/Bzea/marketplace-search (branch `main`, pushed). Local copy: `D:\Projects\marketplace-search`.
- The user has it installed with **Load unpacked**. Version 1.1.0 (with the panel) ran fine in their Chrome; 2.0.0 is untested as installed.
- Files:
  - `manifest.json`
  - `src/content.js`: isolated world. Looks up the cards on Facebook's search page, adds a distance/condition/flags line to each, orders them with CSS `order` (nearest first), hides far/sold/flagged ones (`data-mp-hidden`), and draws a settings bar (shadow DOM) above Facebook's results grid. Settings are in storage key `enh`.
  - `src/page.js`: main world. Reports Facebook's request format and sends requests from the page as a backup.
  - `src/fixer.js`: main world, `document_start`. Cleans up Facebook's own search page: filters search replies, plus a card-by-card text check (`data-mp-fix`) for searches typed in-page.
  - `src/background.js`: the toolbar button.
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

## Open questions

- **O-001** Car listings showed 0.3 km from the city-centre point. Do vehicle listings only carry a city-level location? If so, the panel's distances for cars are meaningless and should be marked as approximate.
- **O-002** 2.0.0 is untested as an installed extension; it was only tested by injecting `page.js`, `fixer.js` and `content.js` into an already-loaded page.
- **O-003** Closed in 2.0.0: the extension no longer runs its own searches, so Facebook's search request ID doesn't matter. Only the listing-lookup fallback ID (`29715348421382972`, still working on 2026-12-13) does; `page.js` picks up the current one when you open any listing.
- **O-004** The flags are tuned for power tools. "Not genuine?" fires on "aftermarket" car parts. "Faulty" misses wording like "doesn't cut 45 degree angle".
- **O-005** Fixer `CFG` settings require editing code. The settings-page session (branch from 1.1.0) is working on this; it must be rebased onto 2.0.0, where the panel no longer exists.
- **O-006** A search typed while already on Marketplace sends the quotes to Facebook as typed (no reload to strip them), so Facebook may return a few fewer results. The cards are still filtered correctly.

## Ideas not started

- A settings page for the fixer's `CFG` (O-005).
- Saved searches with new-listing alerts. Higher risk to the Facebook account, because requests would run without the user pressing Search.
- Price-drop marks, using the listing cache.
- Category-aware flags (O-004).

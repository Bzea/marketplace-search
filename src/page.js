// Marketplace Search: page helper. Runs inside Facebook's own page (the "main world") because
// only there can it see Facebook's requests. It does two things for the content script:
//   1. Reports Facebook's request format (session token, current search and listing request IDs),
//      so the panel keeps working when Facebook changes them.
//   2. Sends a request from the page, if the content script can't send it itself.
// It talks to the content script only through DOM events; it never changes what Facebook sends.

(function () {
  'use strict';
  const NAMES = ['CometMarketplaceSearchContentPaginationQuery', 'MarketplacePDPContainerQuery'];
  const emit = (type, data) => document.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(data) }));

  // 1. Watch Facebook's own requests.
  let lastToken = null;
  try {
    const XP = XMLHttpRequest.prototype, oOpen = XP.open, oSend = XP.send;
    XP.open = function (m, u) { try { this.__mpsUrl = String(u); } catch (e) { /* ignore */ } return oOpen.apply(this, arguments); };
    XP.send = function (b) {
      try {
        if (typeof b === 'string' && this.__mpsUrl && this.__mpsUrl.indexOf('/api/graphql') !== -1) {
          const p = new URLSearchParams(b), token = p.get('fb_dtsg');
          if (token && (token !== lastToken || NAMES.includes(p.get('fb_api_req_friendly_name')))) {
            lastToken = token;
            emit('mp-search:seen', { body: b });
          }
        }
      } catch (e) { /* never break Facebook */ }
      return oSend.apply(this, arguments);
    };
  } catch (e) { /* the content script falls back to the session token in the page */ }

  // 2. Send a request from the page. Always to this site's own search endpoint, nothing else.
  document.addEventListener('mp-search:req', async (ev) => {
    let m;
    try { m = JSON.parse(ev.detail); } catch (e) { return; }
    if (!m || typeof m.id !== 'string' || typeof m.body !== 'string') return;
    try {
      const r = await window.fetch(location.origin + '/api/graphql/', {
        method: 'POST', credentials: 'include', body: m.body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-FB-Friendly-Name': String(m.name || '') },
      });
      emit('mp-search:res', { id: m.id, status: r.status, text: await r.text() });
    } catch (e) {
      emit('mp-search:res', { id: m.id, error: true });
    }
  });
})();

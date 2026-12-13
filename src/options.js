// Options page: settings for fixer.js (Facebook's own search page). Every change is saved straight
// away to the extension's storage; content.js reads it on each Facebook page load and hands it over.

(function () {
  'use strict';
  const S = globalThis.MP_FIXER_SETTINGS;
  const form = document.querySelector('form');
  const f = form.elements;
  const statusEl = document.getElementById('status');
  const fields = document.getElementById('fixer-fields');

  const say = (msg, kind) => { statusEl.textContent = msg; statusEl.className = kind || ''; };

  function fill(x) {
    f.enabled.checked = x.enabled;
    f.titleMatch.value = x.titleMatch;
    f.hideAds.checked = x.hideAds;
    f.localPickupOnly.checked = x.localPickupOnly;
    f.excludeWords.value = x.excludeWords.join(', ');
    f.allowCities.value = x.allowCities.join(', ');
    f.sort.value = x.sort || '';
    f.radiusKm.value = x.radiusKm == null ? '' : x.radiusKm;
    f.exactMatch.checked = x.exactMatch;
    f.debug.checked = x.debug;
    fields.disabled = !x.enabled;
  }

  function read() {
    return S.normalize({
      enabled: f.enabled.checked,
      titleMatch: f.titleMatch.value,
      hideAds: f.hideAds.checked,
      localPickupOnly: f.localPickupOnly.checked,
      excludeWords: f.excludeWords.value,
      allowCities: f.allowCities.value,
      sort: f.sort.value || null,
      radiusKm: f.radiusKm.value,
      exactMatch: f.exactMatch.checked,
      debug: f.debug.checked,
    });
  }

  async function save(tidy) {
    const x = read();
    try {
      await S.save(x);
    } catch (e) {
      return say('Could not save: ' + e.message, 'err');
    }
    if (tidy) fill(x); // show lists and the radius the way they were saved
    else fields.disabled = !x.enabled;
    say('Saved. Reload your Facebook tabs to apply it.', 'ok');
  }

  let typing = null;
  form.addEventListener('input', (ev) => {
    if (ev.target.type !== 'text' && ev.target.type !== 'number') return;
    clearTimeout(typing);
    typing = setTimeout(() => save(false), 500);
  });
  form.addEventListener('change', () => { clearTimeout(typing); save(true); });
  form.addEventListener('submit', (ev) => ev.preventDefault()); // Enter in a text box

  document.getElementById('reset').addEventListener('click', async () => {
    if (!confirm('Restore every setting on this page to its default?')) return;
    fill(S.defaults());
    await save(true);
    if (statusEl.className === 'ok') say('Defaults restored. Reload your Facebook tabs to apply them.', 'ok');
  });

  document.getElementById('version').textContent = 'Marketplace Search ' + chrome.runtime.getManifest().version;

  S.load().then(fill, (e) => say('Could not read the settings: ' + e.message, 'err'));
})();

// Toolbar button: open the search panel in this tab, or go to Marketplace if this tab can't show it.
const MARKETPLACE = 'https://www.facebook.com/marketplace/';

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'mp-search:open' });
    return;
  } catch (e) {
    // No panel in this tab: not Facebook, or a Facebook tab opened before the extension was installed.
  }
  if (tab.url && tab.url.startsWith('https://www.facebook.com/')) chrome.tabs.update(tab.id, { url: MARKETPLACE });
  else chrome.tabs.create({ url: MARKETPLACE });
});

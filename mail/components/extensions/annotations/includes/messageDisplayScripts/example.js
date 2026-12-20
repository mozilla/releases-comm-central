/**
 * @manifest_version 2
 */
// Content scripts cannot use the messageDisplayAction API, so they report to
// the background script, which shows the result.
messenger.runtime.onMessage.addListener((message, sender) => {
  if (message.type == "suspiciousLinks" && sender.tab) {
    return messenger.messageDisplayAction.setBadgeText({
      tabId: sender.tab.id,
      text: message.count ? String(message.count) : null,
    });
  }
  return false;
});

async function enableLinkCheck() {
  return messenger.messageDisplayScripts.register({
    js: [{ file: "link-check.js" }],
    runAt: "document_end",
  });
}
enableLinkCheck();

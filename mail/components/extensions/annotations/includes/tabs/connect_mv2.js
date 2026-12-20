/**
 * @manifest_version 2
 */
// background.js: Open a long-lived connection to the top frame of a tab.
function showReadingProgress(tabId) {
  const port = messenger.tabs.connect(tabId, { name: "progress", frameId: 0 });
  port.onMessage.addListener(message => {
    messenger.browserAction.setBadgeText({
      tabId,
      text: `${message.percent}%`,
    });
  });
  port.onDisconnect.addListener(() => {
    // The page was closed or navigated away.
  });
  return port;
}

// content-script.js: Only connections with the expected name are handled.
messenger.runtime.onConnect.addListener(port => {
  if (port.name != "progress") {
    return;
  }
  const report = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    port.postMessage({
      percent: max > 0 ? Math.round((window.scrollY / max) * 100) : 100,
    });
  };
  window.addEventListener("scroll", report);
  port.onDisconnect.addListener(() => {
    window.removeEventListener("scroll", report);
  });
  report();
});

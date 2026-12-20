/**
 * @manifest_version 3
 */
// background.js: Ask only the top frame of a tab for the selected text.
async function getSelectedText(tabId) {
  try {
    return await messenger.tabs.sendMessage(
      tabId,
      { command: "getSelection" },
      { frameId: 0 }
    );
  } catch (ex) {
    // Rejected, if no content script is listening in the tab, for example in tabs
    // which have not loaded a web page.
    return null;
  }
}

// content-script.js: Returning a promise allows to respond asynchronously.
// Returning false for all other messages leaves them to other listeners.
messenger.runtime.onMessage.addListener(message => {
  if (message.command == "getSelection") {
    return Promise.resolve(window.getSelection().toString());
  }
  return false;
});

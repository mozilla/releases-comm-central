/**
 * @manifest_version 3
 */
async function registerImageCheck() {
  // Register the script only once, the background page may run again.
  const scripts = await messenger.scripting.compose.getRegisteredScripts();
  if (!scripts.some(script => script.id == "image-check")) {
    await messenger.scripting.compose.registerScripts([
      { id: "image-check", js: ["image-check.js"], runAt: "document_idle" },
    ]);
  }
}
registerImageCheck();

// Ask the content script for the number of large images before sending.
messenger.compose.onBeforeSend.addListener(async tab => {
  const large = await messenger.tabs.sendMessage(tab.id, "getLargeImages");
  if (large > 0) {
    await browser.notifications.create({
      type: "basic",
      title: "Large images",
      message: `The message contains ${large} images wider than 1000 pixels.`,
    });
    return { cancel: true };
  }
  return {};
});

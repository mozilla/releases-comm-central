/**
 * @manifest_version 2
 */
async function enableImageCheck() {
  // Inject the script into all compose windows opened from now on.
  const script = await messenger.composeScripts.register({
    js: [{ file: "image-check.js" }],
  });
  // Compose windows which are already open need the script as well.
  const tabs = await messenger.tabs.query({ windowType: "messageCompose" });
  for (const tab of tabs) {
    await messenger.tabs.executeScript(tab.id, { file: "image-check.js" });
  }
  // The returned object is needed to stop the injection into new compose
  // windows later, by calling script.unregister().
  return script;
}
enableImageCheck();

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

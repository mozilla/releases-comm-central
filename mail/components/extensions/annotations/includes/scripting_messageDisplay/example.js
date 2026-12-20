/**
 * @manifest_version 3
 */
// Register the script only once, the background page may run again.
async function enableQuoteToggle() {
  const scripts =
    await messenger.scripting.messageDisplay.getRegisteredScripts();
  if (!scripts.some(script => script.id == "quote-toggle")) {
    await messenger.scripting.messageDisplay.registerScripts([
      { id: "quote-toggle", js: ["quote-toggle.js"], runAt: "document_end" },
    ]);
  }
}
enableQuoteToggle();

// Unregister the script, if it is registered.
async function disableQuoteToggle() {
  const scripts = await messenger.scripting.messageDisplay.getRegisteredScripts(
    { ids: ["quote-toggle"] }
  );
  if (scripts.length) {
    await messenger.scripting.messageDisplay.unregisterScripts({
      ids: scripts.map(script => script.id),
    });
  }
}

/**
 * @manifest_version 3
 */
async function getUnsubscribeUrl(message) {
  const headers = await messenger.messages.getHeaders(message.id);
  const value = headers["list-unsubscribe"]?.[0] ?? "";
  // The header lists one or more URLs, each enclosed in angle brackets.
  return value
    .split(",")
    .map(entry => entry.trim().replace("<", "").replace(">", ""))
    .find(entry => entry.startsWith("https:"));
}

// The button is disabled until a message with an unsubscribe URL is displayed.
messenger.messageDisplayAction.disable();

messenger.messageDisplay.onMessagesDisplayed.addListener(
  async (tab, displayedMessages) => {
    const url =
      displayedMessages.messages.length == 1
        ? await getUnsubscribeUrl(displayedMessages.messages[0])
        : null;
    if (url) {
      await messenger.messageDisplayAction.enable(tab.id);
    } else {
      await messenger.messageDisplayAction.disable(tab.id);
    }
  }
);

// Open the unsubscribe URL of the displayed message in the default browser.
messenger.messageDisplayAction.onClicked.addListener(async tab => {
  const { messages } = await messenger.messageDisplay.getDisplayedMessages(
    tab.id
  );
  const url = await getUnsubscribeUrl(messages[0]);
  await messenger.windows.openDefaultBrowser(url);
});

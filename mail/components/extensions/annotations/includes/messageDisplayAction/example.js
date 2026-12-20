/**
 * @manifest_version 3
 */
// The button is disabled until a message with attachments is displayed.
messenger.messageDisplayAction.disable();

messenger.messageDisplay.onMessagesDisplayed.addListener(
  async (tab, displayedMessages) => {
    // Only a single displayed message is supported.
    const message =
      displayedMessages.messages.length == 1
        ? displayedMessages.messages[0]
        : null;
    const attachments = message
      ? await messenger.messages.listAttachments(message.id)
      : [];

    await messenger.messageDisplayAction.setBadgeText({
      tabId: tab.id,
      text: attachments.length ? String(attachments.length) : null,
    });
    // A tab specific state overrides the global one.
    if (attachments.length) {
      await messenger.messageDisplayAction.enable(tab.id);
    } else {
      await messenger.messageDisplayAction.disable(tab.id);
    }
  }
);

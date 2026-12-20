/**
 * @manifest_version 3
 */
async function replyWithGreeting(messageId, greeting) {
  const tab = await messenger.compose.beginReply(messageId, "replyToAll", {
    isPlainText: true,
  });
  // Passing a body to beginReply() would replace the quoted message, so the
  // greeting is added afterwards.
  const details = await messenger.compose.getComposeDetails(tab.id);
  await messenger.compose.setComposeDetails(tab.id, {
    plainTextBody: `${greeting}\n\n${details.plainTextBody}`,
  });
  return tab;
}

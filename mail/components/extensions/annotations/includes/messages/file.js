/**
 * @manifest_version 3
 */
async function readTextAttachments(messageId) {
  const attachments = await messenger.messages.listAttachments(messageId);
  const texts = [];
  for (const attachment of attachments) {
    // Only text attachments can be read as a string.
    if (attachment.contentType.startsWith("text/")) {
      const file = await messenger.messages.getAttachmentFile(
        messageId,
        attachment.partName
      );
      texts.push({ name: attachment.name, text: await file.text() });
    }
  }
  return texts;
}

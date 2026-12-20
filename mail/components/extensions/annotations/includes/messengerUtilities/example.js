/**
 * @manifest_version 3
 */
async function summarizeMessage(messageId) {
  const utils = messenger.messengerUtilities;
  const message = await messenger.messages.get(messageId);
  // The author header contains a single mailbox.
  const [author] = await utils.parseMailboxString(message.author);

  const attachments = await messenger.messages.listAttachments(messageId);
  // Describe each attachment by its name and readable size.
  const files = await Promise.all(
    attachments.map(
      async a => `${a.name} (${await utils.formatFileSize(a.size)})`
    )
  );
  // Fall back to the raw header if the author cannot be parsed.
  return `${message.subject} from ${author?.name ?? author?.email ?? message.author}: ${files.join(", ")}`;
}

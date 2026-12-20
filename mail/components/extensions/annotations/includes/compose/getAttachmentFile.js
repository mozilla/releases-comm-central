/**
 * @manifest_version 3
 */
messenger.compose.onAttachmentAdded.addListener(async (tab, attachment) => {
  const file = await messenger.compose.getAttachmentFile(attachment.id);
  // Only text files are searched.
  const name = file.name.toLowerCase();
  if (!name.endsWith(".txt") && !name.endsWith(".csv")) {
    return;
  }
  const content = await file.text();
  if (content.includes("CONFIDENTIAL")) {
    await messenger.compose.removeAttachment(tab.id, attachment.id);
  }
});

/**
 * @manifest_version 3
 */
async function startFollowUp(tabId) {
  const details = await messenger.compose.getComposeDetails(tabId);
  const followUp = await messenger.compose.beginNew({
    to: details.to,
    subject: `Follow-up: ${details.subject}`,
  });
  const attachments = await messenger.compose.listAttachments(tabId);
  for (const attachment of attachments) {
    // Attachments returned by listAttachments() can be added as they are, which
    // clones them.
    await messenger.compose.addAttachment(followUp.id, attachment);
  }
  return followUp;
}

/**
 * @manifest_version 3
 */
async function forwardForReview(messageId, reviewer) {
  const tab = await messenger.compose.beginForward(
    messageId,
    "forwardAsAttachment",
    {
      to: [reviewer],
      plainTextBody: "Please review the attached message.",
      attachments: [{ file: new File(["Notes:\n"], "review-notes.txt") }],
    }
  );
  // The forwarded message comes first, followed by the attachments of the
  // details.
  const [forwardedMessage, notes] = await messenger.compose.listAttachments(
    tab.id
  );
  return { tab, forwardedMessage, notes };
}

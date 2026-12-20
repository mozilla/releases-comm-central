/**
 * @manifest_version 3
 */
messenger.compose.onBeforeSend.addListener(async tab => {
  const attachments = await messenger.compose.listAttachments(tab.id);
  // Look for Word documents by the extension of their name.
  const wordFiles = attachments.filter(({ name }) =>
    [".doc", ".docx"].some(extension => name.toLowerCase().endsWith(extension))
  );

  if (wordFiles.length) {
    // Tell the user why the message is not sent.
    await browser.notifications.create({
      type: "basic",
      title: "Word document attached",
      message: `Please convert ${wordFiles.map(file => file.name).join(", ")} to PDF before sending.`,
    });
    return { cancel: true };
  }
  return {};
});

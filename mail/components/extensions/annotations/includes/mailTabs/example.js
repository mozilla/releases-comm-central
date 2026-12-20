/**
 * @manifest_version 3
 */
async function showNewestUnreadWithAttachment() {
  // Show only unread messages having attachments.
  await messenger.mailTabs.setQuickFilter({
    show: true,
    unread: true,
    attachment: true,
  });
  // The list of the mail tab only contains the messages passing the filter.
  const { messages } = await messenger.mailTabs.getListedMessages({
    sortType: "date",
    sortOrder: "descending",
  });
  if (messages.length) {
    // The list is sorted newest first.
    await messenger.mailTabs.setSelectedMessages([messages[0].id]);
  }
}

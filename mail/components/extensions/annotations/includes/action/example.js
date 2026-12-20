/**
 * @manifest_version 3
 */
async function updateUnreadBadge() {
  const inboxes = await messenger.folders.query({ specialUse: ["inbox"] });
  const infos = await Promise.all(
    inboxes.map(folder => messenger.folders.getFolderInfo(folder.id))
  );
  // Sum up the unread messages of all inboxes (the count is optional).
  const unread = infos.reduce(
    (sum, info) => sum + (info.unreadMessageCount ?? 0),
    0
  );

  await messenger.action.setBadgeText({ text: unread ? String(unread) : null });
  // The button is only usable if there are unread messages.
  await (unread ? messenger.action.enable() : messenger.action.disable());
}

messenger.folders.onFolderInfoChanged.addListener(updateUnreadBadge);
// Show the first inbox with unread messages when the button is clicked.
messenger.action.onClicked.addListener(async () => {
  const [folder] = await messenger.folders.query({
    specialUse: ["inbox"],
    hasUnreadMessages: true,
  });
  if (folder) {
    await messenger.mailTabs.update({ displayedFolderId: folder.id });
  }
});
messenger.action.setBadgeBackgroundColor({ color: "#d70022" });
updateUnreadBadge();

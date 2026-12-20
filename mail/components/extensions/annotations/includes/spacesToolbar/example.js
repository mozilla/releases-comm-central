/**
 * @manifest_version 2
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
  await messenger.spacesToolbar.updateButton("unread_monitor", {
    badgeText: unread ? String(unread) : "",
  });
}

async function addUnreadButton() {
  await messenger.spacesToolbar.addButton("unread_monitor", {
    title: "Unread messages",
    url: messenger.runtime.getURL("unread.html"),
    defaultIcons: "icons/unread.svg",
    badgeBackgroundColor: "#d70022",
  });
  await updateUnreadBadge();
  // Keep the badge up to date.
  messenger.folders.onFolderInfoChanged.addListener(updateUnreadBadge);
}
addUnreadButton();

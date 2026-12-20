/**
 * @manifest_version 3
 */
async function countUnread(accountId) {
  const folders = await messenger.folders.query({ accountId });
  // The root folder has no folder info, so it is skipped.
  const infos = await Promise.all(
    folders
      .filter(folder => !folder.isRoot)
      .map(folder => messenger.folders.getFolderInfo(folder.id))
  );
  // Sum up the unread messages of all folders (the count is optional).
  return infos.reduce((sum, info) => sum + (info.unreadMessageCount ?? 0), 0);
}

async function countUnreadOfDefaultAccount() {
  const account = await messenger.accounts.getDefault();
  return countUnread(account.id);
}

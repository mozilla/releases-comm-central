/**
 * @manifest_version 3
 */
async function moveToTopLevel(folderId) {
  const folder = await messenger.folders.get(folderId);
  const account = await messenger.accounts.get(folder.accountId);
  // Moving into the root folder of the account makes it a top level folder.
  // Resolves to the moved folder, which has a new id.
  return messenger.folders.move(folderId, account.rootFolder.id);
}

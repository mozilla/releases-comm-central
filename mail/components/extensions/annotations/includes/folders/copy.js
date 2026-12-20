/**
 * @manifest_version 3
 */
async function copyToLocalFolders(folderId) {
  const accounts = await messenger.accounts.list();
  // The Local Folders account has the type local.
  const local = accounts.find(account => account.type == "local");
  // Resolves to the copy, which has its own id.
  return messenger.folders.copy(folderId, local.rootFolder.id);
}

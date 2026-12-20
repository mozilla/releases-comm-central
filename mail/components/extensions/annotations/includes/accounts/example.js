/**
 * @manifest_version 3
 */
messenger.accounts.onCreated.addListener(async (accountId, account) => {
  const folders = await messenger.folders.getSubFolders(account.rootFolder.id);
  // folders.create() throws if the name is already used.
  if (!folders.some(folder => folder.name == "Newsletters")) {
    await messenger.folders.create(account.rootFolder.id, "Newsletters");
  }
});

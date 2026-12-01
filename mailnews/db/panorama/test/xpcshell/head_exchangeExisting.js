/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests connecting to an Exchange server from a profile that was already
 * configured. The profile at the start of this test should match the profile
 * after running head_exchangeNew.js.
 */

/* import-globals-from head.js */
/* import-globals-from head_exchange.js */

add_setup(async function () {
  // Create a populated profile on the filesystem.

  const profile = new ProfileCreator(do_get_profile());
  const server = profile.addServer("user", "test.test", serverType);
  server.isMaildirStore = STORE_TYPE == "maildir";
  server.addIdentity();

  // Write the messages to disk. These sizes will remain constant as long as
  // MessageGenerator isn't changed.

  const message0 = synMessages[0].toMessageString();
  const message1 = synMessages[1].toMessageString();
  const inbox = await server.rootFolder.addMailFolder("Inbox");
  ({ size: size0, storeToken: storeToken0 } = await inbox.addMessage(
    message0,
    false
  ));
  ({ size: size1, storeToken: storeToken1 } = await inbox.addMessage(
    message1,
    false
  ));
  Assert.equal(size0, 263, "sanity check message 0 size");
  Assert.equal(size1, 279, "sanity check message 1 size");
  await server.rootFolder.addMailFolder("Deleted Items");
  await server.rootFolder.addMailFolder("Drafts");
  await server.rootFolder.addMailFolder("Outbox");
  await server.rootFolder.addMailFolder("Sent");
  await server.rootFolder.addMailFolder("Junk");
  await server.rootFolder.addMailFolder("Archives");

  // Install the database data. This should match what would be there at the
  // end of head_exchangeNew.js.

  let sql = await IOUtils.readUTF8(do_get_file(`db/${serverType}.sql`).path);
  sql = sql.replaceAll("DATE_0", synMessages[0].date.valueOf() / 1000);
  sql = sql.replaceAll("STORE_TOKEN_0", storeToken0);
  sql = sql.replaceAll("SIZE_0", size0);
  sql = sql.replaceAll("DATE_1", synMessages[1].date.valueOf() / 1000);
  sql = sql.replaceAll("STORE_TOKEN_1", storeToken1);
  sql = sql.replaceAll("SIZE_1", size1);
  installDB(sql);

  // Normalize the profile path, for comparison with other paths which are
  // normalized (e.g. including the "/private" prefix on macOS).

  profileDir = PathUtils.normalize(PathUtils.profileDir);
});

add_task(async function () {
  await checkServer([
    "server1/Archives",
    "server1/Deleted Items",
    "server1/Drafts",
    "server1/Inbox",
    "server1/Junk",
    "server1/Outbox",
    "server1/Sent",
  ]);
});

add_task(async function () {
  await checkInbox([storeToken0, storeToken1]);
});

add_task(async function () {
  await syncFoldersWithServer();
  Assert.deepEqual(folderListener.foldersAdded, [], "no further folders added");
  Assert.deepEqual(folderListener.foldersDeleted, [], "no folders removed");
  Assert.deepEqual(folderListener.messagesAdded, [], "no messages added");
});

add_task(async function () {
  await downloadMessagesFromServer();
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests connecting to an Exchange server for the first time. Checks that
 * folders and messages are correctly written to the database and the
 * filesystem.
 */

/* import-globals-from head.js */
/* import-globals-from head_exchange.js */

add_setup(async function () {
  // Create an empty profile on the filesystem.

  do_get_profile();
  loadExistingDB();

  // Create the account.

  const account = MailServices.accounts.createAccount();
  account.incomingServer = MailServices.accounts.createIncomingServer(
    "user",
    "test.test",
    serverType
  );
  account.addIdentity(MailServices.accounts.createIdentity());

  // Calculate the sizes of the messages so that we can check recorded values
  // later. Note that adding a SyntheticMessage to the Exchange mock server
  // changes the Message-ID, so the size has changed (relative to other
  // versions of this test). These sizes will remain constant as long as
  // MessageGenerator isn't changed.

  size0 = synMessages[0].toMessageString().length;
  size1 = synMessages[1].toMessageString().length;
  Assert.equal(size0, 263, "sanity check message 0 size");
  Assert.equal(size1, 279, "sanity check message 1 size");

  // Normalize the profile path, for comparison with other paths which are
  // normalized (e.g. including the "/private" prefix on macOS).

  profileDir = PathUtils.normalize(PathUtils.profileDir);
});

add_task(async function () {
  await checkServer([]);
  Assert.deepEqual(
    folderListener.foldersAdded,
    ["server1"],
    "initial folders added"
  );
  folderListener.foldersAdded.length = 0;
});

add_task(async function () {
  await syncFoldersWithServer();
  Assert.deepEqual(
    folderListener.foldersAdded,
    [
      "server1/Inbox",
      "server1/Deleted Items",
      "server1/Drafts",
      "server1/Outbox",
      "server1/Sent",
      "server1/Junk",
      "server1/Archives",
    ],
    "folders from the server added"
  );
  Assert.deepEqual(folderListener.foldersDeleted, [], "no folders removed");
});

add_task(async function () {
  await downloadMessagesFromServer();
  Assert.deepEqual(
    folderListener.messagesAdded,
    ["MEBtYWRlLnVwLmludmFsaWQ1", "MUBtYWRlLnVwLmludmFsaWQ1"],
    "messages added"
  );
});

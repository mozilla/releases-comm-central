/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that autosync only makes a folder let go of its database if autosync
 * opened the database itself.
 */

var { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const MESSAGE_COUNT = 2;

let folder;

add_setup(async function () {
  // Only the test itself should start autosync operations.
  Services.prefs.setBoolPref(
    "mail.server.default.autosync_offline_stores",
    false
  );
  setupIMAPPump();
  // With a single connection, selecting the Inbox deselects the test folder.
  IMAPPump.incomingServer.maximumConnectionsNumber = 1;
  registerCleanupFunction(() => {
    folder = null;
    teardownIMAPPump();
    Services.prefs.clearUserPref("mail.server.default.autosync_offline_stores");
  });

  const folderAdded = PromiseTestUtils.promiseFolderAdded("synced");
  IMAPPump.incomingServer.rootFolder.createSubfolder("synced");
  await folderAdded;
  folder = IMAPPump.incomingServer.rootFolder
    .getChildNamed("synced")
    .QueryInterface(Ci.nsIMsgImapMailFolder);

  const mailbox = IMAPPump.daemon.getMailbox("synced");
  const generator = new MessageGenerator();
  for (let i = 0; i < MESSAGE_COUNT; i++) {
    const dataUri =
      "data:text/plain;base64," +
      btoa(generator.makeMessage().toMessageString());
    mailbox.addMessage(new ImapMessage(dataUri, mailbox.uidnext++, ["\\Seen"]));
  }

  // Store the messages offline, so that autosync finds nothing to download. A
  // download would open the database again.
  const downloadListener = new PromiseTestUtils.PromiseUrlListener();
  folder.downloadAllForOffline(downloadListener, false);
  await downloadListener.promise;
  const headers = [...folder.messages];
  Assert.equal(headers.length, MESSAGE_COUNT, "all messages should be listed");
  Assert.ok(
    headers.every(header => header.flags & Ci.nsMsgMessageFlags.Offline),
    "all messages should be stored offline"
  );

  // Autosync sends a STATUS command only if the folder isn't selected.
  const updateListener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(false, updateListener);
  await updateListener.promise;
});

/**
 * Process the headers of the folder one by one, as autosync does in larger
 * batches for folders with many messages.
 */
function processHeaders() {
  for (let left = MESSAGE_COUNT - 1; left >= 0; left--) {
    Assert.equal(
      folder.autoSyncStateObj.processExistingHeaders(1),
      left,
      `${left} headers should be left to process`
    );
    if (left) {
      Assert.ok(
        folder.databaseOpen,
        "the database should stay open until all headers are processed"
      );
    }
  }
}

/**
 * Let autosync check the folder for changes on the server. There are none.
 */
async function checkStatus() {
  folder.initiateAutoSync(null);
  Assert.equal(
    folder.autoSyncStateObj.state,
    Ci.nsIAutoSyncState.stStatusIssued,
    "autosync should check the folder status"
  );
  await TestUtils.waitForCondition(
    () => folder.autoSyncStateObj.state != Ci.nsIAutoSyncState.stStatusIssued,
    "the status check should finish"
  );
  Assert.equal(
    folder.autoSyncStateObj.state,
    Ci.nsIAutoSyncState.stCompletedIdle,
    "the status check should find no changes"
  );
}

add_task(function testDiscoveryClosesOwnDatabase() {
  folder.msgDatabase = null;
  processHeaders();
  Assert.ok(
    !folder.databaseOpen,
    "discovery should close the database it opened"
  );
});

// This runs after discovery has closed its own database, so it also checks that
// discovery doesn't still consider itself the owner.
add_task(function testDiscoveryKeepsOpenDatabase() {
  Assert.ok(folder.msgDatabase, "the database should open");
  processHeaders();
  Assert.ok(
    folder.databaseOpen,
    "discovery should keep a database that was already open"
  );
});

// This has to be the first status check, because only that one opens the
// database, to see if it is empty.
add_task(async function testStatusClosesOwnDatabase() {
  folder.msgDatabase = null;
  await checkStatus();
  Assert.ok(
    !folder.databaseOpen,
    "the status check should close the database it opened"
  );
});

add_task(async function testStatusKeepsOpenDatabase() {
  Assert.ok(folder.msgDatabase, "the database should open");
  await checkStatus();
  Assert.ok(
    folder.databaseOpen,
    "the status check should keep a database that was already open"
  );
});

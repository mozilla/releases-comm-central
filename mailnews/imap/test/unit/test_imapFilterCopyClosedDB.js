/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that an incoming IMAP filter that copies and then deletes a message
 * still deletes it if the source folder's database closes during the copy.
 */

var { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const MESSAGE_ID = "copy-closed-database@example.invalid";

let copyFolder;

add_setup(async function () {
  setupIMAPPump();
  Services.prefs.setBoolPref(
    "mail.server.default.autosync_offline_stores",
    false
  );
  IMAPPump.incomingServer.deleteModel = Ci.nsMsgImapDeleteModels.IMAPDelete;

  const copyFolderAdded =
    PromiseTestUtils.promiseFolderAdded("Filtered copies");
  copyFolder =
    localAccountUtils.rootFolder.createLocalSubfolder("Filtered copies");
  await copyFolderAdded;

  const filterList = IMAPPump.incomingServer.getFilterList();
  const filter = filterList.createFilter("copy then delete");
  const term = filter.createTerm();
  term.matchAll = true;
  filter.appendTerm(term);

  const copyAction = filter.createAction();
  copyAction.type = Ci.nsMsgFilterAction.CopyToFolder;
  copyAction.targetFolderUri = copyFolder.URI;
  filter.appendAction(copyAction);

  const deleteAction = filter.createAction();
  deleteAction.type = Ci.nsMsgFilterAction.Delete;
  filter.appendAction(deleteAction);

  filter.enabled = true;
  filterList.insertFilterAt(0, filter);

  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("mail.server.default.autosync_offline_stores");
    teardownIMAPPump();
  });
});

add_task(async function testDeleteAfterDatabaseCloses() {
  const message = new MessageGenerator().makeMessage({
    subject: "Filtered delete with closed database",
  });
  message.messageId = MESSAGE_ID;
  const dataUri = Services.io.newURI(
    "data:text/plain;base64," + btoa(message.toMessageString())
  );
  const serverMessage = new ImapMessage(
    dataUri.spec,
    IMAPPump.mailbox.uidnext++,
    []
  );
  IMAPPump.mailbox.addMessage(serverMessage);

  // This notification arrives before the filter's copy listener starts the
  // deferred delete.
  let databaseClosed = false;
  const copyListener = {
    msgsMoveCopyCompleted(move, sourceMessages, destinationFolder) {
      if (destinationFolder == copyFolder) {
        IMAPPump.inbox.msgDatabase = null;
        databaseClosed = !IMAPPump.inbox.databaseOpen;
      }
    },
  };
  MailServices.mfn.addListener(
    copyListener,
    Ci.nsIMsgFolderNotificationService.msgsMoveCopyCompleted
  );

  const updateListener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(false, updateListener);
  await updateListener.promise;

  await TestUtils.waitForCondition(
    () => serverMessage.flags.includes("\\Deleted"),
    "the filtered delete should reach the server"
  );
  MailServices.mfn.removeListener(copyListener);

  Assert.ok(
    databaseClosed,
    "the Inbox database should have closed before the delete"
  );
  Assert.notEqual(
    copyFolder.msgDatabase.getMsgHdrForMessageID(MESSAGE_ID),
    null,
    "the message should be copied"
  );
  const header = IMAPPump.inbox.msgDatabase.getMsgHdrForMessageID(MESSAGE_ID);
  Assert.ok(header.isRead, "the source message should be marked read");
  Assert.ok(
    header.flags & Ci.nsMsgMessageFlags.IMAPDeleted,
    "the source message should be marked deleted"
  );
  Assert.ok(
    !(header.flags & Ci.nsMsgMessageFlags.New),
    "the source message should not be marked new"
  );
  Assert.equal(
    IMAPPump.inbox.getNumNewMessages(false),
    0,
    "the Inbox should have no new messages"
  );
  Assert.ok(
    serverMessage.flags.includes("\\Seen"),
    "the source message should be marked read on the server"
  );
});

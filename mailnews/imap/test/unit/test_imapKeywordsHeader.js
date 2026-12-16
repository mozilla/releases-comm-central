/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that an X-Mozilla-Keys header written by the sender of an IMAP message
 * doesn't set its keywords, neither in the IMAP folder nor after moving the
 * message to a local folder and rebuilding that folder's summary.
 */

add_setup(async function () {
  setupIMAPPump();

  const message =
    "X-Mozilla-Keys: $label1 sender-tag\r\n" +
    "From: alice@t1.example.com\r\n" +
    "To: bob@t2.example.net\r\n" +
    "Subject: keywords\r\n" +
    "Message-ID: <keywords@t1.example.com>\r\n" +
    "\r\n" +
    "hello\r\n";
  IMAPPump.mailbox.addMessage(
    new ImapMessage(
      "data:text/plain;base64," + btoa(message),
      IMAPPump.mailbox.uidnext++,
      []
    )
  );
  const listener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(null, listener);
  await listener.promise;
});

add_task(function test_imapHeader() {
  Assert.equal(
    mailTestUtils.firstMsgHdr(IMAPPump.inbox).getStringProperty("keywords"),
    "",
    "the header of the IMAP message should not set its keywords"
  );
});

add_task(async function test_moveToLocalFolder() {
  const inbox = localAccountUtils.inboxFolder;
  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    IMAPPump.inbox,
    [mailTestUtils.firstMsgHdr(IMAPPump.inbox)],
    inbox,
    true,
    copyListener,
    null,
    false
  );
  await copyListener.promise;
  let movedHdr = mailTestUtils.firstMsgHdr(inbox);
  Assert.equal(
    movedHdr.messageId,
    "keywords@t1.example.com",
    "the message should have been moved to the local folder"
  );
  Assert.equal(
    movedHdr.getStringProperty("keywords"),
    "",
    "the header of the moved message should not set its keywords"
  );

  inbox.msgDatabase.forceClosed();
  inbox.msgDatabase = null;
  await IOUtils.remove(inbox.summaryFile.path);
  const listener = new PromiseTestUtils.PromiseUrlListener();
  inbox.parseFolder(listener);
  await listener.promise;
  movedHdr = mailTestUtils.firstMsgHdr(inbox);
  Assert.equal(
    movedHdr.getStringProperty("keywords"),
    "",
    "the header of the moved message should not set its keywords after a rebuild"
  );
});

add_task(function endTest() {
  teardownIMAPPump();
});

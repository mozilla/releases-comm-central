/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that an X-Account-Key header written by the sender of an IMAP message
 * is not recorded as the account the message was delivered to, neither in the
 * IMAP folder nor after moving the message to a local folder.
 */

add_setup(async function () {
  // Make the server download the X-Account-Key header with the others.
  Services.prefs.setCharPref("mailnews.customDBHeaders", "X-Account-Key");
  setupIMAPPump();

  const message =
    `X-Account-Key: ${localAccountUtils.msgAccount.key}\r\n` +
    "From: alice@t1.example.com\r\n" +
    "To: bob@t2.example.net\r\n" +
    "Subject: account key\r\n" +
    "Message-ID: <account-key@t1.example.com>\r\n" +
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

add_task(async function test_imapHeader() {
  const msgHdr = mailTestUtils.firstMsgHdr(IMAPPump.inbox);
  Assert.equal(
    msgHdr.accountKey,
    "",
    "the header of the IMAP message should not set its account key"
  );

  const listener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.downloadAllForOffline(listener, null);
  await listener.promise;
  Assert.equal(
    mailTestUtils.firstMsgHdr(IMAPPump.inbox).accountKey,
    "",
    "the header of the offline IMAP message should not set its account key"
  );
});

add_task(async function test_moveToLocalFolder() {
  const msgHdr = mailTestUtils.firstMsgHdr(IMAPPump.inbox);
  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    IMAPPump.inbox,
    [msgHdr],
    localAccountUtils.inboxFolder,
    true,
    copyListener,
    null,
    false
  );
  await copyListener.promise;
  const movedHdr = mailTestUtils.firstMsgHdr(localAccountUtils.inboxFolder);
  Assert.equal(
    movedHdr.messageId,
    "account-key@t1.example.com",
    "the message should have been moved to the local folder"
  );
  Assert.equal(
    movedHdr.accountKey,
    "",
    "the header of the moved message should not set its account key"
  );
});

add_task(function endTest() {
  teardownIMAPPump();
});

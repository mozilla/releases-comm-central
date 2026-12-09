/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that the fake server's Gmail extension still handles commands after
 * it has handled a flag STORE, which used to leave it unable to look up the
 * argument format of any command. See bug 2098130.
 */

var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

add_setup(async function () {
  setupIMAPPump("GMail");
  IMAPPump.mailbox.specialUseFlag = "\\Inbox";
  IMAPPump.mailbox.subscribed = true;
  IMAPPump.daemon.createMailbox("[Gmail]", { flags: ["\\NoSelect"] });
  IMAPPump.daemon.createMailbox("[Gmail]/All Mail", {
    subscribed: true,
    specialUseFlag: "\\AllMail",
  });
  IMAPPump.daemon.createMailbox("destination", { subscribed: true });

  const message = new ImapMessage(
    specForFileName("bugmail10"),
    IMAPPump.mailbox.uidnext++,
    []
  );
  // The server only answers a fetch of these for messages which have them.
  message.xGmMsgid = "1278455344230334865";
  message.xGmThrid = "1266894439832287888";
  message.xGmLabels = "()";
  IMAPPump.mailbox.addMessage(message);

  const listener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(null, listener);
  await listener.promise;
});

add_task(async function testCommandAfterFlagStore() {
  const message = mailTestUtils.firstMsgHdr(IMAPPump.inbox);
  Assert.ok(message, "the message should have reached the inbox");

  // Storing a flag is what used to break the commands after it.
  IMAPPump.inbox.markMessagesRead([message], true);
  const storeListener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(null, storeListener);
  await storeListener.promise;
  Assert.ok(
    IMAPPump.daemon.getMailbox("INBOX")._messages[0].flags.includes("\\Seen"),
    "the server should have stored the flag"
  );

  const destination =
    IMAPPump.incomingServer.rootFolder.getChildNamed("destination");
  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    IMAPPump.inbox,
    [message],
    destination,
    false,
    copyListener,
    null,
    false
  );
  await copyListener.promise;

  Assert.equal(
    IMAPPump.daemon.getMailbox("destination")._messages.length,
    1,
    "the copy after a flag store should have reached the server"
  );
});

add_task(function endTest() {
  teardownIMAPPump();
});

// given a test file, return the file uri spec
function specForFileName(filename) {
  const file = do_get_file("../../../data/" + filename);
  const msgfileuri = Services.io.newFileURI(file).QueryInterface(Ci.nsIFileURL);
  return msgfileuri.spec;
}

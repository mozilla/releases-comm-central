/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that a read receipt is answered by the account recorded when the
 * message was delivered, and not by an account named in an X-Account-Key
 * header written by the sender.
 */

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

let popAccount;

/**
 * @param {string} id - The Message-ID, without angle brackets.
 * @returns {string} A message requesting a receipt, naming the POP3 account
 *   in its X-Account-Key header.
 */
function makeMessage(id) {
  return (
    `X-Account-Key: ${popAccount.key}\r\n` +
    "From: alice@t1.example.com\r\n" +
    "To: bob@t2.example.net\r\n" +
    "Return-Path: alice@t1.example.com\r\n" +
    "Disposition-Notification-To: alice@t1.example.com\r\n" +
    `Message-ID: <${id}>\r\n` +
    "\r\n" +
    "hello\r\n"
  );
}

/**
 * Process a displayed-receipt request.
 *
 * @param {nsIMsgFolder} folder
 * @param {nsIMsgDBHdr} msgHdr
 * @param {string} message - The raw message.
 * @returns {boolean} Whether the user would be asked to send the receipt.
 */
function processReceipt(folder, msgHdr, message) {
  const mimeHdr = Cc["@mozilla.org/messenger/mimeheaders;1"].createInstance(
    Ci.nsIMimeHeaders
  );
  mimeHdr.initialize(message.split("\r\n\r\n")[0] + "\r\n");
  const mdnGenerator = Cc[
    "@mozilla.org/messenger-mdn/generator;1"
  ].createInstance(Ci.nsIMsgMdnGenerator);
  return mdnGenerator.process(
    Ci.nsIMsgMdnGenerator.eDisplayed,
    folder,
    msgHdr.messageKey,
    mimeHdr,
    false
  );
}

add_setup(function () {
  localAccountUtils.loadLocalMailAccount();
  const localAccount = MailServices.accounts.findAccountForServer(
    localAccountUtils.incomingServer
  );
  const localIdentity = MailServices.accounts.createIdentity();
  localIdentity.email = "bob@t2.example.net";
  localAccount.addIdentity(localIdentity);
  localAccount.defaultIdentity = localIdentity;

  // An account whose identity uses its own receipt settings, with receipts
  // disabled. Receipts for its messages are never offered, while the local
  // account's settings ask the user.
  const popServer = MailServices.accounts.createIncomingServer(
    "alice",
    "t3.example.org",
    "pop3"
  );
  popServer.setBoolValue("mdn_report_enabled", false);
  const popIdentity = MailServices.accounts.createIdentity();
  popIdentity.email = "alice@t3.example.org";
  popIdentity.setBoolAttribute("use_custom_prefs", true);
  popAccount = MailServices.accounts.createAccount();
  popAccount.incomingServer = popServer;
  popAccount.addIdentity(popIdentity);

  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(popAccount);
  });

  Services.prefs.setBoolPref("mail.mdn.report.enabled", true);
  Services.prefs.setIntPref("mail.mdn.report.not_in_to_cc", 2);
  Services.prefs.setIntPref("mail.mdn.report.outside_domain", 2);
  Services.prefs.setIntPref("mail.mdn.report.other", 2);
});

add_task(async function test_deliveredAccountUsed() {
  // Like a POP3 download to the global inbox, which writes X-Account-Key
  // before the message.
  const message = makeMessage("delivered@t1.example.com");
  const inbox = localAccountUtils.inboxFolder;
  const msgHdr = inbox.addMessage(message);
  Assert.equal(
    msgHdr.accountKey,
    popAccount.key,
    "the delivered message should record its account"
  );
  Assert.ok(
    !processReceipt(inbox, msgHdr, message),
    "the receipt should use the settings of the account the message was delivered to"
  );

  // Like a filter moving the message to another local folder.
  const subfolder = localAccountUtils.rootFolder.createLocalSubfolder("Moved");
  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    inbox,
    [msgHdr],
    subfolder,
    true,
    copyListener,
    null,
    false
  );
  await copyListener.promise;
  const movedHdr = mailTestUtils.firstMsgHdr(subfolder);
  Assert.equal(
    movedHdr.accountKey,
    popAccount.key,
    "the moved message should keep its account"
  );
  Assert.ok(
    !processReceipt(subfolder, movedHdr, message),
    "the receipt for the moved message should use the settings of the account it was delivered to"
  );
});

/**
 * Test that adding a message from a file means its account key header is
 * ignored (because the message isn't coming from a local folder).
 */
add_task(async function test_fileHeaderIgnored() {
  const message = makeMessage("file@t1.example.com");
  const path = PathUtils.join(PathUtils.tempDir, "accountkey.eml");
  await IOUtils.writeUTF8(path, message);
  registerCleanupFunction(() => IOUtils.remove(path));

  const inbox = localAccountUtils.inboxFolder;
  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyFileMessage(
    await IOUtils.getFile(path),
    inbox,
    null,
    false,
    0,
    "",
    copyListener,
    null
  );
  const { messageKeys } = await copyListener.promise;
  const msgHdr = inbox.getMsgHdr(messageKeys[0]);
  Assert.equal(
    msgHdr.accountKey,
    "",
    "the X-Account-Key header in the file should not set the account"
  );
  Assert.ok(
    processReceipt(inbox, msgHdr, message),
    "the receipt should use the settings of the folder's account"
  );
});

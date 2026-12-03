/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that a message downloaded by POP3 records the account that
 * downloaded it, even if the sender wrote an X-Account-Key header naming
 * another account.
 */

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

const [daemon, server] = setupServerDaemon();
let incomingServer;
let otherAccount;

add_setup(function () {
  server.start();
  incomingServer = createPop3ServerAndLocalFolders(server.port);

  otherAccount = MailServices.accounts.createAccount();
  otherAccount.incomingServer = MailServices.accounts.createIncomingServer(
    "alice",
    "t3.example.org",
    "imap"
  );

  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(otherAccount);
    server.stop();
  });
});

add_task(async function test_senderHeaderIgnored() {
  daemon.setMessages([
    {
      fileData:
        `X-Account-Key: ${otherAccount.key}\r\n` +
        "From: alice@t1.example.com\r\n" +
        "To: fred@localhost\r\n" +
        "Subject: account key\r\n" +
        "Message-ID: <pop3-account-key@t1.example.com>\r\n" +
        "\r\n" +
        "hello\r\n",
    },
  ]);
  const urlListener = new PromiseTestUtils.PromiseUrlListener();
  MailServices.pop3.GetNewMail(
    null,
    urlListener,
    localAccountUtils.inboxFolder,
    incomingServer
  );
  await urlListener.promise;

  const msgHdr = mailTestUtils.firstMsgHdr(localAccountUtils.inboxFolder);
  Assert.equal(
    msgHdr.messageId,
    "pop3-account-key@t1.example.com",
    "the message should have been downloaded"
  );
  Assert.equal(
    msgHdr.accountKey,
    MailServices.accounts.findAccountForServer(incomingServer).key,
    "the message should record the account that downloaded it"
  );
});

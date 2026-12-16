/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that an X-Mozilla-Keys header written by the sender of a message
 * downloaded by POP3 doesn't set its keywords.
 */

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

const [daemon, server] = setupServerDaemon();
let incomingServer;

add_setup(function () {
  server.start();
  incomingServer = createPop3ServerAndLocalFolders(server.port);
  registerCleanupFunction(() => server.stop());
});

add_task(async function test_senderHeaderIgnored() {
  daemon.setMessages([
    {
      fileData:
        "X-Mozilla-Keys: $label1 sender-tag\r\n" +
        "From: alice@t1.example.com\r\n" +
        "To: fred@localhost\r\n" +
        "Subject: keywords\r\n" +
        "Message-ID: <pop3-keywords@t1.example.com>\r\n" +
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
    "pop3-keywords@t1.example.com",
    "the message should have been downloaded"
  );
  Assert.equal(
    msgHdr.getStringProperty("keywords"),
    "",
    "the header of the downloaded message should not set its keywords"
  );
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests a server which advertises CRAM-MD5, but is impolite enough to
 * disconnect when it's tried. The login should fail once, without retrying,
 * and the server should not be left busy.
 */

const { AlertTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/AlertTestUtils.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

let server, incomingServer;

add_setup(function () {
  AlertTestUtils.register({ confirmExPS: () => 1 }); // Cancel.
  registerCleanupFunction(() => AlertTestUtils.cleanup());

  server = new nsMailServer(daemon => {
    const handler = new POP3_RFC5034_handler(daemon);
    handler._kAuthSchemeStartFunction["CRAM-MD5"] = function () {
      this.closing = true;
      return "-ERR I don't feel like it";
    };
    return handler;
  }, new Pop3Daemon());
  server.start();
  registerCleanupFunction(() => server.stop());

  incomingServer = createPop3ServerAndLocalFolders(server.port);
  incomingServer.authMethod = Ci.nsMsgAuthMethod.passwordEncrypted;
  registerCleanupFunction(() => incomingServer.closeCachedConnections());
});

add_task(async function testCRAMDisconnect() {
  const urlListener = new PromiseTestUtils.PromiseUrlListener();
  MailServices.pop3.GetNewMail(
    false,
    urlListener,
    localAccountUtils.inboxFolder,
    incomingServer
  );
  await Assert.rejects(
    urlListener.promise,
    err => err.message == Cr.NS_ERROR_FAILURE,
    "getting mail should fail"
  );
  const transaction = server.playTransaction();
  Assert.ok(!Array.isArray(transaction), "the client should connect only once");
  do_check_transaction(transaction, ["AUTH", "CAPA", "AUTH CRAM-MD5"]);
  await TestUtils.waitForCondition(
    () => !incomingServer.serverBusy,
    "the server should not be busy after the failure"
  );
});

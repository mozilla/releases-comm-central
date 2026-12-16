/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests a server which advertises CRAM-MD5, but fails when it's tried. This
 * reportedly happens for some misconfigured servers. The login should fail
 * without falling back to a cleartext method.
 */

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const kStateAuthNeeded = 1; // The same value as in Pop3d.sys.mjs.

let server, incomingServer;

add_setup(function () {
  server = new nsMailServer(daemon => {
    const handler = new POP3_RFC5034_handler(daemon);
    handler._kAuthSchemeStartFunction["CRAM-MD5"] = function () {
      this._multiline = false;
      this._state = kStateAuthNeeded;
      return "-ERR I just pretended to implement CRAM-MD5";
    };
    return handler;
  }, new Pop3Daemon());
  server.start();
  registerCleanupFunction(() => server.stop());

  incomingServer = createPop3ServerAndLocalFolders(server.port);
  incomingServer.authMethod = Ci.nsMsgAuthMethod.passwordEncrypted;
  registerCleanupFunction(() => incomingServer.closeCachedConnections());
});

add_task(async function testCRAMFail() {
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
  do_check_transaction(server.playTransaction(), [
    "AUTH",
    "CAPA",
    "AUTH CRAM-MD5",
  ]);
  await TestUtils.waitForCondition(
    () => !incomingServer.serverBusy,
    "the server should not be busy after the failure"
  );
});

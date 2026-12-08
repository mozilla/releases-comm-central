/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that a connection error while loading an article shows about:neterror
 * with the address of the server, so that the error page can name it.
 */

var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

add_task(async function test_connectionRefused() {
  const daemon = setupNNTPDaemon();
  const server = makeServer(NNTP_RFC977_handler, daemon);
  server.start();
  const closedPort = server.port;
  server.stop();

  const localserver = setupLocalServer(closedPort);
  const url = Services.io
    .newURI(`news://localhost:${closedPort}/?group=test.filter&key=1`)
    .QueryInterface(Ci.nsIMsgMailNewsUrl);
  const listener = new PromiseTestUtils.PromiseUrlListener();
  localserver.wrappedJSObject.withClient(client => {
    client.startRunningUrl(listener, false, url);
    client.onOpen = () => client.getArticleByArticleNumber("test.filter", 1);
  });
  await Assert.rejects(
    listener.promise,
    new RegExp(Cr.NS_ERROR_CONNECTION_REFUSED),
    "the load should fail with a refused connection"
  );

  const errorURL = new URL(url.seeOtherURI);
  Assert.equal(
    errorURL.pathname,
    "neterror",
    "the error page should be about:neterror"
  );
  Assert.equal(
    errorURL.searchParams.get("e"),
    "connectionFailure",
    "the error page should get the error code"
  );
  Assert.equal(
    errorURL.searchParams.get("u"),
    `news://localhost:${closedPort}`,
    "the error page should get the server address"
  );
});

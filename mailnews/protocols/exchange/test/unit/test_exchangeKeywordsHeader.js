/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that an X-Mozilla-Keys header written by the sender of a message
 * doesn't set its keywords when the message is copied from an IMAP server to
 * an Exchange server.
 */

const { IMAPServer } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/IMAPServer.sys.mjs"
);
const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);

add_setup(function () {
  Services.prefs.setBoolPref(
    "mail.server.default.autosync_offline_stores",
    false
  );
});

add_task(async function testCopyFromImap() {
  const [ewsServer, ewsIncomingServer] = setupBasicEwsTestServer({});
  ewsServer.appendRemoteFolder(new RemoteFolder("copyDest", "root"));
  await syncFolder(ewsIncomingServer, ewsIncomingServer.rootFolder);
  const ewsFolder = ewsIncomingServer.rootFolder.getChildNamed("copyDest");
  await syncFolder(ewsIncomingServer, ewsFolder);

  const imapServer = new IMAPServer();
  const imapAccount = MailServices.accounts.createAccount();
  imapAccount.addIdentity(MailServices.accounts.createIdentity());
  const imapIncomingServer = MailServices.accounts.createIncomingServer(
    "user",
    "localhost",
    "imap"
  );
  imapIncomingServer.password = "password";
  imapIncomingServer.port = imapServer.port;
  imapAccount.incomingServer = imapIncomingServer;
  registerCleanupFunction(() => {
    imapIncomingServer.closeCachedConnections();
    MailServices.accounts.removeAccount(imapAccount, false);
  });
  const listener = new PromiseTestUtils.PromiseUrlListener();
  MailServices.imap.discoverAllFolders(
    imapIncomingServer.rootFolder,
    listener,
    false
  );
  await listener.promise;
  const imapInbox = imapIncomingServer.rootFolder.getChildNamed("INBOX");

  const message = new MessageGenerator().makeMessage();
  message.headers["X-Mozilla-Keys"] = "$label1 sender-tag";
  await imapServer.addMessages(imapInbox, [message]);
  const imapHdr = [...imapInbox.messages].find(
    hdr => hdr.subject == message.subject
  );
  Assert.equal(
    imapHdr.getStringProperty("keywords"),
    "",
    "the header of the IMAP message should not set its keywords"
  );

  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    imapInbox,
    [imapHdr],
    ewsFolder,
    false,
    copyListener,
    null,
    false
  );
  await copyListener.promise;
  const copiedHdr = [...ewsFolder.messages].find(
    hdr => hdr.subject == message.subject
  );
  Assert.ok(copiedHdr, "the message should have been copied");
  Assert.equal(
    copiedHdr.getStringProperty("keywords"),
    "",
    "the header of the copied message should not set its keywords"
  );
});

add_task(async function testCopyFromLocalKeepsTags() {
  const [ewsServer, ewsIncomingServer] = setupBasicEwsTestServer({});
  ewsServer.appendRemoteFolder(new RemoteFolder("tagsDest", "root"));
  await syncFolder(ewsIncomingServer, ewsIncomingServer.rootFolder);
  const ewsFolder = ewsIncomingServer.rootFolder.getChildNamed("tagsDest");
  await syncFolder(ewsIncomingServer, ewsFolder);

  localAccountUtils.loadLocalMailAccount();
  const localFolder = localAccountUtils.inboxFolder;
  const message = new MessageGenerator().makeMessage();
  localFolder.addMessage(message.toMessageString());
  const localHdr = [...localFolder.messages].find(
    hdr => hdr.subject == message.subject
  );
  localFolder.addKeywordsToMessages([localHdr], "$label2");

  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    localFolder,
    [localHdr],
    ewsFolder,
    false,
    copyListener,
    null,
    false
  );
  await copyListener.promise;
  const copiedHdr = [...ewsFolder.messages].find(
    hdr => hdr.subject == message.subject
  );
  Assert.ok(copiedHdr, "the message should have been copied");
  Assert.equal(
    copiedHdr.getStringProperty("keywords"),
    "$label2",
    "the tags of the source message should be kept"
  );
});

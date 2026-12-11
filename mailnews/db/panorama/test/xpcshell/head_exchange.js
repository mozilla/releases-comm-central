/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* import-globals-from head.js */

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);
const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);

const { MailTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MailTestUtils.sys.mjs"
);
const { ProfileCreator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/ProfileCreator.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);
const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
const { ServerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/ServerTestUtils.sys.mjs"
);

const STORE_TYPE = Services.prefs.getStringPref("test.storeType", "mbox");
const STORE_CONTRACTS = {
  mbox: "@mozilla.org/msgstore/berkeleystore;1",
  maildir: "@mozilla.org/msgstore/maildirstore;1",
};

Services.prefs.setCharPref(
  "mail.serverDefaultStoreContractID",
  STORE_CONTRACTS[STORE_TYPE]
);

const IS_WINDOWS = AppConstants.platform == "win";
const LINE_ENDING = IS_WINDOWS ? "\r\n" : "\n";
const MAILDIR_EML_REGEXP = /^\d{10}\.M\d{1,6}P\d+Q\d+\.[\w-]+\.eml$/;

let mockServer, synMessages, profileDir;
// These variables are used here but set in the test files.
let serverType;
let size0, size1, storeToken0, storeToken1;

const folderListener = {
  foldersAdded: [],
  foldersDeleted: [],
  messagesAdded: [],
  folderAdded(folder) {
    info(`Folder added: ${folder.path}`);
    this.foldersAdded.push(folder.path);
  },
  folderDeleted(folder) {
    info(`Folder deleted: ${folder.path}`);
    this.foldersDeleted.push(folder.path);
  },
  msgAdded(message) {
    info(`Message added: ${message.messageId}`);
    this.messagesAdded.push(message.messageId);
  },
};

/**
 * Set up folders and messages on the server.
 */
add_setup(async function initMockServer() {
  Assert.ok(serverType, "just checking this is set");

  const generator = new MessageGenerator();
  mockServer = await ServerTestUtils.createServer(
    ServerTestUtils.serverDefs[serverType].plain
  );
  synMessages = generator.makeMessages({ count: 2 });
  await mockServer.addMessages("inbox", synMessages);

  // Adding a synthetic message to an Exchange mock server alters the
  // Message-ID header, so these messages are longer than in other tests.
  Assert.equal(synMessages[0].toMessageString().length, 263, "sanity check");
  Assert.equal(synMessages[1].toMessageString().length, 279, "sanity check");

  // Listen for folders coming and going.
  MailServices.mfn.addListener(
    folderListener,
    Ci.nsIMsgFolderNotificationService.folderAdded |
      Ci.nsIMsgFolderNotificationService.folderDeleted |
      Ci.nsIMsgFolderNotificationService.msgAdded
  );
});

/**
 * Check the server is configured correctly.
 *
 * @param {string[]} expectedDescendants - Paths of the folders that should
 *   exists on the server.
 */
async function checkServer(expectedDescendants) {
  const account = MailServices.accounts.accounts[0];
  const server = account.incomingServer;
  const root = server.rootFolder;

  Assert.equal(
    server.serverURI,
    `${serverType}://user@test.test`,
    "server serverURI"
  );
  Assert.equal(root.URI, `${serverType}://user@test.test`, "root URI");

  Assert.equal(server.key, "server1", "server key sanity check");
  Assert.equal(
    server.getStringValue("storeContractID"),
    STORE_CONTRACTS[STORE_TYPE],
    "server store contract ID"
  );
  Assert.equal(server.msgStore.storeType, STORE_TYPE, "server store type");
  Assert.equal(
    server.localPath.path,
    PathUtils.join(profileDir, "Mail", "test.test"),
    "server store location"
  );
  Assert.ok(server.localPath.isDirectory(), "server store is a directory");
  Assert.equal(
    root.filePath.path,
    server.localPath.path,
    "root filePath points to server localPath"
  );

  checkRow("folders", root.id, {
    id: root.id,
    parent: null,
    name: server.key,
    flags: 0,
  });

  Assert.deepEqual(
    root.descendants.map(f => f.path).toSorted(),
    expectedDescendants,
    "expected descendants"
  );
}

/**
 * Checks the inbox is configured correctly.
 *
 * @param {string[]} expectedStoreTokens - Tokens of the messages expected
 *   to be found in the inbox.
 */
async function checkInbox(expectedStoreTokens) {
  const account = MailServices.accounts.accounts[0];
  const server = account.incomingServer;
  const root = server.rootFolder;
  const inbox = root.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox);

  Assert.equal(inbox.URI, `${serverType}://user@test.test/Inbox`, "inbox URI");
  Assert.equal(
    inbox.baseMessageURI,
    `${serverType}-message://user@test.test/Inbox`,
    "inbox baseMessageURI"
  );

  Assert.equal(
    inbox.flags,
    Ci.nsMsgFolderFlags.Mail | Ci.nsMsgFolderFlags.Inbox,
    "inbox flags"
  );
  Assert.equal(inbox.msgStore.storeType, STORE_TYPE, "inbox store type");
  Assert.equal(
    inbox.filePath.path,
    PathUtils.join(profileDir, "Mail", "test.test", "Inbox"),
    "inbox store location"
  );
  Assert.equal(
    inbox.getTotalMessages(false),
    expectedStoreTokens.length,
    "inbox message count"
  );
  const existingMessages = [...inbox.messages];
  for (let i = 0; i < expectedStoreTokens.length; i++) {
    Assert.equal(
      existingMessages[i].storeToken,
      expectedStoreTokens[i],
      `message ${i} store token`
    );
  }
  await checkStore(inbox.filePath, expectedStoreTokens);
}

/**
 * Tests connecting to the server and syncing folders.
 */
async function syncFoldersWithServer() {
  const account = MailServices.accounts.accounts[0];
  const server = account.incomingServer;
  const root = server.rootFolder;

  server.setStringValue(
    "ews_url",
    serverType == "ews"
      ? "http://test.test/EWS/Exchange.asmx"
      : "http://test.test:8080/"
  );
  server.password = "password";
  server.performExpand(false);

  const inbox = await TestUtils.waitForCondition(
    () => root.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox),
    "waiting for EWS folders to sync"
  );

  // Check we have all of the folders in the database.

  Assert.deepEqual(
    root.descendants.map(f => f.path).toSorted(),
    [
      "server1/Archives",
      "server1/Deleted Items",
      "server1/Drafts",
      "server1/Inbox",
      "server1/Junk",
      "server1/Outbox",
      "server1/Sent",
    ],
    "expected descendants"
  );

  checkRow("folders", inbox.id, {
    id: inbox.id,
    parent: root.id,
    name: "Inbox",
    flags: Ci.nsMsgFolderFlags.Mail | Ci.nsMsgFolderFlags.Inbox,
  });
  checkPropertyRows("folder_properties", inbox.id, { ewsId: "inbox" }, true);

  for (const [name, flag, ewsId] of [
    ["Archives", Ci.nsMsgFolderFlags.Archive, "archive"],
    ["Deleted Items", Ci.nsMsgFolderFlags.Trash, "deleteditems"],
    ["Drafts", Ci.nsMsgFolderFlags.Drafts, "drafts"],
    ["Junk", Ci.nsMsgFolderFlags.Junk, "junkemail"],
    ["Outbox", Ci.nsMsgFolderFlags.Queue, "outbox"],
    ["Sent", Ci.nsMsgFolderFlags.SentMail, "sentitems"],
  ]) {
    const folder = root.getChildNamed(name);
    Assert.equal(folder.flags, Ci.nsMsgFolderFlags.Mail | flag);
    Assert.equal(
      folder.filePath.path,
      PathUtils.join(profileDir, "Mail", "test.test", name),
      `${name} store location`
    );
    await checkStore(folder.filePath, []);

    checkRow("folders", folder.id, {
      id: folder.id,
      parent: root.id,
      name,
      flags: Ci.nsMsgFolderFlags.Mail | flag,
    });
    checkPropertyRows("folder_properties", folder.id, { ewsId }, true);
  }
}

/**
 * Tests connecting to the server and downloading messages.
 */
async function downloadMessagesFromServer() {
  const account = MailServices.accounts.accounts[0];
  const server = account.incomingServer;
  const root = server.rootFolder;
  const inbox = root.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox);

  // Update the inbox from the server.

  const listener = new PromiseTestUtils.PromiseUrlListener();
  server.getNewMessages(inbox, false, listener);
  await listener.promise;

  Assert.equal(
    inbox.getTotalMessages(false),
    2,
    "two messages should have been downloaded"
  );
  const messages = [...inbox.messages];

  await getMessageText(messages[0]);
  await getMessageText(messages[1]);

  // Check we have the messages in the database.

  await checkMessage(messages[0], inbox, synMessages[0], size0, storeToken0);
  await checkMessage(messages[1], inbox, synMessages[1], size1, storeToken1);

  // Check the messages were stored in the profile.

  await checkStore(
    inbox.filePath,
    messages.map(m => m.storeToken)
  );
}

/**
 * Checks a message has the expected properties, and that the properties are
 * stored in the database, and that the message text is saved to the profile.
 *
 * @param {nsIMsgDBHdr} message
 * @param {nsIMsgFolder} folder
 * @param {SyntheticMessage} synMessage
 * @param {integer} size
 * @param {string} storeToken
 */
function checkMessage(message, folder, synMessage, size, storeToken) {
  // Check message properties.

  Assert.equal(
    message.flags,
    Ci.nsMsgMessageFlags.New | Ci.nsMsgMessageFlags.Offline,
    "message flags"
  );
  Assert.strictEqual(message.messageSize, size, "message messageSize");
  Assert.strictEqual(
    message.offlineMessageSize,
    size,
    "message offlineMessageSize"
  );
  if (STORE_TYPE == "maildir") {
    Assert.stringMatches(
      message.storeToken,
      MAILDIR_EML_REGEXP,
      "message storeToken"
    );
  } else if (storeToken) {
    Assert.strictEqual(message.storeToken, storeToken, "message storeToken");
  } else {
    // We don't know what it should be, but it should exist.
    Assert.ok(message.storeToken, "message storeToken should exist");
  }

  // Check message properties are stored in the database.

  checkRow("messages", message.messageKey, {
    messageId: synMessage.messageId,
    folderId: folder.id,
    date: synMessage.date.valueOf() * 1000,
    subject: synMessage.subject,
    flags: Ci.nsMsgMessageFlags.New | Ci.nsMsgMessageFlags.Offline,
  });
  checkPropertyRows(
    "message_properties",
    message.messageKey,
    {
      ewsId: synMessage.messageId,
      messageSize: size,
      offlineMessageSize: size,
      storeToken: message.storeToken,
    },
    true
  );

  // Check message content stored in the profile.

  const stream = folder.getMsgInputStream(message);
  const content = NetUtil.readInputStreamToString(stream, size);
  Assert.stringContains(
    content,
    `\r\nSubject: ${synMessage.subject}\r\n`,
    "message content contains the right subject"
  );
  Assert.equal(
    content.slice(-2),
    "\r\n",
    "message content ends with a newline"
  );
}

/**
 * Fetches the content of a message from the server if necessary. Exchange
 * doesn't (currently) do this until the message is requested, so we have to
 * do so explicitly.
 *
 * @param {nsIMsgDBHdr} message
 * @returns {Promise<nsIInputStream>}
 */
async function getMessageText(message) {
  const uri = message.folder.generateMessageURI(message.messageKey);
  const service = MailServices.messageServiceFromURI(uri);

  const deferred = Promise.withResolvers();
  NetUtil.asyncFetch(
    {
      uri: service.getUrlForUri(uri),
      loadUsingSystemPrincipal: true,
    },
    (stream, status) => {
      if (!Components.isSuccessCode(status)) {
        deferred.reject(
          new Error(`fetching message ${message.messageKey} failed: ${status}`)
        );
        return;
      }
      deferred.resolve();
    }
  );
  return deferred.promise;
}

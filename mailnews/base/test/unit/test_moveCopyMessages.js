/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that messages can be moved and copied from one folder to another,
 * within a server and between servers.
 */

// TODO: This test doesn't include IMAP yet.

const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
const { ServerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/ServerTestUtils.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const generator = new MessageGenerator();
let ewsServer, graphServer;

add_setup(async function () {
  // Background offline downloads lock the source folder and fetch items by
  // IDs that a move may already have changed, making moves fail.
  Services.prefs.setBoolPref(
    "mail.server.default.autosync_offline_stores",
    false
  );

  ewsServer = await ServerTestUtils.createServer({
    type: "ews",
    options: { username: "ewsUser" },
  });
  graphServer = await ServerTestUtils.createServer({
    type: "graph",
    options: { username: "graphUser" },
  });

  const roots = [];

  roots.push(await createServer("none"));
  roots.push(await createServer("pop3"));
  roots.push(await createServer("ews", ewsServer.port));
  roots.push(await createServer("graph", graphServer.port));

  for (const srcRoot of roots) {
    const sourceFolder = await srcRoot.createSubfolderAsync("source");
    for (const destRoot of roots) {
      const moveName = `move_from_${srcRoot.server.type}_to_${destRoot.server.type}`;
      const copyName = `copy_from_${srcRoot.server.type}_to_${destRoot.server.type}`;

      const moveFolder = await destRoot.createSubfolderAsync(moveName);
      const copyFolder = await destRoot.createSubfolderAsync(copyName);

      // Hack to give the added tasks names.
      const testObj = {
        async [moveName]() {
          await subtestMove(sourceFolder, moveFolder);
        },
        async [copyName]() {
          await subtestCopy(sourceFolder, copyFolder);
        },
      };
      add_task(testObj[moveName]);
      add_task(testObj[copyName]);
    }
  }
});

/**
 * Set up a new incoming server and returns its root folder.
 *
 * @param {string} type
 * @param {number} port
 * @returns {nsIMsgFolder}
 */
async function createServer(type, port) {
  const incomingServer = MailServices.accounts.createIncomingServer(
    type + "User",
    "localhost",
    type
  );
  if (port) {
    incomingServer.port = port;
    incomingServer.password = "password";
  }
  if (type == "ews") {
    incomingServer.setStringValue(
      "ews_url",
      `http://localhost:${port}/EWS/Exchange.asmx`
    );
    incomingServer.performExpand(false);
    await TestUtils.waitForCondition(() =>
      incomingServer.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox)
    );
  } else if (type == "graph") {
    incomingServer.setStringValue("ews_url", `http://127.0.0.1:${port}/`);
    incomingServer.performExpand(false);
    await TestUtils.waitForCondition(() =>
      incomingServer.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox)
    );
  }

  const account = MailServices.accounts.createAccount();
  account.incomingServer = incomingServer;
  return incomingServer.rootFolder;
}

/**
 * Add a message to a folder.
 *
 * @param {nsIMsgFolder} folder
 * @returns {SyntheticMessage}
 */
async function addMessage(folder) {
  const synMessage = generator.makeMessage({
    cc: generator.makeNamesAndAddresses(1),
  });

  if (["none", "pop3"].includes(folder.server.type)) {
    folder.QueryInterface(Ci.nsIMsgLocalMailFolder);
    folder.addMessage(synMessage.toMessageString());
  }
  if (["ews", "graph"].includes(folder.server.type)) {
    const server = folder.server.type == "ews" ? ewsServer : graphServer;
    server.addMessages(folder.getStringProperty("ewsId"), [synMessage]);
    const listener = new PromiseTestUtils.PromiseUrlListener();
    folder.server.getNewMessages(folder, false, listener);
    await listener.promise;
  }

  return synMessage;
}

/**
 * Check that the key properties of `message` match those of `synMessage`.
 *
 * @param {nsIMsgDBHdr} message
 * @param {SyntheticMessage} synMessage
 */
function checkMessage(message, synMessage) {
  const parser = MailServices.headerParser;
  Assert.equal(message.date, synMessage.date.valueOf() * 1000);
  Assert.equal(message.messageId, synMessage.messageId);

  const ccList = parser.parseEncodedHeader(message.ccList);
  Assert.deepEqual([ccList[0].name, ccList[0].email], synMessage.cc[0]);

  const author = parser.parseEncodedHeader(message.author);
  Assert.deepEqual([author[0].name, author[0].email], synMessage.from);

  Assert.equal(message.subject, synMessage.subject);

  const recipients = parser.parseEncodedHeader(message.recipients);
  Assert.deepEqual([recipients[0].name, recipients[0].email], synMessage.to[0]);
}

/**
 * Check that a server (if any) has had the messages copied to it.
 *
 * @param {nsIMsgFolder} folder
 * @param {number} expectedCount
 */
function checkMessagesOnServer(folder, expectedCount) {
  if (["ews", "graph"].includes(folder.server.type)) {
    const server = folder.server.type == "ews" ? ewsServer : graphServer;
    Assert.equal(
      server.getItemsInFolder(folder.getStringProperty("ewsId")).length,
      expectedCount,
      `there should be ${expectedCount} messages on the server`
    );
  }
}

/**
 * Move a message from `sourceFolder` to `moveFolder`.
 *
 * @param {nsIMsgFolder} sourceFolder
 * @param {nsIMsgFolder} moveFolder
 */
async function subtestMove(sourceFolder, moveFolder) {
  const synMessage = await addMessage(sourceFolder);
  Assert.equal(sourceFolder.getTotalMessages(false), 1);

  const sourceMessage = sourceFolder.messages.getNext();
  checkMessage(sourceMessage, synMessage);
  sourceMessage.setStringProperty("from", sourceFolder.server.type);
  sourceMessage.setStringProperty("to", moveFolder.server.type);

  const moveListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    sourceFolder,
    [sourceMessage],
    moveFolder,
    true /* isMove */,
    moveListener,
    false /* interactive */,
    false /* allowUndo */
  );
  await moveListener.promise;

  // FIXME: This should be unnecessary. The message may still be in
  // `sourceFolder` at this point. Bug 2100185.
  await TestUtils.waitForCondition(
    () => sourceFolder.getTotalMessages(false) == 0
  );

  Assert.equal(sourceFolder.getTotalMessages(false), 0);
  checkMessagesOnServer(sourceFolder, 0);
  Assert.equal(moveFolder.getTotalMessages(false), 1);
  checkMessagesOnServer(moveFolder, 1);

  const movedMessage = moveFolder.messages.getNext();
  checkMessage(movedMessage, synMessage);
  Assert.equal(
    movedMessage.getStringProperty("from"),
    sourceFolder.server.type
  );
  Assert.equal(movedMessage.getStringProperty("to"), moveFolder.server.type);
}

/**
 * Copy a message from `sourceFolder` to `copyFolder`.
 *
 * @param {nsIMsgFolder} sourceFolder
 * @param {nsIMsgFolder} copyFolder
 */
async function subtestCopy(sourceFolder, copyFolder) {
  const synMessage = await addMessage(sourceFolder);
  Assert.equal(sourceFolder.getTotalMessages(false), 1);

  const sourceMessage = sourceFolder.messages.getNext();
  checkMessage(sourceMessage, synMessage);
  sourceMessage.setStringProperty("from", sourceFolder.server.type);
  sourceMessage.setStringProperty("to", copyFolder.server.type);

  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    sourceFolder,
    [sourceMessage],
    copyFolder,
    false /* isMove */,
    copyListener,
    false /* interactive */,
    false /* allowUndo */
  );
  await copyListener.promise;

  Assert.equal(sourceFolder.getTotalMessages(false), 1);
  checkMessagesOnServer(sourceFolder, 1);
  Assert.equal(copyFolder.getTotalMessages(false), 1);
  checkMessagesOnServer(copyFolder, 1);

  const copiedMessage = copyFolder.messages.getNext();
  checkMessage(copiedMessage, synMessage);
  Assert.equal(
    copiedMessage.getStringProperty("from"),
    sourceFolder.server.type
  );
  Assert.equal(copiedMessage.getStringProperty("to"), copyFolder.server.type);

  const deleteListener = new PromiseTestUtils.PromiseCopyListener();
  sourceFolder.deleteMessages(
    [sourceMessage],
    false /* interactive */,
    true /* deleteStorage */,
    false /* isMove */,
    deleteListener,
    false /* allowUndo */
  );
  await deleteListener.promise;
}

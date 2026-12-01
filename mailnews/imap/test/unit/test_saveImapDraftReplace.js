/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that saving a draft to an IMAP Drafts folder replaces the previous
 * version, and never deletes an unrelated message when the previous version
 * lives in another folder.
 */

var { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
var { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

let gDrafts, gIdentity;

add_setup(async function () {
  Services.prefs.setBoolPref(
    "mail.server.default.autosync_offline_stores",
    false
  );
  setupIMAPPump("RFC4315");
  registerCleanupFunction(teardownIMAPPump);

  IMAPPump.incomingServer.rootFolder.createSubfolder("Drafts");
  await PromiseTestUtils.promiseFolderAdded("Drafts");
  gDrafts = IMAPPump.incomingServer.rootFolder.getChildNamed("Drafts");
  await updateFolder(gDrafts);

  gIdentity = MailServices.accounts.getFirstIdentityForServer(
    IMAPPump.incomingServer
  );
  gIdentity.draftsFolderPickerMode = "1";
  gIdentity.draftsFolderURI = gDrafts.URI;
});

async function updateFolder(folder) {
  const listener = new PromiseTestUtils.PromiseUrlListener();
  folder
    .QueryInterface(Ci.nsIMsgImapMailFolder)
    .updateFolderWithListener(false, listener);
  await listener.promise;
}

/**
 * Add a message directly to a mailbox on the server.
 *
 * @param {string} [mailboxName]
 * @returns {integer} The message's UID.
 */
function addServerDraft(mailboxName = "Drafts") {
  const message = gMessageGenerator.makeMessage();
  const dataUri = Services.io.newURI(
    "data:text/plain;base64," + btoa(message.toMessageString())
  );
  const mailbox = IMAPPump.daemon.getMailbox(mailboxName);
  const uid = mailbox.uidnext++;
  mailbox.addMessage(new ImapMessage(dataUri.spec, uid, []));
  return uid;
}

function serverDraftUids() {
  return serverMessages("Drafts").map(message => message.uid);
}

function initCompose(draftId) {
  const fields = Cc[
    "@mozilla.org/messengercompose/composefields;1"
  ].createInstance(Ci.nsIMsgCompFields);
  fields.from = gIdentity.email;
  fields.subject = "Saved draft";
  fields.draftId = draftId;
  const params = Cc[
    "@mozilla.org/messengercompose/composeparams;1"
  ].createInstance(Ci.nsIMsgComposeParams);
  params.composeFields = fields;
  params.identity = gIdentity;
  return MailServices.compose.initCompose(params);
}

async function save(msgCompose) {
  const progress = Cc["@mozilla.org/messenger/progress;1"].createInstance(
    Ci.nsIMsgProgress
  );
  const progressListener = new PromiseTestUtils.WebProgressListener();
  progress.registerListener(progressListener);
  await msgCompose.sendMsg(
    Ci.nsIMsgSend.nsMsgSaveAsDraft,
    gIdentity,
    "",
    progress
  );
  await progressListener.promise;
}

async function saveDraft(draftId) {
  await save(initCompose(draftId));
}

/**
 * Wait until the server's Drafts mailbox holds `expected` plus exactly one
 * new message, and the folder is up to date.
 *
 * @param {integer[]} expected - UIDs that must (only) remain.
 * @param {string} message
 */
async function waitForDrafts(expected, message) {
  await TestUtils.waitForCondition(() => {
    const uids = serverDraftUids();
    return uids.length == expected.length + 1;
  }, message);
  await updateFolder(gDrafts);
  const uids = serverDraftUids();
  Assert.deepEqual(
    uids.slice(0, expected.length),
    expected,
    `${message}: the expected previous messages should remain`
  );
  Assert.equal(uids.length, expected.length + 1, `${message}: one new draft`);
}

add_task(async function test_replacePreviousDraft() {
  const uid = addServerDraft();
  await updateFolder(gDrafts);
  Assert.ok(
    gDrafts.msgDatabase.containsKey(uid),
    "the previous draft's header should be available"
  );
  const before = serverDraftUids();

  await saveDraft(gDrafts.generateMessageURI(uid));
  await waitForDrafts(
    before.filter(u => u != uid),
    "the new draft should replace the previous one"
  );
});

add_task(async function test_replaceDraftWithoutHeader() {
  // The previous version's header isn't available, so the IMAP fallback
  // marks it deleted on the server.
  const uid = addServerDraft();
  Assert.ok(
    !gDrafts.msgDatabase.containsKey(uid),
    "the previous draft's header should not be available"
  );
  const before = serverDraftUids();

  await saveDraft(gDrafts.generateMessageURI(uid));
  await waitForDrafts(
    before.filter(u => u != uid),
    "the fallback should replace the previous draft"
  );
});

add_task(async function test_previousDraftInOtherFolder() {
  // The previous version's ID points into another folder, and its header
  // isn't available, so the IMAP fallback runs. It must not mark the message
  // with the same UID in the Drafts folder deleted.
  const uid = addServerDraft();
  await updateFolder(gDrafts);
  const before = serverDraftUids();
  Assert.ok(before.includes(uid), "the unrelated draft should be there");
  Assert.ok(
    !IMAPPump.inbox.msgDatabase.containsKey(uid),
    "the previous draft's header should not be available"
  );

  await saveDraft(IMAPPump.inbox.generateMessageURI(uid));
  await waitForDrafts(before, "the unrelated draft should be kept");
});

add_task(async function test_resaveDraftInSubfolder() {
  gDrafts.createSubfolder("Project", null);
  await PromiseTestUtils.promiseFolderAdded("Project");
  const subfolder = gDrafts.getChildNamed("Project");
  const mailboxName = `Drafts${subfolder.QueryInterface(Ci.nsIMsgImapMailFolder).hierarchyDelimiter}Project`;
  const serverUids = () =>
    serverMessages(mailboxName).map(message => message.uid);

  const uid = addServerDraft(mailboxName);
  await updateFolder(subfolder);
  const msgCompose = initCompose(subfolder.generateMessageURI(uid));
  const draftsBefore = serverDraftUids();

  for (const pass of [1, 2, 3]) {
    const previousId = msgCompose.compFields.draftId;
    const previousUid = serverUids()[0];
    await save(msgCompose);
    await TestUtils.waitForCondition(() => {
      const uids = serverUids();
      return uids.length == 1 && uids[0] != previousUid;
    }, `save ${pass}: the new draft should replace the previous one`);
    await updateFolder(subfolder);

    const draftId = msgCompose.compFields.draftId;
    Assert.notEqual(draftId, previousId, `save ${pass}: draftId should change`);
    Assert.equal(
      draftId,
      subfolder.generateMessageURI(serverUids()[0]),
      `save ${pass}: draftId should point at the new draft in the subfolder`
    );
    Assert.ok(
      !subfolder.getFlag(Ci.nsMsgFolderFlags.Drafts),
      `save ${pass}: the subfolder should not become a Drafts folder`
    );
    Assert.ok(
      !subfolder.getFlag(Ci.nsMsgFolderFlags.Templates),
      `save ${pass}: the subfolder should not become a Templates folder`
    );
    Assert.ok(subfolder.deletable, `save ${pass}: should remain deletable`);
    Assert.ok(subfolder.canRename, `save ${pass}: should remain renamable`);
    Assert.deepEqual(
      serverDraftUids(),
      draftsBefore,
      `save ${pass}: nothing should be saved to the Drafts folder itself`
    );
  }
});

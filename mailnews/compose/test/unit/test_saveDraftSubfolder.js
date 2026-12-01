/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Tests saving drafts and templates back into subfolders of the identity's
 * Drafts and Templates folders. The subfolders must not become special
 * folders themselves, and the previous version must still be replaced.
 */

let gIdentity, gOtherIdentity;
let gDrafts, gDraftsSub, gDraftsOld, gTemplates, gTemplatesSub;
let gNestedDrafts, gNestedDraftsSub, gNestedTemplates, gNestedTemplatesSub;

function createSubfolder(parent, name) {
  return parent
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .createLocalSubfolder(name);
}

function createIdentity(email, draftsFolder, templatesFolder) {
  const identity = getSmtpIdentity(email, getBasicSmtpServer());
  identity.draftsFolderPickerMode = "1";
  identity.templatesFolderPickerMode = "1";
  identity.draftsFolderURI = draftsFolder.URI;
  identity.templatesFolderURI = templatesFolder.URI;
  const account = MailServices.accounts.createAccount();
  account.addIdentity(identity);
  registerCleanupFunction(() =>
    MailServices.accounts.removeAccount(account, false)
  );
  return identity;
}

add_setup(async function () {
  localAccountUtils.loadLocalMailAccount();
  const root = localAccountUtils.rootFolder;

  gDrafts = createSubfolder(root, "Drafts");
  gDraftsSub = createSubfolder(gDrafts, "Project");
  // Its URI starts with the Drafts URI, but it isn't a subfolder of it.
  gDraftsOld = createSubfolder(root, "DraftsOld");
  gTemplates = createSubfolder(root, "Templates");
  gTemplatesSub = createSubfolder(gTemplates, "Project");
  // Another identity's special folders, nested inside the other kind.
  gNestedDrafts = createSubfolder(gTemplates, "Other Drafts");
  gNestedDraftsSub = createSubfolder(gNestedDrafts, "Project");
  gNestedTemplates = createSubfolder(gDrafts, "Other Templates");
  gNestedTemplatesSub = createSubfolder(gNestedTemplates, "Project");

  gIdentity = createIdentity("sender@example.invalid", gDrafts, gTemplates);
  gOtherIdentity = createIdentity(
    "other@example.invalid",
    gNestedDrafts,
    gNestedTemplates
  );
});

function allFolders() {
  return [
    gDrafts,
    gDraftsSub,
    gDraftsOld,
    gTemplates,
    gTemplatesSub,
    gNestedDrafts,
    gNestedDraftsSub,
    gNestedTemplates,
    gNestedTemplatesSub,
  ];
}

function clearFolders() {
  for (const folder of allFolders()) {
    const msgs = [...folder.msgDatabase.enumerateMessages()];
    if (msgs.length) {
      folder.deleteMessages(msgs, false, true, false, null, false);
    }
  }
}

function subjectsIn(folder) {
  return [...folder.msgDatabase.enumerateMessages()].map(hdr => hdr.subject);
}

/**
 * Add a message to a local folder and return its message URI.
 *
 * @param {nsIMsgFolder} folder
 * @param {string} subject
 * @returns {string}
 */
function addMessage(folder, subject) {
  folder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .addMessage(
      "From - Mon Jan 01 00:00:00 2024\r\n" +
        "From: sender@example.invalid\r\n" +
        "To: recipient@example.invalid\r\n" +
        `Subject: ${subject}\r\n` +
        `Message-ID: <${subject.replaceAll(" ", "-")}@example.invalid>\r\n` +
        "\r\n" +
        "Body\r\n"
    );
  const hdr = [...folder.msgDatabase.enumerateMessages()].find(
    h => h.subject == subject
  );
  Assert.ok(hdr, `"${subject}" should have been added`);
  return folder.generateMessageURI(hdr.messageKey);
}

/**
 * Create a compose object with the given fields.
 *
 * @param {nsIMsgIdentity} identity
 * @param {object} fieldValues - Properties to set on nsIMsgCompFields.
 * @returns {nsIMsgCompose}
 */
function initCompose(identity, fieldValues = {}) {
  const fields = Cc[
    "@mozilla.org/messengercompose/composefields;1"
  ].createInstance(Ci.nsIMsgCompFields);
  fields.from = identity.email;
  fields.to = "recipient@example.invalid";
  fields.body = "Body\r\n";
  Object.assign(fields, fieldValues);

  const params = Cc[
    "@mozilla.org/messengercompose/composeparams;1"
  ].createInstance(Ci.nsIMsgComposeParams);
  params.composeFields = fields;
  params.identity = identity;
  return MailServices.compose.initCompose(params);
}

/**
 * Save the composed message as a draft or template and wait until the save
 * (including removal of the previous version) has finished.
 *
 * @param {nsIMsgCompose} msgCompose
 * @param {nsMsgDeliverMode} deliverMode
 * @param {nsIMsgIdentity} identity
 */
async function save(msgCompose, deliverMode, identity) {
  const progress = Cc["@mozilla.org/messenger/progress;1"].createInstance(
    Ci.nsIMsgProgress
  );
  const { promise, resolve } = Promise.withResolvers();
  const listener = {
    onStateChange(webProgress, request, stateFlags, status) {
      if (stateFlags & Ci.nsIWebProgressListener.STATE_STOP) {
        resolve(status);
      }
    },
    onProgressChange() {},
    onLocationChange() {},
    onStatusChange() {},
    onSecurityChange() {},
    onContentBlockingEvent() {},
    QueryInterface: ChromeUtils.generateQI([
      "nsIWebProgressListener",
      "nsISupportsWeakReference",
    ]),
  };
  progress.registerListener(listener);
  await msgCompose.sendMsg(deliverMode, identity, "", progress);
  Assert.equal(await promise, Cr.NS_OK, "saving should succeed");
  // Removing the previous version happens right after the progress stops,
  // synchronously for local folders.
  await new Promise(r => do_timeout(0, r));
  for (const folder of [
    gDraftsSub,
    gDraftsOld,
    gTemplatesSub,
    gNestedDraftsSub,
    gNestedTemplatesSub,
  ]) {
    assertNotSpecial(folder);
  }
}

/**
 * Save repeatedly with a new subject each time, and check that every save
 * replaces the previous version in `folder`.
 *
 * @param {nsIMsgCompose} msgCompose
 * @param {nsMsgDeliverMode} deliverMode
 * @param {nsIMsgIdentity} identity
 * @param {nsIMsgFolder} folder - Where the saved message should end up.
 * @param {string} idField - "draftId" or "templateId".
 */
async function saveRepeatedly(
  msgCompose,
  deliverMode,
  identity,
  folder,
  idField
) {
  for (const pass of [1, 2, 3]) {
    const previousId = msgCompose.compFields[idField];
    const subject = `${folder.name} version ${pass}`;
    msgCompose.compFields.subject = subject;

    await save(msgCompose, deliverMode, identity);

    Assert.deepEqual(
      subjectsIn(folder),
      [subject],
      `save ${pass}: only the new version should be in ${folder.name}`
    );
    const id = msgCompose.compFields[idField];
    Assert.notEqual(id, previousId, `save ${pass}: ${idField} should change`);
    const hdr = MailServices.messageServiceFromURI(id).messageURIToMsgHdr(id);
    Assert.equal(
      hdr.folder,
      folder,
      `save ${pass}: ${idField} should point into ${folder.name}`
    );
    Assert.equal(
      hdr.subject,
      subject,
      `save ${pass}: ${idField} should point at the new version`
    );
  }
}

function assertNotSpecial(folder) {
  Assert.ok(
    !folder.getFlag(Ci.nsMsgFolderFlags.Drafts),
    `${folder.name} should not have become a Drafts folder`
  );
  Assert.ok(
    !folder.getFlag(Ci.nsMsgFolderFlags.Templates),
    `${folder.name} should not have become a Templates folder`
  );
  Assert.ok(folder.deletable, `${folder.name} should remain deletable`);
  Assert.ok(folder.canRename, `${folder.name} should remain renamable`);
}

add_task(async function test_saveToConfiguredDrafts() {
  clearFolders();
  // The identity, not the copy, designates its Drafts folder.
  gDrafts.clearFlag(Ci.nsMsgFolderFlags.Drafts);
  const msgCompose = initCompose(gIdentity);

  await saveRepeatedly(
    msgCompose,
    Ci.nsIMsgSend.nsMsgSaveAsDraft,
    gIdentity,
    gDrafts,
    "draftId"
  );
  Assert.ok(
    gDrafts.getFlag(Ci.nsMsgFolderFlags.Drafts),
    "the configured Drafts folder should be flagged"
  );
});

add_task(async function test_saveToConfiguredTemplates() {
  clearFolders();
  gTemplates.clearFlag(Ci.nsMsgFolderFlags.Templates);
  const msgCompose = initCompose(gIdentity);

  await saveRepeatedly(
    msgCompose,
    Ci.nsIMsgSend.nsMsgSaveAsTemplate,
    gIdentity,
    gTemplates,
    "templateId"
  );
  Assert.ok(
    gTemplates.getFlag(Ci.nsMsgFolderFlags.Templates),
    "the configured Templates folder should be flagged"
  );
});

add_task(async function test_resaveDraftInSubfolder() {
  clearFolders();
  const draftId = addMessage(gDraftsSub, "Subfolder draft");
  const msgCompose = initCompose(gIdentity, { draftId });

  await saveRepeatedly(
    msgCompose,
    Ci.nsIMsgSend.nsMsgSaveAsDraft,
    gIdentity,
    gDraftsSub,
    "draftId"
  );
  Assert.deepEqual(subjectsIn(gDrafts), [], "Drafts itself should be empty");
  assertNotSpecial(gDraftsSub);
});

add_task(async function test_draftInPrefixNamedFolder() {
  clearFolders();
  const draftId = addMessage(gDraftsOld, "Prefix draft");
  const msgCompose = initCompose(gIdentity, {
    draftId,
    subject: "Saved prefix draft",
  });

  await save(msgCompose, Ci.nsIMsgSend.nsMsgSaveAsDraft, gIdentity);
  Assert.deepEqual(
    subjectsIn(gDrafts),
    ["Saved prefix draft"],
    "a draft from a non-Drafts folder should be saved to the Drafts folder"
  );
  Assert.deepEqual(
    subjectsIn(gDraftsOld),
    ["Prefix draft"],
    "the original message in a non-Drafts folder should be kept"
  );
  assertNotSpecial(gDraftsOld);
});

add_task(async function test_resaveTemplateInSubfolder() {
  clearFolders();
  const templateId = addMessage(gTemplatesSub, "Subfolder template");
  const msgCompose = initCompose(gIdentity, { templateId });

  await saveRepeatedly(
    msgCompose,
    Ci.nsIMsgSend.nsMsgSaveAsTemplate,
    gIdentity,
    gTemplatesSub,
    "templateId"
  );
  Assert.deepEqual(
    subjectsIn(gTemplates),
    [],
    "Templates itself should be empty"
  );
  assertNotSpecial(gTemplatesSub);
});

add_task(async function test_keepTemplateInSubfolder() {
  clearFolders();
  // A message created from a template must never remove the template, also
  // when the template lives in a subfolder of the Templates folder.
  const templateId = addMessage(gTemplatesSub, "Kept template");
  const msgCompose = initCompose(gIdentity, {
    draftId: templateId,
    templateId,
    subject: "Draft from template",
  });

  await save(msgCompose, Ci.nsIMsgSend.nsMsgSaveAsDraft, gIdentity);
  Assert.deepEqual(
    subjectsIn(gTemplatesSub),
    ["Kept template"],
    "the template should be kept"
  );
  Assert.deepEqual(
    subjectsIn(gDrafts),
    ["Draft from template"],
    "the draft should be saved to the Drafts folder"
  );
  assertNotSpecial(gTemplatesSub);
});

add_task(async function test_draftsInsideTemplates() {
  clearFolders();
  // The nearest designated folder decides: drafts under a Drafts folder that
  // itself lives inside a Templates folder are still drafts.
  const draftId = addMessage(gNestedDraftsSub, "Nested draft");
  const msgCompose = initCompose(gOtherIdentity, { draftId });

  await saveRepeatedly(
    msgCompose,
    Ci.nsIMsgSend.nsMsgSaveAsDraft,
    gOtherIdentity,
    gNestedDraftsSub,
    "draftId"
  );
  assertNotSpecial(gNestedDraftsSub);
  Assert.ok(
    gNestedDrafts.getFlag(Ci.nsMsgFolderFlags.Drafts),
    "the other identity's Drafts folder should keep its flag"
  );
});

add_task(async function test_templatesInsideDrafts() {
  clearFolders();
  // Likewise, templates under a Templates folder inside a Drafts folder are
  // still templates, and are kept when a draft is saved from them.
  const templateId = addMessage(gNestedTemplatesSub, "Nested template");
  const msgCompose = initCompose(gOtherIdentity, {
    draftId: templateId,
    templateId,
    subject: "Draft from nested template",
  });

  await save(msgCompose, Ci.nsIMsgSend.nsMsgSaveAsDraft, gOtherIdentity);
  Assert.deepEqual(
    subjectsIn(gNestedTemplatesSub),
    ["Nested template"],
    "the template should be kept"
  );
  Assert.deepEqual(
    subjectsIn(gNestedDrafts),
    ["Draft from nested template"],
    "the draft should be saved to the other identity's Drafts folder"
  );
  Assert.ok(
    gNestedTemplates.getFlag(Ci.nsMsgFolderFlags.Templates),
    "the other identity's Templates folder should keep its flag"
  );
});

add_task(async function test_autosaveWhileEditingNestedTemplate() {
  clearFolders();
  // Editing a template sets both IDs to the template, and autosave saves it as
  // a draft. The template's folder is inside this identity's Drafts folder,
  // but it is a Templates folder, so the drafts must go to the Drafts folder
  // itself and replace each other there.
  const templateId = addMessage(gNestedTemplatesSub, "Edited template");
  const msgCompose = initCompose(gIdentity, {
    draftId: templateId,
    templateId,
  });

  await saveRepeatedly(
    msgCompose,
    Ci.nsIMsgSend.nsMsgSaveAsDraft,
    gIdentity,
    gDrafts,
    "draftId"
  );
  Assert.deepEqual(
    subjectsIn(gNestedTemplatesSub),
    ["Edited template"],
    "the template should be kept"
  );
});

add_task(async function test_folderWithBothFlags() {
  clearFolders();
  // A folder designated as both Drafts and Templates (e.g. by different
  // identities) protects its messages when a draft is saved from them.
  const root = localAccountUtils.rootFolder;
  const shared = createSubfolder(root, "Shared");
  const sharedSub = createSubfolder(shared, "Project");
  shared.setFlag(Ci.nsMsgFolderFlags.Drafts | Ci.nsMsgFolderFlags.Templates);
  registerCleanupFunction(() =>
    shared.clearFlag(Ci.nsMsgFolderFlags.Drafts | Ci.nsMsgFolderFlags.Templates)
  );

  const templateId = addMessage(sharedSub, "Shared template");
  const msgCompose = initCompose(gIdentity, {
    draftId: templateId,
    templateId,
    subject: "Draft from shared template",
  });

  await save(msgCompose, Ci.nsIMsgSend.nsMsgSaveAsDraft, gIdentity);
  Assert.deepEqual(
    subjectsIn(sharedSub),
    ["Shared template"],
    "the message should be kept"
  );
  Assert.deepEqual(
    subjectsIn(gDrafts),
    ["Draft from shared template"],
    "the draft should be saved to the Drafts folder"
  );
});

add_task(async function test_subfolderOfFolderWithBothFlags() {
  clearFolders();
  // A folder designated as both Drafts and Templates counts as either kind, so
  // messages in its subfolders are saved back where they came from.
  const both = Ci.nsMsgFolderFlags.Drafts | Ci.nsMsgFolderFlags.Templates;
  const sharedDrafts = createSubfolder(gDrafts, "Shared");
  const sharedDraftsSub = createSubfolder(sharedDrafts, "Project");
  const sharedTemplates = createSubfolder(gTemplates, "Shared");
  const sharedTemplatesSub = createSubfolder(sharedTemplates, "Project");
  sharedDrafts.setFlag(both);
  sharedTemplates.setFlag(both);
  registerCleanupFunction(() => {
    sharedDrafts.clearFlag(both);
    sharedTemplates.clearFlag(both);
  });

  const draftId = addMessage(sharedDraftsSub, "Shared draft");
  await save(
    initCompose(gIdentity, { draftId, subject: "Saved shared draft" }),
    Ci.nsIMsgSend.nsMsgSaveAsDraft,
    gIdentity
  );
  Assert.ok(
    subjectsIn(sharedDraftsSub).includes("Saved shared draft"),
    "the draft should be saved back to its subfolder"
  );
  Assert.deepEqual(subjectsIn(gDrafts), [], "Drafts itself should be empty");
  assertNotSpecial(sharedDraftsSub);

  const templateId = addMessage(sharedTemplatesSub, "Shared template");
  await saveRepeatedly(
    initCompose(gIdentity, { templateId }),
    Ci.nsIMsgSend.nsMsgSaveAsTemplate,
    gIdentity,
    sharedTemplatesSub,
    "templateId"
  );
  Assert.deepEqual(
    subjectsIn(gTemplates),
    [],
    "Templates itself should be empty"
  );
  assertNotSpecial(sharedTemplatesSub);
});

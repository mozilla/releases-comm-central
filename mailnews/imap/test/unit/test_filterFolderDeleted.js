/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const alerts = [];
const l10n = new Localization(["messenger/filterEditor.ftl"]);

/**
 * Adds an enabled filter that moves or copies all messages to `folder` at the
 * end of `list`.
 *
 * @param {nsIMsgFilterList} list - The list to add the filter to.
 * @param {string} name - The filter name.
 * @param {nsMsgRuleActionType} type - The MoveToFolder or CopyToFolder action.
 * @param {nsIMsgFolder} folder - The destination folder.
 * @returns {nsIMsgFilter} The added filter.
 */
function addFilter(list, name, type, folder) {
  const filter = list.createFilter(name);
  const term = filter.createTerm();
  term.matchAll = true;
  filter.appendTerm(term);
  const action = filter.createAction();
  action.type = type;
  action.targetFolderUri = folder.URI;
  filter.appendAction(action);
  filter.enabled = true;
  list.insertFilterAt(list.filterCount, filter);
  return filter;
}

add_setup(async function () {
  const feedback = {
    QueryInterface: ChromeUtils.generateQI(["nsIMsgUserFeedbackListener"]),
    onAlert(message) {
      alerts.push(message);
      info(message);
      return true;
    },
  };
  MailServices.mailSession.addUserFeedbackListener(feedback);
  registerCleanupFunction(() =>
    MailServices.mailSession.removeUserFeedbackListener(feedback)
  );
  setupIMAPPump();
  registerCleanupFunction(() => teardownIMAPPump());
  IMAPPump.inbox.hierarchyDelimiter = "/";
  IMAPPump.inbox.verifiedAsOnlineFolder = true;
  for (const name of [
    "Trash",
    "INBOX/destination",
    "INBOX/destination/child",
    "INBOX/other",
    "INBOX/save-failure-active",
    "INBOX/save-failure-active/child",
    "INBOX/save-failure-editable",
    "INBOX/save-failure-editable/child",
    "INBOX/save-failure-editable/child/grandchild",
    "INBOX/save-failure-editable/sibling",
  ]) {
    IMAPPump.daemon.createMailbox(name, { subscribed: true });
  }
  IMAPPump.server.performTest("LIST");
  const listener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(false, listener);
  await listener.promise;
});

add_task(async function test_deleteFilterDestination() {
  const root = IMAPPump.incomingServer.rootFolder;
  const destination = IMAPPump.inbox.getChildNamed("destination");
  const child = destination.getChildNamed("child");
  const other = IMAPPump.inbox.getChildNamed("other");
  const trash = root.getChildNamed("Trash");
  trash.setFlag(Ci.nsMsgFolderFlags.Trash);
  const list = IMAPPump.incomingServer.getFilterList();
  const filters = [];
  for (const [name, type, folder] of [
    ["move", Ci.nsMsgFilterAction.MoveToFolder, destination],
    ["unrelated", Ci.nsMsgFilterAction.CopyToFolder, other],
    ["multiple actions", Ci.nsMsgFilterAction.CopyToFolder, child],
  ]) {
    filters.push(addFilter(list, name, type, folder));
  }
  const [move, unrelated, multiple] = filters;
  const action = multiple.createAction();
  action.type = Ci.nsMsgFilterAction.MoveToFolder;
  action.targetFolderUri = destination.URI;
  multiple.appendAction(action);
  const moved = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyFolder(destination, other, true, moved, false);
  await moved.promise;
  const movedFolder = other.getChildNamed("destination");
  Assert.ok(move.enabled, "an ordinary move should leave the filter enabled");
  Assert.equal(
    move.getActionAt(0).targetFolderUri,
    movedFolder.URI,
    "an ordinary move should update the destination"
  );

  IMAPPump.daemon.commandToFail = "RENAME";
  const failed = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyFolder(movedFolder, trash, true, failed, false);
  await Assert.rejects(
    failed.promise,
    error => error.message == 0x80550021,
    "a rejected rename should report the failed folder move"
  );
  Assert.ok(
    move.enabled,
    "a failed move to Trash should leave the filter enabled"
  );
  Assert.equal(
    move.getActionAt(0).targetFolderUri,
    movedFolder.URI,
    "a failed move to Trash should preserve the destination"
  );
  IMAPPump.daemon.commandToFail = "";

  const disabledMessages = await l10n.formatValues(
    [movedFolder, movedFolder.getChildNamed("child")].map(folder => ({
      id: "filter-folder-moved-to-trash",
      args: {
        folder: folder.prettyPath,
        server: IMAPPump.incomingServer.prettyName,
      },
    }))
  );
  alerts.length = 0;
  const deleted = PromiseTestUtils.promiseFolderNotification(
    movedFolder,
    "folderRenamed"
  );
  movedFolder.deleteSelf(false);
  await deleted;
  const deletedFolder = trash.getChildNamed("destination");
  Assert.deepEqual(
    alerts,
    disabledMessages,
    "deleting the destination should report disabled filters for the folder and its child"
  );
  Assert.ok(
    !move.enabled,
    "deleting the destination should disable its move filter"
  );
  Assert.ok(
    unrelated.enabled,
    "deletion should leave unrelated filters enabled"
  );
  Assert.equal(
    move.getActionAt(0).targetFolderUri,
    deletedFolder.URI,
    "the disabled move filter should track the deleted folder"
  );
  const reloaded = MailServices.filters.OpenFilterList(list.defaultFile, root);
  Assert.ok(
    !reloaded.getFilterAt(0).enabled,
    "the disabled move filter should remain disabled after reloading"
  );
  for (const current of [
    multiple,
    reloaded.getFilterNamed("multiple actions"),
  ]) {
    Assert.ok(
      !current.enabled,
      "the filter with multiple actions should remain disabled after reloading"
    );
    Assert.equal(
      current.getActionAt(0).targetFolderUri,
      deletedFolder.getChildNamed("child").URI,
      "the copy action should update even after the move action disables the filter"
    );
    Assert.equal(
      current.getActionAt(1).targetFolderUri,
      deletedFolder.URI,
      "the move action should track the deleted parent folder"
    );
  }

  const restored = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyFolder(
    deletedFolder,
    IMAPPump.inbox,
    true,
    restored,
    false
  );
  await restored.promise;
  Assert.ok(
    !move.enabled,
    "restoring the folder should leave its filter disabled"
  );
  Assert.equal(
    move.getActionAt(0).targetFolderUri,
    IMAPPump.inbox.getChildNamed("destination").URI,
    "restoring the folder should update its disabled filter's destination"
  );
  const restoredFolder = IMAPPump.inbox.getChildNamed("destination");
  Assert.ok(
    !multiple.enabled,
    "restoring the folder should leave the filter with multiple actions disabled"
  );
  Assert.equal(
    multiple.getActionAt(0).targetFolderUri,
    restoredFolder.getChildNamed("child").URI,
    "restoring the folder should update the copy action's destination"
  );
  Assert.equal(
    multiple.getActionAt(1).targetFolderUri,
    restoredFolder.URI,
    "restoring the folder should update the move action's destination"
  );
});

add_task(async function test_activeFilterSaveFailure() {
  const server = IMAPPump.incomingServer;
  const root = server.rootFolder;
  const source = IMAPPump.inbox.getChildNamed("save-failure-active");
  const sourceURI = source.URI;
  const child = source.getChildNamed("child");
  const list = server.getFilterList();
  const filters = [source, child].map(folder => ({
    filter: addFilter(
      list,
      folder.URI,
      Ci.nsMsgFilterAction.MoveToFolder,
      folder
    ),
    uri: folder.URI,
  }));
  list.saveToDefaultFile();
  const defaultFile = list.defaultFile;
  registerCleanupFunction(() => {
    list.defaultFile = defaultFile;
  });
  const blocker = do_get_profile();
  blocker.append("blocked-active-filter-directory");
  blocker.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
  const blockedFile = blocker.clone();
  blockedFile.append("filters.dat");
  list.defaultFile = blockedFile;
  let saveError;
  Assert.throws(
    () => list.saveToDefaultFile(),
    error => {
      saveError = error.result;
      return true;
    },
    "the blocked active filter file should fail to save"
  );
  alerts.length = 0;

  const listener = new PromiseTestUtils.PromiseCopyListener();
  const trash = root.getChildNamed("Trash");
  MailServices.copy.copyFolder(source, trash, true, listener, false);
  await listener.promise;
  const moved = trash.getChildNamed(source.name);
  Assert.ok(
    moved,
    "a filter save failure should allow the IMAP move to finish"
  );
  Assert.ok(
    !IMAPPump.inbox.containsChildNamed(source.name),
    "the client should remove the original folder after a successful server rename"
  );
  Assert.ok(
    moved.getChildNamed("child"),
    "a filter save failure should allow descendant folders to be reconstructed"
  );
  for (const { filter, uri } of filters) {
    Assert.ok(
      !filter.enabled,
      "a filter save failure should leave all matching filters disabled in memory"
    );
    Assert.equal(
      filter.getActionAt(0).targetFolderUri,
      moved.URI + uri.slice(sourceURI.length),
      "a filter save failure should allow all destination URIs to update in memory"
    );
  }
  const errorMessage = await l10n.formatValue("filter-folder-update-failed", {
    folder: moved.prettyPath,
    server: server.prettyName,
    errorName: ChromeUtils.getXPCOMErrorName(saveError),
  });
  Assert.deepEqual(
    alerts,
    [errorMessage],
    "multiple filter save failures should produce one failure notification for the moved tree"
  );
  list.defaultFile = defaultFile;
  for (const { filter } of filters) {
    list.removeFilter(filter);
  }
  list.saveToDefaultFile();
});

add_task(async function test_editableFilterSaveFailure() {
  const server = IMAPPump.incomingServer;
  const root = server.rootFolder;
  const source = IMAPPump.inbox.getChildNamed("save-failure-editable");
  const sourceURI = source.URI;
  const child = source.getChildNamed("child");
  const grandchild = child.getChildNamed("grandchild");
  const sibling = source.getChildNamed("sibling");
  const list = server.getFilterList();
  const filters = [source, child, grandchild, sibling].map(folder => ({
    filter: addFilter(
      list,
      folder.URI,
      Ci.nsMsgFilterAction.MoveToFolder,
      folder
    ),
    uri: folder.URI,
  }));
  list.saveToDefaultFile();
  const editable = MailServices.filters.getTempFilterList(root);
  const edited = addFilter(
    editable,
    child.URI,
    Ci.nsMsgFilterAction.CopyToFolder,
    child
  );
  const blocker = do_get_profile();
  blocker.append("blocked-editable-filter-directory");
  blocker.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
  const blockedFile = blocker.clone();
  blockedFile.append("filters.dat");
  editable.defaultFile = blockedFile;
  server.setEditableFilterList(editable);
  registerCleanupFunction(() => server.setEditableFilterList(null));
  let saveError;
  Assert.throws(
    () => editable.saveToDefaultFile(),
    error => {
      saveError = error.result;
      return true;
    },
    "the blocked editable filter file should fail to save"
  );
  alerts.length = 0;

  const listener = new PromiseTestUtils.PromiseCopyListener();
  const trash = root.getChildNamed("Trash");
  MailServices.copy.copyFolder(source, trash, true, listener, false);
  await listener.promise;
  const moved = trash.getChildNamed(source.name);
  Assert.ok(
    moved,
    "an editable filter save failure should allow the move to finish"
  );
  const reloaded = MailServices.filters.OpenFilterList(list.defaultFile, root);
  for (const { filter, uri } of filters) {
    for (const current of [
      filter,
      reloaded.getFilterNamed(filter.filterName),
    ]) {
      Assert.ok(
        !current.enabled,
        "an editable filter save failure should allow all active filters to be disabled and saved"
      );
      Assert.equal(
        current.getActionAt(0).targetFolderUri,
        moved.URI + uri.slice(sourceURI.length),
        "an editable filter save failure should allow all active destinations to update and persist"
      );
    }
  }
  Assert.ok(
    !edited.enabled,
    "an editable filter save failure should leave the matching editable filter disabled"
  );
  Assert.equal(
    edited.getActionAt(0).targetFolderUri,
    moved.getChildNamed("child").URI,
    "an editable filter save failure should allow the descendant destination to update"
  );
  const errorMessage = await l10n.formatValue("filter-folder-update-failed", {
    folder: moved.prettyPath,
    server: server.prettyName,
    errorName: ChromeUtils.getXPCOMErrorName(saveError),
  });
  Assert.equal(
    alerts.filter(message => message == errorMessage).length,
    1,
    "descendant filter save failures should produce one failure notification for the moved tree"
  );
  server.setEditableFilterList(null);
  for (const { filter } of filters) {
    list.removeFilter(filter);
  }
  list.saveToDefaultFile();
});

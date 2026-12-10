/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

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
  filter.filterType = Ci.nsMsgFilterType.InboxRule;
  list.insertFilterAt(list.filterCount, filter);
  return filter;
}

add_setup(function () {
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
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("mail.serverDefaultStoreContractID");
    localAccountUtils.clearAll();
  });
});

for (const store of localAccountUtils.pluggableStores) {
  add_task(async function test_deleteFilterDestination() {
    info(`Testing ${store}`);
    localAccountUtils.loadLocalMailAccount(store);
    const root = localAccountUtils.rootFolder;
    const server = localAccountUtils.incomingServer;
    const trash = root.getChildNamed("Trash");
    const destination = root.createLocalSubfolder("destination");
    const child = destination
      .QueryInterface(Ci.nsIMsgLocalMailFolder)
      .createLocalSubfolder("child");
    const other = root.createLocalSubfolder("other");
    const list = server.getFilterList();
    const move = addFilter(
      list,
      "move",
      Ci.nsMsgFilterAction.MoveToFolder,
      destination
    );
    const copy = addFilter(
      list,
      "copy",
      Ci.nsMsgFilterAction.CopyToFolder,
      child
    );
    const unrelated = addFilter(
      list,
      "unrelated",
      Ci.nsMsgFilterAction.CopyToFolder,
      other
    );
    const disabled = addFilter(
      list,
      "disabled",
      Ci.nsMsgFilterAction.MoveToFolder,
      destination
    );
    disabled.enabled = false;

    const { server: otherServer, account: otherAccount } =
      localAccountUtils.create_incoming_server_and_account(
        "pop3",
        110,
        "filter",
        "password",
        "filter.invalid"
      );
    const otherList = otherServer.getFilterList();
    registerCleanupFunction(() => {
      server.setEditableFilterList(null);
      if ([...MailServices.accounts.accounts].includes(otherAccount)) {
        MailServices.accounts.removeAccount(otherAccount);
      }
    });
    const crossAccount = addFilter(
      otherList,
      "cross-account",
      Ci.nsMsgFilterAction.MoveToFolder,
      child
    );
    const editable = MailServices.filters.getTempFilterList(root);
    const editableFile = do_get_profile();
    editableFile.append(`editable-${server.key}.dat`);
    editable.defaultFile = editableFile;
    const edited = addFilter(
      editable,
      "editable",
      Ci.nsMsgFilterAction.CopyToFolder,
      destination
    );
    server.setEditableFilterList(editable);

    list.saveToDefaultFile();
    Assert.ok(
      destination.matchOrChangeFilterDestination(null, false),
      "the probe should find associated filters"
    );
    const probedList = MailServices.filters.OpenFilterList(
      list.defaultFile,
      root
    );
    for (const current of [move, probedList.getFilterNamed("move")]) {
      Assert.ok(current.enabled, "probing should leave the filter enabled");
      Assert.equal(
        current.getActionAt(0).targetFolderUri,
        destination.URI,
        "probing should preserve the filter's destination"
      );
    }

    const updatedMessage = Services.strings
      .createBundle("chrome://messenger/locale/messenger.properties")
      .GetStringFromName("alertFilterChanged");
    alerts.length = 0;
    const listener = new PromiseTestUtils.PromiseCopyListener();
    MailServices.copy.copyFolder(destination, other, true, listener, false);
    await listener.promise;
    const moved = other.getChildNamed("destination");
    Assert.deepEqual(
      alerts,
      [updatedMessage, updatedMessage],
      "an ordinary move should report updated filters for the folder and its child"
    );
    Assert.ok(move.enabled, "an ordinary move should leave the filter enabled");
    Assert.equal(
      move.getActionAt(0).targetFolderUri,
      moved.URI,
      "an ordinary move should update the destination"
    );
    Assert.ok(
      !disabled.enabled,
      "an ordinary move should preserve disabled filters"
    );

    const disabledMessages = await l10n.formatValues(
      [moved, moved.getChildNamed("child")].map(folder => ({
        id: "filter-folder-moved-to-trash",
        args: { folder: folder.prettyPath, server: server.prettyName },
      }))
    );
    alerts.length = 0;
    moved.deleteSelf(false);
    const deleted = trash.getChildNamed("destination");
    Assert.deepEqual(
      alerts,
      disabledMessages,
      "deleting the destination should report disabled filters for the folder and its child"
    );
    const deletedChild = deleted.getChildNamed("child");
    Assert.ok(
      !move.enabled,
      "deleting the destination should disable its move filter"
    );
    Assert.ok(
      !copy.enabled,
      "deleting a parent should disable its child's copy filter"
    );
    Assert.ok(
      !crossAccount.enabled,
      "deletion should disable filters in another account"
    );
    Assert.ok(
      !edited.enabled,
      "deletion should disable filters in the editable list"
    );
    Assert.ok(!disabled.enabled, "deletion should preserve disabled filters");
    Assert.ok(
      unrelated.enabled,
      "deletion should leave unrelated filters enabled"
    );
    Assert.equal(
      move.getActionAt(0).targetFolderUri,
      deleted.URI,
      "the disabled filter should track the deleted folder"
    );
    Assert.equal(
      copy.getActionAt(0).targetFolderUri,
      deletedChild.URI,
      "the disabled copy filter should track the deleted child"
    );

    for (const [filterList, folder] of [
      [list, root],
      [otherList, otherServer.rootFolder],
      [editable, root],
    ]) {
      const reloaded = MailServices.filters.OpenFilterList(
        filterList.defaultFile,
        folder
      );
      Assert.ok(
        !reloaded.getFilterAt(0).enabled,
        "the disabled state should persist when the filter list is reloaded"
      );
    }

    const restored = new PromiseTestUtils.PromiseCopyListener();
    MailServices.copy.copyFolder(deleted, root, true, restored, false);
    await restored.promise;
    Assert.ok(
      !move.enabled,
      "restoring the folder should leave its filter disabled"
    );
    Assert.equal(
      move.getActionAt(0).targetFolderUri,
      root.getChildNamed("destination").URI,
      "restoring the folder should update its disabled filter's destination"
    );
    server.setEditableFilterList(null);
    MailServices.accounts.removeAccount(otherAccount);
  });
}

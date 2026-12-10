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
  add_task(async function test_failedMovePreservesFilters() {
    info(`Testing failed moves with ${store}`);
    localAccountUtils.loadLocalMailAccount(store);
    const root = localAccountUtils.rootFolder;
    const server = localAccountUtils.incomingServer;
    const trash = root.getChildNamed("Trash");
    const list = server.getFilterList();
    const editable = MailServices.filters.getTempFilterList(root);
    const editableFile = do_get_profile();
    editableFile.append(`failed-move-editable-${server.key}.dat`);
    editable.defaultFile = editableFile;
    server.setEditableFilterList(editable);
    registerCleanupFunction(() => server.setEditableFilterList(null));

    const source = root.createLocalSubfolder("failed-move");
    const sourceURI = source.URI;
    const copied = source
      .QueryInterface(Ci.nsIMsgLocalMailFolder)
      .createLocalSubfolder("copied");
    const copiedChild = copied
      .QueryInterface(Ci.nsIMsgLocalMailFolder)
      .createLocalSubfolder("child");
    const blocked = source.createLocalSubfolder("blocked");
    blocked
      .QueryInterface(Ci.nsIMsgLocalMailFolder)
      .createLocalSubfolder("child");
    const filters = [];
    for (const folder of [source, copied, copiedChild]) {
      const filter = addFilter(
        list,
        folder.URI,
        Ci.nsMsgFilterAction.MoveToFolder,
        folder
      );
      filters.push({ filter, uri: folder.URI, enabled: true });
    }
    const disabled = addFilter(
      list,
      `${copied.URI}-disabled`,
      Ci.nsMsgFilterAction.CopyToFolder,
      copied
    );
    disabled.enabled = false;
    filters.push({ filter: disabled, uri: copied.URI, enabled: false });
    const edited = addFilter(
      editable,
      "editable",
      Ci.nsMsgFilterAction.CopyToFolder,
      copiedChild
    );
    list.saveToDefaultFile();
    editable.saveToDefaultFile();

    // Let the first child's tree copy, then block the second child's tree.
    const blocker = trash.filePath;
    blocker.leafName += ".sbd";
    blocker.append(`${source.name}.sbd`);
    blocker.create(Ci.nsIFile.DIRECTORY_TYPE, 0o700);
    blocker.append("blocked.sbd");
    blocker.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);

    Assert.throws(
      () => MailServices.copy.copyFolder(source, trash, true, null, false),
      /NS_ERROR_FAILURE/,
      "a blocked child directory should fail the move"
    );
    Assert.ok(
      root.containsChildNamed(source.name),
      "a failed move should preserve the original folder"
    );
    Assert.ok(
      !trash.containsChildNamed(source.name),
      "a failed move should remove the copied folder"
    );
    const reloaded = MailServices.filters.OpenFilterList(
      list.defaultFile,
      root
    );
    for (const { filter, uri, enabled } of filters) {
      const saved = reloaded.getFilterNamed(filter.filterName);
      for (const current of [filter, saved]) {
        Assert.equal(
          current.enabled,
          enabled,
          "a failed move should preserve the filter's enabled state"
        );
        Assert.equal(
          current.getActionAt(0).targetFolderUri,
          uri,
          "a failed move should preserve the filter's destination"
        );
      }
    }
    const savedEditable = MailServices.filters.OpenFilterList(
      editableFile,
      root
    );
    for (const current of [edited, savedEditable.getFilterNamed("editable")]) {
      Assert.ok(
        current.enabled,
        "a failed move should preserve enabled editable filters"
      );
      Assert.equal(
        current.getActionAt(0).targetFolderUri,
        copiedChild.URI,
        "a failed move should preserve editable filter destinations"
      );
    }

    const listener = new PromiseTestUtils.PromiseCopyListener();
    MailServices.copy.copyFolder(source, trash, true, listener, false);
    await listener.promise;
    const moved = trash.getChildNamed(source.name);
    for (const { filter, uri } of filters) {
      Assert.equal(
        filter.getActionAt(0).targetFolderUri,
        moved.URI + uri.slice(sourceURI.length),
        "a successful move should update every filter destination"
      );
    }
    for (const { filter } of filters) {
      list.removeFilter(filter);
    }
    editable.removeFilter(edited);
    server.setEditableFilterList(null);
  });

  add_task(async function test_activeFilterSaveFailure() {
    info(`Testing active filter save failures with ${store}`);
    localAccountUtils.loadLocalMailAccount(store);
    const root = localAccountUtils.rootFolder;
    const server = localAccountUtils.incomingServer;
    const trash = root.getChildNamed("Trash");
    const source = root.createLocalSubfolder("active-save-failure");
    const list = server.getFilterList();
    Assert.equal(
      server.getEditableFilterList(),
      list,
      "the active and editable filter lists should share the same object"
    );
    const filter = addFilter(
      list,
      "active-save-failure",
      Ci.nsMsgFilterAction.MoveToFolder,
      source
    );
    list.saveToDefaultFile();
    const defaultFile = list.defaultFile;
    registerCleanupFunction(() => {
      list.defaultFile = defaultFile;
    });
    const blocker = do_get_profile();
    blocker.append(`blocked-active-filter-directory-${server.key}`);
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
    MailServices.copy.copyFolder(source, trash, true, listener, false);
    await listener.promise;
    const moved = trash.getChildNamed(source.name);
    Assert.ok(
      moved,
      "an active filter save failure should allow the move to finish"
    );
    Assert.ok(
      !root.containsChildNamed(source.name),
      "a completed move should remove the source folder"
    );
    Assert.ok(
      !filter.enabled,
      "an active filter save failure should leave the filter disabled in memory"
    );
    Assert.equal(
      filter.getActionAt(0).targetFolderUri,
      moved.URI,
      "an active filter save failure should leave the destination updated in memory"
    );
    const errorMessage = await l10n.formatValue("filter-folder-update-failed", {
      folder: moved.prettyPath,
      server: server.prettyName,
      errorName: ChromeUtils.getXPCOMErrorName(saveError),
    });
    Assert.equal(
      alerts.filter(message => message == errorMessage).length,
      1,
      "a completed move should report the active filter save failure once"
    );
    list.defaultFile = defaultFile;
    list.removeFilter(filter);
  });

  add_task(async function test_filterSaveFailureUpdatesRemainingFolders() {
    info(`Testing filter save failures with ${store}`);
    localAccountUtils.loadLocalMailAccount(store);
    const root = localAccountUtils.rootFolder;
    const server = localAccountUtils.incomingServer;
    const trash = root.getChildNamed("Trash");
    const list = server.getFilterList();
    const editable = MailServices.filters.getTempFilterList(root);
    const blocker = do_get_profile();
    blocker.append(`blocked-filter-directory-${server.key}`);
    blocker.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
    // A file in place of the parent directory makes saving fail on every OS.
    const editableFile = blocker.clone();
    editableFile.append("filters.dat");
    editable.defaultFile = editableFile;
    const { server: otherServer, account: otherAccount } =
      localAccountUtils.create_incoming_server_and_account(
        "pop3",
        110,
        "filter",
        "password",
        "filter.invalid"
      );
    const otherList = otherServer.getFilterList();
    // Fail the first server's editable list before updating the next server.
    const failingServer = MailServices.accounts.allServers[0];
    failingServer.setEditableFilterList(editable);
    registerCleanupFunction(() => {
      failingServer.setEditableFilterList(null);
      if ([...MailServices.accounts.accounts].includes(otherAccount)) {
        MailServices.accounts.removeAccount(otherAccount);
      }
    });

    for (const failureAtParent of [true, false]) {
      const source = root.createLocalSubfolder(
        `save-failure-${failureAtParent}`
      );
      const sourceURI = source.URI;
      const child = source
        .QueryInterface(Ci.nsIMsgLocalMailFolder)
        .createLocalSubfolder("child");
      const grandchild = child
        .QueryInterface(Ci.nsIMsgLocalMailFolder)
        .createLocalSubfolder("grandchild");
      const sibling = source.createLocalSubfolder("sibling");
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
      const edited = addFilter(
        editable,
        "editable",
        Ci.nsMsgFilterAction.CopyToFolder,
        failureAtParent ? source : child
      );
      const crossAccount = addFilter(
        otherList,
        "cross-account",
        Ci.nsMsgFilterAction.CopyToFolder,
        grandchild
      );
      let saveError;
      Assert.throws(
        () => editable.saveToDefaultFile(),
        error => {
          saveError = error.result;
          return true;
        },
        "the blocked filter file should fail to save"
      );
      alerts.length = 0;

      const listener = new PromiseTestUtils.PromiseCopyListener();
      MailServices.copy.copyFolder(source, trash, true, listener, false);
      await listener.promise;
      const moved = trash.getChildNamed(source.name);
      Assert.ok(moved, "a filter save failure should allow the move to finish");
      Assert.ok(
        !root.containsChildNamed(source.name),
        "a completed move should remove the source folder"
      );
      const reloaded = MailServices.filters.OpenFilterList(
        list.defaultFile,
        root
      );
      for (const { filter, uri } of filters) {
        for (const current of [
          filter,
          reloaded.getFilterNamed(filter.filterName),
        ]) {
          Assert.ok(
            !current.enabled,
            "a filter save failure should not prevent disabling other filters"
          );
          Assert.equal(
            current.getActionAt(0).targetFolderUri,
            moved.URI + uri.slice(sourceURI.length),
            "a filter save failure should not prevent updating other destinations"
          );
        }
        list.removeFilter(filter);
      }
      const reloadedOther = MailServices.filters.OpenFilterList(
        otherList.defaultFile,
        otherServer.rootFolder
      );
      for (const current of [crossAccount, reloadedOther.getFilterAt(0)]) {
        Assert.ok(
          !current.enabled,
          "a filter save failure should not prevent disabling filters in another account"
        );
        Assert.equal(
          current.getActionAt(0).targetFolderUri,
          moved.getChildNamed("child").getChildNamed("grandchild").URI,
          "a filter save failure should not prevent updating destinations in another account"
        );
      }
      const errorMessage = await l10n.formatValue(
        "filter-folder-update-failed",
        {
          folder: moved.prettyPath,
          server: server.prettyName,
          errorName: ChromeUtils.getXPCOMErrorName(saveError),
        }
      );
      Assert.equal(
        alerts.filter(message => message == errorMessage).length,
        1,
        "a completed move should report the filter update failure once"
      );
      editable.removeFilter(edited);
      otherList.removeFilter(crossAccount);
    }
    failingServer.setEditableFilterList(null);
    MailServices.accounts.removeAccount(otherAccount);
  });

  add_task(async function test_unrelatedFilterListFailure() {
    info(`Testing an unrelated filter list failure with ${store}`);
    localAccountUtils.loadLocalMailAccount(store);
    const root = localAccountUtils.rootFolder;
    const server = localAccountUtils.incomingServer;
    const trash = root.getChildNamed("Trash");
    const source = root.createLocalSubfolder("unrelated-failure");
    const list = server.getFilterList();
    const filter = addFilter(
      list,
      "unrelated-failure",
      Ci.nsMsgFilterAction.MoveToFolder,
      source
    );

    // A filter list type without an implementation makes loading fail.
    const brokenServer = MailServices.accounts.createIncomingServer(
      "broken",
      "broken.invalid",
      "none"
    );
    const brokenAccount = MailServices.accounts.createAccount();
    brokenAccount.incomingServer = brokenServer;
    registerCleanupFunction(() => {
      if ([...MailServices.accounts.accounts].includes(brokenAccount)) {
        MailServices.accounts.removeAccount(brokenAccount);
      }
    });
    brokenServer.setStringValue("filter.type", "invalid");
    Assert.throws(
      () => brokenServer.getFilterList(),
      /NS_ERROR/,
      "the unrelated filter list should fail to load"
    );

    Assert.ok(
      source.matchOrChangeFilterDestination(null, false),
      "an unrelated filter list failure should not prevent finding filters"
    );
    const disabledMessage = await l10n.formatValue(
      "filter-folder-moved-to-trash",
      { folder: source.prettyPath, server: server.prettyName }
    );
    alerts.length = 0;
    const listener = new PromiseTestUtils.PromiseCopyListener();
    MailServices.copy.copyFolder(source, trash, true, listener, false);
    await listener.promise;
    const moved = trash.getChildNamed(source.name);
    Assert.deepEqual(
      alerts,
      [disabledMessage],
      "an unrelated filter list failure should not report a filter update failure"
    );
    Assert.ok(
      !filter.enabled,
      "an unrelated filter list failure should not prevent disabling the filter"
    );
    Assert.equal(
      filter.getActionAt(0).targetFolderUri,
      moved.URI,
      "an unrelated filter list failure should not prevent updating the destination"
    );
    list.removeFilter(filter);
    MailServices.accounts.removeAccount(brokenAccount);
  });
}

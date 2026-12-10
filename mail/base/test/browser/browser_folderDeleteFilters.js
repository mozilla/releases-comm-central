/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const tabmail = document.getElementById("tabmail");
const about3Pane = tabmail.currentAbout3Pane;

let parentFolder;
let siblingFolder;

add_setup(async function () {
  const account = MailServices.accounts.createLocalMailAccount();
  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(account, false);
  });
  const rootFolder = account.incomingServer.rootFolder.QueryInterface(
    Ci.nsIMsgLocalMailFolder
  );
  parentFolder = rootFolder
    .createLocalSubfolder("filterParent")
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  const childFolder = parentFolder.createLocalSubfolder("filterChild");
  siblingFolder = rootFolder.createLocalSubfolder("filterSibling");

  const filterList = account.incomingServer.getFilterList();
  const filter = filterList.createFilter("child filter");
  const term = filter.createTerm();
  term.matchAll = true;
  filter.appendTerm(term);
  const action = filter.createAction();
  action.type = Ci.nsMsgFilterAction.MoveToFolder;
  action.targetFolderUri = childFolder.URI;
  filter.appendAction(action);
  filter.enabled = true;
  filterList.insertFilterAt(0, filter);

  // Skip the general confirmation so that only the filter warning opens.
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.confirm.moveFoldersToTrash", false]],
  });
});

add_task(async function test_confirmDeletionWithSubfolderFilter() {
  const { FolderCommands } = about3Pane;

  let dialogPromise = BrowserTestUtils.promiseAlertDialog("cancel");
  let confirmation = FolderCommands.confirmFolderDeletion(parentFolder, true);
  await dialogPromise;
  let isConfirmed = await confirmation;
  Assert.ok(
    !isConfirmed,
    "cancelling the filter warning for a subfolder should cancel the deletion"
  );

  dialogPromise = BrowserTestUtils.promiseAlertDialog("accept");
  confirmation = FolderCommands.confirmFolderDeletion(parentFolder, true);
  await dialogPromise;
  isConfirmed = await confirmation;
  Assert.ok(
    isConfirmed,
    "accepting the filter warning for a subfolder should allow the deletion"
  );
});

add_task(async function test_confirmDeletionNoFilter() {
  const { FolderCommands } = about3Pane;

  // No dialog should open. An unexpected modal prompt makes the test time out.
  const isConfirmed = await FolderCommands.confirmFolderDeletion(
    siblingFolder,
    true
  );
  Assert.ok(
    isConfirmed,
    "deleting a folder without filter targets should not need a filter warning"
  );
});

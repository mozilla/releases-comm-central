/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { mailTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MailTestUtils.sys.mjs"
);
const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

const tabmail = document.getElementById("tabmail");
let rootFolder, testFolder, otherFolder;

add_setup(async function () {
  const generator = new MessageGenerator();

  const account = MailServices.accounts.createLocalMailAccount();
  account.addIdentity(MailServices.accounts.createIdentity());
  rootFolder = account.incomingServer.rootFolder;
  rootFolder.QueryInterface(Ci.nsIMsgLocalMailFolder);
  testFolder = rootFolder.createLocalSubfolder("searchMessagesFolder");
  testFolder.QueryInterface(Ci.nsIMsgLocalMailFolder);
  const messageStrings = generator
    .makeMessages({ count: 20 })
    .map(message => message.toMessageString());
  testFolder.addMessageBatch(messageStrings);
  otherFolder = rootFolder.createLocalSubfolder("searchMessagesOtherFolder");

  tabmail.currentAbout3Pane.paneLayout.messagePaneVisible = true;
  Services.xulStore.removeDocument(
    "chrome://messenger/content/searchDialog.xhtml"
  );

  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(account, false);
  });
});

add_task(async function () {
  const windowOpenedPromise = BrowserTestUtils.domWindowOpenedAndLoaded(
    null,
    w =>
      w.document.documentURI == "chrome://messenger/content/searchDialog.xhtml"
  );
  window.searchAllMessages();
  const win = await windowOpenedPromise;
  const doc = win.document;

  await SimpleTest.promiseFocus(win);

  const searchButton = doc.getElementById("search-button");
  const clearButton = doc.querySelector(
    "#searchTerms > vbox > hbox:nth-child(2) > button"
  );
  const searchTermList = doc.getElementById("searchTermList");
  const threadTree = doc.getElementById("threadTree");
  const picker = threadTree.querySelector(
    "th.last-column .button-column-picker"
  );
  const popup = threadTree.querySelector("menupopup.menupopup-column-picker");
  const openButton = doc.getElementById("openButton");
  const deleteButton = doc.getElementById("deleteButton");
  const fileMessageButton = doc.getElementById("fileMessageButton");
  const fileMessagePopup = fileMessageButton.querySelector("menupopup");
  const openInFolderButton = doc.getElementById("openInFolderButton");
  const saveAsVFButton = doc.getElementById("saveAsVFButton");
  const statusText = doc.getElementById("statusText");

  function treeClick(row, column, event = {}) {
    const cell = threadTree
      .getRowAtIndex(row)
      .querySelector(`td.${column.toLowerCase()}-column`);
    EventUtils.synthesizeMouseAtCenter(cell, event, win);
  }

  function rowHasProperty(row, property) {
    return threadTree
      .getRowAtIndex(row)
      .dataset.properties.split(" ")
      .includes(property);
  }

  // Test search criteria. The search results are deterministic unless
  // MessageGenerator is changed.

  await TestUtils.waitForCondition(
    () => searchTermList.itemCount == 1,
    "waiting for a search term to exist"
  );
  const searchTerm0 = searchTermList.getItemAtIndex(0);
  const input0 = searchTerm0.querySelector("search-value input");
  const button0 = searchTerm0.querySelector("button.small-button:first-child");

  // Row 0 will look for subjects including "hovercraft".
  Assert.equal(input0.value, "");
  input0.focus();
  EventUtils.sendString("hovercraft", win);

  // Add another row.
  EventUtils.synthesizeMouseAtCenter(button0, {}, win);
  await TestUtils.waitForCondition(
    () => searchTermList.itemCount == 2,
    "waiting for a second search term to exist"
  );

  const searchTerm1 = searchTermList.getItemAtIndex(1);
  const menulist = searchTerm1.querySelector("search-attribute menulist");
  const menuitem = menulist.querySelector(`menuitem[value="1"]`);
  const input1 = searchTerm1.querySelector("search-value input");

  // Change row 1's search attribute.
  EventUtils.synthesizeMouseAtCenter(menulist, {}, win);
  await BrowserTestUtils.waitForPopupEvent(menulist, "shown");
  menulist.menupopup.activateItem(menuitem);
  await BrowserTestUtils.waitForPopupEvent(menulist, "hidden");

  // Row 1 will look for the sender Emily Ekberg.
  Assert.equal(input1.value, "");
  EventUtils.synthesizeMouseAtCenter(input1, {}, win);
  EventUtils.sendString("emily@ekberg.invalid", win);

  // Search. Emily didn't send a message about hovercraft, so no results.
  EventUtils.synthesizeMouseAtCenter(searchButton, {}, win);
  // Allows 5 seconds for expected statusText to appear.
  await TestUtils.waitForCondition(
    () => statusText.value == "No matches found",
    "waiting for status text to update"
  );

  // Change the search from AND to OR.
  EventUtils.synthesizeMouseAtCenter(
    doc.querySelector(`#booleanAndGroup > radio[value="or"]`),
    {},
    win
  );
  // Change the subject search to something more common.
  input0.select();
  EventUtils.sendString("in", win);

  // Search. 10 messages should be found.
  EventUtils.synthesizeMouseAtCenter(searchButton, {}, win);
  await TestUtils.waitForCondition(
    () => threadTree.view.rowCount == 10,
    "waiting for tree view to be filled"
  );
  // statusText changes on 500 ms time base.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 500));
  await TestUtils.waitForCondition(
    () => statusText.value == "10 matches found",
    "waiting for status text to update"
  );

  // Test tree sort column and direction.

  let subjectCol = doc.getElementById("subjectCol");
  const flaggedCol = doc.getElementById("flaggedCol");
  const dateCol = doc.getElementById("dateCol");
  Assert.equal(subjectCol.ariaSort, null);
  Assert.equal(flaggedCol.ariaSort, null);
  Assert.equal(dateCol.ariaSort, "descending");
  EventUtils.synthesizeMouseAtCenter(subjectCol, {}, win);
  Assert.equal(subjectCol.ariaSort, "ascending");
  EventUtils.synthesizeMouseAtCenter(flaggedCol, {}, win);
  Assert.equal(flaggedCol.ariaSort, "ascending");
  EventUtils.synthesizeMouseAtCenter(dateCol, {}, win);
  Assert.equal(dateCol.ariaSort, "ascending");
  EventUtils.synthesizeMouseAtCenter(dateCol, {}, win);
  Assert.equal(dateCol.ariaSort, "descending");

  // Test tree column visibility and order.

  await checkTreeColumnsInOrder(threadTree, [
    "flaggedCol",
    "attachmentCol",
    "subjectCol",
    "unreadButtonColHeader",
    "correspondentCol",
    "junkStatusCol",
    "dateCol",
    "locationCol",
  ]);
  EventUtils.synthesizeMouseAtCenter(picker, {}, win);
  await BrowserTestUtils.waitForPopupEvent(popup, "shown");
  popup.activateItem(popup.querySelector(`[value="selectCol"]`));
  popup.activateItem(popup.querySelector(`[value="deleteCol"]`));
  popup.hidePopup();
  await BrowserTestUtils.waitForPopupEvent(popup, "hidden");
  await checkTreeColumnsInOrder(threadTree, [
    "selectCol",
    "flaggedCol",
    "attachmentCol",
    "subjectCol",
    "unreadButtonColHeader",
    "correspondentCol",
    "junkStatusCol",
    "dateCol",
    "locationCol",
    "deleteCol",
  ]);

  const headerRow = threadTree.table.tHead.rows[0];
  const headerButtons = headerRow.querySelectorAll(
    `th[is="tree-view-table-header-cell"]:not([hidden]) > div > button:not(.button-column-picker)`
  );
  function dragColumn(fromIndex, toIndex) {
    const dragService = Cc["@mozilla.org/widget/dragservice;1"].getService(
      Ci.nsIDragService
    );
    dragService.startDragSessionForTests(
      win,
      Ci.nsIDragService.DRAGDROP_ACTION_NONE
    );

    const fromRect = headerButtons[fromIndex].getBoundingClientRect();
    const fromX = fromRect.x + fromRect.width / 2;
    const fromY = fromRect.y + fromRect.height / 2;

    const toRect = headerButtons[toIndex].getBoundingClientRect();
    const toX = toRect.x + toRect.width / 2;
    const toY = toRect.y + toRect.height / 2;

    const [, dataTransfer] = EventUtils.synthesizeDragOver(
      headerButtons[fromIndex],
      headerRow,
      null,
      null,
      win,
      win,
      { clientX: fromX, clientY: fromY, _domDispatchOnly: true }
    );

    EventUtils.sendDragEvent(
      {
        type: "dragover",
        clientX: toX,
        clientY: toY,
        dataTransfer,
        _domDispatchOnly: true,
      },
      headerRow,
      win
    );

    EventUtils.synthesizeDropAfterDragOver(
      false,
      dataTransfer,
      headerRow,
      win,
      {
        clientX: toX,
        clientY: toY,
        _domDispatchOnly: true,
      }
    );

    EventUtils.sendDragEvent(
      {
        type: "dragend",
        clientX: toX,
        clientY: toY,
        dataTransfer,
        _domDispatchOnly: true,
      },
      // Like in a real drag operation, the event is sent to the dragged
      // element, even if it has been removed from the document.
      headerButtons[fromIndex],
      win
    );
    dragService.getCurrentSession().endDragSession(true);
  }
  dragColumn(9, 1);
  await checkTreeColumnsInOrder(threadTree, [
    "selectCol",
    "deleteCol",
    "flaggedCol",
    "attachmentCol",
    "subjectCol",
    "unreadButtonColHeader",
    "correspondentCol",
    "junkStatusCol",
    "dateCol",
    "locationCol",
  ]);

  // Sorting by clicking on a column header should still work after dragging.
  // The header cells have been replaced, look them up again.
  subjectCol = doc.getElementById("subjectCol");
  Assert.equal(
    doc.getElementById("dateCol").ariaSort,
    "descending",
    "dateCol should still be the descending sort column after dragging"
  );
  EventUtils.synthesizeMouseAtCenter(subjectCol, {}, win);
  Assert.equal(
    subjectCol.ariaSort,
    "ascending",
    "clicking subjectCol after dragging should sort ascending"
  );
  EventUtils.synthesizeMouseAtCenter(doc.getElementById("dateCol"), {}, win);
  Assert.equal(
    doc.getElementById("dateCol").ariaSort,
    "ascending",
    "clicking dateCol after dragging should sort ascending"
  );
  EventUtils.synthesizeMouseAtCenter(doc.getElementById("dateCol"), {}, win);
  Assert.equal(
    doc.getElementById("dateCol").ariaSort,
    "descending",
    "clicking dateCol again should sort descending"
  );
  // Sorting resets the tree. Wait once for the rows to be created and once
  // for them to be filled.
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  await new Promise(resolve => win.requestAnimationFrame(resolve));

  // Test the toggle button columns.

  Assert.equal(
    threadTree.view.rowCount,
    10,
    "all of the search results should be displayed"
  );

  Assert.ok(
    !threadTree.view.getMsgHdrAt(1).isRead,
    "message 1 should be not marked as read"
  );
  Assert.ok(
    !threadTree.view.getMsgHdrAt(2).isFlagged,
    "message 2 should not be flagged"
  );
  Assert.equal(
    threadTree.view.getMsgHdrAt(3).getStringProperty("junkscore"),
    "",
    "message 3 should not be marked as spam"
  );

  let classificationPromise = PromiseTestUtils.promiseFolderNotification(
    testFolder,
    "msgsJunkStatusChanged"
  );
  treeClick(1, "unreadButtonColHeader", {});
  treeClick(2, "flaggedCol", {});
  treeClick(3, "junkStatusCol", {});
  Assert.ok(
    threadTree.view.getMsgHdrAt(1).isRead,
    "message 1 should be marked as read"
  );
  Assert.ok(
    threadTree.view.getMsgHdrAt(2).isFlagged,
    "message 2 should be flagged"
  );
  Assert.equal(
    threadTree.view.getMsgHdrAt(3).getStringProperty("junkscore"),
    "100",
    "message 3 should be marked as spam"
  );
  await classificationPromise;
  await BrowserTestUtils.waitForMutationCondition(
    threadTree.table.body,
    { subtree: true, attributeFilter: ["data-properties"] },
    () =>
      !rowHasProperty(1, "unread") &&
      rowHasProperty(2, "flagged") &&
      rowHasProperty(3, "junk"),
    { msg: "waiting for the rows to be updated" }
  );

  classificationPromise = PromiseTestUtils.promiseFolderNotification(
    testFolder,
    "msgsJunkStatusChanged"
  );
  treeClick(1, "unreadButtonColHeader", {});
  treeClick(2, "flaggedCol", {});
  treeClick(3, "junkStatusCol", {});
  Assert.ok(
    !threadTree.view.getMsgHdrAt(1).isRead,
    "message 1 should be not marked as read"
  );
  Assert.ok(
    !threadTree.view.getMsgHdrAt(2).isFlagged,
    "message 2 should not be flagged"
  );
  Assert.equal(
    threadTree.view.getMsgHdrAt(3).getStringProperty("junkscore"),
    "0",
    "message 3 should not be marked as spam"
  );
  await classificationPromise;
  await BrowserTestUtils.waitForMutationCondition(
    threadTree.table.body,
    { subtree: true, attributeFilter: ["data-properties"] },
    () =>
      rowHasProperty(1, "unread") &&
      !rowHasProperty(2, "flagged") &&
      !rowHasProperty(3, "junk"),
    { msg: "waiting for the rows to be updated" }
  );

  Assert.equal(
    threadTree.view.rowCount,
    10,
    "all of the search results should still be displayed"
  );

  // Test message selection with the select column.

  treeClick(0, "subjectCol", {});
  await TestUtils.waitForCondition(
    () => threadTree.view.selection.count == 1,
    "waiting for first message to be selected"
  );
  Assert.ok(!openButton.disabled);
  Assert.ok(!deleteButton.disabled);
  Assert.ok(!fileMessageButton.disabled);
  Assert.ok(!openInFolderButton.disabled);
  treeClick(1, "selectCol", {});
  await TestUtils.waitForCondition(
    () => threadTree.view.selection.count == 2,
    "waiting for second message to be selected"
  );
  Assert.ok(!openButton.disabled);
  Assert.ok(!deleteButton.disabled);
  Assert.ok(!fileMessageButton.disabled);
  Assert.ok(openInFolderButton.disabled);
  treeClick(1, "selectCol", {});
  await TestUtils.waitForCondition(
    () => threadTree.view.selection.count == 1,
    "waiting for second message to be unselected"
  );
  Assert.ok(!openButton.disabled);
  Assert.ok(!deleteButton.disabled);
  Assert.ok(!fileMessageButton.disabled);
  Assert.ok(!openInFolderButton.disabled);
  treeClick(0, "selectCol", {});
  await TestUtils.waitForCondition(
    () => threadTree.view.selection.count == 0,
    "waiting for first message to be selected"
  );
  Assert.ok(openButton.disabled);
  Assert.ok(deleteButton.disabled);
  Assert.ok(fileMessageButton.disabled);
  Assert.ok(openInFolderButton.disabled);

  // Opening messages.

  // Test opening a message with the "Open" button.
  treeClick(0, "subjectCol", {});
  let tabOpenPromise = BrowserTestUtils.waitForEvent(window, "TabOpen");
  EventUtils.synthesizeMouseAtCenter(openButton, {}, win);
  const {
    detail: { tabInfo: tab1 },
  } = await tabOpenPromise;
  await BrowserTestUtils.waitForEvent(tab1.chromeBrowser, "MsgLoaded");
  Assert.equal(tab1.mode.name, "mailMessageTab");

  await SimpleTest.promiseFocus(win);

  // Test opening a message with a double click.
  tabOpenPromise = BrowserTestUtils.waitForEvent(window, "TabOpen");
  treeClick(0, "subjectCol", { clickCount: 2 });
  const {
    detail: { tabInfo: tab2 },
  } = await tabOpenPromise;
  await BrowserTestUtils.waitForEvent(tab2.chromeBrowser, "MsgLoaded");
  Assert.equal(tab2.mode.name, "mailMessageTab");

  await SimpleTest.promiseFocus(win);

  // Test opening a message with the keyboard.
  tabOpenPromise = BrowserTestUtils.waitForEvent(window, "TabOpen");
  threadTree.focus();
  EventUtils.synthesizeKey("KEY_Enter", {}, win);
  const {
    detail: { tabInfo: tab3 },
  } = await tabOpenPromise;
  await BrowserTestUtils.waitForEvent(tab3.chromeBrowser, "MsgLoaded");
  Assert.equal(tab3.mode.name, "mailMessageTab");

  await SimpleTest.promiseFocus(win);

  // Test opening a message with the "Open in Folder" button.
  const tabSelectPromise = BrowserTestUtils.waitForEvent(window, "TabSelect");
  EventUtils.synthesizeMouseAtCenter(openInFolderButton, {}, win);
  const {
    detail: { tabInfo: tab0 },
  } = await tabSelectPromise;
  await BrowserTestUtils.waitForEvent(tab0.chromeBrowser, "MsgLoaded");
  Assert.equal(tab0, tabmail.tabInfo[0]);

  tabmail.closeOtherTabs(tab0);

  await SimpleTest.promiseFocus(win);

  // Deleting messages.

  // Test deleting a message with the delete column.
  let deletePromise = PromiseTestUtils.promiseFolderEvent(
    testFolder,
    "DeleteOrMoveMsgCompleted"
  );
  treeClick(0, "deleteCol", {});
  await deletePromise;
  await TestUtils.waitForCondition(
    () => threadTree.view.rowCount == 9,
    "waiting for row to be removed from tree view"
  );

  // Test deleting a message with the "Delete" button.
  deletePromise = PromiseTestUtils.promiseFolderEvent(
    testFolder,
    "DeleteOrMoveMsgCompleted"
  );
  EventUtils.synthesizeMouseAtCenter(deleteButton, {}, win);
  await deletePromise;
  await TestUtils.waitForCondition(
    () => threadTree.view.rowCount == 8,
    "waiting for row to be removed from tree view"
  );

  // Test deleting a message with the keyboard.
  treeClick(0, "subjectCol", {});
  deletePromise = PromiseTestUtils.promiseFolderEvent(
    testFolder,
    "DeleteOrMoveMsgCompleted"
  );
  const dialogPromise = BrowserTestUtils.promiseAlertDialog("accept");
  EventUtils.synthesizeKey("KEY_Delete", { shiftKey: true }, win);
  await dialogPromise;
  await deletePromise;
  await TestUtils.waitForCondition(
    () => threadTree.view.rowCount == 7,
    "waiting for row to be removed from tree view"
  );

  // Moving messages.

  // Test moving a message to another folder with the "Move To" button.
  treeClick(0, "subjectCol", {});
  const movePromise = PromiseTestUtils.promiseFolderEvent(
    testFolder,
    "DeleteOrMoveMsgCompleted"
  );

  EventUtils.synthesizeMouseAtCenter(fileMessageButton, {}, win);
  await BrowserTestUtils.waitForPopupEvent(fileMessagePopup, "shown");
  const rootFolderMenu = [...fileMessagePopup.children].find(
    i => i._folder == rootFolder
  );
  rootFolderMenu.openMenu(true);
  await BrowserTestUtils.waitForPopupEvent(rootFolderMenu.menupopup, "shown");
  const otherFolderItem = [...rootFolderMenu.menupopup.children].find(
    i => i._folder == otherFolder
  );
  rootFolderMenu.menupopup.activateItem(otherFolderItem);
  await BrowserTestUtils.waitForPopupEvent(fileMessagePopup, "hidden");

  await movePromise;
  await TestUtils.waitForCondition(
    () => threadTree.view.rowCount == 6,
    "waiting for row to be removed from tree view"
  );

  // TODO: Test dragging a message to another folder.

  // Test the "Save as Search Folder" button.

  const virtualFolderDialogPromise = BrowserTestUtils.promiseAlertDialogOpen(
    undefined,
    "chrome://messenger/content/virtualFolderProperties.xhtml",
    {
      async callback(vfWin) {
        await SimpleTest.promiseFocus(vfWin);
        await BrowserTestUtils.closeWindow(vfWin);
      },
    }
  );
  EventUtils.synthesizeMouseAtCenter(saveAsVFButton, {}, win);
  await virtualFolderDialogPromise;

  await SimpleTest.promiseFocus(win);

  // Test clearing the search.

  EventUtils.synthesizeMouseAtCenter(clearButton, {}, win);
  await TestUtils.waitForCondition(
    () => searchTermList.itemCount == 1,
    "waiting for search term list to be cleared"
  );
  await TestUtils.waitForCondition(
    () => threadTree.view.rowCount == 0,
    "waiting for tree view to be cleared"
  );

  const newSearchTerm0 = searchTermList.getItemAtIndex(0);
  Assert.notEqual(newSearchTerm0, searchTerm0);
  const newInput0 = newSearchTerm0.querySelector("search-value input");
  Assert.equal(newInput0.value, "");

  subjectCol = doc.getElementById("subjectCol");
  EventUtils.synthesizeMouseAtCenter(subjectCol, {}, win);
  Assert.equal(subjectCol.ariaSort, "ascending");

  await BrowserTestUtils.closeWindow(win);

  // Open the window again, and check the tree columns are as we left them.

  const window2OpenedPromise = BrowserTestUtils.domWindowOpenedAndLoaded(
    null,
    w =>
      w.document.documentURI == "chrome://messenger/content/searchDialog.xhtml"
  );
  window.searchAllMessages();
  const win2 = await window2OpenedPromise;
  const doc2 = win2.document;
  await SimpleTest.promiseFocus(win2);

  const threadTree2 = doc2.getElementById("threadTree");
  const picker2 = threadTree2.querySelector(
    "th.last-column .button-column-picker"
  );
  const popup2 = threadTree2.querySelector("menupopup.menupopup-column-picker");

  await checkTreeColumnsInOrder(threadTree2, [
    "selectCol",
    "deleteCol",
    "flaggedCol",
    "attachmentCol",
    "subjectCol",
    "unreadButtonColHeader",
    "correspondentCol",
    "junkStatusCol",
    "dateCol",
    "locationCol",
  ]);
  const subjectCol2 = doc2.getElementById("subjectCol");
  const flaggedCol2 = doc2.getElementById("flaggedCol");
  const dateCol2 = doc2.getElementById("dateCol");
  Assert.equal(subjectCol2.ariaSort, "ascending");
  Assert.equal(flaggedCol2.ariaSort, null);
  Assert.equal(dateCol2.ariaSort, null);

  // Test restoring the default columns.

  EventUtils.synthesizeMouseAtCenter(picker2, {}, win2);
  await BrowserTestUtils.waitForPopupEvent(popup2, "shown");
  popup2.activateItem(popup2.querySelector(`#restoreColumnOrder`));
  await BrowserTestUtils.waitForPopupEvent(popup2, "hidden");

  await checkTreeColumnsInOrder(threadTree2, [
    "flaggedCol",
    "attachmentCol",
    "subjectCol",
    "unreadButtonColHeader",
    "correspondentCol",
    "junkStatusCol",
    "dateCol",
    "locationCol",
  ]);

  await BrowserTestUtils.closeWindow(win2);
});

/**
 * Checks that we convert date values correctly. The date picker is UTC, but
 * we want dates in local time. This test would fail at least some of the time
 * in non-UTC zones if the logic was incorrect.
 */
add_task(async function testDateWidget() {
  const windowOpenedPromise = BrowserTestUtils.domWindowOpenedAndLoaded(
    null,
    w =>
      w.document.documentURI == "chrome://messenger/content/searchDialog.xhtml"
  );
  window.searchAllMessages();
  const win = await windowOpenedPromise;
  const doc = win.document;

  await SimpleTest.promiseFocus(win);

  const searchTermList = doc.getElementById("searchTermList");
  await TestUtils.waitForCondition(
    () => searchTermList.itemCount == 1,
    "waiting for a search term to exist"
  );

  const termEl = searchTermList.getItemAtIndex(0);
  const attributeEl = termEl.querySelector("search-attribute menulist");
  const operatorEl = termEl.querySelector("search-operator menulist");

  // Check that a local value is converted to a UTC value in the date picker.
  // This would fail in time zones ahead of UTC if the logic was wrong.

  win.gSearchTerms[0].obj.searchTerm = {
    attrib: Ci.nsMsgSearchAttrib.Date,
    op: Ci.nsMsgSearchOp.Is,
    value: {
      date: new Date(2024, 7, 12).getTime() * 1000,
    },
  };
  const valueEl = termEl.querySelector("search-value input");
  Assert.equal(
    attributeEl.value,
    Ci.nsMsgSearchAttrib.Date,
    "attribute element value should be set"
  );
  Assert.equal(
    operatorEl.value,
    Ci.nsMsgSearchOp.Is,
    "operator element value should be set"
  );
  Assert.equal(valueEl.type, "date", "value element should be a date picker");
  Assert.equal(
    valueEl.value,
    "2024-08-12",
    "date picker value should match stored value"
  );

  // Check that a UTC value in the date picker is converted to a local value.
  // This would fail in time zones behind UTC if the logic was wrong.

  valueEl.value = "2026-05-11";
  Assert.equal(
    win.getSearchTerms()[0].value.date,
    new Date(2026, 4, 11).getTime() * 1000,
    "stored value should match 2026-05-11 local time"
  );
  Assert.equal(
    win.getSearchTerms()[0].termAsString,
    "date,is,11-May-2026",
    "serialized value should match date picker value"
  );

  await BrowserTestUtils.closeWindow(win);
});

async function checkTreeColumnsInOrder(tree, expectedOrder) {
  const expectedSet = new Set(expectedOrder);
  const querySelector = "th:not([hidden])";
  await TestUtils.waitForCondition(() => {
    const currentSet = new Set(
      [...tree.querySelectorAll(querySelector)].map(c => c.id)
    );
    return expectedSet.isSubsetOf(currentSet);
  }, "Waiting for columns to populate.");
  Assert.deepEqual(
    Array.from(tree.querySelectorAll(querySelector))
      .sort((a, b) => a.ordinal - b.ordinal)
      .map(c => c.id),
    expectedOrder
  );
}

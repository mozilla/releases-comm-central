/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
var { SmartMailboxUtils } = ChromeUtils.importESModule(
  "resource:///modules/SmartMailboxUtils.sys.mjs"
);
const { XULStoreUtils } = ChromeUtils.importESModule(
  "resource:///modules/XULStoreUtils.sys.mjs"
);

var { be_in_folder, collapse_folder, expand_folder } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
  );
var { add_message_sets_to_folders, create_thread } = ChromeUtils.importESModule(
  "resource://testing-common/mail/MessageInjectionHelpers.sys.mjs"
);

let tabmail,
  about3Pane,
  folderPaneHeader,
  fetchButton,
  newButton,
  moreButton,
  moreContext,
  fetchContext,
  folderModesContextMenu,
  folderModesContextMenuPopup,
  rootFolder,
  inbox;

add_setup(async function () {
  tabmail = document.getElementById("tabmail");
  about3Pane = tabmail.currentAbout3Pane;
  folderPaneHeader = about3Pane.document.getElementById("folderPaneHeaderBar");
  fetchButton = folderPaneHeader.querySelector("#folderPaneGetMessages");
  fetchContext = about3Pane.document.getElementById(
    "folderPaneGetMessagesContext"
  );
  newButton = folderPaneHeader.querySelector("#folderPaneWriteMessage");
  moreButton = folderPaneHeader.querySelector("#folderPaneMoreButton");
  moreContext = about3Pane.document.getElementById("folderPaneMoreContext");
  folderModesContextMenu = about3Pane.document.getElementById(
    "folderModesContextMenu"
  );
  folderModesContextMenuPopup = about3Pane.document.getElementById(
    "folderModesContextMenuPopup"
  );
  rootFolder = MailServices.accounts.accounts[0].incomingServer.rootFolder;
  inbox = rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox);

  registerCleanupFunction(() => {
    Services.xulStore.removeDocument(
      "chrome://messenger/content/messenger.xhtml"
    );
    SmartMailboxUtils.removeAll();
  });
});

async function assertColumns(
  row,
  unreadCount,
  totalCount = null,
  folderSize = null
) {
  const checkLabel = (label, content) => {
    Assert.equal(
      label.hidden,
      content == null,
      content == null ? "label should be visible" : "label should be hidden"
    );
    if (!content) {
      return;
    }

    Assert.equal(
      label.textContent,
      content,
      "label should display the correct content"
    );
  };

  checkLabel(row.unreadCountLabel, unreadCount);
  checkLabel(row.totalCountLabel, totalCount);
  checkLabel(row.folderSizeLabel, folderSize);
}

async function assertAriaLabel(row, expectedLabel) {
  await TestUtils.waitForCondition(
    () => row.getAttribute("aria-label") === expectedLabel,
    "The selected row aria-label should match the expected value"
  );
}

add_task(function testFolderPaneHeaderDefaultState() {
  Assert.ok(!folderPaneHeader.hidden, "The folder pane header is visible");
  Assert.ok(!fetchButton.disabled, "The Get Messages button is enabled");
  Assert.ok(!newButton.disabled, "The New Message button is enabled");
});

add_task(async function testHideFolderPaneHeader() {
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  const hiddenPromise = TestUtils.waitForCondition(
    () => folderPaneHeader.hidden,
    "The folder pane header is hidden"
  );
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderHideMenuItem")
  );
  await hiddenPromise;

  await TestUtils.waitForCondition(
    () => XULStoreUtils.isItemHidden("messenger", "folderPaneHeaderBar"),
    "The customization data was saved"
  );

  // Can't access the menubar in macOS tests, so simply simulate a click on the
  // toolbarbutton inside the app menu to reveal the header. The app menu
  // behavior is tested later.
  if (AppConstants.platform == "macosx") {
    document.getElementById("appmenu_toggleFolderHeader").click();
    return;
  }

  const menubar = document.getElementById("toolbar-menubar");
  menubar.removeAttribute("autohide");
  menubar.removeAttribute("inactive");
  await new Promise(resolve => requestAnimationFrame(resolve));

  EventUtils.synthesizeMouseAtCenter(
    document.getElementById("menu_View"),
    {},
    window
  );
  await BrowserTestUtils.waitForPopupEvent(
    document.getElementById("menu_View_Popup"),
    "shown"
  );

  const viewMenuPopup = document.getElementById("menu_View_Popup");
  Assert.ok(viewMenuPopup.querySelector("#menu_FolderViews"));

  EventUtils.synthesizeMouseAtCenter(
    viewMenuPopup.querySelector("#menu_FolderViews"),
    {},
    window
  );
  await BrowserTestUtils.waitForPopupEvent(
    document.getElementById("menu_FolderViewsPopup"),
    "shown"
  );

  const toggleFolderHeader = menubar.querySelector(`[name="paneheader"]`);
  Assert.ok(
    !toggleFolderHeader.hasAttribute("checked"),
    "The toggle header menu item is not checked"
  );

  EventUtils.synthesizeMouseAtCenter(toggleFolderHeader, {}, window);
  await TestUtils.waitForCondition(
    () => toggleFolderHeader.hasAttribute("checked"),
    "The toggle header menu item is checked"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(
    document.getElementById("menu_FolderViewsPopup"),
    "hidden"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(viewMenuPopup, "hidden");

  await TestUtils.waitForCondition(
    () => !folderPaneHeader.hidden,
    "The folder pane header is visible"
  );
  await TestUtils.waitForCondition(
    () => !XULStoreUtils.isItemHidden("messenger", "folderPaneHeaderBar"),
    "The customization data was saved"
  );
});

add_task(async function testTogglePaneHeaderFromAppMenu() {
  Assert.ok(
    !folderPaneHeader.hidden,
    "Start with a visible folder pane header"
  );

  async function toggleFolderPaneHeader(shouldBeChecked) {
    info(`Toggling folder pane ${shouldBeChecked ? "on" : "off"}`);
    const appMenu = document.getElementById("appMenu-popup");
    EventUtils.synthesizeMouseAtCenter(
      document.getElementById("button-appmenu"),
      {},
      window
    );
    await BrowserTestUtils.waitForPopupEvent(appMenu, "shown");

    const viewShownPromise = BrowserTestUtils.waitForEvent(
      appMenu.querySelector("#appMenu-viewView"),
      "ViewShown"
    );
    EventUtils.synthesizeMouseAtCenter(
      appMenu.querySelector("#appmenu_View"),
      {},
      window
    );
    await viewShownPromise;

    const toolbarShownPromise = BrowserTestUtils.waitForEvent(
      appMenu.querySelector("#appMenu-foldersView"),
      "ViewShown"
    );
    EventUtils.synthesizeMouseAtCenter(
      appMenu.querySelector("#appmenu_FolderViews"),
      {},
      window
    );
    await toolbarShownPromise;

    const appMenuButton = document.getElementById("appmenu_toggleFolderHeader");
    Assert.equal(
      appMenuButton.checked,
      shouldBeChecked,
      `The app menu item should ${shouldBeChecked ? "" : "not "}be checked`
    );

    EventUtils.synthesizeMouseAtCenter(appMenuButton, {}, window);

    // Close the appmenu.
    EventUtils.synthesizeMouseAtCenter(
      document.getElementById("button-appmenu"),
      {},
      window
    );
    await BrowserTestUtils.waitForPopupEvent(appMenu, "hidden");
  }

  await toggleFolderPaneHeader(true);
  await toggleFolderPaneHeader(false);
});

/**
 * Test the toggle that shows/hides the buttons on the folder pane header from
 * the context menu.
 */
add_task(async function testTogglePaneHeaderButtons() {
  Assert.ok(!folderPaneHeader.hidden, "The folder pane header is visible");
  Assert.ok(!fetchButton.hidden, "The Get Messages button is visible");
  Assert.ok(!newButton.hidden, "The New Message button is visible");

  const folderPaneHdrToggleBtns = [
    {
      menuId: "#folderPaneHeaderToggleGetMessages",
      buttonId: "#folderPaneGetMessages",
      label: "Get messages",
    },
    {
      menuId: "#folderPaneHeaderToggleNewMessage",
      buttonId: "#folderPaneWriteMessage",
      label: "New message",
    },
  ];

  for (const toggle of folderPaneHdrToggleBtns) {
    const toggleMenuItem = moreContext.querySelector(toggle.menuId);
    const toggleButton = folderPaneHeader.querySelector(toggle.buttonId);
    let shouldBeChecked = !toggleButton.hidden;

    // Hide the toggle buttons
    EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
    await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

    Assert.equal(
      toggleMenuItem.hasAttribute("checked"),
      shouldBeChecked,
      `The "${toggle.label}" menuitem should ${
        shouldBeChecked ? "" : "not"
      } be checked`
    );

    EventUtils.synthesizeMouseAtCenter(toggleMenuItem, {}, about3Pane);

    await TestUtils.waitForCondition(
      () => !toggleMenuItem.hasAttribute("checked"),
      `The ${toggle.label} menu item is unchecked`
    );

    await TestUtils.waitForCondition(
      () => toggleButton.hidden,
      `The ${toggle.label}  button is hidden`
    );

    const buttonName =
      toggle.buttonId == "#folderPaneGetMessages"
        ? "folderPaneGetMessages"
        : "folderPaneWriteMessage";
    await TestUtils.waitForCondition(
      () => XULStoreUtils.isItemHidden("messenger", buttonName),
      "The customization data was saved"
    );

    EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
    await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");

    // display the toggle buttons
    EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
    await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

    shouldBeChecked = !toggleButton.hidden;

    Assert.equal(
      toggleMenuItem.hasAttribute("checked"),
      shouldBeChecked,
      `The "${toggle.label}" menuitem should ${
        shouldBeChecked ? "" : "not"
      } be checked`
    );
    EventUtils.synthesizeMouseAtCenter(toggleMenuItem, {}, about3Pane);

    await TestUtils.waitForCondition(
      () => toggleMenuItem.hasAttribute("checked"),
      `The ${toggle.label} menu item is checked`
    );

    await TestUtils.waitForCondition(
      () => !toggleButton.hidden,
      `The ${toggle.label} button is not hidden`
    );
    await TestUtils.waitForCondition(
      () => !XULStoreUtils.isItemHidden("messenger", buttonName),
      "The customization data was saved"
    );

    EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
    await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");
  }
});

/**
 * Test the default state of the context menu in the about3Pane.
 */
add_task(async function testInitialActiveModes() {
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  EventUtils.synthesizeMouseAtCenter(folderModesContextMenu, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(
    folderModesContextMenuPopup,
    "shown"
  );

  Assert.equal(
    about3Pane.folderPane.activeModes.length,
    1,
    "Should have only one active mode"
  );
  Assert.equal(
    about3Pane.folderPane.activeModes.at(0),
    "all",
    "The first item should be 'all'"
  );
  Assert.ok(
    moreContext
      .querySelector("#folderPaneMoreContextAllFolders")
      .hasAttribute("checked"),
    "'All' toggle should be checked"
  );
  Assert.equal(
    moreContext.state,
    "open",
    "The context menu should still be open"
  );
});

/**
 * Tests that the menu items are correctly checked corresponding to the current
 * active modes.
 */
add_task(async function testFolderModesActivation() {
  const folderModesArray = [
    { menuID: "#folderPaneMoreContextUnifiedFolders", modeID: "smart" },
    { menuID: "#folderPaneMoreContextUnreadFolders", modeID: "unread" },
    { menuID: "#folderPaneMoreContextFavoriteFolders", modeID: "favorite" },
    { menuID: "#folderPaneMoreContextRecentFolders", modeID: "recent" },
  ];
  let checkedModesCount = 2;
  for (const mode of folderModesArray) {
    Assert.ok(
      !moreContext.querySelector(mode.menuID).hasAttribute("checked"),
      `"${mode.modeID}" option is not checked`
    );

    const checkedPromise = TestUtils.waitForCondition(
      () => moreContext.querySelector(mode.menuID).hasAttribute("checked"),
      `"${mode.modeID}" option has been checked`
    );
    moreContext.activateItem(moreContext.querySelector(mode.menuID));
    await checkedPromise;

    Assert.equal(
      about3Pane.folderPane.activeModes.length,
      checkedModesCount,
      `Correct amount of active modes after enabling the "${mode.modeID}" mode`
    );
    Assert.ok(
      about3Pane.folderPane.activeModes.includes(mode.modeID),
      `"${mode.modeID}" mode is included in the active modes array`
    );
    checkedModesCount++;
  }
  Assert.equal(moreContext.state, "open", "The context menu remains open");
});

/**
 * Tests that the menu items are correctly unchecked corresponding to the
 * current active modes. It verifies that the if every item is unchecked, it
 * returns to the default active mode value and the corresponding menu item is
 * checked.
 */
add_task(async function testFolderModesDeactivation() {
  const folderActiveModesArray = [
    { menuID: "#folderPaneMoreContextAllFolders", modeID: "all" },
    { menuID: "#folderPaneMoreContextUnifiedFolders", modeID: "smart" },
    { menuID: "#folderPaneMoreContextUnreadFolders", modeID: "unread" },
    { menuID: "#folderPaneMoreContextFavoriteFolders", modeID: "favorite" },
    { menuID: "#folderPaneMoreContextRecentFolders", modeID: "recent" },
  ];
  let checkedModesCount = 4;
  for (const mode of folderActiveModesArray) {
    Assert.ok(
      moreContext.querySelector(mode.menuID).hasAttribute("checked"),
      `"${mode.modeID}" option is checked`
    );

    const uncheckedPromise = TestUtils.waitForCondition(
      () => !moreContext.querySelector(mode.menuID).hasAttribute("checked"),
      `"${mode.modeID}" option has been unchecked`
    );
    moreContext.activateItem(moreContext.querySelector(mode.menuID));
    await uncheckedPromise;

    Assert.ok(
      !about3Pane.folderPane.activeModes.includes(mode.modeID),
      `"${mode.modeID}" mode is not included in the active modes array`
    );
    if (checkedModesCount > 0) {
      Assert.equal(
        about3Pane.folderPane.activeModes.length,
        checkedModesCount,
        `Correct amount of active modes after disabling the "${mode.modeID}" mode`
      );
    } else {
      //checks if it automatically checks "all" mode if every other mode was unchecked
      Assert.equal(
        about3Pane.folderPane.activeModes.length,
        1,
        `Correct amount of active modes after disabling the "${mode.modeID}" mode`
      );
      Assert.equal(
        about3Pane.folderPane.activeModes.at(0),
        "all",
        "The first item is 'all' value"
      );
      Assert.ok(
        moreContext
          .querySelector("#folderPaneMoreContextAllFolders")
          .hasAttribute("checked"),
        "'All' toggle is checked"
      );
    }
    checkedModesCount--;
  }
  Assert.equal(moreContext.state, "open", "The context menu should be open");
  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(
    folderModesContextMenuPopup,
    "hidden"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");
});

add_task(async function testGetMessageContextMenu() {
  EventUtils.synthesizeMouseAtCenter(
    fetchButton,
    { type: "contextmenu" },
    about3Pane
  );
  await BrowserTestUtils.waitForPopupEvent(fetchContext, "shown");

  Assert.equal(
    fetchContext.querySelectorAll("menuitem").length,
    2,
    "2 menuitems should be present in the fetch context"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(fetchContext, "hidden");
});

add_task(async function testTotalCountDefaultState() {
  const totalCountBadge = about3Pane.document.querySelector(".total-count");
  Assert.ok(
    !moreContext
      .querySelector("#folderPaneHeaderToggleTotalCount")
      .hasAttribute("checked"),
    "The total count toggle is unchecked"
  );
  Assert.ok(totalCountBadge.hidden, "The total count badges are hidden");
  Assert.notEqual(
    XULStoreUtils.isItemVisible("messenger", "totalMsgCount"),
    "true",
    "The customization data was saved"
  );

  await add_message_sets_to_folders([inbox], [create_thread(10)]);
  await be_in_folder(inbox);

  about3Pane.folderTree.selectedIndex = 1;
  const row = about3Pane.folderTree.getRowAtIndex(1);
  await assertAriaLabel(row, "Inbox, 10 unread messages");
  await assertColumns(row, 10);

  about3Pane.threadTree.selectedIndex = 0;
  about3Pane.threadTree.expandRowAtIndex(0);
  await assertAriaLabel(row, "Inbox, 9 unread messages");
  await assertColumns(row, 9);
});

add_task(async function testTotalCountVisible() {
  const totalCountBadge =
    about3Pane.folderTree.getRowAtIndex(1).totalCountLabel;
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  // Toggle total count ON.
  const toggleOnPromise = TestUtils.waitForCondition(
    () => !totalCountBadge.hidden,
    "The total count badges are visible"
  );
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleTotalCount")
  );
  await toggleOnPromise;
  // Check that toggle was successful.
  Assert.ok(
    moreContext
      .querySelector("#folderPaneHeaderToggleTotalCount")
      .hasAttribute("checked"),
    "The total count toggle is checked"
  );
  await TestUtils.waitForCondition(
    () => XULStoreUtils.isItemVisible("messenger", "totalMsgCount"),
    "The customization data was saved"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");

  const row = about3Pane.folderTree.getRowAtIndex(1);
  await assertAriaLabel(row, "Inbox, 9 unread messages, 10 total messages");
  await assertColumns(row, 9, 10);
});

add_task(async function test_totalCountTransitions() {
  rootFolder.createSubfolder("CountParent");
  const parent = rootFolder.getChildNamed("CountParent");
  let parentExists = true;
  registerCleanupFunction(() => {
    if (parentExists) {
      rootFolder.propagateDelete(parent, true);
    }
  });
  parent.createSubfolder("CountChild");
  const child = parent.getChildNamed("CountChild");
  await be_in_folder(child);

  const getRow = folder => about3Pane.folderPane.getRowForFolder(folder, "all");
  const rootRow = getRow(rootFolder);
  const parentRow = getRow(parent);
  const childRow = getRow(child);
  const assertTotalShown = async (row, expectedLabel, expectedTotal) => {
    await assertAriaLabel(row, expectedLabel);
    Assert.equal(
      row.title,
      expectedLabel,
      "The tooltip should match the label"
    );
    Assert.equal(
      row.totalCount,
      expectedTotal,
      "The total count should be correct"
    );
    Assert.ok(
      BrowserTestUtils.isVisible(row.totalCountLabel),
      "The total badge should be visible"
    );
    Assert.equal(
      row.totalCountLabel.textContent,
      String(expectedTotal),
      "The badge should show the total"
    );
  };
  const assertTotalHidden = async (row, expectedLabel, expectedTotal) => {
    await assertAriaLabel(row, expectedLabel);
    Assert.equal(
      row.title,
      expectedLabel,
      "The tooltip should match the label"
    );
    Assert.equal(
      row.totalCount,
      expectedTotal,
      "The total count should be correct"
    );
    Assert.ok(
      BrowserTestUtils.isHidden(row.totalCountLabel),
      "The total badge should be hidden"
    );
  };

  const rootName = rootRow.fullName;
  const parentName = parentRow.fullName;
  const childName = childRow.fullName;

  await assertTotalHidden(rootRow, rootName, 0);
  await assertTotalHidden(parentRow, parentName, 0);
  await assertTotalHidden(childRow, childName, 0);
  const freshRoot = about3Pane.folderPane._createServerRow(
    "all",
    rootFolder.server
  );
  Assert.ok(
    freshRoot.totalCountLabel.hidden,
    "A newly created expanded account should have no total badge"
  );
  await assertAriaLabel(freshRoot, freshRoot.fullName);
  Assert.equal(
    freshRoot.title,
    freshRoot.fullName,
    "The account tooltip should omit the total"
  );

  const rootUnreadCount = rootFolder.getNumUnread(true);
  const rootTotalCount = rootFolder.getTotalMessages(true);
  const collapsedRootLabel = `${rootName}, ${rootUnreadCount} unread messages, ${rootTotalCount} total messages`;
  // Repeat the transitions to check that each expand hides the total again.
  for (let i = 0; i < 2; i++) {
    collapse_folder(parent);
    await assertTotalHidden(parentRow, parentName, 0);
    expand_folder(parent);
    await assertTotalHidden(parentRow, parentName, 0);
    collapse_folder(rootFolder);
    await assertTotalShown(rootRow, collapsedRootLabel, rootTotalCount);
    expand_folder(rootFolder);
    await assertTotalHidden(rootRow, rootName, 0);
  }

  await add_message_sets_to_folders([child], [create_thread(2)]);
  await TestUtils.waitForCondition(
    () => childRow.totalCount == 2,
    "The child count should update"
  );
  await assertTotalShown(
    childRow,
    `${childName}, 2 unread messages, 2 total messages`,
    2
  );
  collapse_folder(parent);
  await assertTotalShown(
    parentRow,
    `${parentName}, 2 unread messages, 2 total messages`,
    2
  );
  expand_folder(parent);
  await assertTotalHidden(parentRow, parentName, 0);

  await add_message_sets_to_folders([child], [create_thread(1)]);
  await TestUtils.waitForCondition(
    () => childRow.totalCount == 3,
    "The child count should increase"
  );
  await assertTotalShown(
    childRow,
    `${childName}, 3 unread messages, 3 total messages`,
    3
  );
  childRow.totalCount = 4;
  await assertTotalShown(
    childRow,
    `${childName}, 3 unread messages, 4 total messages`,
    4
  );
  childRow.totalCount = -1;
  await assertTotalHidden(childRow, `${childName}, 3 unread messages`, -1);
  childRow.totalCount = 3;
  await assertTotalShown(
    childRow,
    `${childName}, 3 unread messages, 3 total messages`,
    3
  );

  const previousVisibility = XULStoreUtils.getValue(
    "messenger",
    "totalMsgCount",
    "visible"
  );
  try {
    XULStoreUtils.setValue("messenger", "totalMsgCount", "visible", false);
    about3Pane.folderPane.toggleTotalCountBadge();
    await assertTotalHidden(childRow, `${childName}, 3 unread messages`, 3);
    await assertTotalHidden(parentRow, parentName, 0);
  } finally {
    XULStoreUtils.setValue(
      "messenger",
      "totalMsgCount",
      "visible",
      previousVisibility
    );
    about3Pane.folderPane.toggleTotalCountBadge();
  }
  await assertTotalShown(
    childRow,
    `${childName}, 3 unread messages, 3 total messages`,
    3
  );
  await assertTotalHidden(parentRow, parentName, 0);

  child.deleteMessages([...child.messages], true, false, false, null, false);
  await TestUtils.waitForCondition(
    () => childRow.totalCount == 0,
    "The child count should reach zero"
  );
  await assertTotalHidden(childRow, childName, 0);
  await be_in_folder(inbox);
  rootFolder.propagateDelete(parent, true);
  parentExists = false;
});

add_task(async function testFolderSizeDefaultState() {
  const folderSizeBadge = about3Pane.document.querySelector(".folder-size");
  Assert.ok(
    !moreContext
      .querySelector("#folderPaneHeaderToggleFolderSize")
      .hasAttribute("checked"),
    "The folder size toggle is unchecked"
  );
  Assert.ok(folderSizeBadge.hidden, "The folder sizes are hidden");
  Assert.notEqual(
    XULStoreUtils.isItemVisible("messenger", "folderPaneFolderSize"),
    "true",
    "The folder size xulStore attribute is set to not visible"
  );
});

add_task(async function testFolderSizeVisible() {
  const folderSizeBadge = about3Pane.document.querySelector(".folder-size");
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  // Toggle folder size ON.
  const toggleOnPromise = TestUtils.waitForCondition(
    () => !folderSizeBadge.hidden,
    "The folder sizes are visible"
  );
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleFolderSize")
  );
  await toggleOnPromise;
  // Check that toggle on was successful.
  Assert.ok(
    moreContext
      .querySelector("#folderPaneHeaderToggleFolderSize")
      .hasAttribute("checked"),
    "The folder size toggle is checked"
  );
  await TestUtils.waitForCondition(
    () => XULStoreUtils.isItemVisible("messenger", "folderPaneFolderSize"),
    "The folder size xulStore attribute is set to visible"
  );

  Assert.ok(!folderSizeBadge.hidden, "The folder sizes are visible");

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");

  const row = about3Pane.folderTree.getRowAtIndex(1);
  await assertAriaLabel(
    row,
    `Inbox, 9 unread messages, 10 total messages, ${row.folderSize}`
  );
  await assertColumns(row, 9, 10, row.folderSize);
});

add_task(async function testFolderSizeHidden() {
  const folderSizeBadge = about3Pane.document.querySelector(".folder-size");
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  // Toggle folder sizes OFF.
  const toggleOffPromise = TestUtils.waitForCondition(
    () => folderSizeBadge.hidden,
    "The folder sizes are hidden"
  );
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleFolderSize")
  );
  await toggleOffPromise;

  // Check that toggle was successful.
  Assert.ok(
    !moreContext
      .querySelector("#folderPaneHeaderToggleFolderSize")
      .hasAttribute("checked"),
    "The folder size toggle is unchecked"
  );

  await TestUtils.waitForCondition(
    () => !XULStoreUtils.isItemVisible("messenger", "folderPaneFolderSize"),
    "The folder size xulStore visible attribute was set to false"
  );

  Assert.ok(folderSizeBadge.hidden, "The folder sizes are hidden");

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");
});

add_task(async function testTotalCountHidden() {
  const totalCountBadge =
    about3Pane.folderTree.getRowAtIndex(1).totalCountLabel;
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  // Toggle total count OFF.
  const toggleOffPromise = TestUtils.waitForCondition(
    () => totalCountBadge.hidden,
    "The total count badges are hidden"
  );
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleTotalCount")
  );
  await toggleOffPromise;

  // Check that toggle was successful.
  Assert.ok(
    !moreContext
      .querySelector("#folderPaneHeaderToggleTotalCount")
      .hasAttribute("checked"),
    "The total count toggle is unchecked"
  );
  await TestUtils.waitForCondition(
    () => !XULStoreUtils.isItemVisible("messenger", "totalMsgCount"),
    "The customization data was saved"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");

  const row = about3Pane.folderTree.getRowAtIndex(1);
  await assertAriaLabel(row, "Inbox, 9 unread messages");
  await assertColumns(row, 9);
});

add_task(async function testHideLocalFoldersXULStore() {
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleLocalFolders")
  );

  await TestUtils.waitForCondition(
    () => XULStoreUtils.isItemHidden("messenger", "folderPaneLocalFolders"),
    "The customization data to hide local folders should be saved"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");

  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  Assert.ok(
    moreContext
      .querySelector("#folderPaneHeaderToggleLocalFolders")
      .hasAttribute("checked"),
    "The hide local folders menuitem should be checked"
  );

  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleLocalFolders")
  );

  await TestUtils.waitForCondition(
    () => !XULStoreUtils.isItemHidden("messenger", "folderPaneLocalFolders"),
    "The customization data to hide local folders should be saved"
  );
});

/**
 * Ensure that the various badges and labels are updated and maintained when
 * folders and modes change in the folder pane.
 */
add_task(async function testBadgesPersistentState() {
  const totalCountBadge =
    about3Pane.folderTree.getRowAtIndex(1).totalCountLabel;
  const folderSizeBadge = about3Pane.document.querySelector(".folder-size");
  // Show total count.
  let toggleOnPromise = TestUtils.waitForCondition(
    () => !totalCountBadge.hidden,
    "The total count badges are visible"
  );
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleTotalCount")
  );
  await toggleOnPromise;

  // Show folder size.
  toggleOnPromise = TestUtils.waitForCondition(
    () => !folderSizeBadge.hidden,
    "The folder sizes are visible"
  );
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleFolderSize")
  );
  await toggleOnPromise;

  // Hide local folders.
  moreContext.activateItem(
    moreContext.querySelector("#folderPaneHeaderToggleLocalFolders")
  );
  await TestUtils.waitForCondition(
    () => XULStoreUtils.isItemHidden("messenger", "folderPaneLocalFolders"),
    "The customization data to hide local folders should be saved"
  );
  // The test times out on macOS if we don't wait here before dismissing the
  // context menu. Unknown why.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 250));

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");

  // Ensure the badges are still visible.
  Assert.ok(
    !totalCountBadge.hidden,
    "Folder total count badge should be visible"
  );
  Assert.ok(!folderSizeBadge.hidden, "Folder size badge should be visible");

  // Create a folder and add messages to that folder to ensure the badges are
  // visible and they update properly.
  rootFolder.createSubfolder("NewlyCreatedTestFolder");
  const folder = rootFolder.getChildNamed("NewlyCreatedTestFolder");
  await be_in_folder(folder);

  about3Pane.folderTree.selectedIndex = 3;
  const row = about3Pane.folderTree.getRowAtIndex(3);
  Assert.equal(
    row.name,
    "NewlyCreatedTestFolder",
    "The correct folder should have been selected"
  );
  Assert.ok(
    row.querySelector(".total-count").hidden,
    "The empty folder's total count badge should be hidden"
  );
  Assert.ok(
    !row.querySelector(".folder-size").hidden,
    "The folder size badge of the newly created folder should be visible"
  );

  const currentTotal = row.querySelector(".total-count").textContent;
  const currentSize = row.querySelector(".folder-size").textContent;

  await add_message_sets_to_folders([folder], [create_thread(10)]);

  // Weird issue with the test in which the focus is lost after creating the
  // messages, and the folder pane doesn't receive the folder size property
  // changes. This doesn't happen while using the app normally.
  about3Pane.folderTree.selectedIndex = 0;
  about3Pane.folderTree.selectedIndex = 3;

  await TestUtils.waitForCondition(
    () => currentTotal != row.querySelector(".total-count").textContent,
    `${currentTotal} != ${
      row.querySelector(".total-count").textContent
    } | The total count should have changed after adding messages`
  );

  await TestUtils.waitForCondition(
    () => currentSize != row.querySelector(".folder-size").textContent,
    `${currentSize} != ${
      row.querySelector(".folder-size").textContent
    } | The folder size should have changed after adding messages`
  );
});

/**
 * Tests that a folder that has just been set as a favorite is displayed
 * with the correct columns under "Favorite Folders" right away.
 */
add_task(async function testAddFolderToFavorites() {
  // Enable "Favorite Folders" mode.
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "shown");

  EventUtils.synthesizeMouseAtCenter(folderModesContextMenu, {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(folderModesContextMenu, "shown");

  const mode = {
    menuID: "#folderPaneMoreContextFavoriteFolders",
    modeID: "favorite",
  };
  const checkedPromise = TestUtils.waitForCondition(
    () => moreContext.querySelector(mode.menuID).hasAttribute("checked"),
    `"${mode.modeID}" option has been checked`
  );
  moreContext.activateItem(moreContext.querySelector(mode.menuID));
  await checkedPromise;

  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(
    folderModesContextMenuPopup,
    "hidden"
  );
  EventUtils.synthesizeKey("KEY_Escape", {}, about3Pane);
  await BrowserTestUtils.waitForPopupEvent(moreContext, "hidden");

  // Set inbox as favorite and let the folder tree update itself.
  inbox.setFlag(Ci.nsMsgFolderFlags.Favorite);
  await new Promise(resolve => setTimeout(resolve));

  // Expand the server row that has just been added to favorites.
  about3Pane.folderTree.selectedIndex = 4;
  about3Pane.folderTree.expandRowAtIndex(4);

  // Check the inbox row.
  const row = about3Pane.folderTree.getRowAtIndex(5);
  await assertAriaLabel(
    row,
    `Inbox, 9 unread messages, 10 total messages, ${row.folderSize}`
  );
  await assertColumns(row, 9, 10, row.folderSize);
});

/**
 * Tests that rapid updates to folder properties are correctly debounced,
 * and that the serial number tracking prevents older updates from
 * overwriting newer ones if they happen to overlap.
 */
add_task(async function testAriaLabelRaceCondition() {
  const row = about3Pane.folderTree.getRowAtIndex(1);
  const originalUnread = row.unreadCount;

  // Synchronous Debounce Test: Spam the property synchronously. The 50ms
  // debounce should catch all of these and only fire a single localization
  // request for "52".

  row.unreadCount = 50;
  row.unreadCount = 51;
  row.unreadCount = 52;

  // Wait a fixed time to ensure all debounced updates and promises fully
  // settle.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 500));

  Assert.ok(
    row.getAttribute("aria-label").includes("52"),
    "The ARIA label should reflect the final synchronously set value (52) due to debouncing."
  );
  Assert.ok(
    !row.getAttribute("aria-label").includes("50"),
    "The ARIA label should never have processed the 50 update."
  );

  // Asynchronous Abort Test: Trigger an update, wait slightly longer than the
  // 50ms debounce window, and trigger another.

  row.unreadCount = 100;

  // Wait slightly longer than the 50ms debounce window. We cannot guarantee
  // the localization promises are still pending at this exact moment, but this
  // simulates rapid sequential updates that *could* overlap in a slower environment.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 60));

  // Immediately overwrite it with a new update.
  row.unreadCount = 200;

  // Wait a fixed time again to ensure all delayed promises completely resolve.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 500));

  Assert.ok(
    row.getAttribute("aria-label").includes("200"),
    "The ARIA label should reflect the final asynchronously set value (200)."
  );
  Assert.ok(
    !row.getAttribute("aria-label").includes("100"),
    "The serial number tracking prevents the 100 update from applying if promises overlapped."
  );

  // Clean Up: Safely restore the original unread count.

  row.unreadCount = originalUnread;

  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 500));

  Assert.ok(
    row.getAttribute("aria-label").includes(originalUnread.toString()),
    "The ARIA label should be successfully restored."
  );
});

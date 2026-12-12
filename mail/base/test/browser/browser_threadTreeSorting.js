/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
const { ensure_cards_view, ensure_table_view } = ChromeUtils.importESModule(
  "resource://testing-common/MailViewHelpers.sys.mjs"
);

const tabmail = document.getElementById("tabmail");
const about3Pane = tabmail.currentAbout3Pane;
const { sortController, threadTree } = about3Pane;
let rootFolder, testFolder, sourceMessageIDs;
const menuHelper = new MenuTestHelper("menu_View");

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.scroll_to_new_message", false]],
  });
  const generator = new MessageGenerator();

  const account = MailServices.accounts.createLocalMailAccount();
  account.addIdentity(MailServices.accounts.createIdentity());
  rootFolder = account.incomingServer.rootFolder.QueryInterface(
    Ci.nsIMsgLocalMailFolder
  );

  testFolder = rootFolder
    .createLocalSubfolder("threadTreeSort")
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  testFolder.addMessageBatch(
    generator
      .makeMessages({ count: 320 })
      .map(message => message.toMessageString())
  );

  about3Pane.restoreState({
    messagePaneVisible: false,
    folderURI: testFolder.URI,
  });
  await new Promise(resolve => about3Pane.requestAnimationFrame(resolve));

  document.getElementById("toolbar-menubar").removeAttribute("autohide");

  registerCleanupFunction(async () => {
    await ensure_cards_view(document);
    MailServices.accounts.removeAccount(account, false);
  });
});

/**
 * Tests selection and scroll position when sorting the tree by clicking on a
 * column header.
 */
add_task(async function testColumnHeaderClick() {
  const messagesByDate = [...testFolder.messages];
  const messagesBySubject = messagesByDate
    .slice()
    .sort((m1, m2) => (m1.subject < m2.subject ? -1 : 1));
  const dateHeaderButton = about3Pane.document.getElementById("dateCol");
  const subjectHeaderButton = about3Pane.document.getElementById("subjectCol");

  // Sanity check.

  Assert.equal(
    about3Pane.gViewWrapper.primarySortType,
    Ci.nsMsgViewSortType.byDate,
    "initial sort column should be byDate"
  );
  Assert.equal(
    about3Pane.gViewWrapper.primarySortOrder,
    Ci.nsMsgViewSortOrder.ascending,
    "initial sort order should be ascending"
  );
  Assert.ok(
    about3Pane.gViewWrapper.showThreaded,
    "initial mode should be threaded"
  );
  Assert.equal(
    threadTree.view.rowCount,
    320,
    "correct number of rows in the view"
  );
  Assert.equal(
    threadTree.getLastVisibleIndex(),
    319,
    "should be scrolled to the bottom"
  );

  Assert.equal(getCardActualSubject(320 - 1), messagesByDate.at(-1).subject);
  Assert.equal(getCardActualSubject(320 - 2), messagesByDate.at(-2).subject);
  Assert.equal(getCardActualSubject(320 - 3), messagesByDate.at(-3).subject);

  // Switch to horizontal layout and table view so we can interact with the
  // table header and sort rows properly.
  await ensure_table_view(document);

  // Check sorting with no message selected.

  await clickHeader(dateHeaderButton, "byDate", "descending");
  Assert.equal(
    threadTree.view.rowCount,
    320,
    "correct number of rows in the view"
  );
  Assert.equal(
    threadTree.getFirstVisibleIndex(),
    0,
    "should be scrolled to the top"
  );

  Assert.equal(getActualSubject(0), messagesByDate.at(-1).subject);
  Assert.equal(getActualSubject(1), messagesByDate.at(-2).subject);
  Assert.equal(getActualSubject(2), messagesByDate.at(-3).subject);

  await clickHeader(dateHeaderButton, "byDate", "ascending");
  Assert.equal(
    threadTree.view.rowCount,
    320,
    "correct number of rows in the view"
  );
  Assert.equal(
    threadTree.getLastVisibleIndex(),
    319,
    "should be scrolled to the bottom"
  );

  Assert.equal(getActualSubject(320 - 1), messagesByDate.at(-1).subject);
  Assert.equal(getActualSubject(320 - 2), messagesByDate.at(-2).subject);
  Assert.equal(getActualSubject(320 - 3), messagesByDate.at(-3).subject);

  // Select a message and check the selection remains after sorting.

  const targetMessage = messagesByDate[49];
  info(`selecting message "${targetMessage.subject}"`);
  threadTree.scrollToIndex(49, true);
  // Wait once for the scroll...
  await new Promise(resolve => about3Pane.requestAnimationFrame(resolve));
  // ... and once for the row to be filled.
  await new Promise(resolve => about3Pane.requestAnimationFrame(resolve));
  threadTree.selectedIndex = 49;
  verifySelection([49], [targetMessage.subject]);

  await clickHeader(dateHeaderButton, "byDate", "descending");
  verifySelection([319 - 49], [targetMessage.subject], {
    where: "last",
  });

  await clickHeader(dateHeaderButton, "byDate", "ascending");
  verifySelection([49], [targetMessage.subject], { where: "first" });

  const targetIndexBySubject = messagesBySubject.indexOf(targetMessage);

  // Switch columns.

  await clickHeader(subjectHeaderButton, "bySubject", "ascending");
  verifySelection([targetIndexBySubject], [targetMessage.subject]);

  await clickHeader(subjectHeaderButton, "bySubject", "descending");
  verifySelection([319 - targetIndexBySubject], [targetMessage.subject]);

  await clickHeader(subjectHeaderButton, "bySubject", "ascending");
  verifySelection([targetIndexBySubject], [targetMessage.subject]);

  // Switch back again.

  await clickHeader(dateHeaderButton, "byDate", "ascending");
  verifySelection([49], [targetMessage.subject], { where: "first" });

  // Select multiple messages, two adjacent to each other, one non-adjacent,
  // and check the selection remains after sorting.

  const targetMessages = [
    messagesByDate[80],
    messagesByDate[81],
    messagesByDate[83],
  ];
  info(
    `selecting messages "${targetMessages.map(m => m.subject).join('", "')}"`
  );
  threadTree.scrollToIndex(83, true);
  // Wait once for the scroll...
  await new Promise(resolve => about3Pane.requestAnimationFrame(resolve));
  // ... and once for the rows to be filled.
  await new Promise(resolve => about3Pane.requestAnimationFrame(resolve));
  threadTree.selectedIndices = [80, 81, 83];
  verifySelection(
    [80, 81, 83],
    [
      targetMessages[0].subject,
      targetMessages[1].subject,
      targetMessages[2].subject,
    ],
    { currentIndex: 83 }
  );

  await clickHeader(dateHeaderButton, "byDate", "descending");
  verifySelection(
    [319 - 83, 319 - 81, 319 - 80],
    [
      targetMessages[2].subject,
      // Rows for these two messages probably don't exist yet.
      // targetMessages[1].subject,
      // targetMessages[0].subject,
    ],
    { where: "last" }
  );

  await clickHeader(dateHeaderButton, "byDate", "ascending");
  verifySelection(
    [80, 81, 83],
    [
      // Rows for these two messages probably don't exist yet.
      undefined, // targetMessages[0].subject,
      undefined, // targetMessages[1].subject,
      targetMessages[2].subject,
    ],
    { currentIndex: 83, where: "first" }
  );
});

async function subtestMenu(menuButton, menuPopup, sortMenu, sortMenuPopup) {
  async function doMenu(itemName, itemValue) {
    EventUtils.synthesizeMouseAtCenter(
      menuButton,
      {},
      menuButton.documentGlobal
    );
    await BrowserTestUtils.waitForPopupEvent(menuPopup, "shown");
    sortMenu.openMenu(true);
    await BrowserTestUtils.waitForPopupEvent(sortMenuPopup, "shown");

    sortMenuPopup.activateItem(
      sortMenuPopup.querySelector(
        `menuitem[name="${itemName}"][value="${itemValue}"]`
      )
    );

    await BrowserTestUtils.waitForPopupEvent(sortMenuPopup, "hidden");
    await BrowserTestUtils.waitForPopupEvent(menuPopup, "hidden");
  }

  async function checkSort(type, order, grouping) {
    const {
      primarySortType,
      primarySortOrder,
      showThreaded,
      showUnthreaded,
      showGroupedBySort,
    } = about3Pane.gViewWrapper;
    Assert.equal(primarySortType, Ci.nsMsgViewSortType[type], "sort type");
    Assert.equal(primarySortOrder, Ci.nsMsgViewSortOrder[order], "sort order");
    Assert.equal(showThreaded, grouping == "threaded", "grouping is threaded");
    Assert.equal(
      showUnthreaded,
      grouping == "unthreaded",
      "grouping is unthreaded"
    );
    Assert.equal(
      showGroupedBySort,
      grouping == "groupedBySort",
      "grouping is groupedBySort"
    );

    EventUtils.synthesizeMouseAtCenter(
      menuButton,
      {},
      menuButton.documentGlobal
    );
    await BrowserTestUtils.waitForPopupEvent(menuPopup, "shown");
    sortMenu.openMenu(true);
    await BrowserTestUtils.waitForPopupEvent(sortMenuPopup, "shown");

    const items = sortMenuPopup.querySelectorAll(`menuitem[checked]`);
    Assert.equal(items.length, 3, "only one sort type checked");
    Assert.equal(items[0].value, type, `sort type ${type} is checked`);
    Assert.equal(items[1].value, order, `sort order ${order} is checked`);
    Assert.equal(items[2].value, grouping, `${grouping} is checked`);

    sortMenuPopup.hidePopup();
    await BrowserTestUtils.waitForPopupEvent(sortMenuPopup, "hidden");
    menuPopup.hidePopup();
    await BrowserTestUtils.waitForPopupEvent(menuPopup, "hidden");
  }

  await doMenu("sortby", "bySubject");
  await checkSort("bySubject", "ascending", "threaded");

  await doMenu("sortdirection", "descending");
  await checkSort("bySubject", "descending", "threaded");

  await doMenu("sortdirection", "ascending");
  await checkSort("bySubject", "ascending", "threaded");

  await doMenu("sortby", "byFlagged");
  await checkSort("byFlagged", "ascending", "threaded");

  await doMenu("sortby", "byJunkStatus");
  await checkSort("byJunkStatus", "ascending", "threaded");

  await doMenu("sortby", "byDate");
  await checkSort("byDate", "ascending", "threaded");

  await doMenu("grouping", "unthreaded");
  await checkSort("byDate", "ascending", "unthreaded");

  await doMenu("grouping", "groupedBySort");
  await checkSort("byDate", "ascending", "groupedBySort");

  await doMenu("grouping", "threaded");
  await checkSort("byDate", "ascending", "threaded");
}

/**
 * Tests the sort is applied when using the View menu.
 */
add_task(async function testViewMenu() {
  const viewMenu = document.getElementById("menu_View");
  const sortMenu = document.getElementById("viewSortMenu");
  await subtestMenu(viewMenu, viewMenu.menupopup, sortMenu, sortMenu.menupopup);
}).skip(AppConstants.platform == "macosx");

/**
 * Tests the sort is applied when using the Message List Header menu.
 */
add_task(async function testMessageListHeaderMenu() {
  const headerButton = about3Pane.document.getElementById(
    "threadPaneDisplayButton"
  );
  const headerPopup = about3Pane.document.getElementById(
    "threadPaneDisplayContext"
  );
  const sortMenu = about3Pane.document.getElementById("threadPaneSortMenu");
  await subtestMenu(headerButton, headerPopup, sortMenu, sortMenu.menupopup);
});

/**
 * Tests that clicking on a column header still sorts the tree after a column
 * has been reordered by dragging it.
 */
add_task(async function testColumnHeaderClickAfterDrag() {
  await ensure_table_view(document);
  const doc = about3Pane.document;

  Assert.equal(
    about3Pane.gViewWrapper.primarySortType,
    Ci.nsMsgViewSortType.byDate,
    "initial sort column should be byDate"
  );
  Assert.equal(
    about3Pane.gViewWrapper.primarySortOrder,
    Ci.nsMsgViewSortOrder.ascending,
    "initial sort order should be ascending"
  );

  dragColumn(doc.getElementById("dateCol"), doc.getElementById("subjectCol"));
  const visibleColumns = [
    ...threadTree.table.header.querySelectorAll("th:not([hidden])"),
  ].map(th => th.id);
  Assert.less(
    visibleColumns.indexOf("dateCol"),
    visibleColumns.indexOf("subjectCol"),
    "dateCol should have been moved before subjectCol"
  );

  // The header cells have been replaced, look them up again.
  await clickHeader(doc.getElementById("subjectCol"), "bySubject", "ascending");
  await clickHeader(doc.getElementById("dateCol"), "byDate", "ascending");
  await clickHeader(doc.getElementById("dateCol"), "byDate", "descending");
  await clickHeader(doc.getElementById("dateCol"), "byDate", "ascending");

  about3Pane.threadPane.restoreDefaultColumns();
}).skip(Services.env.get("MOZ_HEADLESS") && AppConstants.platform == "linux"); // No nsIDragService in headless GTK. See bug 1806870.

/**
 * Drag a column header and drop it at the position of another one. The
 * "dragend" event is sent to the dragged header cell like a real drag
 * operation would do, even if it has been removed from the document.
 *
 * @param {HTMLTableCellElement} fromCell - The header cell to drag.
 * @param {HTMLTableCellElement} toCell - The header cell at whose position
 *   the dragged cell should be dropped.
 */
function dragColumn(fromCell, toCell) {
  const headerRow = threadTree.table.header.row;
  const dragService = Cc["@mozilla.org/widget/dragservice;1"].getService(
    Ci.nsIDragService
  );
  dragService.startDragSessionForTests(
    about3Pane,
    Ci.nsIDragService.DRAGDROP_ACTION_NONE
  );

  const fromButton = fromCell.querySelector("button");
  const fromRect = fromButton.getBoundingClientRect();
  const fromX = fromRect.x + fromRect.width / 2;
  const fromY = fromRect.y + fromRect.height / 2;

  const toRect = toCell.querySelector("button").getBoundingClientRect();
  const toX = toRect.x + toRect.width / 2;
  const toY = toRect.y + toRect.height / 2;

  const [, dataTransfer] = EventUtils.synthesizeDragOver(
    fromButton,
    headerRow,
    null,
    null,
    about3Pane,
    about3Pane,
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
    about3Pane
  );
  EventUtils.synthesizeDropAfterDragOver(
    false,
    dataTransfer,
    headerRow,
    about3Pane,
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
    fromButton,
    about3Pane
  );
  dragService.getCurrentSession().endDragSession(true);
}

async function clickHeader(header, type, order) {
  info(`sorting ${type} ${order}`);
  const button = header.querySelector("button");

  let scrollEvents = 0;
  const listener = () => scrollEvents++;

  threadTree.addEventListener("scroll", listener);
  EventUtils.synthesizeMouseAtCenter(button, {}, about3Pane);

  // Wait long enough that any more scrolling would trigger more events.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 100));
  threadTree.removeEventListener("scroll", listener);
  Assert.lessOrEqual(scrollEvents, 1, "only one scroll event should fire");

  // Sorting resets the tree, which creates rows that are only filled at the
  // next animation frame. If the refresh driver was busy the timeout above
  // isn't enough, so wait for the frames explicitly. Once for the scroll to be
  // handled and the rows created...
  await new Promise(resolve => about3Pane.requestAnimationFrame(resolve));
  // ... and once for them to be filled.
  await new Promise(resolve => about3Pane.requestAnimationFrame(resolve));

  Assert.equal(
    about3Pane.gViewWrapper.primarySortType,
    Ci.nsMsgViewSortType[type],
    `sort type should be ${type}`
  );
  Assert.equal(
    about3Pane.gViewWrapper.primarySortOrder,
    Ci.nsMsgViewSortOrder[order],
    `sort order should be ${order}`
  );
  Assert.ok(about3Pane.gViewWrapper.showThreaded, "mode should be threaded");

  Assert.equal(
    header.getAttribute("aria-sort"),
    order,
    `header should have aria-sort="${order}"`
  );

  Assert.equal(
    threadTree.table.header.querySelectorAll("[aria-sort]").length,
    1,
    "no other header buttons should have sorting classes"
  );

  if (AppConstants.platform != "macosx") {
    await menuHelper.testItems({
      viewSortMenu: {},
      sortByDateMenuitem: { checked: type == "byDate" },
      sortBySubjectMenuitem: { checked: type == "bySubject" },
      sortAscending: { checked: order == "ascending" },
      sortDescending: { checked: order == "descending" },
      sortThreaded: { checked: true },
      sortUnthreaded: {},
      groupBySort: {},
    });
  }
}

function verifySelection(
  selectedIndices,
  subjects,
  { currentIndex, where } = {}
) {
  if (currentIndex === undefined) {
    currentIndex = selectedIndices[0];
  }

  Assert.deepEqual(
    threadTree.selectedIndices,
    selectedIndices,
    "selectedIndices"
  );
  Assert.equal(threadTree.currentIndex, currentIndex, "currentIndex");
  if (where == "first") {
    Assert.equal(
      threadTree.getFirstVisibleIndex(),
      currentIndex,
      "currentIndex should be first"
    );
  } else {
    Assert.lessOrEqual(
      threadTree.getFirstVisibleIndex(),
      currentIndex,
      "currentIndex should be at or below first"
    );
  }
  if (where == "last") {
    Assert.equal(
      threadTree.getLastVisibleIndex(),
      currentIndex,
      "currentIndex should be last"
    );
  } else {
    Assert.greaterOrEqual(
      threadTree.getLastVisibleIndex(),
      currentIndex,
      "currentIndex should be at or above last"
    );
  }
  for (let i = 0; i < subjects.length; i++) {
    if (subjects[i]) {
      Assert.equal(getActualSubject(selectedIndices[i]), subjects[i]);
    }
  }
}

function getCardActualSubject(index) {
  const row = threadTree.getRowAtIndex(index);
  return row.querySelector(".thread-card-subject-container > .subject")
    .textContent;
}

function getActualSubject(index) {
  const row = threadTree.getRowAtIndex(index);
  return row.querySelector(".subject-line > span").textContent;
}

function getActualSubjects() {
  return Array.from(
    threadTree.table.body.rows,
    row => row.querySelector(".subject-line > span").textContent
  );
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

var { UIDensity } = ChromeUtils.importESModule(
  "resource:///modules/UIDensity.sys.mjs"
);

const tabmail = document.getElementById("tabmail");

add_task(async function testRowsAndColumns() {
  const url = getRootDirectory(gTestPath) + "files/autoTreeView.xhtml";
  const tab = tabmail.openTab("contentTab", { url });

  await BrowserTestUtils.browserLoaded(tab.browser, false, url);
  await SimpleTest.promiseFocus(tab.browser);
  // This test misbehaves if started immediately. Probably something to do
  // with it being the first test in a folder.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 1000));

  let win = tab.browser.contentWindow;
  let doc = tab.browser.contentDocument;
  let l10n = doc.l10n;
  let tree = doc.getElementById("autoTree");
  let table = tree.querySelector("table");

  // First we'll check that the header was constructed correctly.

  let headerRow = table.tHead.rows[0];
  Assert.equal(headerRow.childElementCount, 6);

  let headerCells, headerButtons;
  function updateHeaderButtons() {
    headerCells = headerRow.querySelectorAll(
      `th[is="tree-view-table-header-cell"]`
    );
    headerButtons = headerRow.querySelectorAll(
      `th[is="tree-view-table-header-cell"] > div > button:not(.button-column-picker)`
    );
  }
  function checkHeaderLabels(expectedOrder) {
    updateHeaderButtons();
    Assert.equal(headerCells.length, expectedOrder.length);
    Assert.equal(headerButtons.length, expectedOrder.length);
    for (let i = 0; i < expectedOrder.length; i++) {
      Assert.deepEqual(l10n.getAttributes(headerCells[i]), {
        id: `${expectedOrder[i]}-header-a11y`,
        args: null,
      });
      Assert.deepEqual(l10n.getAttributes(headerButtons[i]), {
        id: `${expectedOrder[i]}-header`,
        args: null,
      });
    }
  }
  function checkHeaderVisibility(expectedVisible) {
    updateHeaderButtons();
    for (let i = 0; i < expectedVisible.length; i++) {
      Assert.equal(
        BrowserTestUtils.isVisible(headerButtons[i]),
        !!expectedVisible[i]
      );
      if (typeof expectedVisible[i] == "number") {
        Assert.equal(headerButtons[i].clientWidth, expectedVisible[i] - 1);
      }
    }
  }
  checkHeaderLabels([
    "colour",
    "continent",
    "sin",
    "wonder",
    "dwarf",
    "selected",
  ]);
  checkHeaderVisibility([250, true, false, false, false, true]);

  // Now the column picker.

  let pickerButton = headerRow.querySelector(
    ".last-column .button-column-picker"
  );
  let pickerPopup = tree.querySelector(".menupopup-column-picker");
  let popupShown = BrowserTestUtils.waitForPopupEvent(pickerPopup, "shown");
  EventUtils.synthesizeMouseAtCenter(pickerButton, {}, win);
  await popupShown;

  let pickerItems;
  function updatePickerItems() {
    pickerItems = pickerPopup.querySelectorAll("menuitem");
  }
  function checkPickerLabels(expectedOrder) {
    updatePickerItems();
    Assert.equal(pickerItems.length, expectedOrder.length + 1);
    for (let i = 0; i < expectedOrder.length; i++) {
      Assert.equal(pickerItems[i].value, expectedOrder[i]);
      Assert.deepEqual(l10n.getAttributes(pickerItems[i]), {
        id: `${expectedOrder[i]}-menuitem`,
        args: null,
      });
    }
    Assert.deepEqual(l10n.getAttributes(pickerItems[expectedOrder.length]), {
      id: "tree-list-view-column-picker-restore-default-columns",
      args: null,
    });
  }
  function checkPickerState(expectedChecked) {
    updatePickerItems();
    for (let i = 0; i < expectedChecked.length; i++) {
      Assert.equal(pickerItems[i].hasAttribute("checked"), expectedChecked[i]);
      Assert.equal(
        pickerItems[i].disabled,
        ["colour", "selected"].includes(pickerItems[i].value)
      );
    }
  }
  checkPickerLabels([
    "colour",
    "continent",
    "sin",
    "wonder",
    "dwarf",
    "selected",
  ]);
  checkPickerState([true, true, false, false, false, true]);
  let popupHidden = BrowserTestUtils.waitForPopupEvent(pickerPopup, "hidden");
  pickerPopup.hidePopup();
  await popupHidden;

  // Check that the table body was filled correctly.

  function checkTableRows(expectedContent) {
    const tableRows = table.tBodies[1].rows;
    Assert.equal(tableRows.length, 7);

    const colourColumn = expectedContent[0].findIndex(c =>
      ["red", "orange", "yellow", "green", "blue", "indigo", "violet"].includes(
        c
      )
    );
    const checkboxColumn = expectedContent[0].findIndex(c => c === null);
    Assert.equal(checkboxColumn, 5);
    for (let i = 0; i < 7; i++) {
      Assert.deepEqual(
        Array.from(tableRows[i].cells, c => c.textContent),
        expectedContent[i].map(c => c ?? "")
      );
      Assert.deepEqual(
        Array.from(tableRows[i].cells, c => c.hidden),
        expectedContent[i].map(c => c === "")
      );

      // Cells in the colour column should contain an image element.
      const colourCell = tableRows[i].cells[colourColumn];
      Assert.equal(colourCell.childElementCount, 1);
      const colourCellInner = colourCell.firstElementChild;
      Assert.ok(colourCellInner.matches("div.container"));
      Assert.equal(colourCellInner.childElementCount, 2);
      Assert.ok(colourCellInner.firstElementChild.matches("img.icon"));
      Assert.ok(colourCellInner.lastElementChild.matches("div"));

      // The row containing "antarctica" has the property "uninhabited".
      // The continent column is sometimes hidden, so check against "yellow"
      // instead, which is in the row and not hidden during this test.
      Assert.equal(
        tableRows[i].dataset.properties,
        expectedContent[i].includes("yellow")
          ? "yellow uninhabited"
          : expectedContent[i][colourColumn]
      );

      const checkboxCell = tableRows[i].cells[checkboxColumn];
      Assert.equal(checkboxCell.childElementCount, 1);
      Assert.ok(checkboxCell.children[0].matches('input[type="checkbox"]'));
    }
  }
  async function checkTableRowsA11y(expectedColumns, expectedTitles) {
    await doc.l10n.translateFragment(table);
    const tableRows = table.tBodies[1].rows;
    Assert.equal(tableRows.length, 7);
    for (let i = 0; i < 7; i++) {
      Assert.deepEqual(
        Array.from(tableRows[i].cells, c => c.ariaLabel),
        expectedColumns
      );
      Assert.deepEqual(
        Array.from(tableRows[i].cells, c => c.title),
        expectedTitles[i]
      );
      Assert.equal(tableRows[i].ariaLevel, 1);
      Assert.equal(tableRows[i].ariaSetSize, 7);
      Assert.equal(tableRows[i].ariaPosInSet, i + 1);
    }
  }
  checkTableRows([
    ["red", "north america", "", "", "", null],
    ["orange", "south america", "", "", "", null],
    ["yellow", "antarctica", "", "", "", null],
    ["green", "australia", "", "", "", null],
    ["blue", "asia", "", "", "", null],
    ["indigo", "europe", "", "", "", null],
    ["violet", "africa", "", "", "", null],
  ]);
  await checkTableRowsA11y(
    ["Colour", "Continent", null, null, null, null],
    [
      ["The sky is red", "north america", "", "", "", ""],
      ["The sky is orange", "south america", "", "", "", ""],
      ["The sky is yellow", "antarctica", "", "", "", ""],
      ["The sky is green", "australia", "", "", "", ""],
      ["The sky is blue", "asia", "", "", "", ""],
      ["The sky is indigo", "europe", "", "", "", ""],
      ["The sky is violet", "africa", "", "", "", ""],
    ]
  );

  // Okay, everything is set up correctly. Let's try sorting.

  AccessibilityUtils.suppressClickHandling(true);
  EventUtils.synthesizeMouseAtCenter(tree.getRowAtIndex(0), {}, win);
  AccessibilityUtils.suppressClickHandling(false);

  function checkHeaderSortClasses(sortColumnIndex, sortDirection) {
    updateHeaderButtons();
    const sorting = headerRow.querySelectorAll("[aria-sort]");
    const ascending = headerRow.querySelectorAll(`[aria-sort="ascending"]`);
    const descending = headerRow.querySelectorAll(`[aria-sort="descending"]`);
    if (sortColumnIndex === undefined) {
      Assert.equal(sorting.length, 0);
    } else {
      Assert.equal(sorting.length, 1);
      Assert.equal(sorting[0], headerCells[sortColumnIndex]);
    }
    if (sortDirection === "ascending") {
      Assert.equal(ascending.length, 1);
      Assert.equal(ascending[0], headerCells[sortColumnIndex]);
    } else {
      Assert.equal(ascending.length, 0);
    }
    if (sortDirection === "descending") {
      Assert.equal(descending.length, 1);
      Assert.equal(descending[0], headerCells[sortColumnIndex]);
    } else {
      Assert.equal(descending.length, 0);
    }
  }
  function checkPersistedValue(key, expectedValue) {
    Assert.equal(
      Services.xulStore.getValue(url, "autoTree", key),
      expectedValue
    );
  }
  checkHeaderSortClasses();
  checkPersistedValue("sortColumn", "");
  checkPersistedValue("sortDirection", "");

  EventUtils.synthesizeMouseAtCenter(headerButtons[1], {}, win);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["violet", "africa", "", "", "", null],
    ["yellow", "antarctica", "", "", "", null],
    ["blue", "asia", "", "", "", null],
    ["green", "australia", "", "", "", null],
    ["indigo", "europe", "", "", "", null],
    ["red", "north america", "", "", "", null],
    ["orange", "south america", "", "", "", null],
  ]);
  checkHeaderSortClasses(1, "ascending");
  checkPersistedValue("sortColumn", "continent");
  checkPersistedValue("sortDirection", "ascending");

  EventUtils.synthesizeMouseAtCenter(headerButtons[1], {}, win);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["orange", "south america", "", "", "", null],
    ["red", "north america", "", "", "", null],
    ["indigo", "europe", "", "", "", null],
    ["green", "australia", "", "", "", null],
    ["blue", "asia", "", "", "", null],
    ["yellow", "antarctica", "", "", "", null],
    ["violet", "africa", "", "", "", null],
  ]);
  checkHeaderSortClasses(1, "descending");
  checkPersistedValue("sortColumn", "continent");
  checkPersistedValue("sortDirection", "descending");

  EventUtils.synthesizeMouseAtCenter(headerButtons[0], {}, win);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "asia", "", "", "", null],
    ["green", "australia", "", "", "", null],
    ["indigo", "europe", "", "", "", null],
    ["orange", "south america", "", "", "", null],
    ["red", "north america", "", "", "", null],
    ["violet", "africa", "", "", "", null],
    ["yellow", "antarctica", "", "", "", null],
  ]);
  checkHeaderSortClasses(0, "ascending");
  checkPersistedValue("sortColumn", "colour");
  checkPersistedValue("sortDirection", "ascending");

  EventUtils.synthesizeMouseAtCenter(headerButtons[0], {}, win);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["yellow", "antarctica", "", "", "", null],
    ["violet", "africa", "", "", "", null],
    ["red", "north america", "", "", "", null],
    ["orange", "south america", "", "", "", null],
    ["indigo", "europe", "", "", "", null],
    ["green", "australia", "", "", "", null],
    ["blue", "asia", "", "", "", null],
  ]);
  checkHeaderSortClasses(0, "descending");
  checkPersistedValue("sortColumn", "colour");
  checkPersistedValue("sortDirection", "descending");

  EventUtils.synthesizeMouseAtCenter(headerButtons[0], {}, win);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "asia", "", "", "", null],
    ["green", "australia", "", "", "", null],
    ["indigo", "europe", "", "", "", null],
    ["orange", "south america", "", "", "", null],
    ["red", "north america", "", "", "", null],
    ["violet", "africa", "", "", "", null],
    ["yellow", "antarctica", "", "", "", null],
  ]);
  checkHeaderSortClasses(0, "ascending");
  checkPersistedValue("sortColumn", "colour");
  checkPersistedValue("sortDirection", "ascending");

  // Add a column.

  checkPersistedValue("columns", "");

  async function toggleColumn(columnID, expectedOrder, expectedChecked) {
    pickerButton = headerRow.querySelector(
      ".last-column .button-column-picker"
    );
    popupShown = BrowserTestUtils.waitForPopupEvent(pickerPopup, "shown");
    EventUtils.synthesizeMouseAtCenter(pickerButton, {}, win);
    await popupShown;
    checkPickerLabels(expectedOrder);
    checkPickerState(expectedChecked);

    const pickerItem = pickerPopup.querySelector(
      `menuitem[value="${columnID}"]`
    );
    const visible = pickerItem.hasAttribute("checked");
    pickerPopup.activateItem(pickerItem);
    popupHidden = BrowserTestUtils.waitForPopupEvent(pickerPopup, "hidden");
    pickerPopup.hidePopup();
    await popupHidden;

    if (visible) {
      await TestUtils.waitForCondition(() =>
        BrowserTestUtils.isHidden(headerRow.querySelector(`#${columnID}`))
      );
    } else {
      await TestUtils.waitForCondition(() =>
        BrowserTestUtils.isVisible(headerRow.querySelector(`#${columnID}`))
      );
    }
  }
  await toggleColumn(
    "wonder",
    ["colour", "continent", "sin", "wonder", "dwarf", "selected"],
    [true, true, false, false, false, true]
  );
  checkHeaderVisibility([250, true, false, true, false, true]);
  checkPersistedValue(
    "columns",
    "colour,continent,sin:hidden,wonder,dwarf:hidden,selected"
  );
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "asia", "", "temple of artemis", "", null],
    ["green", "australia", "", "mausoleum of halicarnassus", "", null],
    ["indigo", "europe", "", "statue of zeus", "", null],
    ["orange", "south america", "", "colossus of rhodes", "", null],
    ["red", "north america", "", "pyramid of giza", "", null],
    ["violet", "africa", "", "gardens of babylon", "", null],
    ["yellow", "antarctica", "", "lighthouse of alexandria", "", null],
  ]);
  await checkTableRowsA11y(
    ["Colour", "Continent", null, null, null, null],
    [
      ["The sky is blue", "asia", "", "temple of artemis", "", ""],
      [
        "The sky is green",
        "australia",
        "",
        "mausoleum of halicarnassus",
        "",
        "",
      ],
      ["The sky is indigo", "europe", "", "statue of zeus", "", ""],
      ["The sky is orange", "south america", "", "colossus of rhodes", "", ""],
      ["The sky is red", "north america", "", "pyramid of giza", "", ""],
      ["The sky is violet", "africa", "", "gardens of babylon", "", ""],
      [
        "The sky is yellow",
        "antarctica",
        "",
        "lighthouse of alexandria",
        "",
        "",
      ],
    ]
  );

  // Now the "fun" stuff, rearranging columns.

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

    let toX = fromX;
    if (fromIndex < toIndex) {
      for (let i = fromIndex + 1; i <= toIndex; i++) {
        toX += headerButtons[i].clientWidth;
      }
    } else {
      for (let i = fromIndex - 1; i >= toIndex; i--) {
        toX -= headerButtons[i].clientWidth;
      }
    }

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
        clientY: fromY,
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
        clientY: fromY,
        _domDispatchOnly: true,
      }
    );

    EventUtils.sendDragEvent(
      {
        type: "dragend",
        clientX: toX,
        clientY: fromY,
        dataTransfer,
        _domDispatchOnly: true,
      },
      headerRow,
      win
    );
    dragService.getCurrentSession().endDragSession(true);
  }
  dragColumn(0, 1); // Drag colour to between continent and wonder.

  checkHeaderLabels([
    "continent",
    "colour",
    "sin",
    "wonder",
    "dwarf",
    "selected",
  ]);
  checkHeaderVisibility([true, 250, false, true, false]);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["asia", "blue", "", "temple of artemis", "", null],
    ["australia", "green", "", "mausoleum of halicarnassus", "", null],
    ["europe", "indigo", "", "statue of zeus", "", null],
    ["south america", "orange", "", "colossus of rhodes", "", null],
    ["north america", "red", "", "pyramid of giza", "", null],
    ["africa", "violet", "", "gardens of babylon", "", null],
    ["antarctica", "yellow", "", "lighthouse of alexandria", "", null],
  ]);
  await checkTableRowsA11y(
    ["Continent", "Colour", null, null, null, null],
    [
      ["asia", "The sky is blue", "", "temple of artemis", "", ""],
      [
        "australia",
        "The sky is green",
        "",
        "mausoleum of halicarnassus",
        "",
        "",
      ],
      ["europe", "The sky is indigo", "", "statue of zeus", "", ""],
      ["south america", "The sky is orange", "", "colossus of rhodes", "", ""],
      ["north america", "The sky is red", "", "pyramid of giza", "", ""],
      ["africa", "The sky is violet", "", "gardens of babylon", "", ""],
      [
        "antarctica",
        "The sky is yellow",
        "",
        "lighthouse of alexandria",
        "",
        "",
      ],
    ]
  );
  checkPersistedValue(
    "columns",
    "continent,colour,sin:hidden,wonder,dwarf:hidden,selected"
  );

  dragColumn(1, 0); // Drag colour back to first.

  checkHeaderLabels([
    "colour",
    "continent",
    "sin",
    "wonder",
    "dwarf",
    "selected",
  ]);
  checkHeaderVisibility([250, true, false, true, false, true]);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "asia", "", "temple of artemis", "", null],
    ["green", "australia", "", "mausoleum of halicarnassus", "", null],
    ["indigo", "europe", "", "statue of zeus", "", null],
    ["orange", "south america", "", "colossus of rhodes", "", null],
    ["red", "north america", "", "pyramid of giza", "", null],
    ["violet", "africa", "", "gardens of babylon", "", null],
    ["yellow", "antarctica", "", "lighthouse of alexandria", "", null],
  ]);
  checkPersistedValue(
    "columns",
    "colour,continent,sin:hidden,wonder,dwarf:hidden,selected"
  );

  dragColumn(1, 3); // Drag continent to last.

  checkHeaderLabels([
    "colour",
    "sin",
    "wonder",
    "continent",
    "dwarf",
    "selected",
  ]);
  checkHeaderVisibility([250, false, true, true, false, true]);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "", "temple of artemis", "asia", "", null],
    ["green", "", "mausoleum of halicarnassus", "australia", "", null],
    ["indigo", "", "statue of zeus", "europe", "", null],
    ["orange", "", "colossus of rhodes", "south america", "", null],
    ["red", "", "pyramid of giza", "north america", "", null],
    ["violet", "", "gardens of babylon", "africa", "", null],
    ["yellow", "", "lighthouse of alexandria", "antarctica", "", null],
  ]);
  checkPersistedValue(
    "columns",
    "colour,sin:hidden,wonder,continent,dwarf:hidden,selected"
  );

  await toggleColumn(
    "continent",
    ["colour", "sin", "wonder", "continent", "dwarf", "selected"],
    [true, false, true, true, false, true]
  );
  checkHeaderLabels([
    "colour",
    "sin",
    "wonder",
    "continent",
    "dwarf",
    "selected",
  ]);
  checkHeaderVisibility([250, false, true, false, false, true]);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "", "temple of artemis", "", "", null],
    ["green", "", "mausoleum of halicarnassus", "", "", null],
    ["indigo", "", "statue of zeus", "", "", null],
    ["orange", "", "colossus of rhodes", "", "", null],
    ["red", "", "pyramid of giza", "", "", null],
    ["violet", "", "gardens of babylon", "", "", null],
    ["yellow", "", "lighthouse of alexandria", "", "", null],
  ]);
  checkPersistedValue(
    "columns",
    "colour,sin:hidden,wonder,continent:hidden,dwarf:hidden,selected"
  );

  await toggleColumn(
    "continent",
    ["colour", "sin", "wonder", "continent", "dwarf", "selected"],
    [true, false, true, false, false, true]
  ); // Have the continents drifted?
  checkHeaderLabels([
    "colour",
    "sin",
    "wonder",
    "continent",
    "dwarf",
    "selected",
  ]);
  checkHeaderVisibility([250, false, true, true, false, true]);
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "", "temple of artemis", "asia", "", null],
    ["green", "", "mausoleum of halicarnassus", "australia", "", null],
    ["indigo", "", "statue of zeus", "europe", "", null],
    ["orange", "", "colossus of rhodes", "south america", "", null],
    ["red", "", "pyramid of giza", "north america", "", null],
    ["violet", "", "gardens of babylon", "africa", "", null],
    ["yellow", "", "lighthouse of alexandria", "antarctica", "", null],
  ]);
  checkPersistedValue(
    "columns",
    "colour,sin:hidden,wonder,continent,dwarf:hidden,selected"
  );

  // Resize columns.

  async function resizeColumn(index, change) {
    const cell = headerButtons[index].closest("th");
    const splitter = cell.querySelector(`hr[is="pane-splitter"]`);
    const splitterRect = splitter.getBoundingClientRect();

    const widthBefore = cell.clientWidth;
    const x = splitterRect.x + splitterRect.width / 2;
    const y = splitterRect.y + splitterRect.height / 2;
    const step = change / 4;

    AccessibilityUtils.suppressClickHandling(true);
    EventUtils.synthesizeMouseAtPoint(
      x,
      y,
      { type: "mousedown", buttons: 1 },
      win
    );
    for (let i = 1; i <= 4; i++) {
      EventUtils.synthesizeMouseAtPoint(
        x + step * i,
        y,
        { type: "mousemove", buttons: 1 },
        win
      );
      Assert.equal(cell.clientWidth, widthBefore + step * i);
      await new Promise(r => win.requestAnimationFrame(r));
      for (const headerCell of headerCells) {
        if (!headerCell.hidden) {
          const splitterName = `--${headerCell.id}Splitter-width`;
          Assert.stringMatches(
            headerCell.style.getPropertyValue(splitterName),
            /^\d+px$/,
            `${headerCell.id} style should remember its width in pixels while resizing happens`
          );
        }
      }
    }
    EventUtils.synthesizeMouseAtPoint(
      x + change,
      y,
      { type: "mouseup", buttons: 1 },
      win
    );
    AccessibilityUtils.suppressClickHandling(false);
    for (const headerCell of headerCells) {
      if (!headerCell.hidden) {
        const splitterName = `--${headerCell.id}Splitter-width`;
        Assert.stringMatches(
          headerCell.style.getPropertyValue(splitterName),
          /^\d+(\.\d+)?%$/,
          `${headerCell.id} style should remember its width as a percentage after resizing completes`
        );
      }
    }
  }
  const widthBefore = headerButtons[2].closest("th").clientWidth;
  await resizeColumn(2, 20);
  checkHeaderVisibility([250, false, widthBefore + 20, true, false, true]);
  checkPersistedValue(
    "columns",
    `colour,sin:hidden,wonder:${widthBefore + 20},continent,dwarf:hidden,selected`
  );

  await resizeColumn(2, -60);
  checkHeaderVisibility([250, false, widthBefore - 40, true, false, true]);
  checkPersistedValue(
    "columns",
    `colour,sin:hidden,wonder:${widthBefore - 40},continent,dwarf:hidden,selected`
  );

  await resizeColumn(0, 32);
  checkHeaderVisibility([282, false, widthBefore - 40, true, false, true]);
  checkPersistedValue(
    "columns",
    `colour:282,sin:hidden,wonder:${widthBefore - 40},continent,dwarf:hidden,selected`
  );

  // Resizing a column back to the starting size won't forget the width.
  await resizeColumn(2, 40);
  checkHeaderVisibility([282, false, widthBefore, true, false, true]);
  checkPersistedValue(
    "columns",
    `colour:282,sin:hidden,wonder:${widthBefore},continent,dwarf:hidden,selected`
  );

  // Unless there's a default width.
  await resizeColumn(0, -32);
  checkHeaderVisibility([250, false, widthBefore, true, false, true]);
  checkPersistedValue(
    "columns",
    `colour,sin:hidden,wonder:${widthBefore},continent,dwarf:hidden,selected`
  );

  // Hide a resized column.
  await toggleColumn(
    "wonder",
    ["colour", "sin", "wonder", "continent", "dwarf", "selected"],
    [true, false, true, true, false, true]
  );
  checkHeaderVisibility([250, false, false, true, false, true]);
  checkPersistedValue(
    "columns",
    `colour,sin:hidden,wonder:${widthBefore}:hidden,continent,dwarf:hidden,selected`
  );

  // Show it again and check the size was restored.
  await toggleColumn(
    "wonder",
    ["colour", "sin", "wonder", "continent", "dwarf", "selected"],
    [true, false, false, true, false, true]
  );
  checkHeaderVisibility([250, false, widthBefore, true, false, true]);
  checkPersistedValue(
    "columns",
    `colour,sin:hidden,wonder:${widthBefore},continent,dwarf:hidden,selected`
  );

  // Restore columns.

  const restoreEvent = BrowserTestUtils.waitForEvent(
    document.body,
    "restore-columns",
    true
  );
  popupShown = BrowserTestUtils.waitForPopupEvent(pickerPopup, "shown");
  EventUtils.synthesizeMouseAtCenter(pickerButton, {}, win);
  await popupShown;
  checkPickerLabels([
    "colour",
    "sin",
    "wonder",
    "continent",
    "dwarf",
    "selected",
  ]);
  checkPickerState([true, false, true, true, false, true]);
  popupHidden = BrowserTestUtils.waitForPopupEvent(pickerPopup, "hidden");
  pickerPopup.activateItem(pickerPopup.querySelector("#restoreColumnOrder"));
  await popupHidden;
  await restoreEvent;

  checkPersistedValue("columns", "");
  checkHeaderLabels([
    "colour",
    "continent",
    "sin",
    "wonder",
    "dwarf",
    "selected",
  ]);
  checkHeaderVisibility([250, true, false, false, false, true]);
  checkPersistedValue("sortColumn", "colour");
  checkPersistedValue("sortDirection", "ascending");
  await new Promise(resolve => win.requestAnimationFrame(resolve));
  checkTableRows([
    ["blue", "asia", "", "", "", null],
    ["green", "australia", "", "", "", null],
    ["indigo", "europe", "", "", "", null],
    ["orange", "south america", "", "", "", null],
    ["red", "north america", "", "", "", null],
    ["violet", "africa", "", "", "", null],
    ["yellow", "antarctica", "", "", "", null],
  ]);

  pickerButton = headerRow.querySelector(".last-column .button-column-picker");
  popupShown = BrowserTestUtils.waitForPopupEvent(pickerPopup, "shown");
  EventUtils.synthesizeMouseAtCenter(pickerButton, {}, win);
  await popupShown;
  checkPickerLabels([
    "colour",
    "continent",
    "sin",
    "wonder",
    "dwarf",
    "selected",
  ]);
  checkPickerState([true, true, false, false, false, true]);
  popupHidden = BrowserTestUtils.waitForPopupEvent(pickerPopup, "hidden");
  pickerPopup.hidePopup();
  await popupHidden;

  // Alright, we've checked we can save a bunch of things. Let's check we can
  // restore them.

  Services.xulStore.removeDocument(url);
  Services.xulStore.setValue(
    url,
    "autoTree",
    "columns",
    "continent:300,dwarf:150:hidden,sin:100,wonder:hidden,colour:80,selected"
  );
  Services.xulStore.setValue(url, "autoTree", "sortColumn", "sin");
  Services.xulStore.setValue(url, "autoTree", "sortDirection", "descending");
  tab.browser.reload();
  await BrowserTestUtils.browserLoaded(tab.browser);
  await new Promise(resolve =>
    tab.browser.contentWindow.requestAnimationFrame(resolve)
  );

  win = tab.browser.contentWindow;
  doc = tab.browser.contentDocument;
  l10n = doc.l10n;
  tree = doc.getElementById("autoTree");
  table = tree.querySelector("table");
  headerRow = table.tHead.rows[0];
  pickerButton = headerRow.querySelector(".last-column .button-column-picker");
  pickerPopup = tree.querySelector(".menupopup-column-picker");

  checkHeaderLabels([
    "continent",
    "dwarf",
    "sin",
    "wonder",
    "colour",
    "selected",
  ]);
  // Width of colour column not used.
  checkHeaderVisibility([300, false, 100, false, true, true]);
  checkTableRows([
    ["antarctica", "", "wrath", "", "yellow", null],
    ["africa", "", "sloth", "", "violet", null],
    ["north america", "", "pride", "", "red", null],
    ["asia", "", "lust", "", "blue", null],
    ["south america", "", "greed", "", "orange", null],
    ["europe", "", "gluttony", "", "indigo", null],
    ["australia", "", "envy", "", "green", null],
  ]);

  await toggleColumn(
    "continent",
    ["continent", "dwarf", "sin", "wonder", "colour", "selected"],
    [true, false, true, false, true, true]
  );
  // Width of colour column not used.
  checkHeaderVisibility([false, false, 100, false, true, true]);
  checkPersistedValue(
    "columns",
    "continent:300:hidden,dwarf:150:hidden,sin:100,wonder:hidden,colour:80,selected"
  );

  await toggleColumn(
    "dwarf",
    ["continent", "dwarf", "sin", "wonder", "colour", "selected"],
    [false, false, true, false, true, true]
  );
  // Width of colour column not used.
  checkHeaderVisibility([false, 150, 100, false, true, true]);
  checkPersistedValue(
    "columns",
    "continent:300:hidden,dwarf:150,sin:100,wonder:hidden,colour:80,selected"
  );

  dragColumn(4, 1);
  checkHeaderLabels([
    "continent",
    "colour",
    "dwarf",
    "sin",
    "wonder",
    "selected",
  ]);
  // Width of sin column not used.
  checkHeaderVisibility([false, 80, 150, true, false, true]);
  checkPersistedValue(
    "columns",
    "continent:300:hidden,colour:80,dwarf:150,sin:100,wonder:hidden,selected"
  );

  // Check that the widget responds to changes in UI density.

  function checkDensity(expectedRowHeight) {
    const tableRows = table.tBodies[1].rows;
    for (let i = 0; i < 7; i++) {
      Assert.equal(tableRows[0].clientHeight, expectedRowHeight);
    }
  }

  checkDensity(22);
  UIDensity.registerWindow(win);
  UIDensity.setMode(UIDensity.MODE_TOUCH);
  checkDensity(32);
  UIDensity.setMode(UIDensity.MODE_COMPACT);
  checkDensity(18);
  UIDensity.setMode(UIDensity.MODE_NORMAL);
  checkDensity(22);

  // Try to change the columns after they've been set. This should fail.

  Assert.throws(
    () => (tree.defaultColumns = [{}]),
    /set only once/,
    "setting columns a second time should fail"
  );

  // Create a new widget and try to set up some bad columns. This should fail.

  const newTree = doc.createElement("auto-tree-view");
  Assert.throws(
    () => (newTree.defaultColumns = [{}]),
    /must have IDs/,
    "setting a column without an ID should fail"
  );
  Assert.throws(
    () => (newTree.defaultColumns = [{ id: "autoTree" }]),
    /unique within the document/,
    "setting a column ID that's already used should fail"
  );
  Assert.throws(
    () => (newTree.defaultColumns = [{ id: "column!" }]),
    /only safe characters/,
    "setting a column ID with an unsafe character should fail"
  );
  Assert.throws(
    () => (newTree.defaultColumns = [{ id: " column" }]),
    /only safe characters/,
    "setting a column ID with white space should fail"
  );

  tabmail.closeTab(tab);
  Services.xulStore.removeDocument(url);
});

add_task(async function testHierarchy() {
  await SpecialPowers.pushPrefEnv({
    set: [["ui.prefersReducedMotion", 0]],
  });

  const url = getRootDirectory(gTestPath) + "files/autoTreeViewLevels.xhtml";
  const tab = tabmail.openTab("contentTab", { url });

  await BrowserTestUtils.browserLoaded(tab.browser, false, url);
  await SimpleTest.promiseFocus(tab.browser);
  // This test misbehaves if started immediately. Probably something to do
  // with it being the first test in a folder.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 1000));

  const win = tab.browser.contentWindow;
  const doc = tab.browser.contentDocument;
  const tree = doc.getElementById("autoTree");
  const table = tree.querySelector("table");
  const tableRows = table.tBodies[1].rows;

  // When expanding or collapsing a row, only the twisty for that row should
  // animate, and no checkboxes should fire a "change" event.
  // The row (3) used here has two children, and below it is an expanded row
  // two rows above a collapsed row (19). The collapsed class on that <tr>
  // element is toggled, but this should not cause animation of the twisty.

  const twistyTransitions = [];
  function onTransition(event) {
    if (event.target.matches(".twisty-icon")) {
      twistyTransitions.push(event.target.closest("tr").id);
    }
  }
  table.addEventListener("transitionend", onTransition);

  const checkboxChanges = [];
  function onChange(event) {
    if (event.target.matches(`input[type="checkbox"]`)) {
      checkboxChanges.push(event.target.closest("tr").id);
    }
  }
  table.addEventListener("change", onChange);

  async function expandOrCollapse(index) {
    Assert.equal(twistyTransitions.length, 0, "no transitions before click");
    Assert.equal(checkboxChanges.length, 0, "no checkbox changes before click");
    EventUtils.synthesizeMouseAtCenter(
      tree.getRowAtIndex(index).querySelector(".twisty"),
      {},
      win
    );
    // Don't wait for an event, we want to capture _any_ events that happen.
    // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
    await new Promise(resolve => setTimeout(resolve, 500));
    await TestUtils.waitForTick();
    Assert.deepEqual(
      twistyTransitions,
      [`autoTree-row${index}`],
      "only one transition"
    );
    Assert.equal(checkboxChanges.length, 0, "no checkbox changes");
    twistyTransitions.length = 0;
  }

  function checkRow(index, place, level, setSize, posInSet, expanded) {
    Assert.equal(
      tableRows[index].id,
      `autoTree-row${index}`,
      `row ${index} id`
    );
    Assert.equal(
      tableRows[index].textContent,
      place,
      `row ${index} textContent`
    );
    Assert.equal(tableRows[index].ariaLevel, level, `row ${index} ariaLevel`);
    Assert.equal(
      tableRows[index].ariaSetSize,
      setSize,
      `row ${index} ariaSetSize`
    );
    Assert.equal(
      tableRows[index].ariaPosInSet,
      posInSet,
      `row ${index} ariaPosInSet`
    );
    Assert.equal(
      tableRows[index].ariaExpanded,
      expanded,
      `row ${index} ariaExpanded`
    );
  }

  function checkCheckboxes(expected) {
    Assert.deepEqual(
      Array.from(
        table.querySelectorAll(`tr:has(input[type="checkbox"]:checked)`),
        tr => tr.textContent
      ),
      expected,
      "checkboxes correctly checked"
    );
  }

  info("initial state");
  Assert.equal(tableRows.length, 23, "initial row count");
  checkRow(0, "north america", 1, 7, 1, "true");
  checkRow(1, "canada", 2, 1, 1, "true");
  checkRow(2, "alberta", 3, 13, 1, null);
  checkRow(3, "british columbia", 3, 13, 2, "false");
  checkRow(17, "australia", 1, 7, 4, "false");
  checkRow(22, "africa", 1, 7, 7, null);

  checkCheckboxes([
    "canada",
    "british columbia",
    "quebec",
    "australia",
    "asia",
    "europe",
    "ireland",
    "united kingdom",
  ]);

  info("expanding row 3");
  await expandOrCollapse(3);
  Assert.equal(tableRows.length, 25, "row count after expand");
  checkRow(3, "british columbia", 3, 13, 2, "true");
  checkRow(4, "vancouver", 4, 2, 1, null);
  checkRow(5, "victoria", 4, 2, 2, null);
  checkRow(17, "south america", 1, 7, 2, null);
  checkRow(24, "africa", 1, 7, 7, null);

  checkCheckboxes([
    "canada",
    "british columbia",
    "vancouver",
    "quebec",
    "australia",
    "asia",
    "europe",
    "ireland",
    "united kingdom",
  ]);

  info("collapsing row 3");
  await expandOrCollapse(3);
  Assert.equal(tableRows.length, 23, "row count after collapse");
  checkRow(17, "australia", 1, 7, 4, "false");
  checkRow(22, "africa", 1, 7, 7, null);

  checkCheckboxes([
    "canada",
    "british columbia",
    "quebec",
    "australia",
    "asia",
    "europe",
    "ireland",
    "united kingdom",
  ]);

  // The children of this row are loaded asynchronously. First check that when
  // it expands, the rows where its children would be are cleared.

  info("expanding row 18");
  await expandOrCollapse(18);
  Assert.equal(tableRows.length, 25, "row count after expand");
  checkRow(18, "asia", 1, 7, 5, "true");
  checkRow(19, "", 2, 2, 1, null);
  checkRow(20, "", 2, 2, 2, null);
  checkRow(21, "europe", 1, 7, 6, "true");

  // Now load the child row data.

  info("loading row data");
  win.rowDataReady();
  await TestUtils.waitForTick();
  Assert.equal(tableRows.length, 25, "row count after load");
  checkRow(19, "japan", 2, 2, 1, null);
  checkRow(20, "singapore", 2, 2, 2, null);

  checkCheckboxes([
    "canada",
    "british columbia",
    "quebec",
    "australia",
    "asia",
    "singapore",
    "europe",
    "ireland",
    "united kingdom",
  ]);

  tabmail.closeTab(tab);
  Services.xulStore.removeDocument(url);
});

/**
 * Tests that resizing the widget horizontally correctly resizes the columns
 * to fit.
 */
add_task(async function testResize() {
  const url = getRootDirectory(gTestPath) + "files/autoTreeView.xhtml";
  const tab = tabmail.openTab("contentTab", { url });

  await BrowserTestUtils.browserLoaded(tab.browser, false, url);
  await SimpleTest.promiseFocus(tab.browser);

  const win = tab.browser.contentWindow;
  const doc = tab.browser.contentDocument;
  const tree = doc.getElementById("autoTree");
  const table = tree.querySelector("table");

  const headerRow = table.tHead.rows[0];
  const colourCell = headerRow.querySelector("th#colour");
  const continentCell = headerRow.querySelector("th#continent");
  const selectedCell = headerRow.querySelector("th#selected");

  Assert.equal(
    tree.clientWidth,
    640,
    "sanity check, the table is the expected width"
  );
  Assert.equal(
    colourCell.clientWidth,
    250,
    "sanity check, the colour column is the expected width"
  );
  Assert.equal(
    continentCell.clientWidth,
    290,
    "sanity check, the continent column is the expected width"
  );
  Assert.equal(
    selectedCell.clientWidth,
    100,
    "sanity check, the selected column is the expected width"
  );

  // Check that the relative widths have been correctly calculated and
  // remembered. Checking the actual remembered values is not the point of
  // this test, but we know what they are so we might as well.

  Assert.equal(
    colourCell.style.getPropertyValue("--colourSplitter-width"),
    `${25000 / 640}%`,
    "the colour column's width should be remembered as the correct percentage"
  );
  Assert.equal(
    continentCell.style.getPropertyValue("--continentSplitter-width"),
    `${29000 / 640}%`,
    "the continent column's width should be remembered as the correct percentage"
  );
  Assert.equal(
    selectedCell.style.getPropertyValue("--selectedSplitter-width"),
    `${10000 / 640}%`,
    "the selected column's width should be remembered as the correct percentage"
  );

  // Assert.equal, but not quite. Not using Math.round in case the layout
  // engine does something slightly weird with the fractions of pixels.
  function assertNearEnough(expected, actual, message) {
    Assert.report(
      Math.abs(expected - actual) > 1,
      expected,
      actual,
      message,
      "~="
    );
  }

  for (const width of [650, 660, 680, 720, 800]) {
    info(`expanding the widget to ${width} pixels`);
    tree.style.width = `${width}px`;
    await new Promise(resolve => win.requestAnimationFrame(resolve));
    assertNearEnough(
      colourCell.clientWidth,
      (250 * width) / 640,
      "colour column should have scaled to fit the expanded widget"
    );
    assertNearEnough(
      continentCell.clientWidth,
      (290 * width) / 640,
      "continent column should have scaled to fit the expanded widget"
    );
    assertNearEnough(
      selectedCell.clientWidth,
      (100 * width) / 640,
      "selected column should have scaled to fit the expanded widget"
    );
  }

  for (const width of [640, 630, 620, 600, 560, 480]) {
    info(`shrinking the widget to ${width} pixels`);
    tree.style.width = `${width}px`;
    await new Promise(resolve => win.requestAnimationFrame(resolve));
    assertNearEnough(
      colourCell.clientWidth,
      (250 * width) / 640,
      "colour column should have scaled to fit the shrunken widget"
    );
    assertNearEnough(
      continentCell.clientWidth,
      (290 * width) / 640,
      "continent column should have scaled to fit the shrunken widget"
    );
    assertNearEnough(
      selectedCell.clientWidth,
      (100 * width) / 640,
      "selected column should have scaled to fit the shrunken widget"
    );
  }

  tabmail.closeTab(tab);
  Services.xulStore.removeDocument(url);
});

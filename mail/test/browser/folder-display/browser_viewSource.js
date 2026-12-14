/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that view-source content can be reloaded to change encoding.
 */

"use strict";

var { be_in_folder, create_folder, get_about_message, select_click_row } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
  );
var { click_menus_in_sequence, promise_new_window } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/WindowHelpers.sys.mjs"
  );

var folder;

// Message content as stored in the message folder. Non-ASCII characters as
// escape codes for clarity.
var contentLatin1 = "Testar, ett tv\xE5 tre.";
var contentUTF8 = "Testar, ett tv\xC3\xA5 tre.";
// Message content as it should be displayed to the user.
var contentReadable = "Testar, ett två tre.";
// UTF-8 content displayed as Latin1.
var contentGarbled = "Testar, ett tvÃ¥ tre.";
// Latin1 content displayed as UTF-8.
var contentReplaced = "Testar, ett tv� tre.";

add_setup(async function () {
  folder = await create_folder("viewsource");
  addToFolder("ISO-8859-1 header/ISO-8859-1 body", "ISO-8859-1", contentLatin1);
  addToFolder("ISO-8859-1 header/UTF-8 body", "ISO-8859-1", contentUTF8);
  addToFolder("UTF-8 header/ISO-8859-1 body", "UTF-8", contentLatin1);
  addToFolder("UTF-8 header/UTF-8 body", "UTF-8", contentUTF8);

  await be_in_folder(folder);
});

registerCleanupFunction(() => {
  folder.deleteSelf(false);
});

/** Header matches the body. Should be readable in both places. */
add_task(async function latin1Header_with_latin1Body() {
  await subtest(0, contentReadable, contentReadable);
});
/** Header doesn't match the body. Unicode characters should be displayed. */
add_task(async function latin1Header_with_utf8Body() {
  await subtest(1, contentGarbled, contentGarbled);
});
/**
 * Header doesn't match the body. Unreadable characters should be replaced
 * in both places, but the view-source display defaults to windows-1252.
 */
add_task(async function utf8Header_with_latin1Body() {
  await subtest(2, contentReplaced, contentReadable);
});
/**
 * Header matches the body. Should be readable in both places, but the
 * view-source display defaults to windows-1252.
 */
add_task(async function utf8Header_with_utf8Body() {
  await subtest(3, contentReadable, contentGarbled);
});

/** Wrap Long Lines should toggle wrapping when the window opens wrapped. */
add_task(async function toggleWrappingFromOn() {
  await SpecialPowers.pushPrefEnv({
    set: [["view_source.wrap_long_lines", true]],
  });
  await select_click_row(0, AccessibilityUtils);

  const viewSourcePromise = promise_new_window("navigator:view-source");
  EventUtils.synthesizeKey("U", { shiftKey: false, accelKey: true });
  const viewSourceWin = await viewSourcePromise;
  const browser = viewSourceWin.document.getElementById("content");
  await TestUtils.waitForCondition(
    () => browser.contentDocument.querySelector("pre") != null,
    "Timeout waiting for the view-source document to load."
  );
  const pre = browser.contentDocument.querySelector("pre");
  const command = viewSourceWin.document.getElementById("cmd_wrapLongLines");
  Assert.equal(
    browser.contentWindow.getComputedStyle(pre).whiteSpace,
    "pre-wrap",
    "Source should be wrapped when the window opens with wrapping on"
  );

  command.doCommand();
  Assert.ok(
    !Services.prefs.getBoolPref("view_source.wrap_long_lines"),
    "Pref should be off after turning wrapping off"
  );
  await TestUtils.waitForCondition(
    () => browser.contentWindow.getComputedStyle(pre).whiteSpace == "pre",
    "Source should not be wrapped after turning wrapping off"
  );

  await BrowserTestUtils.closeWindow(viewSourceWin);
  await SpecialPowers.popPrefEnv();
});

/** Wrap Long Lines should stay checked in the next window after turning it on. */
add_task(async function wrapLongLinesMenuItem() {
  await SpecialPowers.pushPrefEnv({
    set: [["view_source.wrap_long_lines", false]],
  });
  await select_click_row(0, AccessibilityUtils);

  let viewSourceWin = await openViewSource();
  let viewMenu = viewSourceWin.document.getElementById("menu_view");
  EventUtils.synthesizeMouseAtCenter(viewMenu, {}, viewSourceWin);
  await BrowserTestUtils.waitForPopupEvent(viewMenu.menupopup, "shown");
  let menuItem = viewSourceWin.document.getElementById("menu_wrapLongLines");
  Assert.ok(
    !menuItem.hasAttribute("checked"),
    "Wrap Long Lines should be unchecked when the window opens with wrapping off"
  );
  viewMenu.menupopup.activateItem(menuItem);
  await BrowserTestUtils.waitForPopupEvent(viewMenu.menupopup, "hidden");
  Assert.ok(
    Services.prefs.getBoolPref("view_source.wrap_long_lines"),
    "Pref should be on after turning wrapping on"
  );
  await BrowserTestUtils.closeWindow(viewSourceWin);

  viewSourceWin = await openViewSource();
  viewMenu = viewSourceWin.document.getElementById("menu_view");
  EventUtils.synthesizeMouseAtCenter(viewMenu, {}, viewSourceWin);
  await BrowserTestUtils.waitForPopupEvent(viewMenu.menupopup, "shown");
  menuItem = viewSourceWin.document.getElementById("menu_wrapLongLines");
  Assert.ok(
    menuItem.hasAttribute("checked"),
    "Wrap Long Lines should be checked in the next window after turning wrapping on"
  );
  viewMenu.menupopup.hidePopup();
  await BrowserTestUtils.waitForPopupEvent(viewMenu.menupopup, "hidden");
  await BrowserTestUtils.closeWindow(viewSourceWin);
  await SpecialPowers.popPrefEnv();
}).skip(AppConstants.platform == "macosx"); // Can't click menu bar on Mac.

function addToFolder(subject, charset, body) {
  const msgId = Services.uuid.generateUUID() + "@invalid";

  const source =
    "X-Mozilla-Status: 0001\n" +
    "X-Mozilla-Status2: 00000000\n" +
    "Message-ID: <" +
    msgId +
    ">\n" +
    "Date: Wed, 11 Jun 2008 20:32:02 -0400\n" +
    "From: Tester <tests@mozillamessaging.invalid>\n" +
    "MIME-Version: 1.0\n" +
    "To: anna@example.com\n" +
    `Subject: ${subject}` +
    "\n" +
    `Content-Type: text/plain; charset=${charset}\n` +
    "Content-Transfer-Encoding: 8bit\n" +
    "\n" +
    body +
    "\n";

  folder.QueryInterface(Ci.nsIMsgLocalMailFolder);
  folder.addMessage(source);

  return folder.msgDatabase.getMsgHdrForMessageID(msgId);
}

/**
 * Open view-source for the selected message and wait for it to load.
 *
 * @returns {Promise<Window>} The view-source window.
 */
async function openViewSource() {
  const viewSourcePromise = promise_new_window("navigator:view-source");
  EventUtils.synthesizeKey("U", { shiftKey: false, accelKey: true });
  const viewSourceWin = await viewSourcePromise;
  await TestUtils.waitForCondition(
    () =>
      viewSourceWin.document
        .getElementById("content")
        .contentDocument.querySelector("pre") != null,
    "Timeout waiting for the view-source document to load."
  );
  return viewSourceWin;
}

async function subtest(row, expectedDisplayed, expectedSource) {
  await select_click_row(row, AccessibilityUtils);

  const aboutMessage = get_about_message();
  await SpecialPowers.spawn(
    aboutMessage.getMessagePaneBrowser(),
    [expectedDisplayed],
    function (expected) {
      const displayContent = content.document.body.textContent;
      Assert.stringContains(
        displayContent,
        expected,
        "Message content must include the readable text"
      );
      Assert.equal(content.docShell.charset, "UTF-8");
    }
  );

  const viewSourceWin = await openViewSource();

  let source =
    viewSourceWin.document.getElementById("content").contentDocument.body
      .textContent;
  Assert.stringContains(
    source,
    expectedSource,
    "View source must contain the readable text"
  );

  const theContent = viewSourceWin.document.getElementById("content");

  // Click the new window to make it receive further events properly.
  EventUtils.synthesizeMouseAtCenter(theContent, {}, theContent.documentGlobal);
  await new Promise(resolve => setTimeout(resolve));

  // We can't use the menu on macOS.
  if (AppConstants.platform != "macosx") {
    const doc = theContent.contentDocument;

    const menuView = viewSourceWin.document.getElementById("menu_view");
    EventUtils.synthesizeMouseAtCenter(menuView, {}, menuView.documentGlobal);
    await BrowserTestUtils.waitForPopupEvent(
      viewSourceWin.document.getElementById("viewmenu-popup"),
      "shown"
    );

    Assert.equal(
      viewSourceWin.document.getElementById("repair-text-encoding").disabled,
      expectedSource == contentReadable
    );

    await click_menus_in_sequence(
      viewSourceWin.document.getElementById("viewmenu-popup"),
      [{ id: "repair-text-encoding" }]
    );

    if (expectedSource != contentReadable) {
      await TestUtils.waitForCondition(
        () =>
          viewSourceWin.document.getElementById("content").contentDocument !=
            doc &&
          viewSourceWin.document
            .getElementById("content")
            .contentDocument.querySelector("pre") != null,
        "Timeout waiting utf-8 encoded view-source document to load."
      );

      source =
        viewSourceWin.document.getElementById("content").contentDocument.body
          .textContent;
      Assert.stringContains(
        source,
        contentReadable,
        "View source must contain the readable text"
      );
    }
  }

  // Check the context menu while were here.
  const contextMenu = viewSourceWin.document.getElementById(
    "viewSourceContextMenu"
  );
  await BrowserTestUtils.synthesizeMouseAtCenter(
    "body",
    { type: "contextmenu" },
    theContent
  );
  await BrowserTestUtils.waitForPopupEvent(contextMenu, "shown");

  const actualItems = [];
  for (const item of contextMenu.children) {
    if (item.localName == "menuitem" && !item.hidden) {
      actualItems.push(item.id);
    }
  }
  Assert.deepEqual(actualItems, [
    "cMenu_copy",
    "cMenu_selectAll",
    "cMenu_find",
    "cMenu_findAgain",
  ]);
  contextMenu.hidePopup();
  await BrowserTestUtils.waitForPopupEvent(contextMenu, "hidden");

  await BrowserTestUtils.closeWindow(viewSourceWin);
}

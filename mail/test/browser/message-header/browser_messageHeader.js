/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test functionality in the message header.
 */

"use strict";

var {
  create_address_book,
  create_mailing_list,
  ensure_no_card_exists,
  get_cards_in_all_address_books_for_email,
  get_mailing_list_from_address_book,
} = ChromeUtils.importESModule(
  "resource://testing-common/mail/AddressBookHelpers.sys.mjs"
);
var {
  assert_selected_and_displayed,
  be_in_folder,
  close_popup,
  create_folder,
  get_about_3pane,
  get_about_message,
  select_click_row,
  select_none,
  wait_for_message_display_completion,
} = ChromeUtils.importESModule(
  "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
);
const { ensure_cards_view, ensure_table_view } = ChromeUtils.importESModule(
  "resource://testing-common/MailViewHelpers.sys.mjs"
);
var { add_message_to_folder, create_message, msgGen } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/MessageInjectionHelpers.sys.mjs"
  );

const { MockExternalProtocolService } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MockExternalProtocolService.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

const about3Pane = get_about_3pane();
const aboutMessage = get_about_message();

const LINES_PREF = "mailnews.headers.show_n_lines_before_more";

// Used to get the accessible object for a DOM node.
var gAccService = Cc["@mozilla.org/accessibilityService;1"].getService(
  Ci.nsIAccessibilityService
);

var folder;
var folderMore;
var gInterestingMessage;

add_setup(async function () {
  folder = await create_folder("MessageWindowA");
  folderMore = await create_folder("MesageHeaderMoreButton");

  // Create a message that has the interesting headers that commonly shows up in
  // the message header pane for testing.
  gInterestingMessage = create_message({
    cc: msgGen.makeNamesAndAddresses(20),
    subject:
      "This is a really, really, really, really, really, really, really, really, long subject.",
    clobberHeaders: {
      Newsgroups: "alt.test",
      "Reply-To": "J. Doe <j.doe@momo.invalid>",
      "Content-Base": "https://example.com/",
      Bcc: "Richard Roe <richard.roe@momo.invalid>",
    },
  });

  await add_message_to_folder([folder], gInterestingMessage);

  // Create a message that has multiple to and cc addresses.
  const msgMore1 = create_message({
    to: msgGen.makeNamesAndAddresses(40),
    cc: msgGen.makeNamesAndAddresses(40),
  });
  await add_message_to_folder([folderMore], msgMore1);

  // Create a message that has multiple to and cc addresses.
  const msgMore2 = create_message({
    to: msgGen.makeNamesAndAddresses(20),
    cc: msgGen.makeNamesAndAddresses(20),
  });
  await add_message_to_folder([folderMore], msgMore2);

  // Create a regular message with one recipient.
  const msg = create_message();
  await add_message_to_folder([folder], msg);

  // Create an additional message that will be deleted.
  const msg2 = create_message();
  await add_message_to_folder([folder], msg2);

  // Some of these tests critically depends on the window width, collapse
  // everything that might be in the way.
  document.getElementById("tabmail").currentTabInfo.folderPaneVisible = false;

  // Disable animations on the panel, so that we don't have to deal with
  // async openings. The panel is lazy-loaded, so it needs to be referenced
  // this way rather than finding it in the DOM.
  aboutMessage.editContactInlineUI.panel.setAttribute("animate", false);
  await ensure_table_view(document);

  registerCleanupFunction(async () => {
    await ensure_cards_view(document);
    // Delete created folder.
    folder.deleteSelf(false);
    folderMore.deleteSelf(false);

    // Restore animation to the contact panel.
    aboutMessage.document
      .getElementById("editContactPanel")
      .removeAttribute("animate");
  });
});

/**
 * Helper function that takes an array of header recipients elements and
 * returns the last one in the list that is not hidden. Returns null if no
 * such element exists.
 *
 * @param {HTMLOListElement} recipientsList - The list element containing all
 *   recipient addresses.
 */
function get_last_visible_address(recipientsList) {
  const last = recipientsList.childNodes[recipientsList.childNodes.length - 1];
  // Avoid returning the "more" button.
  if (last.classList.contains("show-more-recipients")) {
    return recipientsList.childNodes[recipientsList.childNodes.length - 2];
  }
  return last;
}

add_task(async function test_add_tag_with_really_long_label() {
  await be_in_folder(folder);
  await ensure_table_view(document);

  // Select the first message, which will display it.
  const curMessage = await select_click_row(-1, AccessibilityUtils);

  await assert_selected_and_displayed(window, curMessage);

  const topLabel = aboutMessage.document.getElementById("expandedfromLabel");
  const bottomLabel = aboutMessage.document.getElementById(
    "expandedsubjectLabel"
  );
  if (topLabel.clientWidth != bottomLabel.clientWidth) {
    throw new Error(
      `Header columns have different widths! ${topLabel.clientWidth} != ${bottomLabel.clientWidth}`
    );
  }
  const defaultWidth = topLabel.clientWidth;

  // Make the tags label really long.
  const tagsLabel = aboutMessage.document.getElementById("expandedtagsLabel");
  const oldTagsValue = tagsLabel.value;
  tagsLabel.value = "taaaaaaaaaaaaaaaaaags";
  if (topLabel.clientWidth != bottomLabel.clientWidth) {
    tagsLabel.value = oldTagsValue;
    throw new Error(
      `Header columns have different widths! ${topLabel.clientWidth} != ${bottomLabel.clientWidth}`
    );
  }

  if (topLabel.clientWidth != defaultWidth) {
    tagsLabel.value = oldTagsValue;
    throw new Error(
      `Header columns changed width! ${topLabel.clientWidth} != ${defaultWidth}`
    );
  }

  const fromRow = aboutMessage.document.getElementById("expandedfromRow");
  // Add the first tag, and make sure that the label are the same length.
  fromRow.focus();
  EventUtils.synthesizeKey("1", {}, aboutMessage);
  if (topLabel.clientWidth != bottomLabel.clientWidth) {
    tagsLabel.value = oldTagsValue;
    throw new Error(
      `Header columns have different widths! ${topLabel.clientWidth} != ${bottomLabel.clientWidth}`
    );
  }

  if (topLabel.clientWidth == defaultWidth) {
    tagsLabel.value = oldTagsValue;
    throw new Error(
      `Header columns didn't change width! ${topLabel.clientWidth} == ${defaultWidth}`
    );
  }

  // Remove the tag and put it back so that the a11y label gets regenerated
  // with the normal value rather than "taaaaaaaags".
  tagsLabel.value = oldTagsValue;
  fromRow.focus();
  EventUtils.synthesizeKey("1", {}, aboutMessage);
  fromRow.focus();
  EventUtils.synthesizeKey("1", {}, aboutMessage);
}).skip();

/**
 * Data and methods for a space.
 *
 * @typedef {object} HeaderInfo
 * @property {string} name - Used for pretty-printing in exceptions.
 * @property {Function} element - A callback returning the DOM
 *   element with the data.
 * @property {Function} expectedName - A callback returning the expected value
 *   of the accessible name of the DOM element.
 */
/**
 * List all header rows that we want to test.
 *
 * @type {HeaderInfo[]}
 */
const headersToTest = [
  {
    name: "Subject",
    element() {
      return aboutMessage.document.getElementById("expandedsubjectBox");
    },
    expectedName(element) {
      return `${
        aboutMessage.document.getElementById("expandedsubjectLabel").value
      }: ${element.value.textContent}`;
    },
  },
  {
    name: "Content-Base",
    element() {
      return aboutMessage.document.getElementById("expandedcontent-baseBox");
    },
    expectedName(element) {
      return `${
        aboutMessage.document.getElementById("expandedcontent-baseLabel").value
      }: ${element.value.textContent}`;
    },
  },
];

/**
 * Use the information from HeaderInfo to verify that screen readers will do the
 * right thing with the given message header.
 *
 * @param {HeaderInfo} header - The HeaderInfo data type object.
 */
async function verify_header_a11y(header) {
  const element = header.element();
  Assert.notEqual(
    element,
    null,
    `element not found for header '${header.name}'`
  );

  let headerAccessible;
  await TestUtils.waitForCondition(
    () => (headerAccessible = gAccService.getAccessibleFor(element)) != null,
    `didn't find accessible element for header '${header.name}'`
  );

  const expectedName = header.expectedName(element);
  Assert.equal(
    headerAccessible.name,
    expectedName,
    `headerAccessible.name for ${header.name} ` +
      `was '${headerAccessible.name}'; expected '${expectedName}'`
  );
}

/**
 * Test the accessibility attributes of the various message headers.
 *
 * INFO: The gInterestingMessage has no tags until after
 * test_add_tag_with_really_long_label, so ensure it runs after that one.
 */
add_task(async function test_a11y_attrs() {
  await be_in_folder(folder);
  // Convert the SyntheticMessage gInterestingMessage into an actual nsIMsgDBHdr
  // XPCOM message.
  const hdr = folder.msgDatabase.getMsgHdrForMessageID(
    gInterestingMessage.messageId
  );
  // Select and open the interesting message.
  const curMessage = await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(hdr, false),
    AccessibilityUtils
  );
  // Make sure it loads.
  await assert_selected_and_displayed(window, curMessage);
  // Test all the headers with this message.
  headersToTest.forEach(verify_header_a11y);
});

/**
 * Test that the message header toolbar has one tab stop, whichever buttons were
 * shown for the previous messages.
 */
add_task(async function test_toolbarHasOneTabStop() {
  await be_in_folder(folder);
  const newsgroupHdr = folder.msgDatabase.getMsgHdrForMessageID(
    gInterestingMessage.messageId
  );
  const regularHdr = [...folder.messages].find(
    hdr => hdr.messageId != newsgroupHdr.messageId
  );
  const toolbar = aboutMessage.document.getElementById("header-view-toolbar");
  const steps = [
    {
      name: "regular",
      hdr: regularHdr,
      firstButton: "#hdrReplyToSenderButton",
    },
    {
      name: "newsgroup",
      hdr: newsgroupHdr,
      firstButton: "#hdrFollowupButton > toolbarbutton",
    },
    {
      name: "second regular",
      hdr: regularHdr,
      firstButton: "#hdrReplyToSenderButton",
    },
  ];
  for (const { name, hdr, firstButton } of steps) {
    const message = await select_click_row(
      about3Pane.gDBView.findIndexOfMsgHdr(hdr, false),
      AccessibilityUtils
    );
    await assert_selected_and_displayed(window, message);

    // Move back from the first field after the toolbar.
    aboutMessage.document.getElementById("fromRecipient0").focus();
    EventUtils.synthesizeKey("KEY_Tab", { shiftKey: true }, aboutMessage);
    Assert.equal(
      Services.focus.focusedElement,
      toolbar.querySelector(firstButton),
      `Shift+Tab should focus the first button for the ${name} message`
    );
    EventUtils.synthesizeKey("KEY_Tab", { shiftKey: true }, aboutMessage);
    Assert.ok(
      !toolbar.contains(Services.focus.focusedElement),
      `Another Shift+Tab should leave the toolbar for the ${name} message`
    );
  }
}).skip(AppConstants.platform == "macosx");

/**
 * Test the keyboard accessibility of the toolbarbuttons on the message header.
 */
add_task(async function enter_msg_hdr_toolbar() {
  await be_in_folder(folder);
  // Convert the SyntheticMessage gInterestingMessage into an actual nsIMsgDBHdr
  // XPCOM message.
  const hdr = folder.msgDatabase.getMsgHdrForMessageID(
    gInterestingMessage.messageId
  );
  // Select and open the interesting message.
  const curMessage = await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(hdr, false),
    AccessibilityUtils
  );
  // Make sure it loads.
  await assert_selected_and_displayed(window, curMessage);

  // Some buttons may be disabled, for example for feed messages.
  const archiveButton =
    aboutMessage.document.getElementById("hdrArchiveButton");
  archiveButton.disabled = true;

  const BUTTONS_SELECTOR = `toolbarbutton:not([hidden],[disabled],[is="toolbarbutton-menu-button"]), toolbaritem[id="hdrSmartReplyButton"]>toolbarbutton:not([hidden])>dropmarker, button:not([hidden])`;
  const headerToolbar = aboutMessage.document.getElementById(
    "header-view-toolbar"
  );
  const headerButtons = headerToolbar.querySelectorAll(BUTTONS_SELECTOR);

  function isButtonFocused(button) {
    return (
      button == aboutMessage.document.activeElement ||
      button.contains(aboutMessage.document.activeElement)
    );
  }

  function assertButtonFocused(button, message) {
    Assert.ok(isButtonFocused(button), message);
  }

  function synthesizeKeyInFocusedWindow(key, modifiers = {}) {
    EventUtils.synthesizeKey(
      key,
      modifiers,
      Services.focus.focusedWindow || about3Pane
    );
  }

  function synthesizeKeyInMessageHeader(key, modifiers = {}) {
    EventUtils.synthesizeKey(key, modifiers, aboutMessage);
  }

  // Create an array of all the menu popups on message header.
  const msgHdrMenupopups = headerToolbar.querySelectorAll(".no-icon-menupopup");
  let menupopupToOpen, msgHdrActiveElement;

  // Reach the message header toolbar from the keyboard. Focusable pane
  // splitters may be between the selected message and the message pane.
  for (let i = 0; i < 5 && !isButtonFocused(headerButtons[0]); i++) {
    synthesizeKeyInFocusedWindow("KEY_Tab");
  }
  assertButtonFocused(
    headerButtons[0],
    "focused on first msgHdr toolbar button"
  );

  // Simulate the Arrow Right keypress to make sure the correct button gets the
  // focus.
  for (let i = 1; i < headerButtons.length; i++) {
    const previousElement = headerButtons[i - 1];
    synthesizeKeyInMessageHeader("KEY_ArrowRight");
    assertButtonFocused(headerButtons[i], "The next button is focused");
    Assert.ok(
      headerButtons[i].tabIndex == 0 && previousElement.tabIndex == -1,
      "The roving tab index was updated"
    );
    msgHdrActiveElement = headerButtons[i];

    // Simulate Enter and Space keypress events to ensure the menus in the
    // message header buttons area are keyboard accessible.
    if (
      msgHdrActiveElement.hasAttribute("type") &&
      msgHdrActiveElement.getAttribute("type") == "menu"
    ) {
      const parentID = msgHdrActiveElement.parentElement.id;
      for (const menupopup of msgHdrMenupopups) {
        if (
          menupopup.id.replace("Dropdown", "") ==
            parentID.replace("Button", "") ||
          menupopup.id.replace("Popup", "") ==
            msgHdrActiveElement.id.replace("Button", "")
        ) {
          menupopupToOpen = menupopup;
        }
      }

      const menupopupOpenEnterPromise = BrowserTestUtils.waitForEvent(
        menupopupToOpen,
        "popupshown"
      );
      synthesizeKeyInMessageHeader("KEY_Enter");
      await menupopupOpenEnterPromise;

      const menupopupClosePromise = BrowserTestUtils.waitForEvent(
        menupopupToOpen,
        "popuphidden"
      );
      synthesizeKeyInMessageHeader("KEY_Escape");
      await menupopupClosePromise;

      assertButtonFocused(msgHdrActiveElement, "The correct button is focused");

      const menupopupOpenSpacePromise = BrowserTestUtils.waitForEvent(
        menupopupToOpen,
        "popupshown"
      );
      // Simulate Space keypress.
      synthesizeKeyInMessageHeader(" ");
      await menupopupOpenSpacePromise;

      const menupopupCloseSpacePromise = BrowserTestUtils.waitForEvent(
        menupopupToOpen,
        "popuphidden"
      );
      synthesizeKeyInMessageHeader("KEY_Escape");
      await menupopupCloseSpacePromise;

      assertButtonFocused(
        msgHdrActiveElement,
        "The correct button is focused after opening and closing the menupopup"
      );
    }
  }

  // Simulate the Arrow Left keypress to make sure the correct button gets the
  // focus.
  for (let i = headerButtons.length - 2; i > -1; i--) {
    const previousElement = headerButtons[i + 1];
    synthesizeKeyInMessageHeader("KEY_ArrowLeft");
    assertButtonFocused(headerButtons[i], "The previous button is focused");
    Assert.ok(
      headerButtons[i].tabIndex == 0 && previousElement.tabIndex == -1,
      "The roving tab index was updated"
    );
  }
  synthesizeKeyInMessageHeader("KEY_Tab");
  const fromRecipient = aboutMessage.document.getElementById("fromRecipient0");
  Assert.ok(
    fromRecipient.contains(aboutMessage.document.activeElement),
    "The sender is now focused"
  );

  archiveButton.disabled = false;
}).skip(AppConstants.platform == "macosx");

/**
 * Test that various header toolbar buttons don't change focus when being
 * clicked.
 */
add_task(async function test_focus_after_button_click() {
  // Start on the additional message that will be deleted.
  const message = await select_click_row(-3, AccessibilityUtils);

  // Make sure it loads.
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, message);

  const clickButtonAndCheckFocus = async (id, messageChanges) => {
    const focusedBefore = Services.focus.focusedElement;
    EventUtils.synthesizeMouseAtCenter(
      aboutMessage.document.getElementById(id),
      {},
      aboutMessage
    );
    if (messageChanges) {
      await wait_for_message_display_completion(window);
    }
    Assert.equal(
      focusedBefore,
      Services.focus.focusedElement,
      "The focus should not have changed"
    );
  };

  const tree = about3Pane.document.getElementById("threadTree");
  const rowCount = tree.view.rowCount;
  const deletePromise = PromiseTestUtils.promiseFolderEvent(
    folder,
    "DeleteOrMoveMsgCompleted"
  );
  await clickButtonAndCheckFocus("hdrTrashButton", true);
  await deletePromise;
  await TestUtils.waitForTick();
  Assert.equal(
    tree.view.rowCount,
    rowCount - 1,
    "trashing should have removed one msg"
  );
  await clickButtonAndCheckFocus("starMessageButton", false);
  await TestUtils.waitForTick();
  Assert.equal(
    tree.view.rowCount,
    rowCount - 1,
    "starring should not have removed any msg"
  );
});

// Full keyboard navigation on OSX only works if Full Keyboard Access setting is
// set to All Control in System Keyboard Preferences. This also works with the
// setting, Keyboard > Keyboard navigation, in addition to
// Accessibility > Keyboard > Full Keyboard Access.

add_task(async function test_more_button_with_many_recipients() {
  const tree = about3Pane.document.getElementById("threadTree");
  Assert.greaterOrEqual(
    tree.view.rowCount,
    2,
    "should have the 2 messages we need for the test"
  );

  // Start on the interesting message.
  let curMessage = await select_click_row(-1, AccessibilityUtils);

  // Make sure it loads.
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  // Click on the "more" button.
  EventUtils.synthesizeMouseAtCenter(
    aboutMessage.document.getElementById("expandedccBox").moreButton,
    {},
    aboutMessage
  );

  const msgHeader = aboutMessage.document.getElementById("messageHeader");
  // Check that the message header can scroll to fit all recipients.
  Assert.ok(
    msgHeader.classList.contains("scrollable"),
    "The message header is scrollable"
  );

  // Switch to the boring message, to force the more button to collapse.
  curMessage = await select_click_row(-2, AccessibilityUtils);

  // Make sure it loads.
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  // Check that the message header is not scrollable anymore
  Assert.notEqual(
    msgHeader.classList.contains("scrollable"),
    "The message header is not scrollable"
  );
});

/**
 * Test that clicking the add to address book button updates the UI properly.
 *
 * @param {HTMLOListElement} recipientsList
 */
function subtest_more_widget_ab_button_click(recipientsList) {
  const recipient = get_last_visible_address(recipientsList);
  ensure_no_card_exists(recipient.emailAddress);

  // Scroll to the bottom first so the address is in view.
  const view = aboutMessage.document.getElementById("messageHeader");
  view.scrollTop = view.scrollHeight - view.clientHeight;

  EventUtils.synthesizeMouseAtCenter(recipient.abIndicator, {}, aboutMessage);

  Assert.ok(
    recipient.abIndicator.classList.contains("in-address-book"),
    "The recipient was added to the Address Book"
  );
}

/**
 * Test that we can open up the inline contact editor when we
 * click on the address book button.
 */
add_task(async function test_clicking_ab_button_opens_inline_contact_editor() {
  // Make sure we're in the right folder.
  await be_in_folder(folder);
  // Add a new message.
  const msg = create_message();
  await add_message_to_folder([folder], msg);
  // Open the latest message.
  await select_click_row(0, AccessibilityUtils);
  await wait_for_message_display_completion(window);

  // Ensure that the inline contact editing panel is not open
  const contactPanel = aboutMessage.document.getElementById("editContactPanel");
  Assert.notEqual(contactPanel.state, "open");

  const recipientsList =
    aboutMessage.document.getElementById("expandedtoBox").recipientsList;
  subtest_more_widget_ab_button_click(recipientsList);

  // Ok, if we're here, then the star has been clicked, and
  // the contact has been added to our AB.
  const recipient = get_last_visible_address(recipientsList);

  const panelOpened = TestUtils.waitForCondition(
    () => contactPanel.state == "open",
    "The contactPanel was opened"
  );
  // Click on the star, and ensure that the inline contact editing panel opens.
  EventUtils.synthesizeMouseAtCenter(recipient.abIndicator, {}, aboutMessage);
  await panelOpened;

  const addressBookReady = (async () => {
    const tabEvent = await BrowserTestUtils.waitForEvent(
      document.getElementById("tabmail").tabContainer,
      "TabOpen",
      false,
      event => event.detail.tabInfo.mode.type == "addressBookTab"
    );
    await BrowserTestUtils.waitForEvent(
      tabEvent.detail.tabInfo.browser,
      "about-addressbook-ready",
      true
    );
  })();

  EventUtils.synthesizeMouseAtCenter(
    aboutMessage.document.getElementById("editContactPanelEditDetailsButton"),
    {},
    aboutMessage
  );

  await addressBookReady;

  // TODO check the card.
  document.getElementById("tabmail").closeTab();
});

/**
 * Test that clicking references context menu works properly.
 */
add_task(async function test_msg_id_context_menu() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.headers.showReferences", true]],
  });

  // Add a new message.
  const msg = create_message({
    clobberHeaders: {
      References:
        "<4880C986@example.com> <4880CAB2@example.com> <4880CC76@example.com>",
    },
  });
  await add_message_to_folder([folder], msg);
  await be_in_folder(folder);

  // Open the latest message.
  await select_click_row(0, AccessibilityUtils);

  // Right click to show the context menu.
  EventUtils.synthesizeMouseAtCenter(
    aboutMessage.document.querySelector(
      "#expandedreferencesBox .header-message-id"
    ),
    { type: "contextmenu" },
    aboutMessage
  );
  await BrowserTestUtils.waitForPopupEvent(
    aboutMessage.document.getElementById("messageIdContext"),
    "shown"
  );

  // Ensure Open Message For ID is shown and that Open Browser With Message-ID
  // isn't shown.
  Assert.ok(
    !aboutMessage.document.getElementById(
      "messageIdContext-openMessageForMsgId"
    ).hidden,
    "The menu item is hidden"
  );
  Assert.ok(
    aboutMessage.document.getElementById(
      "messageIdContext-openBrowserWithMsgId"
    ).hidden,
    "The menu item is visible"
  );

  await close_popup(
    window,
    aboutMessage.document.getElementById("messageIdContext")
  );

  // Reset the preferences.
  await SpecialPowers.popPrefEnv();
});

/**
 * Test that a References header without any message ids doesn't break the
 * display of the other headers.
 */
add_task(async function test_references_without_message_ids() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.headers.showReferences", true]],
  });

  const msg = create_message({
    clobberHeaders: { References: "no message ids here" },
  });
  await add_message_to_folder([folder], msg);
  await be_in_folder(folder);
  const msgHdr = folder.msgDatabase.getMsgHdrForMessageID(msg.messageId);
  await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(msgHdr, true),
    AccessibilityUtils
  );

  Assert.equal(
    aboutMessage.document.querySelectorAll(
      "#expandedreferencesBox .header-message-id"
    ).length,
    0,
    "no message ids should be shown"
  );
  Assert.equal(
    aboutMessage.document.getElementById("dateLabel").getAttribute("datetime"),
    new Date(Math.floor(msg.date / 1000) * 1000).toISOString(),
    "the date of the message should be shown"
  );

  await SpecialPowers.popPrefEnv();
});

/**
 * Test that References and List-Post headers with many unclosed "<" are
 * handled.
 */
add_task(async function test_unclosed_angle_brackets() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.headers.showReferences", true]],
  });

  for (const [listPost, replyListShown] of [
    ["<mailto:list@example.com>", true],
    ["<mailto:".repeat(20000), false],
  ]) {
    const msg = create_message({
      clobberHeaders: {
        References: "<a@example.com> " + "<".repeat(50000) + " <b@example.com>",
        "List-Post": listPost,
      },
    });
    await add_message_to_folder([folder], msg);
    await be_in_folder(folder);
    const msgHdr = folder.msgDatabase.getMsgHdrForMessageID(msg.messageId);
    await select_click_row(
      about3Pane.gDBView.findIndexOfMsgHdr(msgHdr, true),
      AccessibilityUtils
    );

    Assert.deepEqual(
      Array.from(
        aboutMessage.document.querySelectorAll(
          "#expandedreferencesBox .header-message-id"
        ),
        li => li.id
      ),
      ["<a@example.com>", "<b@example.com>"],
      "only the complete message ids should be shown"
    );
    Assert.equal(
      BrowserTestUtils.isVisible(
        aboutMessage.document.getElementById("hdrReplyListButton")
      ),
      replyListShown,
      `reply list should be ${replyListShown ? "shown" : "hidden"}`
    );
  }

  await SpecialPowers.popPrefEnv();
});

/**
 * Test that the Content-Base header is displayed unescaped where possible, and
 * that a malformed one doesn't prevent the header pane from being updated.
 */
add_task(async function test_contentBaseUnescaping() {
  const contentBaseBox = aboutMessage.document.getElementById(
    "expandedcontent-baseBox"
  );
  const subjectBox = aboutMessage.document.getElementById("expandedsubjectBox");
  const copyUrlPopup = aboutMessage.document.getElementById("copyUrlPopup");

  MockExternalProtocolService.init();

  for (const [contentBase, displayed] of [
    ["https://example.com/caf%C3%A9", "https://example.com/café"],
    ["https://example.com/?q=a%26b%25c", "https://example.com/?q=a&b%c"],
    ["https://example.com/%ZZ", "https://example.com/%ZZ"],
    ["https://example.com/%C3%28", "https://example.com/%C3%28"],
  ]) {
    const msg = create_message({
      clobberHeaders: { "Content-Base": contentBase },
    });
    await add_message_to_folder([folder], msg);
    await be_in_folder(folder);
    const msgHdr = folder.msgDatabase.getMsgHdrForMessageID(msg.messageId);
    await select_click_row(
      about3Pane.gDBView.findIndexOfMsgHdr(msgHdr, true),
      AccessibilityUtils
    );

    Assert.equal(
      subjectBox.value.textContent,
      msg.subject,
      "the subject of the selected message should be shown"
    );
    Assert.equal(
      contentBaseBox.value.textContent,
      displayed,
      "the content base should be displayed unescaped where safe"
    );

    let loadPromise = MockExternalProtocolService.promiseLoad();
    EventUtils.synthesizeMouseAtCenter(contentBaseBox.value, {}, aboutMessage);
    Assert.equal(
      await loadPromise,
      contentBase,
      "clicking should open the header value"
    );

    loadPromise = MockExternalProtocolService.promiseLoad();
    contentBaseBox.focus();
    EventUtils.synthesizeKey("KEY_Enter", {}, aboutMessage);
    Assert.equal(
      await loadPromise,
      contentBase,
      "pressing Enter should open the header value"
    );

    await assertCopiedToClipboard(
      async () => {
        EventUtils.synthesizeMouseAtCenter(
          contentBaseBox,
          { type: "contextmenu" },
          aboutMessage
        );
        await BrowserTestUtils.waitForPopupEvent(copyUrlPopup, "shown");
        await BrowserTestUtils.activateMenuItem(
          copyUrlPopup.querySelector("menuitem")
        );
      },
      contentBase,
      "the copied content base url should be the header value"
    );
  }

  MockExternalProtocolService.cleanup();
});

/**
 * Display a message with the given message ids in its References header.
 *
 * @param {string[]} ids - The message ids.
 * @returns {HTMLOListElement} The list of ids in the References row.
 */
async function displayReferences(ids) {
  const msg = create_message({
    clobberHeaders: { References: ids.join(" ") },
  });
  await add_message_to_folder([folder], msg);
  await be_in_folder(folder);
  const msgHdr = folder.msgDatabase.getMsgHdrForMessageID(msg.messageId);
  await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(msgHdr, true),
    AccessibilityUtils
  );
  return aboutMessage.document.querySelector(
    "#expandedreferencesBox .ids-list"
  );
}

/**
 * Test that only a bounded number of ids are shown for a huge References
 * header, and that the hidden ids are shown in batches.
 */
add_task(async function test_many_references() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.headers.showReferences", true]],
  });

  const ids = Array.from({ length: 5000 }, (v, i) => `<${i}@example.com>`);
  const idsList = await displayReferences(ids);
  const items = () => [...idsList.querySelectorAll(".header-message-id")];
  const shownIds = () => items().map(li => li.id);
  const ellipsisButton = () => idsList.querySelector(".show-hidden-items");

  Assert.deepEqual(
    shownIds(),
    [...ids.slice(0, 10), ...ids.slice(-10)],
    "the first and last ids should be shown"
  );
  Assert.deepEqual(
    items()
      .slice(9, 11)
      .map(li => li.textContent.trim()),
    ["10", "4991"],
    "ids should be numbered by their position in the header"
  );
  Assert.equal(
    idsList.children[10],
    ellipsisButton().parentNode,
    "the ellipsis button should be in place of the hidden ids"
  );
  Assert.equal(
    ellipsisButton().textContent,
    "…",
    "the ellipsis button should show an ellipsis"
  );
  Assert.deepEqual(
    aboutMessage.document.l10n.getAttributes(ellipsisButton()),
    { id: "message-header-field-show-count-more", args: { count: 200 } },
    "the ellipsis button should tell how many ids it will show"
  );
  Assert.ok(
    !idsList.querySelector(".show-more-ids"),
    "the show more button should not be shown when ids are hidden"
  );

  EventUtils.synthesizeMouseAtCenter(ellipsisButton(), {}, aboutMessage);
  Assert.deepEqual(
    shownIds(),
    [...ids.slice(0, 210), ...ids.slice(-10)],
    "a batch of hidden ids should be shown"
  );
  Assert.equal(
    items()[0].textContent.trim(),
    ids[0],
    "ids should be shown in full"
  );

  ellipsisButton().focus();
  EventUtils.synthesizeKey("KEY_Enter", {}, aboutMessage);
  Assert.equal(
    shownIds().length,
    420,
    "another batch of hidden ids should be shown"
  );
  Assert.equal(
    aboutMessage.document.activeElement,
    items()[210].messageId,
    "the first newly shown id should be focused"
  );

  Assert.greater(
    idsList.scrollHeight,
    idsList.clientHeight,
    "the ids list should be scrollable"
  );
  const lastId = idsList.lastElementChild;
  lastId.scrollIntoView({ block: "end" });
  const listRect = idsList.getBoundingClientRect();
  const lastRect = lastId.getBoundingClientRect();
  Assert.ok(
    lastRect.top >= listRect.top && lastRect.bottom <= listRect.bottom + 1,
    "the last id should be reachable by scrolling the ids list"
  );

  let count;
  while (ellipsisButton()) {
    count =
      aboutMessage.document.l10n.getAttributes(ellipsisButton()).args.count;
    ellipsisButton().click();
  }
  Assert.equal(count, 180, "the last batch should only show what is left");
  Assert.deepEqual(shownIds(), ids, "all ids should eventually be shown");

  await SpecialPowers.popPrefEnv();
});

/**
 * Test the References row with few enough ids to not hide any, and with a
 * single hidden id.
 */
add_task(async function test_few_references() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.headers.showReferences", true]],
  });

  let ids = Array.from({ length: 20 }, (v, i) => `<${i}@example.com>`);
  let idsList = await displayReferences(ids);
  const toggleButton = idsList.querySelector(".show-more-ids");
  Assert.equal(
    idsList.querySelectorAll(".header-message-id").length,
    20,
    "all ids should be shown"
  );
  Assert.equal(
    idsList.lastElementChild,
    toggleButton.parentNode,
    "the show more button should be last"
  );
  Assert.ok(
    !idsList.querySelector(".show-hidden-items"),
    "the ellipsis button should not be shown when no ids are hidden"
  );
  EventUtils.synthesizeMouseAtCenter(toggleButton, {}, aboutMessage);
  Assert.equal(
    idsList.querySelector(".header-message-id").textContent.trim(),
    ids[0],
    "ids should be shown in full"
  );
  Assert.ok(
    !idsList.querySelector(".show-more-ids"),
    "the show more button should be gone"
  );

  ids = Array.from({ length: 21 }, (v, i) => `<${i}@example.com>`);
  idsList = await displayReferences(ids);
  const ellipsisButton = idsList.querySelector(".show-hidden-items");
  Assert.deepEqual(
    aboutMessage.document.l10n.getAttributes(ellipsisButton),
    { id: "message-header-field-show-count-more", args: { count: 1 } },
    "one id should be hidden"
  );
  EventUtils.synthesizeMouseAtCenter(ellipsisButton, {}, aboutMessage);
  Assert.deepEqual(
    Array.from(idsList.querySelectorAll(".header-message-id"), li => li.id),
    ids,
    "all ids should be shown"
  );

  await SpecialPowers.popPrefEnv();
});

/**
 * Test that only a bounded number of newsgroups are shown for a huge
 * Newsgroups header, and that the hidden newsgroups are shown in batches.
 */
add_task(async function test_many_newsgroups() {
  const groups = Array.from({ length: 1000 }, (v, i) => `alt.test.${i}`);
  const msg = create_message({
    clobberHeaders: { Newsgroups: groups.join(",") },
  });
  await add_message_to_folder([folder], msg);
  await be_in_folder(folder);
  const msgHdr = folder.msgDatabase.getMsgHdrForMessageID(msg.messageId);
  await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(msgHdr, true),
    AccessibilityUtils
  );

  const list = aboutMessage.document.querySelector(
    "#expandednewsgroupsBox .newsgroups-list"
  );
  const shownGroups = () =>
    Array.from(
      list.querySelectorAll(".header-newsgroup"),
      li => li.textContent
    );
  const ellipsisButton = () => list.querySelector(".show-hidden-items");

  Assert.deepEqual(
    shownGroups(),
    [...groups.slice(0, 10), ...groups.slice(-10)],
    "the first and last newsgroups should be shown"
  );
  Assert.equal(
    list.children[10],
    ellipsisButton().parentNode,
    "the ellipsis button should be in place of the hidden newsgroups"
  );
  Assert.ok(
    list.children[9].classList.contains("last-before-button"),
    "the newsgroup before the ellipsis button should be marked"
  );
  Assert.deepEqual(
    aboutMessage.document.l10n.getAttributes(ellipsisButton()),
    { id: "message-header-field-show-count-more", args: { count: 200 } },
    "the ellipsis button should tell how many newsgroups it will show"
  );

  ellipsisButton().focus();
  EventUtils.synthesizeKey("KEY_Enter", {}, aboutMessage);
  Assert.deepEqual(
    shownGroups(),
    [...groups.slice(0, 210), ...groups.slice(-10)],
    "a batch of hidden newsgroups should be shown"
  );
  Assert.equal(
    aboutMessage.document.activeElement,
    list.children[10],
    "the first newly shown newsgroup should be focused"
  );

  while (ellipsisButton()) {
    ellipsisButton().click();
  }
  Assert.deepEqual(
    shownGroups(),
    groups,
    "all newsgroups should eventually be shown"
  );
  Assert.ok(
    !list.querySelector(".show-more-ids"),
    "there should be no show more button for newsgroups"
  );
});

/**
 * Test that if a contact belongs to a mailing list within their address book,
 * then the inline contact editor will not allow the user to change what address
 * book the contact belongs to. The editor should also show a message to explain
 * why the contact cannot be moved.
 */
add_task(
  async function test_address_book_switch_disabled_on_contact_in_mailing_list() {
    const MAILING_LIST_DIRNAME = "Some Mailing List";
    const ADDRESS_BOOK_NAME = "Some Address Book";
    // Add a new message.
    const msg = create_message();
    await add_message_to_folder([folder], msg);

    // Make sure we're in the right folder.
    await be_in_folder(folder);

    // Open the latest message.
    await select_click_row(0, AccessibilityUtils);

    // Ensure that the inline contact editing panel is not open
    const contactPanel =
      aboutMessage.document.getElementById("editContactPanel");
    Assert.notEqual(contactPanel.state, "open");

    const recipientsList =
      aboutMessage.document.getElementById("expandedtoBox").recipientsList;
    subtest_more_widget_ab_button_click(recipientsList);

    // Ok, if we're here, then the star has been clicked, and
    // the contact has been added to our AB.
    const recipient = get_last_visible_address(recipientsList);

    const panelOpened = TestUtils.waitForCondition(
      () => contactPanel.state == "open",
      "The contactPanel was opened"
    );
    // Click on the address book button, and ensure that the inline contact
    // editing panel opens.
    EventUtils.synthesizeMouseAtCenter(recipient.abIndicator, {}, aboutMessage);
    await panelOpened;

    const abDrop = aboutMessage.document.getElementById(
      "editContactAddressBookList"
    );
    // Ensure that the address book dropdown is not disabled
    Assert.ok(!abDrop.disabled);

    const warningMsg = aboutMessage.document.getElementById(
      "contactMoveDisabledText"
    );
    // We should not be displaying any warning
    Assert.ok(warningMsg.hidden);

    // Now close the popup.
    contactPanel.hidePopup();

    // For the contact that was added, create a mailing list in the address book
    // it resides in, and then add that contact to the mailing list.
    const cards = get_cards_in_all_address_books_for_email(
      recipient.emailAddress
    );

    // There should be only one copy of this email address in the address books.
    Assert.equal(cards.length, 1);

    // Remove the card from any of the address books.s
    ensure_no_card_exists(recipient.emailAddress);

    // Add the card to a new address book, and insert it into a mailing list
    // under that address book.
    const ab = create_address_book(ADDRESS_BOOK_NAME);
    ab.addCard(cards[0]);
    let ml = create_mailing_list(MAILING_LIST_DIRNAME);
    ab.addMailList(ml);

    // Now we have to retrieve the mailing list from the address book, in order
    // for us to add and delete cards from it.
    ml = get_mailing_list_from_address_book(ab, MAILING_LIST_DIRNAME);
    ml.addCard(cards[0]);

    // Click on the address book button, and ensure that the inline contact
    // editing panel opens.
    EventUtils.synthesizeMouseAtCenter(recipient.abIndicator, {}, aboutMessage);
    await panelOpened;

    // The dropdown should be disabled now
    Assert.ok(abDrop.disabled);
    // We should be displaying a warning
    Assert.ok(!warningMsg.hidden);

    contactPanel.hidePopup();

    // And if we remove the contact from the mailing list, the warning should be
    // gone and the address book switching menu re-enabled.
    ml.deleteCards([cards[0]]);

    // Click on the address book button, and ensure that the inline contact
    // editing panel opens.
    EventUtils.synthesizeMouseAtCenter(recipient.abIndicator, {}, aboutMessage);
    await panelOpened;

    // Ensure that the address book dropdown is not disabled
    Assert.ok(!abDrop.disabled);
    // We should not be displaying any warning
    Assert.ok(warningMsg.hidden);

    contactPanel.hidePopup();
  }
);

/**
 * Test that clicking the adding an address node adds it to the address book.
 */
add_task(async function test_add_contact_from_context_menu() {
  const defaultAddBook = create_address_book("Default Add Address Book");
  await SpecialPowers.pushPrefEnv({
    set: [["mail.addr_book.add_item_default_uri", defaultAddBook.URI]],
  });

  const popup = aboutMessage.document.getElementById("emailAddressPopup");
  // Click the contact to show the emailAddressPopup popup menu.
  const recipient = aboutMessage.document.querySelector(
    "#expandedfromBox .header-recipient"
  );
  EventUtils.synthesizeMouseAtCenter(recipient, {}, aboutMessage);
  await BrowserTestUtils.waitForPopupEvent(popup, "shown");

  const addToAddressBookItem = aboutMessage.document.getElementById(
    "addToAddressBookItem"
  );
  Assert.ok(!addToAddressBookItem.hidden, "#addToAddressBookItem should show");

  const editContactItem =
    aboutMessage.document.getElementById("editContactItem");
  Assert.ok(editContactItem.hidden, "#editContactItem should be hidden");

  const recipientAdded = TestUtils.waitForCondition(
    () => recipient.abIndicator.classList.contains("in-address-book"),
    "The recipient was added to the address book"
  );

  // Click the Add to Address Book context menu entry.
  // NOTE: Use activateItem because macOS uses native context menus.
  popup.activateItem(addToAddressBookItem);
  await BrowserTestUtils.waitForPopupEvent(popup, "hidden");
  await recipientAdded;

  let addedCard = defaultAddBook.cardForEmailAddress(recipient.emailAddress);
  Assert.ok(
    addedCard,
    "The context menu should add the contact to the configured address book"
  );
  Assert.equal(
    addedCard.directoryUID,
    defaultAddBook.UID,
    "The contact should belong to the configured address book"
  );

  // Now click the contact again, the context menu should now show the Edit
  // Contact menu instead.
  EventUtils.synthesizeMouseAtCenter(recipient, {}, aboutMessage);

  await BrowserTestUtils.waitForPopupEvent(popup, "shown");

  Assert.ok(
    addToAddressBookItem.hidden,
    "#addToAddressBookItem should be hidden"
  );
  Assert.ok(!editContactItem.hidden, "#editContactItem should be shown");

  await close_popup(window, popup);

  // Delete the added conctact, and try adding by double clicking the
  // abIndicator button.
  MailServices.ab
    .getDirectory(recipient.cardDetails.book.URI)
    .deleteCards([recipient.cardDetails.card]);

  Assert.equal(
    MailServices.ab.cardForEmailAddress(recipient.emailAddress),
    null,
    "card should be gone"
  );

  // Double click (to ignore).
  EventUtils.synthesizeMouseAtCenter(
    recipient.abIndicator,
    { clickCount: 2 },
    aboutMessage
  );
  // ... need to simulate the regular click too.
  // During normal usage dblclick will trigger click event as well.
  EventUtils.synthesizeMouseAtCenter(recipient.abIndicator, {}, aboutMessage);

  await TestUtils.waitForTick();

  addedCard = MailServices.ab.cardForEmailAddress(recipient.emailAddress);
  Assert.ok(addedCard, "card should have been added");
  Assert.equal(
    addedCard.directoryUID,
    defaultAddBook.UID,
    "Clicking the address book button should add the contact to the configured address book"
  );

  // ... but only once. Delete this and make sure there wasn't another one added.
  MailServices.ab
    .getDirectoryFromUID(addedCard.directoryUID)
    .deleteCards([addedCard]);

  Assert.equal(
    MailServices.ab.cardForEmailAddress(recipient.emailAddress),
    null,
    "should not find a (second) card as we deleted it already"
  );

  await SpecialPowers.popPrefEnv();
  MailServices.ab.deleteAddressBook(defaultAddBook.URI);
});

/**
 * Test that the list-id context menu handles List-* headers with many unclosed
 * "<", and that a long list-id or subject doesn't take over the header.
 */
add_task(async function test_context_menu_list_id_unclosed() {
  const msg = create_message({
    clobberHeaders: {
      "List-ID": "Cats " + "<".repeat(10000) + " <gocats.example.test>",
      "List-Owner": "<mailto:".repeat(4000),
      Subject: "Long subject ".repeat(500),
    },
  });
  await add_message_to_folder([folder], msg);
  await be_in_folder(folder);
  const msgHdr = folder.msgDatabase.getMsgHdrForMessageID(msg.messageId);
  await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(msgHdr, true),
    AccessibilityUtils
  );

  const listIdRow = aboutMessage.document.getElementById("expandedlist-idBox");
  const { height } = listIdRow.value.getBoundingClientRect();
  const lineHeight = parseFloat(
    aboutMessage.getComputedStyle(listIdRow.value).lineHeight
  );
  Assert.lessOrEqual(
    Math.round(height),
    Math.round(3 * lineHeight),
    "a long list-id should be limited to three lines"
  );

  Assert.greater(
    listIdRow.value.scrollHeight,
    listIdRow.value.clientHeight,
    "the rest of a long list-id should be reachable by scrolling"
  );

  // The overflowing value can be focused to scroll it, so it needs a name.
  listIdRow.focus();
  EventUtils.synthesizeKey("KEY_Tab", {}, aboutMessage);
  Assert.equal(
    aboutMessage.document.activeElement,
    listIdRow.value,
    "Tab should focus the overflowing value"
  );
  let valueAccessible;
  await TestUtils.waitForCondition(
    () => (valueAccessible = gAccService.getAccessibleFor(listIdRow.value)),
    "the value should have an accessible"
  );
  Assert.equal(
    valueAccessible.role,
    Ci.nsIAccessibleRole.ROLE_GROUPING,
    "the value should be a group"
  );
  // The name joins the heading's text and its separator with a space.
  Assert.equal(
    valueAccessible.name.replace(/\s/g, ""),
    listIdRow.heading.textContent.replace(/\s/g, ""),
    "the value should be named by the heading"
  );

  const subjectBox = aboutMessage.document.getElementById("expandedsubjectBox");
  Assert.greater(
    subjectBox.scrollHeight,
    subjectBox.clientHeight,
    "the rest of a long subject should be reachable by scrolling"
  );
  Assert.greater(
    subjectBox.value.getBoundingClientRect().height,
    3 * lineHeight,
    "the subject value itself should not be clamped"
  );

  const listIdPopup = aboutMessage.document.getElementById("listIdPopup");
  EventUtils.synthesizeMouseAtCenter(
    listIdRow,
    { type: "contextmenu" },
    aboutMessage
  );
  await BrowserTestUtils.waitForPopupEvent(listIdPopup, "shown");

  Assert.equal(
    aboutMessage.document.getElementById("listIdPlaceHolder").label,
    "gocats.example.test",
    "list-id ctx label should be correct"
  );
  Assert.equal(
    aboutMessage.document.getElementById("listIdListOwner").value,
    "mailto:".repeat(4000),
    "list-owner ctx value should be correct"
  );

  await close_popup(window, listIdPopup);
});

/**
 * Test that clicking the <List-ID> header works as it should.
 */
add_task(async function test_context_menu_list_id() {
  // Add a new message.
  const msg = create_message({
    clobberHeaders: {
      "List-ID": "Cats <gocats.example.test>",
      "List-Help": "<https://example.test/lists/gocats/help>",
      "List-Unsubscribe":
        "<https://example.test/lists/gocats/unssubscribe>, <mailto:gocats+unsubscribe@example.test?subject=test%20x-tx-unsubscribe:2:thunderbird:fb10d204-8f3f-11eb-aa0e-32e0282d11b0:76d38cd0-e766-11e8-8e55-99e8122d11b0:Mc33789033c0aab1c5028308e:1:RAHZjXgrMOtgzIOraQB0jR5Cg58VHiMb2gSuzCZBy_s>",
      "List-Subscribe": "<https://example.test/lists/gocats/subscribe>",
      "List-Post": "<https://example.test/lists/gocats/post>",
      "List-Owner":
        "<mailto:gocats+owner@example.test?subject=gocats-list>, <https://example.test/lists/gocats/owner>",
      "List-Archive": "<https://example.test/lists/gocats/archive ",
      "Archived-At": "<https://example.test/mid/123@example.org>",
    },
  });
  await add_message_to_folder([folder], msg);
  await be_in_folder(folder);

  // Open the latest message.
  await select_click_row(0, AccessibilityUtils);

  // Right click to show the context menu.
  EventUtils.synthesizeMouseAtCenter(
    aboutMessage.document.querySelector("#expandedlist-idBox"),
    { type: "contextmenu" },
    aboutMessage
  );
  const listIdPopup = aboutMessage.document.getElementById("listIdPopup");
  await BrowserTestUtils.waitForPopupEvent(
    aboutMessage.document.getElementById("listIdPopup"),
    "shown"
  );

  const listIdCopy = aboutMessage.document.getElementById("listIdCopy");
  Assert.equal(listIdCopy.hidden, false, "copy should show");

  const listIdPlaceHolder =
    aboutMessage.document.getElementById("listIdPlaceHolder");
  Assert.equal(listIdPlaceHolder.hidden, false, "list-id should show");
  Assert.equal(
    listIdPlaceHolder.label,
    "gocats.example.test",
    "list-id ctx label should be correct"
  );

  const listIdListHelp = aboutMessage.document.getElementById("listIdListHelp");
  Assert.equal(listIdListHelp.hidden, false, "list-help should show");
  Assert.equal(
    listIdListHelp.value,
    "https://example.test/lists/gocats/help",
    "list-help ctx value should be correct"
  );

  const listIdListUnsubscribe = aboutMessage.document.getElementById(
    "listIdListUnsubscribe"
  );
  Assert.equal(
    listIdListUnsubscribe.hidden,
    false,
    "list-unsubscribe should show"
  );
  Assert.equal(
    listIdListUnsubscribe.value,
    "mailto:gocats+unsubscribe@example.test?subject=test%20x-tx-unsubscribe:2:thunderbird:fb10d204-8f3f-11eb-aa0e-32e0282d11b0:76d38cd0-e766-11e8-8e55-99e8122d11b0:Mc33789033c0aab1c5028308e:1:RAHZjXgrMOtgzIOraQB0jR5Cg58VHiMb2gSuzCZBy_s",
    "list-unsubscribe ctx value should be correct"
  );

  const listIdListSubscribe = aboutMessage.document.getElementById(
    "listIdListSubscribe"
  );
  Assert.equal(listIdListSubscribe.hidden, false, "list-subscribe should show");
  Assert.equal(
    listIdListSubscribe.value,
    "https://example.test/lists/gocats/subscribe",
    "list-subscribe ctx value should be correct"
  );

  const listIdListPost = aboutMessage.document.getElementById("listIdListPost");
  Assert.equal(listIdListPost.hidden, false, "list-post should show");
  Assert.equal(
    listIdListPost.value,
    "https://example.test/lists/gocats/post",
    "list-post ctx value should be correct"
  );

  const listIdListOwner =
    aboutMessage.document.getElementById("listIdListOwner");
  Assert.equal(listIdListOwner.hidden, false, "list-owner should show");
  Assert.equal(
    listIdListOwner.value,
    "mailto:gocats+owner@example.test?subject=gocats-list",
    "list-owner ctx value should be correct"
  );

  const listIdListArchive =
    aboutMessage.document.getElementById("listIdListArchive");
  Assert.equal(listIdListArchive.hidden, false, "list-archive should show");
  Assert.equal(
    listIdListArchive.value,
    "https://example.test/lists/gocats/archive",
    "list-archive ctx value should be correct"
  );

  const listIdArchivedAt =
    aboutMessage.document.getElementById("listIdArchivedAt");
  Assert.equal(listIdArchivedAt.hidden, false, "archived-at should show");
  Assert.equal(
    listIdArchivedAt.value,
    "https://example.test/mid/123@example.org",
    "archived-at ctx value should be correct"
  );

  await close_popup(window, listIdPopup);
});

add_task(async function test_that_msg_without_date_clears_previous_headers() {
  await be_in_folder(folder);

  // Create a message with a descriptive subject.
  const msg = create_message({ subject: "this is without date" });

  // Ensure that this message doesn't have a Date header.
  delete msg.headers.Date;

  // Sdd the message to the end of the folder.
  await add_message_to_folder([folder], msg);

  // Not the first anymore. The timestamp is that of "NOW".
  // Select and open the LAST message.
  const curMessage = await select_click_row(0, AccessibilityUtils);

  // Make sure it loads.
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  // Since we didn't give create_message an argument that would create a
  // Newsgroups header, the newsgroups <row> element should be collapsed.
  // However, since the previously displayed message _did_ have such a header,
  // certain bugs in the display of this header could cause the collapse
  // never to have happened.
  Assert.ok(
    aboutMessage.document.getElementById("expandednewsgroupsRow").hidden,
    "The Newsgroups header row is hidden."
  );
});

/**
 * Get the number of lines in one of the multi-recipient-row fields.
 *
 * @param {HTMLOListElement} node - The recipients container of a header row.
 * @returns {int} - The number of rows.
 */
function help_get_num_lines(node) {
  const style = getComputedStyle(node.firstElementChild);
  return Math.round(
    parseFloat(getComputedStyle(node).height) /
      parseFloat(style.height + style.paddingTop + style.paddingBottom)
  );
}

/**
 * Test that the "more" button displays when it should.
 *
 * @param {HTMLOListElement} node - The recipients container of a header row.
 * @param {boolean} [showAll=false] - If we're currently showing all the
 *   recipients.
 */
async function subtest_more_widget_display(node, showAll = false) {
  // Test that the `To` element doesn't have more than max lines.
  const numLines = help_get_num_lines(node);
  // Get the max line pref.
  const maxLines = Services.prefs.getIntPref(LINES_PREF);

  if (showAll) {
    await TestUtils.waitForCondition(
      () => numLines > maxLines,
      `Currently visible lines are more than the number of max lines. ${numLines} > ${maxLines}`
    );
    await TestUtils.waitForCondition(
      () =>
        !aboutMessage.document
          .getElementById("expandedtoBox")
          .querySelector(".show-more-recipients"),
      "The `more` button doesn't exist."
    );
  } else {
    await TestUtils.waitForCondition(
      () => numLines <= maxLines,
      `Currently visible lines are fewer than the number of max lines. ${numLines} <= ${maxLines}`
    );
    // Test that we've got a "more" button and that it's visible.
    await TestUtils.waitForCondition(
      () =>
        !aboutMessage.document.getElementById("expandedtoBox").moreButton
          .hidden,
      "The `more` button is visible."
    );
  }
}

/**
 * Test that activating the "more" button displays all the addresses.
 *
 * @param {HTMLOListElement} node - The recipients container of a header row.
 */
function subtest_more_widget_activate(node) {
  const oldNumLines = help_get_num_lines(node);

  const moreButton = node.querySelector(".show-more-recipients");
  Assert.ok(moreButton, "The more button should exist");
  moreButton.focus();
  // Activate the "more" button.
  EventUtils.synthesizeKey("KEY_Enter", {}, aboutMessage);

  // Make sure that the "more" button was removed when showing all addresses.
  Assert.ok(
    !node.querySelector(".show-more-recipients"),
    "The more button should not exist anymore."
  );

  // Test that we actually have more lines than we did before!
  const newNumLines = help_get_num_lines(node);
  Assert.greater(
    newNumLines,
    oldNumLines,
    "Number of address lines present increases after more click"
  );
}

/**
 * Test the behavior of the "more" button.
 */
add_task(async function test_view_more_button() {
  // Generate message with 35 recipients to guarantee overflow.
  await be_in_folder(folder);
  const msg = create_message({
    toCount: 35,
    subject: "Many To addresses to test_more_widget",
  });

  // Add the message to the end of the folder.
  await add_message_to_folder([folder], msg);

  // Select and open the injected message.
  // It is at the second last message in the display list.
  let curMessage = await select_click_row(1, AccessibilityUtils);
  // FIXME: Switch between a couple of messages to allow the UI to properly
  // refresh and fetch the proper recipients row width in order to avoid an
  // unexpected recipients wrapping. This happens because the width calculation
  // happens before the message header layout is fully generated.
  const prevMessage = await select_click_row(2, AccessibilityUtils);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, prevMessage);

  curMessage = await select_click_row(1, AccessibilityUtils);

  // Make sure it loads.
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  // Get the sender address.
  const node =
    aboutMessage.document.getElementById("expandedtoBox").recipientsList;
  await subtest_more_widget_display(node);
  subtest_more_widget_activate(node);
});

/**
 * Test the focus behavior when activating the more button.
 */
add_task(async function test_view_more_button_focus() {
  // Generate message with 35 recipients to guarantee overflow.
  await be_in_folder(folder);
  const msg = create_message({
    toCount: 35,
    subject: "Test more button focus",
  });

  // Add the message to the end of the folder.
  await add_message_to_folder([folder], msg);

  for (const { focusMore, useKeyboard } of [
    { focusMore: true, useKeyboard: false },
    { focusMore: true, useKeyboard: true },
    { focusMore: false, useKeyboard: false },
  ]) {
    // Reload the message.
    const prevMessage = await select_click_row(0, AccessibilityUtils);
    await wait_for_message_display_completion(window);
    await assert_selected_and_displayed(window, prevMessage);

    const curMessage = await select_click_row(1, AccessibilityUtils);
    await wait_for_message_display_completion(window);
    await assert_selected_and_displayed(window, curMessage);

    let items = [
      ...aboutMessage.document.querySelectorAll(
        "#expandedtoBox .recipients-list li"
      ),
    ];
    Assert.greater(items.length, 2, "Should have enough items for the test");
    const moreButton = aboutMessage.document.querySelector(
      "#expandedtoBox .show-more-recipients"
    );
    Assert.ok(moreButton, "The more button should exist");
    Assert.ok(
      items[items.length - 1].contains(moreButton),
      "More button should be the final button in the list"
    );
    let index;
    if (focusMore) {
      index = items.length - 1;
      moreButton.focus();
      Assert.ok(
        moreButton.matches(":focus"),
        "The more button can receive focus"
      );
    } else {
      index = 1;
      items[1].focus();
      Assert.ok(
        items[1].matches(":focus"),
        "The second item can receive focus"
      );
    }
    if (useKeyboard) {
      EventUtils.synthesizeKey("KEY_Enter", {}, aboutMessage);
    } else {
      EventUtils.synthesizeMouseAtCenter(moreButton, {}, aboutMessage);
    }

    Assert.ok(
      !aboutMessage.document.querySelector(
        "#expandedtoBox .show-more-recipients"
      ),
      "The more button should be removed"
    );
    items = [
      ...aboutMessage.document.querySelectorAll(
        "#expandedtoBox .recipients-list li"
      ),
    ];
    Assert.ok(
      items[index].matches(":focus"),
      `The focus should be on item ${index}`
    );
  }
});

/**
 * Test that all addresses are shown in show all header mode.
 */
add_task(async function test_show_all_header_mode() {
  async function toggle_header_mode(show) {
    const popup = document.getElementById("otherActionsPopup");
    const popupShown = BrowserTestUtils.waitForEvent(popup, "popupshown");
    EventUtils.synthesizeMouseAtCenter(
      document.getElementById("otherActionsButton"),
      {},
      window
    );
    await popupShown;

    const panel = document.getElementById("messageHeaderCustomizationPanel");
    const customizeBtn = document.getElementById(
      "messageHeaderMoreMenuCustomize"
    );
    const panelShown = BrowserTestUtils.waitForEvent(panel, "popupshown");
    EventUtils.synthesizeMouseAtCenter(customizeBtn, {}, window);
    await panelShown;

    const viewAllHeaders = document.getElementById("headerViewAllHeaders");

    const modeChanged = await TestUtils.waitForCondition(
      () =>
        document
          .getElementById("messageHeader")
          .getAttribute("show_header_mode") == show
          ? "all"
          : "normal",
      "Message header updated correctly"
    );
    EventUtils.synthesizeMouseAtCenter(viewAllHeaders, {}, window);
    await modeChanged;

    Assert.equal(
      viewAllHeaders.checked,
      show,
      "The view all headers checkbox was updated to the correct state"
    );

    await TestUtils.waitForCondition(
      () =>
        aboutMessage.document.getElementById("expandedsubjectBox").value
          .textContent,
      "The message was loaded"
    );

    const panelHidden = BrowserTestUtils.waitForEvent(panel, "popuphidden");
    EventUtils.synthesizeKey("KEY_Escape", {});
    await panelHidden;
  }

  // Generate message with 35 recipients.
  await be_in_folder(folder);
  const msg = create_message({
    toCount: 35,
    subject: "many To addresses for test_show_all_header_mode",
  });

  // Add the message to the end of the folder.
  await add_message_to_folder([folder], msg);

  // Select and open the added message.
  // It is at the second last position in the display list.
  const curMessage = await select_click_row(1, AccessibilityUtils);

  // Make sure it loads.
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  await toggle_header_mode(true);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);
  const node =
    aboutMessage.document.getElementById("expandedtoBox").recipientsList;
  await subtest_more_widget_display(node, true);

  await toggle_header_mode(false);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);
  await subtest_more_widget_display(node);
  subtest_more_widget_activate(node);
  await subtest_more_widget_display(node, true);
}).skip();

async function help_test_starred_messages() {
  await be_in_folder(folder);

  // Select the last message, which will display it.
  let curMessage = await select_click_row(0, AccessibilityUtils);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  const starButton = aboutMessage.document.getElementById("starMessageButton");
  // The message shouldn't be starred.
  Assert.ok(
    !starButton.classList.contains("flagged"),
    "The message is not starred"
  );

  // Press s to mark the message as starred.
  EventUtils.synthesizeKey("s", {}, aboutMessage);
  // The message should be starred.
  Assert.ok(starButton.classList.contains("flagged"), "The message is starred");

  // Click on the star button.
  EventUtils.synthesizeMouseAtCenter(starButton, {}, aboutMessage);
  // The message shouldn't be starred.
  Assert.ok(
    !starButton.classList.contains("flagged"),
    "The message is not starred"
  );

  // Click again on the star button.
  EventUtils.synthesizeMouseAtCenter(starButton, {}, aboutMessage);
  // The message should be starred.
  Assert.ok(starButton.classList.contains("flagged"), "The message is starred");

  // Select the first message.
  curMessage = await select_click_row(-1, AccessibilityUtils);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  // The newly selected message shouldn't be starred.
  Assert.ok(
    !starButton.classList.contains("flagged"),
    "The message is not starred"
  );

  // Select again the last message.
  curMessage = await select_click_row(0, AccessibilityUtils);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  // The message should still be starred.
  Assert.ok(starButton.classList.contains("flagged"), "The message is starred");

  const hdr = folder.msgDatabase.getMsgHdrForMessageID(curMessage.messageId);
  // Update the starred state not through a click on the star button, to make
  // sure the method works.
  hdr.markFlagged(false);
  // The message should be starred.
  Assert.ok(
    !starButton.classList.contains("flagged"),
    "The message is not starred"
  );
}

/**
 * Test the marking of a message as starred, be sure the header is properly
 * updated and changing selected message doesn't affect the state of others.
 */
add_task(async function test_starred_message() {
  await help_test_starred_messages();
});

add_task(async function test_starred_message_unified_mode() {
  document.getElementById("tabmail").currentTabInfo.folderPaneVisible = true;
  await select_none();
  // Show the "Unified" folders view.
  window.folderTreeView.activeModes = "smart";
  // Hide the all folders view. The activeModes setter takes care of removing
  // the mode is is already visible.
  window.folderTreeView.activeModes = "all";

  await help_test_starred_messages();

  document.getElementById("tabmail").currentTabInfo.folderPaneVisible = false;
  await select_none();
  // Show the "All" folders view.
  window.folderTreeView.activeModes = "all";
  // Hide the "Unified" folders view. The activeModes setter takes care of
  // removing the mode is is already visible.
  window.folderTreeView.activeModes = "smart";
}).skip();
/**
 * Test the DBListener to be sure is initialized and cleared when needed, and it
 * doesn't change when not needed.
 */
add_task(async function test_folder_db_listener() {
  await be_in_folder(folderMore);
  // Select the last message, which will display it.
  let curMessage = await select_click_row(0, AccessibilityUtils);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  Assert.ok(
    aboutMessage.gFolderDBListener.isRegistered,
    "The folder DB listener was initialized"
  );
  Assert.equal(
    folderMore,
    aboutMessage.gFolderDBListener.selectedFolder,
    "The current folder was stored correctly"
  );

  // Keep a reference before it gets cleared.
  const gFolderDBRef = aboutMessage.gFolderDBListener;

  // Collapse the message pane.
  aboutMessage.HideMessageHeaderPane();

  Assert.ok(!gFolderDBRef.isRegistered, "The folder DB listener was cleared");
  Assert.equal(
    folderMore,
    gFolderDBRef.selectedFolder,
    "The current folder wasn't cleared and is still the same"
  );

  // Change folder
  await be_in_folder(folder);

  // Select the last message, which will display it.
  curMessage = await select_click_row(0, AccessibilityUtils);
  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  Assert.ok(
    aboutMessage.gFolderDBListener?.isRegistered,
    "The folder DB listener was initialized"
  );
  Assert.equal(
    folder,
    aboutMessage.gFolderDBListener.selectedFolder,
    "The current folder was stored correctly"
  );
});

/**
 * Test that right-clicking a header and copying it yields the pure, raw
 * backend value from currentHeaderData, ignoring the UI presentation.
 */
add_task(async function test_copy_string_clean_value() {
  await be_in_folder(folder);

  const hdr = folder.msgDatabase.getMsgHdrForMessageID(
    gInterestingMessage.messageId
  );
  const curMessage = await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(hdr, false),
    AccessibilityUtils
  );

  await wait_for_message_display_completion(window);
  await assert_selected_and_displayed(window, curMessage);

  const subjectBox = aboutMessage.document.getElementById("expandedsubjectBox");

  // Find the actual copy popup in the DOM
  const popup = aboutMessage.document.getElementById("copyPopup");

  // Prime the popup with our target element (simulating right-click context)
  popup.headerField = subjectBox;

  // Find the menu item that triggers the copyString command
  const copyItem = popup.querySelector("menuitem[oncommand*='copyString']");
  Assert.ok(copyItem, "Found the copy menu item in the DOM");

  aboutMessage.getSelection().removeAllRanges();

  // Simulate the user clicking 'Copy' to securely execute gMessageHeader.copyString
  await assertCopiedToClipboard(
    () => copyItem.click(),
    gInterestingMessage.subject,
    "The copied text should strictly match the backend subject value, with no UI labels attached"
  );
});

/**
 * Test that the copy commands of the message header context menus put the
 * expected value on the clipboard, including the selection clipboard on
 * platforms that support it (bug 1987095).
 */
add_task(async function test_header_copy_commands() {
  await be_in_folder(folder);
  const hdr = folder.msgDatabase.getMsgHdrForMessageID(
    gInterestingMessage.messageId
  );
  await select_click_row(
    about3Pane.gDBView.findIndexOfMsgHdr(hdr, false),
    AccessibilityUtils
  );
  await wait_for_message_display_completion(window);

  const doc = aboutMessage.document;

  /**
   * Open a context menu on an element and activate one of its items.
   *
   * @param {Element} target - The element to open the context menu on.
   * @param {string} popupId - The id of the menupopup to wait for.
   * @param {string} itemId - The id of the menuitem to activate.
   */
  async function activateContextMenuItem(target, popupId, itemId) {
    const popup = doc.getElementById(popupId);
    EventUtils.synthesizeMouseAtCenter(
      target,
      { type: "contextmenu" },
      aboutMessage
    );
    await BrowserTestUtils.waitForPopupEvent(popup, "shown");
    popup.activateItem(doc.getElementById(itemId));
    await BrowserTestUtils.waitForPopupEvent(popup, "hidden");
  }

  // Email address popup.
  const sender = doc.querySelector("#expandedfromBox .header-recipient");
  await assertCopiedToClipboard(
    () =>
      activateContextMenuItem(
        sender,
        "emailAddressPopup",
        "copyEmailAddressItem"
      ),
    gInterestingMessage.fromAddress,
    "Copy Email Address"
  );
  await assertCopiedToClipboard(
    () =>
      activateContextMenuItem(
        sender,
        "emailAddressPopup",
        "copyNameAndEmailAddressItem"
      ),
    MailServices.headerParser
      .makeMailboxObject(
        gInterestingMessage.fromName,
        gInterestingMessage.fromAddress
      )
      .toString(),
    "Copy Name and Email Address"
  );

  // Newsgroup popup.
  const newsgroup = doc.querySelector(
    "#expandednewsgroupsBox .header-newsgroup"
  );
  await assertCopiedToClipboard(
    () =>
      activateContextMenuItem(
        newsgroup,
        "newsgroupPopup",
        "copyNewsgroupNameItem"
      ),
    "alt.test",
    "Copy Newsgroup Name"
  );
  const newsgroupServer = MailUtils.constructNewsUriSpec("alt.test", null);
  await assertCopiedToClipboard(
    () =>
      activateContextMenuItem(
        newsgroup,
        "newsgroupPopup",
        "copyNewsgroupURLItem"
      ),
    newsgroupServer,
    "Copy Newsgroup URL"
  );

  await SpecialPowers.pushPrefEnv({
    set: [["mail.show_headers", 2]],
  });
  await TestUtils.waitForCondition(
    () => doc.querySelector("#expandedmessage-idBox .header-message-id span"),
    "message-id row should be built after the reload in all-headers mode"
  );
  // Message-ID popup.
  const messageID = doc.querySelector(
    "#expandedmessage-idBox .header-message-id span"
  );
  messageID.scrollIntoView({ block: "start", behavior: "instant" });
  await assertCopiedToClipboard(
    () =>
      activateContextMenuItem(
        messageID,
        "messageIdContext",
        "messageIdContext-copyMessageId"
      ),
    `<${gInterestingMessage.messageId}>`,
    "Copy Message-ID"
  );

  // More actions menu.
  const otherActionsPopup = doc.getElementById("otherActionsPopup");
  const otherActionsButton = doc.getElementById("otherActionsButton");
  otherActionsButton.scrollIntoView({ block: "start", behavior: "instant" });
  for (const [itemId, expected] of [
    [
      "otherActionsCopyMessageLink",
      MailUtils.constructMidUriSpec(gInterestingMessage.messageId),
    ],
    [
      "otherActionsCopyNewsLink",
      MailUtils.constructNewsUriSpec(
        gInterestingMessage.messageId,
        aboutMessage.gMessage.folder.server
      ),
    ],
  ]) {
    await assertCopiedToClipboard(
      async () => {
        EventUtils.synthesizeMouseAtCenter(
          otherActionsButton,
          {},
          aboutMessage
        );
        await BrowserTestUtils.waitForPopupEvent(otherActionsPopup, "shown");
        otherActionsPopup.activateItem(doc.getElementById(itemId));
        await BrowserTestUtils.waitForPopupEvent(otherActionsPopup, "hidden");
      },
      expected,
      itemId
    );
  }

  SpecialPowers.cleanupAllClipboard();
  await SpecialPowers.popPrefEnv();
});

/**
 * Remove the reference to the accessibility service so that it stops observing
 * vsync notifications at the end of the test.
 */
add_task(function cleanup() {
  gAccService = null;
  // The actual reference to the XPCOM object will be dropped at the next GC,
  // so force one to happen immediately.
  Cu.forceGC();
});

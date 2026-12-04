/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that pills are created correctly when a user doesn't explicitly trigger
 * the pill creation with Enter or on blur, and that the proper value is used
 * when an autocomplete match is present.
 */

"use strict";

var { be_in_folder, create_folder, get_special_folder, select_click_row } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
  );
var { add_message_to_folder, create_message } = ChromeUtils.importESModule(
  "resource://testing-common/mail/MessageInjectionHelpers.sys.mjs"
);
var { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
var { close_compose_window, open_compose_new_mail, open_compose_with_reply } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/ComposeHelpers.sys.mjs"
  );

let addressBook, draftsFolder;

add_setup(async function () {
  const addressBookName = MailServices.ab.newAddressBook(
    "Mochitest",
    null,
    Ci.nsIAbManager.JS_DIRECTORY_TYPE
  );
  addressBook = MailServices.ab.getDirectoryFromId(addressBookName);

  // Add names with identically repeated initials to kick the autocomplete with
  // multiple suggestions.
  for (const name of ["Aaron", "Aalexander", "Aaarchie"]) {
    const card = Cc["@mozilla.org/addressbook/cardproperty;1"].createInstance(
      Ci.nsIAbCard
    );
    card.firstName = name;
    card.lastName = "Mochitest";
    card.displayName = `${name} Mochitest`;
    card.primaryEmail = `${name.toLowerCase()}@example.com`;
    addressBook.addCard(card);
  }
  draftsFolder = await get_special_folder(Ci.nsMsgFolderFlags.Drafts, true);

  registerCleanupFunction(() => {
    MailServices.ab.deleteAddressBook(addressBook.URI);
  });
});

add_task(async function test_pill_creation_edge_cases() {
  await be_in_folder(draftsFolder);
  const cwc = await open_compose_new_mail();

  // When the compose window is opened, the focus should be on the To field.
  const toInput = cwc.document.getElementById("toAddrInput");
  Assert.equal(cwc.document.activeElement, toInput);
  Assert.equal(toInput.value, "");

  // Type the first 2 letters and a space to trigger the autocomplete with the
  // double chevron format suggestion.
  EventUtils.sendString("aa ", cwc);
  await BrowserTestUtils.waitForPopupEvent(toInput.popup, "shown");
  // Wait for the autocomplete to resolve.
  Assert.ok(
    toInput.value.includes(">>"),
    "The autocomplete should show the double chevron suggestion."
  );

  Assert.equal(
    toInput.controller.matchCount,
    3,
    "The autocomplete should have 3 matches for 'aa '"
  );

  const modifiers =
    AppConstants.platform == "macosx" ? { accelKey: true } : { ctrlKey: true };
  // Trigger the save of the message.
  EventUtils.synthesizeKey("S", modifiers, cwc);
  await BrowserTestUtils.waitForEvent(cwc, "aftersave");

  // The pill should have been created even without a blur or enter event, and
  // the correct address should have been picked from the first autocomplete
  // match.
  const pills = cwc.document.querySelectorAll(
    "#toAddrContainer > .address-pill"
  );
  Assert.equal(
    pills.length,
    1,
    "The address pill should be created after saving."
  );

  Assert.equal(
    pills[0].label,
    "Aaarchie Mochitest <aaarchie@example.com>",
    "The address pill should have the correct label."
  );

  await close_compose_window(cwc);
});

add_task(async function test_reply_ignores_other_window_autocomplete() {
  const folder = await create_folder("AutocompleteReply");
  registerCleanupFunction(() => folder.deleteSelf(null));
  await add_message_to_folder(
    [folder],
    create_message({ from: ["Client", "client@example.com"] })
  );

  const cwc = await open_compose_new_mail();
  const toInput = cwc.document.getElementById("toAddrInput");
  EventUtils.sendString("aa", cwc);
  await BrowserTestUtils.waitForPopupEvent(toInput.popup, "shown");
  Assert.equal(
    toInput.controller.matchCount,
    3,
    "The autocomplete should have 3 matches for 'aa'"
  );

  await SimpleTest.promiseFocus(window);
  await be_in_folder(folder);
  await select_click_row(0, AccessibilityUtils);
  Assert.equal(
    toInput.controller.input?.wrappedJSObject,
    toInput.nsIAutocompleteInput,
    "The controller should still be attached to the other window's input"
  );
  Assert.equal(
    toInput.controller.matchCount,
    3,
    "The other window's matches should still be present"
  );
  const replyWin = await open_compose_with_reply();

  const pills = replyWin.document.querySelectorAll(
    "#toAddrContainer > .address-pill"
  );
  Assert.deepEqual(
    Array.from(pills, pill => pill.emailAddress),
    ["client@example.com"],
    "The reply should be addressed to the sender of the message"
  );

  await close_compose_window(replyWin);
  await close_compose_window(cwc);
});

add_task(async function test_save_ignores_other_input_autocomplete() {
  await be_in_folder(draftsFolder);
  const cwc = await open_compose_new_mail();
  const toInput = cwc.document.getElementById("toAddrInput");
  const ccInput = cwc.document.getElementById("ccAddrInput");

  EventUtils.synthesizeMouseAtCenter(
    cwc.document.getElementById("addr_ccShowAddressRowButton"),
    {},
    cwc
  );
  await TestUtils.waitForCondition(
    () => cwc.document.activeElement == ccInput,
    "The Cc input should be focused"
  );
  EventUtils.sendString("aa", cwc);
  await BrowserTestUtils.waitForPopupEvent(ccInput.popup, "shown");
  Assert.equal(
    ccInput.controller.matchCount,
    3,
    "The autocomplete should have 3 matches for 'aa'"
  );

  // Leftover text in an unfocused input, as pillified on save.
  toInput.value = "bob@example.com";

  const modifiers =
    AppConstants.platform == "macosx" ? { accelKey: true } : { ctrlKey: true };
  const savePromise = BrowserTestUtils.waitForEvent(cwc, "aftersave");
  EventUtils.synthesizeKey("S", modifiers, cwc);
  await savePromise;

  Assert.deepEqual(
    Array.from(
      cwc.document.querySelectorAll("#toAddrContainer > .address-pill"),
      pill => pill.emailAddress
    ),
    ["bob@example.com"],
    "The To pill should keep its own address"
  );
  Assert.deepEqual(
    Array.from(
      cwc.document.querySelectorAll("#ccAddrContainer > .address-pill"),
      pill => pill.emailAddress
    ),
    ["aaarchie@example.com"],
    "The Cc pill should be completed to the selected match"
  );

  await close_compose_window(cwc);
});

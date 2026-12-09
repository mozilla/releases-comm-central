/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

add_task(async function test_simpleGraphAddressBookCreation() {
  const dialog = await subtest_open_account_hub_dialog("ADDRESS_BOOK");

  await fillSimpleGraphConfigDetails(dialog);

  const addressBookDirectory = await createDirectory(dialog);

  subtest_checkSimpleGraphDirectoryData(addressBookDirectory);
  Assert.equal(
    addressBookDirectory.dirName,
    "Test Graph Address Book",
    "The name should match what was inputted"
  );

  // Delete address book and close the address book tab.
  await deleteDirectory(addressBookDirectory);
});

/**
 * Fills in the simple config information in the Graph address book creation form.
 *
 * @param {HTMLDialogElement} dialog - The account hub dialog.
 */
async function fillSimpleGraphConfigDetails(dialog) {
  const graphFormSubview = dialog.querySelector(
    "address-book-graph-account-form"
  );

  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector("address-book-option-select #newGraphAddressBook"),
    {},
    window
  );
  await BrowserTestUtils.waitForAttributeRemoval("hidden", graphFormSubview);
  Assert.ok(
    BrowserTestUtils.isVisible(graphFormSubview),
    "Graph address book form subview should be visible"
  );

  // Add directory name.
  EventUtils.sendString("Test Graph Address Book");
  EventUtils.synthesizeKey("KEY_Tab", {}, window);

  // Add endpoint URI.
  EventUtils.sendString("https://graph.microsoft.com");
  EventUtils.synthesizeKey("KEY_Tab", {}, window);

  // Add username.
  EventUtils.sendString("test@example.com");
}

/**
 * Submits the form with Enter to create the Graph address book and close Account
 * Hub, showing the created Graph address book in the address book tab.
 *
 * @param {HTMLDialogElement} dialog - The account hub dialog.
 * @returns {Ci.nsIAbDirectory}
 */
async function createDirectory(dialog) {
  const dialogClosePromise = BrowserTestUtils.waitForEvent(dialog, "close");
  const addressBookDirectoryPromise = TestUtils.topicObserved(
    "addrbook-directory-created"
  );
  dialog.querySelector("address-book-graph-account-form #name").focus();
  EventUtils.synthesizeKey("KEY_Enter", {}, window);

  info("Opening address book tab...");
  const tabmail = document.getElementById("tabmail");
  const addressBookTabOpen = BrowserTestUtils.waitForEvent(
    tabmail.tabContainer,
    "TabOpen",
    false,
    event => event.detail.tabInfo.mode.type == "addressBookTab"
  );

  const {
    detail: { tabInfo: addressBookTab },
  } = await addressBookTabOpen;

  info("Waiting for address book to be ready...");
  await BrowserTestUtils.waitForEvent(
    addressBookTab.browser,
    "about-addressbook-ready",
    true
  );

  info("Waiting for account hub to close...");
  await dialogClosePromise;

  // Check existence of address book.
  const [addressBookDirectory] = await addressBookDirectoryPromise;
  return addressBookDirectory;
}

/**
 * Subtest to check if the inputted data matches the provided Graph address book.
 *
 * @param {nsIAbDirectory} directory - The Graph Address Book Directory.
 */
function subtest_checkSimpleGraphDirectoryData(directory) {
  Assert.equal(
    directory.dirName,
    "Test Graph Address Book",
    "The name should match what was inputted"
  );
}

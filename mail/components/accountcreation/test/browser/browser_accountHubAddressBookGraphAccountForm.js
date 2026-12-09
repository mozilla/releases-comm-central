/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { startAxeMutationObserver } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const tabmail = document.getElementById("tabmail");
let browser;
let subview;
let directoryName;
let endpointUri;
let username;

add_setup(async function () {
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/accountcreation/test/browser/files/accountHubAddressBookGraphAccountForm.xhtml",
  });

  await BrowserTestUtils.browserLoaded(tab.browser);
  tab.browser.focus();
  browser = tab.browser;
  subview = tab.browser.contentWindow.document.querySelector(
    "address-book-graph-account-form"
  );

  directoryName = subview.querySelector("#name");
  endpointUri = subview.querySelector("#endpointUri");
  username = subview.querySelector("#username");

  await setAccountHubStepTitle(subview, "account-hub-graph-form");
  await translateAccountHubStep(subview);

  const axeWatcher = await startAxeMutationObserver(tab.browser, {
    autoFinish: false,
    message:
      "Account Hub Graph address book should have no accessibility violations",
    specialPowers: SpecialPowers,
  });

  registerCleanupFunction(async () => {
    await axeWatcher.finish();
    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
  });
});

add_task(function test_brandingHeaderHidden() {
  const brandingHeader = subview.shadowRoot
    .querySelector("account-hub-header")
    .shadowRoot.querySelector("#brandingHeader");

  Assert.ok(
    BrowserTestUtils.isHidden(brandingHeader),
    "The Graph address book subview should not show branding"
  );
});

add_task(function test_setState() {
  directoryName.value = "content";
  subview.setState();

  Assert.equal(
    subview.ownerDocument.activeElement,
    directoryName,
    "Name input should be focused"
  );
  Assert.equal(directoryName.value, "", "Name input value should be cleared");

  subview.resetState();
});

add_task(async function test_setStateWithFontSize() {
  await SpecialPowers.pushPrefEnv({
    set: [["mail.uifontsize", 17]],
  });
  subview.setState();

  await SpecialPowers.popPrefEnv();
  subview.setState();
});

add_task(async function test_resetState() {
  directoryName.value = "content";
  const updateEvent = BrowserTestUtils.waitForEvent(
    subview,
    "config-updated",
    false,
    () => directoryName.value === ""
  );
  subview.resetState();
  const invalidUpdateEvent = await updateEvent;

  Assert.ok(
    !invalidUpdateEvent.detail.completed,
    "Event should indicate the form is incomplete"
  );
  Assert.equal(directoryName.value, "", "Name input value should be cleared");

  subview.resetState();
});

add_task(async function test_formUpdatedFromInput() {
  subview.setState();

  let updateEvent = BrowserTestUtils.waitForEvent(
    subview,
    "config-updated",
    false,
    () => directoryName.value === "test"
  );
  EventUtils.sendString("test", subview.documentGlobal);
  let invalidUpdateEvent = await updateEvent;

  Assert.ok(
    !invalidUpdateEvent.detail.completed,
    "Event should indicate the form is incomplete"
  );
  Assert.equal(
    directoryName.ariaInvalid,
    "false",
    "Name should be valid with a value"
  );

  // Move to endpoint URI input.
  EventUtils.synthesizeKey("KEY_Tab", {}, subview.documentGlobal);
  updateEvent = BrowserTestUtils.waitForEvent(
    subview,
    "config-updated",
    false,
    () => endpointUri.value === "https://graph.microsoft.com"
  );
  EventUtils.sendString("https://graph.microsoft.com", subview.documentGlobal);
  invalidUpdateEvent = await updateEvent;

  Assert.equal(
    endpointUri.ariaInvalid,
    "false",
    "Endpoint URI should be valid with a value"
  );
  Assert.equal(
    directoryName.ariaInvalid,
    "false",
    "Name should still be valid"
  );
  Assert.ok(
    !invalidUpdateEvent.detail.completed,
    "Event should indicate the form is incomplete"
  );

  // Move to username input.
  EventUtils.synthesizeKey("KEY_Tab", {}, subview.documentGlobal);
  updateEvent = BrowserTestUtils.waitForEvent(
    subview,
    "config-updated",
    false,
    () => username.value === "user@example.com"
  );
  EventUtils.sendString("user@example.com", subview.documentGlobal);
  const validUpdateEvent = await updateEvent;

  Assert.equal(
    username.ariaInvalid,
    "false",
    "Username should be valid with a value"
  );
  Assert.equal(
    directoryName.ariaInvalid,
    "false",
    "Name should still be valid"
  );
  Assert.equal(
    endpointUri.ariaInvalid,
    "false",
    "Endpoint URI should still be valid"
  );
  Assert.ok(
    validUpdateEvent.detail.completed,
    "Event should indicate the form is complete"
  );

  subview.resetState();
});

add_task(async function test_invalidEndpointUri() {
  subview.setState();
  directoryName.value = "Test";
  endpointUri.value = "example.com";

  // Move to endpoint URI input.
  EventUtils.synthesizeKey("KEY_Tab", {}, subview.documentGlobal);
  const updated = BrowserTestUtils.waitForEvent(
    subview,
    "config-updated",
    false,
    () => endpointUri.value === "example.com"
  );
  EventUtils.sendString("example.com");
  const updatedEvent = await updated;

  Assert.ok(
    !updatedEvent.detail.completed,
    "Form shouldn't be complete with an invalid endpoint URI"
  );
  Assert.equal(
    endpointUri.ariaInvalid,
    "true",
    "Endpoint URI shouldn't be valid"
  );

  subview.resetState();
});

add_task(async function test_captureState() {
  subview.setState();
  directoryName.value = "Test Graph";
  endpointUri.value = "https://graph.microsoft.com/";
  username.value = "test@example.com";

  const capturedState = subview.captureState();

  Assert.deepEqual(
    capturedState,
    {
      name: "Test Graph",
      uri: "https://graph.microsoft.com/",
      username: "test@example.com",
    },
    "Captured state should be correct."
  );

  subview.resetState();
});

add_task(async function test_captureStateEmpty() {
  subview.setState();

  const capturedState = subview.captureState();

  Assert.deepEqual(
    capturedState,
    {
      name: "",
      uri: "",
      username: "",
    },
    "Empty captured state should be correct."
  );

  subview.resetState();
});

add_task(async function test_captureStatePartial() {
  subview.setState();
  directoryName.value = "Test";
  endpointUri.value = "https://graph.microsoft.com";
  // Don't fill username

  const capturedState = subview.captureState();

  Assert.deepEqual(
    capturedState,
    {
      name: "Test",
      uri: "https://graph.microsoft.com",
      username: "",
    },
    "Empty captured state should be correct."
  );

  subview.resetState();
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { startAxeMutationObserver } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

let browser;
let redux;
let doc;
let dialog;
let row;
let locationInput;
let calendar;

const exampleLocation = "Room 5, Main Building";

add_setup(async function () {
  const tabmail = document.getElementById("tabmail");

  calendar = createCalendar();

  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarEventCreateEditDialog.xhtml",
  });
  browser = tab.browser;

  await BrowserTestUtils.browserLoaded(browser, undefined, url =>
    url.endsWith("calendarEventCreateEditDialog.xhtml")
  );
  await SimpleTest.promiseFocus(browser);

  redux = browser.contentWindow.ReduxTestUtils;
  doc = browser.contentWindow.document;
  dialog = doc.querySelector('[is="calendar-event-create-edit-dialog"]');
  row = dialog.querySelector("calendar-event-create-edit-location-row");
  locationInput = row.querySelector(".calendar-event-location-input");

  const isOpen = await dialog.show();

  Assert.ok(isOpen, "The location fixture dialog should open");

  await startAxeMutationObserver(browser, {
    container: '[is="calendar-event-create-edit-dialog"]',
    message: "Location row states should pass axe checks",
    specialPowers: SpecialPowers,
  });

  registerCleanupFunction(() => {
    dialog?.close();
    CalendarTestUtils.removeCalendar(calendar);
    tabmail.closeTab(tab);
  });
});

function setLocation(isOn, text = "") {
  dialog.updateDraftSection("location", {
    enabledRows: { location: isOn },
    location: text,
  });
}

/**
 * Checks that the toggle, the text input and the draft agree.
 *
 * @param {boolean} isOn - Whether Location should be on.
 * @param {string} cause - What changed Location. Used in the assertion messages.
 * @param {string} [text=""] - The text that the input and the draft should hold.
 * @returns {Promise<void>} Resolves after the checks run.
 */
async function assertLocation(isOn, cause, text = "") {
  const state = isOn ? "on" : "off";
  const draft = selectEventState(dialog, "selectCurrentDraft");

  Assert.equal(
    row.hasAttribute("checked"),
    isOn,
    `${cause} should turn the Location toggle ${state}`
  );
  // isVisible does not see the hidden content slot, so check for a layout box.
  Assert.equal(
    locationInput.getClientRects().length > 0,
    isOn,
    `${cause} should turn the Location input ${state}`
  );
  Assert.strictEqual(
    draft.enabledRows.location,
    isOn,
    `${cause} should turn the Location flag in the draft ${state}`
  );
  Assert.equal(
    locationInput.value,
    text,
    `${cause} should leave "${text}" in the input`
  );
  Assert.strictEqual(
    draft.location,
    text,
    `${cause} should leave "${text}" as the draft location`
  );
}

add_task(async function test_startsOff() {
  const label = row.querySelector('[slot="label"]');
  const dialogTemplateRow = document
    .getElementById("calendarEventCreateEditDialogTemplate")
    .content.querySelector("calendar-event-create-edit-location-row");
  const fixtureTemplateRow = doc
    .getElementById("calendarEventCreateEditDialogTemplate")
    .content.querySelector("calendar-event-create-edit-location-row");

  Assert.ok(
    dialogTemplateRow,
    "The dialog template should include the Location row"
  );
  Assert.ok(
    fixtureTemplateRow,
    "The fixture template should include the Location row"
  );
  Assert.equal(
    fixtureTemplateRow.outerHTML.replace(/\s+/g, " "),
    dialogTemplateRow.outerHTML.replace(/\s+/g, " "),
    "The fixture and dialog templates should have the same Location markup"
  );

  await assertLocation(false, "A new draft");
  Assert.equal(
    doc.l10n.getAttributes(label).id,
    "calendar-event-create-edit-location-label",
    "The Location label should use its Fluent ID"
  );
});

add_task(async function test_typingAndTogglingKeepText() {
  const toggleLabel = row.shadowRoot.querySelector(".toggle-label");

  setLocation(true);
  locationInput.focus();
  EventUtils.sendString(exampleLocation, browser.contentWindow);
  await assertLocation(true, "Typing a location", exampleLocation);
  Assert.deepEqual(
    selectEventState(dialog, "selectDirtySections"),
    ["location"],
    "Typing a location should change only the location section"
  );

  EventUtils.synthesizeMouseAtCenter(toggleLabel, {}, browser.contentWindow);
  await assertLocation(false, "Turning Location off", exampleLocation);

  EventUtils.synthesizeMouseAtCenter(toggleLabel, {}, browser.contentWindow);
  await assertLocation(true, "Turning Location on again", exampleLocation);
});

add_task(async function test_draftUpdateSetsLocation() {
  setLocation(false);

  setLocation(true, exampleLocation);
  await assertLocation(true, "A draft update", exampleLocation);

  setLocation(false);
  await assertLocation(false, "Another draft update");
  Assert.deepEqual(
    selectEventState(dialog, "selectDirtySections"),
    [],
    "Restoring the starting values should clear the location change"
  );
});

add_task(async function test_togglingAndTypingTrackChangedSection() {
  const toggleLabel = row.shadowRoot.querySelector(".toggle-label");
  setLocation(false);

  EventUtils.synthesizeMouseAtCenter(toggleLabel, {}, browser.contentWindow);
  await assertLocation(true, "Turning Location on");
  Assert.deepEqual(
    selectEventState(dialog, "selectDirtySections"),
    ["location"],
    "Turning Location on should change the location section"
  );

  locationInput.focus();
  EventUtils.sendString("x", browser.contentWindow);
  EventUtils.synthesizeKey("KEY_Backspace", {}, browser.contentWindow);
  await assertLocation(true, "Deleting the text");
  Assert.deepEqual(
    selectEventState(dialog, "selectDirtySections"),
    ["location"],
    "An empty input should keep the section changed while Location is on"
  );

  EventUtils.synthesizeMouseAtCenter(toggleLabel, {}, browser.contentWindow);
  await assertLocation(false, "Turning Location off");
  Assert.deepEqual(
    selectEventState(dialog, "selectDirtySections"),
    [],
    "Turning Location off should restore the starting values"
  );
});

add_task(async function test_clearingDraftResetsLocation() {
  setLocation(true, exampleLocation);

  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs",
    "clearCalendarEventDraft",
    { sessionKey: dialog.calendarEventSessionKey }
  );

  Assert.strictEqual(
    selectEventState(dialog, "selectCurrentDraft"),
    null,
    "Clearing the draft should remove it"
  );
  Assert.ok(
    !row.hasAttribute("checked"),
    "Clearing the draft should turn the Location toggle off"
  );
  Assert.equal(
    locationInput.value,
    "",
    "Clearing the draft should empty the Location input"
  );

  locationInput.dispatchEvent(new browser.contentWindow.Event("input"));

  Assert.strictEqual(
    selectEventState(dialog, "selectCurrentDraft"),
    null,
    "A late input event should not recreate the cleared draft"
  );
});

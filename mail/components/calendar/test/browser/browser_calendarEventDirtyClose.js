/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { startAxeMutationObserver } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const dialogSelector = '[is="calendar-event-create-edit-dialog"]';
const confirmationSelector = ".calendar-event-discard-panel";
const discardButtonSelector = '[data-l10n-id="calendar-event-discard-changes"]';
const tabmail = document.getElementById("tabmail");
let browser;
let doc;
let dialog;
let calendar;
let originalEvent;
let otherEvent;
let otherDialog;
let axeWatcher;

add_setup(async function () {
  calendar = createCalendar({ type: "memory" });
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarEventCreateEditDialog.xhtml",
  });
  browser = tab.browser;
  await BrowserTestUtils.browserLoaded(browser, undefined, url =>
    url.endsWith("calendarEventCreateEditDialog.xhtml")
  );
  await SimpleTest.promiseFocus(browser);

  doc = browser.contentDocument;
  dialog = doc.querySelector(dialogSelector);
  originalEvent = await createEvent({
    calendar,
    name: "Original event",
    location: "Meeting room",
  });
  otherEvent = await createEvent({
    calendar,
    name: "Other event",
  });

  axeWatcher = await startAxeMutationObserver(browser, {
    autoFinish: false,
    container: dialogSelector,
    message: "The dirty-close dialog should pass accessibility checks",
    specialPowers: SpecialPowers,
  });

  registerCleanupFunction(async () => {
    await axeWatcher.finish();
    dialog.close();
    otherDialog?.remove();
    tabmail.closeTab(tab);
    CalendarTestUtils.removeCalendar(calendar);
  });
});

async function openEdit(event) {
  dialog.setCalendarEventRoute({
    calendarId: event.calendar.id,
    eventId: event.id,
  });
  const shown = await dialog.show();

  Assert.ok(shown, "The edit dialog should open");
}

add_task(async function test_cleanClose() {
  await openEdit(originalEvent);
  const closed = BrowserTestUtils.waitForEvent(dialog, "close");
  const closeButton = dialog.querySelector(".close-button");

  EventUtils.synthesizeMouseAtCenter(closeButton, {}, browser.contentWindow);
  await closed;

  Assert.ok(!dialog.open, "Close should dismiss a clean dialog");
  Assert.ok(
    !dialog.querySelector(confirmationSelector),
    "A clean dialog should close without showing a confirmation"
  );
});

add_task(async function test_backKeepsDisabledRow() {
  await openEdit(originalEvent);
  const { contentWindow } = browser;
  const closeButton = dialog.querySelector(".close-button");
  const titleInput = dialog.querySelector(".event-title-input");
  const locationRow = dialog.querySelector(
    "calendar-event-create-edit-location-row"
  );
  const locationToggle = locationRow.shadowRoot.querySelector(".toggle-label");
  const locationInput = locationRow.querySelector(
    ".calendar-event-location-input"
  );

  EventUtils.synthesizeMouseAtCenter(locationToggle, {}, contentWindow);
  await TestUtils.waitForCondition(
    () => !locationRow.hasAttribute("checked"),
    "The Location row should turn off"
  );

  // Let the positioned dialog finish resizing for the decreased row height.
  await new Promise(resolve => {
    contentWindow.requestAnimationFrame(() => {
      contentWindow.requestAnimationFrame(resolve);
    });
  });

  const bounds = dialog.getBoundingClientRect().toJSON();
  closeButton.focus();
  EventUtils.synthesizeKey("KEY_Enter", {}, contentWindow);
  const panel = await waitForEventDiscardConfirmation(dialog);
  const [backButton, discardButton] = panel.querySelectorAll("button");

  Assert.ok(dialog.open, "Close should keep a dirty dialog open");
  Assert.deepEqual(
    dialog.getBoundingClientRect().toJSON(),
    bounds,
    "The confirmation should leave the dialog in the same place and size"
  );
  Assert.deepEqual(
    Array.from(
      panel.querySelectorAll("li"),
      item => doc.l10n.getAttributes(item).id
    ),
    ["calendar-event-create-edit-location-label"],
    "Turning off Location should list only the localized Location section"
  );

  const service = Cc["@mozilla.org/accessibilityService;1"].getService(
    Ci.nsIAccessibilityService
  );
  const accessible = await TestUtils.waitForCondition(
    () => service.getAccessibleFor(panel),
    "The confirmation should appear in the accessibility tree"
  );

  Assert.equal(
    accessible.role,
    Ci.nsIAccessibleRole.ROLE_DIALOG,
    "The confirmation should expose the dialog role"
  );
  Assert.equal(
    accessible.name,
    panel.querySelector("h2").textContent,
    "The confirmation should use the localized heading as its accessible name"
  );
  Assert.equal(
    accessible.description,
    panel.querySelector("p").textContent,
    "The confirmation should expose the list introduction as its accessible description"
  );
  Assert.equal(
    service.getAccessibleFor(backButton).name,
    backButton.textContent.trim(),
    "Back should expose its localized button name"
  );
  Assert.equal(
    service.getAccessibleFor(discardButton).name,
    discardButton.textContent,
    "Discard should expose its localized button name"
  );
  Assert.ok(
    !service.getAccessibleFor(titleInput),
    "The inert title input should be absent from the accessibility tree"
  );

  await axeWatcher.flush();

  const overlay = panel.closest(".calendar-event-discard-overlay");
  const { left, top, width, height } = titleInput.getBoundingClientRect();
  const hitTarget = doc.elementFromPoint(left + width / 2, top + height / 2);

  Assert.ok(
    overlay.contains(hitTarget),
    "The discard overlay should intercept pointer input over the title field"
  );

  titleInput.focus();
  Assert.equal(
    doc.activeElement,
    backButton,
    "Focus should stay on Back when the inert title input is asked to focus"
  );

  EventUtils.synthesizeKey("KEY_Tab", { shiftKey: true }, contentWindow);
  Assert.equal(
    doc.activeElement,
    discardButton,
    "Shift+Tab should wrap to Discard"
  );
  EventUtils.synthesizeKey("KEY_Tab", {}, contentWindow);
  Assert.equal(doc.activeElement, backButton, "Tab should wrap back to Back");
  EventUtils.synthesizeKey("KEY_Enter", {}, contentWindow);

  Assert.ok(!panel.isConnected, "Back should remove the confirmation");
  Assert.equal(
    doc.activeElement,
    closeButton,
    "Back should focus the Close button"
  );
  const draft = selectEventState(dialog, "selectCurrentDraft");

  Assert.equal(
    draft.enabledRows.location,
    false,
    "Back should leave Location off"
  );
  Assert.equal(
    draft.location,
    "Meeting room",
    "Back should keep the draft location"
  );
  Assert.equal(
    locationInput.value,
    draft.location,
    "Back should keep the Location input"
  );

  dialog.close();
});

add_task(async function test_discardOnlyClearsCurrentDraft() {
  // Use a second session in this document to check which draft Discard clears.
  otherDialog = doc.createElement("dialog", {
    is: "calendar-event-create-edit-dialog",
  });
  doc.body.append(otherDialog);
  otherDialog.setCalendarEventRoute({
    calendarId: otherEvent.calendar.id,
    eventId: otherEvent.id,
  });
  await TestUtils.waitForCondition(
    () => selectEventState(otherDialog, "selectCurrentDraft"),
    "The other session should load its own draft"
  );
  otherDialog.updateDraftSection("title", { title: "Other draft" });
  await openEdit(originalEvent);

  dialog.updateDraftSection("location", {
    enabledRows: { location: false },
    location: "Meeting room",
  });

  const calls = [];
  const save = dialog.save;
  const transact = browser.contentWindow.doTransaction;
  dialog.save = () => calls.push("Save");
  browser.contentWindow.doTransaction = () => calls.push("transaction");
  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector(".close-button"),
    {},
    browser.contentWindow
  );

  const panel = await waitForEventDiscardConfirmation(dialog);
  const closed = BrowserTestUtils.waitForEvent(dialog, "close");

  EventUtils.synthesizeMouseAtCenter(
    panel.querySelector(discardButtonSelector),
    {},
    browser.contentWindow
  );
  await closed;
  dialog.save = save;
  browser.contentWindow.doTransaction = transact;

  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft"),
    null,
    "Discard should clear the current draft"
  );
  Assert.equal(
    selectEventState(otherDialog, "selectCurrentDraft").title,
    "Other draft",
    "Discard should leave the other session's draft intact"
  );
  Assert.deepEqual(
    calls,
    [],
    "Discard should invoke neither Save nor a transaction"
  );
  const storedEvent = await calendar.getItem(originalEvent.id);

  Assert.equal(
    storedEvent.getProperty("LOCATION"),
    "Meeting room",
    "Discard should leave the stored event unchanged"
  );

  otherDialog.close();
  otherDialog.remove();
  otherDialog = null;
});

add_task(async function test_backRestoresLocationCheckboxFocus() {
  await openEdit(originalEvent);
  const { contentWindow } = browser;
  const locationRow = dialog.querySelector(
    "calendar-event-create-edit-location-row"
  );
  const checkbox = locationRow.shadowRoot.querySelector(".toggle-checkbox");

  checkbox.focus();
  EventUtils.synthesizeKey(" ", {}, contentWindow);
  await BrowserTestUtils.waitForAttributeRemoval("checked", locationRow);

  EventUtils.synthesizeKey("KEY_Escape", {}, contentWindow);
  await waitForEventDiscardConfirmation(dialog);
  EventUtils.synthesizeKey("KEY_Enter", {}, contentWindow);

  Assert.equal(
    locationRow.shadowRoot.activeElement,
    checkbox,
    "Back should restore focus to the Location checkbox"
  );
  Assert.ok(!checkbox.checked, "Back should leave Location off");

  dialog.close();
});

add_task(async function test_escapeWithFocusOutsideEditor() {
  await openEdit(originalEvent);
  const { contentWindow } = browser;
  const outsideButton = doc.getElementById("menuCreate");
  const closed = BrowserTestUtils.waitForEvent(dialog, "close");

  outsideButton.focus();
  EventUtils.synthesizeKey("KEY_Escape", {}, contentWindow);
  await closed;

  Assert.ok(!dialog.open, "Escape should close the clean editor from outside");

  await openEdit(originalEvent);
  dialog.updateDraftSection("title", { title: "Changed title" });
  outsideButton.focus();
  EventUtils.synthesizeKey("KEY_Escape", {}, contentWindow);

  Assert.ok(
    dialog.querySelector(confirmationSelector),
    "Escape should open the confirmation from outside the dirty editor"
  );

  await waitForEventDiscardConfirmation(dialog);
  EventUtils.synthesizeKey("KEY_Escape", {}, contentWindow);

  Assert.equal(
    doc.activeElement,
    outsideButton,
    "Back should restore focus to the control that received Escape"
  );

  dialog.close();
});

add_task(async function test_confirmationPaddingFollowsDensity() {
  await openEdit(originalEvent);
  dialog.updateDraftSection("title", { title: "Changed title" });
  EventUtils.synthesizeKey("KEY_Escape", {}, browser.contentWindow);

  const panel = await waitForEventDiscardConfirmation(dialog);
  const { contentWindow } = browser;
  const root = doc.documentElement;
  const densityCases = [
    ["compact", "15px"],
    ["touch", "21px"],
    [null, "18px"],
  ];

  for (const [density, padding] of densityCases) {
    if (density) {
      root.setAttribute("uidensity", density);
    } else {
      root.removeAttribute("uidensity");
    }

    Assert.equal(
      contentWindow.getComputedStyle(panel).paddingInlineStart,
      padding,
      `The confirmation should use ${padding} of side padding at ${density ?? "normal"} density`
    );
  }

  dialog.close();
});

add_task(async function test_keyboardFocusScrollsConfirmation() {
  const container = doc.getElementById("calendarDisplayBox");

  container.style.blockSize = "150px";
  await openEdit(originalEvent);
  dialog.updateDraftSection("title", { title: "Changed title" });
  dialog.updateDraftSection("description", { description: "<p>Notes</p>" });
  const maxEditorHeight = container.clientHeight - 2 * dialog.margin;
  const editorBounds = await TestUtils.waitForCondition(() => {
    const bounds = dialog.getBoundingClientRect();

    return bounds.height <= maxEditorHeight ? bounds.toJSON() : null;
  }, "The editor should fit the short Calendar view before confirmation");

  EventUtils.synthesizeKey("KEY_Escape", {}, browser.contentWindow);
  const panel = await waitForEventDiscardConfirmation(dialog);
  const overlay = panel.closest(".calendar-event-discard-overlay");
  const [backButton, discardButton] = panel.querySelectorAll("button");
  const overlayBounds = overlay.getBoundingClientRect();

  Assert.greater(
    overlay.scrollHeight,
    overlay.clientHeight,
    "The confirmation should overflow when the Calendar view is short"
  );
  Assert.lessOrEqual(
    backButton.getBoundingClientRect().bottom,
    overlayBounds.bottom,
    "The confirmation should scroll the focused Back button into view"
  );

  overlay.scrollTop = 0;
  EventUtils.synthesizeKey("KEY_Tab", {}, browser.contentWindow);

  Assert.equal(doc.activeElement, discardButton, "Tab should focus Discard");
  Assert.lessOrEqual(
    discardButton.getBoundingClientRect().bottom,
    overlayBounds.bottom,
    "Tab should scroll the focused Discard button into view"
  );
  Assert.deepEqual(
    dialog.getBoundingClientRect().toJSON(),
    editorBounds,
    "The confirmation should keep the editor position and size"
  );

  dialog.close();
  container.style.removeProperty("block-size");
});

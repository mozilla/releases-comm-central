/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

let dateTimeRow;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["calendar.event.createEditDialog.enabled", true]],
  });
  await CalendarTestUtils.openCalendarTab(window);

  const calendar = createCalendar();

  await window.showCalendarEventCreateEditDialog();

  const dialog = document.getElementById("calendarEventCreateEditDialog");

  Assert.ok(dialog?.open, "The new event dialog should open");

  dateTimeRow = dialog.querySelector("calendar-event-date-time-row");
  Assert.ok(dateTimeRow, "The dialog should have a Date and time row at open");

  const axeWatcher = await startAxeMutationObserverInWindow(window, {
    autoFinish: false,
    container: dialog,
    message: "The event dialog should pass accessibility checks",
  });

  registerCleanupFunction(async () => {
    await axeWatcher.finish();

    if (dialog.open) {
      dialog.close();
    }

    CalendarTestUtils.removeCalendar(calendar);
    await CalendarTestUtils.closeCalendarTab(window);
  });
});

add_task(function test_initialControls() {
  const initialControls = customElements
    .get("calendar-event-date-time-row")
    .template.querySelectorAll("button, input, select, menuitem");

  for (const control of initialControls) {
    Assert.ok(
      !control.hasAttribute("disabled"),
      `The ${control.dataset.l10nId} control should start enabled`
    );
  }

  const controlCases = [
    ["start-date", "date", "calendar-event-start-date"],
    ["start-time", "text", "calendar-event-start-time"],
    ["end-date", "date", "calendar-event-end-date"],
    ["end-time", "text", "calendar-event-end-time"],
    ["start-timezone", "select-one", "calendar-event-start-timezone"],
    ["end-timezone", "select-one", "calendar-event-end-timezone"],
  ];

  const controls = dateTimeRow.querySelectorAll(
    ".calendar-event-date-time-controls > :is(input, select), " +
      ".calendar-event-time-field > input"
  );

  Assert.equal(
    controls.length,
    controlCases.length,
    "The Date and time row should contain exactly the expected native controls"
  );

  for (const [index, [name, type, messageId]] of controlCases.entries()) {
    const control = controls[index];

    Assert.ok(
      control.classList.contains(`event-${name}`),
      `The ${name} control should be in position ${index + 1}`
    );
    Assert.equal(
      control.type,
      type,
      `The ${name} control should have type ${type}`
    );
    Assert.equal(
      document.l10n.getAttributes(control).id,
      messageId,
      `The ${name} control should use its accessible-name message`
    );
  }
});

add_task(async function test_optionsMenu() {
  const dateTimeHeading = dateTimeRow.querySelector('[slot="label"]');
  const optionsButton = dateTimeHeading.querySelector(
    ".date-time-options-button"
  );
  const optionsMenu = dateTimeRow.querySelector(
    ".calendar-event-date-time-options"
  );

  Assert.ok(
    optionsButton,
    "The Date and time heading should have an options button"
  );
  Assert.ok(optionsMenu, "The Date and time row should have an options menu");

  Assert.ok(
    XULElement.isInstance(optionsMenu),
    "The Date and time options menu should be a XUL element"
  );
  Assert.equal(
    optionsMenu.localName,
    "menupopup",
    "The Date and time options menu should have the menupopup tag"
  );
  Assert.equal(
    optionsMenu.parentElement,
    dateTimeHeading,
    "The options menu should be in the label container"
  );
  Assert.equal(
    optionsButton.nextElementSibling,
    optionsMenu,
    "The options menu should immediately follow its button"
  );

  const dateOptions = optionsMenu.querySelectorAll('menuitem[type="checkbox"]');
  const menuItems = Array.from(optionsMenu.querySelectorAll("menuitem"));

  Assert.deepEqual(
    Array.from(dateOptions, item => item.dataset.dateOption),
    ["allDay", "multiDay", "separateTimezones"],
    "The options menu should contain all three Date and time checkboxes"
  );

  Assert.deepEqual(
    menuItems.map(item => document.l10n.getAttributes(item).id),
    [
      "calendar-event-all-day",
      "calendar-event-multi-day",
      "calendar-event-separate-timezones",
      "calendar-event-repeat-add",
    ],
    "The options menu should have the localized date options and Add recurrence"
  );

  await document.l10n.translateElements(menuItems);

  for (const item of menuItems) {
    Assert.ok(
      item.getAttribute("label"),
      `The ${item.dataset.l10nId} menu item should have a label`
    );
  }
});

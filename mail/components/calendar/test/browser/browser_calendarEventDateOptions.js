/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals createCalendar, createEventWithDialog, modifyEventWithDialog,
 * selectEventState, CalendarTestUtils, waitForRoutedCreateEditDialogOpen,
 * assertDateTimeLayout, closeDialog */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
const tabmail = document.getElementById("tabmail");
let calendar;
let restrictedTimezoneCalendar;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["intl.locale.requested", "en-US"],
      ["intl.regional_prefs.use_os_locales", false],
      ["intl.date_time.pattern_override.time_short", "HH:mm"],
    ],
  });

  await CalendarTestUtils.openCalendarTab(window);
  calendar = createCalendar();

  const dialogRoot = document.querySelector(".calendar-dialog-root");
  const axeWatcher = await startAxeMutationObserverInWindow(window, {
    autoFinish: false,
    container: dialogRoot,
    message: "Date options should pass axe checks",
  });

  registerCleanupFunction(async () => {
    await axeWatcher.finish();

    const dialog = dialogRoot.querySelector(
      "#calendarEventCreateEditDialog[open]"
    );

    if (dialog) {
      await closeDialog(dialog);
    }

    CalendarTestUtils.removeCalendar(calendar);

    if (restrictedTimezoneCalendar) {
      CalendarTestUtils.removeCalendar(restrictedTimezoneCalendar);
    }

    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
  });
});

add_task(async function test_dateOptionsMenuOpensClosesAndRestoresFocus() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const dialogOpen = waitForRoutedCreateEditDialogOpen();
  createEventWithDialog(calendar, cal.createDateTime("20261212T103500Z"));
  const dialog = await dialogOpen;
  const menu = dialog.querySelector(".calendar-event-date-time-options");
  const optionsButton = dialog.querySelector(".date-time-options-button");
  const allDay = menu.querySelector('[data-date-option="allDay"]');
  const multiDay = menu.querySelector('[data-date-option="multiDay"]');

  optionsButton.focus();
  const allDayActive = BrowserTestUtils.waitForEvent(
    allDay,
    "DOMMenuItemActive"
  );

  EventUtils.synthesizeKey("KEY_Enter", {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");
  await allDayActive;

  Assert.equal(
    optionsButton.getAttribute("aria-expanded"),
    "true",
    "The options button should announce that the menu is open"
  );
  Assert.ok(
    allDay.hasAttribute("_moz-menuactive"),
    "Opening the menu with Enter should highlight the first option"
  );

  const multiDayActive = BrowserTestUtils.waitForEvent(
    multiDay,
    "DOMMenuItemActive"
  );

  EventUtils.synthesizeKey("KEY_ArrowDown", {}, window);
  await multiDayActive;
  Assert.ok(
    multiDay.hasAttribute("_moz-menuactive"),
    "Arrow Down should highlight the next option"
  );

  EventUtils.synthesizeKey("KEY_Escape", {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "hidden");

  Assert.ok(dialog.open, "Escape should dismiss only the options menu");
  Assert.equal(
    optionsButton.getAttribute("aria-expanded"),
    "false",
    "The options button should announce that the menu is closed"
  );
  Assert.equal(
    document.activeElement,
    optionsButton,
    "Escape should return focus to the options button"
  );

  EventUtils.synthesizeMouseAtCenter(optionsButton, {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  EventUtils.synthesizeMouseAtCenter(optionsButton, {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  Assert.equal(
    menu.state,
    "closed",
    "Clicking the opener again should close the menu"
  );

  dialog.querySelector(".event-title-input").focus();
  EventUtils.synthesizeMouseAtCenter(optionsButton, {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  EventUtils.synthesizeKey("KEY_Escape", {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "hidden");

  Assert.ok(
    dialog.open,
    "Escape should keep the draft open after a pointer open"
  );

  await closeDialog(dialog);
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_separateTimezones() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const dialogOpen = waitForRoutedCreateEditDialogOpen();
  createEventWithDialog(calendar, cal.createDateTime("20261212T103500Z"));
  const dialog = await dialogOpen;
  const menu = dialog.querySelector(".calendar-event-date-time-options");
  const optionsButton = dialog.querySelector(".date-time-options-button");

  const layouts = [
    [
      "multiDay",
      [
        ["start-date", "start-time", "start-timezone"],
        ["end-date", "end-time"],
      ],
    ],
    [
      "separateTimezones",
      [
        ["start-date", "start-time", "start-timezone"],
        ["end-date", "end-time", "end-timezone"],
      ],
    ],
  ];

  for (const [option, rows] of layouts) {
    EventUtils.synthesizeMouseAtCenter(optionsButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");

    menu.activateItem(menu.querySelector(`[data-date-option="${option}"]`));
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");

    assertDateTimeLayout(dialog, rows);
  }

  const endTimezone = dialog.querySelector(".event-end-timezone");
  endTimezone.value = "America/New_York";
  endTimezone.dispatchEvent(new Event("change", { bubbles: true }));

  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").end.timezoneId,
    "America/New_York",
    "The draft should store the selected end time zone ID"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").end.icalString,
    "20261212T110500",
    "Choosing a time zone should preserve the entered time of day"
  );

  await closeDialog(dialog);
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_allDayRestoresTimesAndTimezones() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const start = cal.createDateTime("20261212T103500Z");
  const end = cal.createDateTime("20261212T110500");
  end.timezone = cal.timezoneService.getTimezone("America/New_York");

  const dialogOpen = waitForRoutedCreateEditDialogOpen();
  createEventWithDialog(calendar, start, end);
  const dialog = await dialogOpen;
  const menu = dialog.querySelector(".calendar-event-date-time-options");
  const optionsButton = dialog.querySelector(".date-time-options-button");
  const allDay = menu.querySelector('[data-date-option="allDay"]');

  async function toggleAllDay() {
    EventUtils.synthesizeMouseAtCenter(optionsButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");

    menu.activateItem(allDay);
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  }

  const { start: timedStart, end: timedEnd } = selectEventState(
    dialog,
    "selectCurrentDraft"
  );

  Assert.deepEqual(
    [timedStart.timezoneId, timedEnd.timezoneId],
    ["UTC", "America/New_York"],
    "The draft should start with separate time zones."
  );

  await toggleAllDay();

  Assert.deepEqual(
    selectEventState(dialog, "selectDateTimeState").previousTimedDates,
    { start: timedStart, end: timedEnd },
    "The draft session should keep both timed endpoints while All-day is on"
  );
  Assert.equal(
    dialog.querySelector(".event-end-date").value,
    "2026-12-12",
    "The end control should show the last day of the all-day event"
  );

  await toggleAllDay();

  const { start: restoredStart, end: restoredEnd } = selectEventState(
    dialog,
    "selectCurrentDraft"
  );

  Assert.deepEqual(
    { start: restoredStart, end: restoredEnd },
    { start: timedStart, end: timedEnd },
    "Turning off All-day should restore both times and time zones"
  );

  await closeDialog(dialog);
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_selectedTimezoneShowsFullName() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["widget.macos.allow-native-select", false],
    ],
  });

  const timezone = cal.timezoneService.getTimezone("America/New_York");
  const start = cal.createDateTime("20261212T103500Z").getInTimezone(timezone);
  const dialogOpen = waitForRoutedCreateEditDialogOpen();

  createEventWithDialog(calendar, start);

  const dialog = await dialogOpen;
  const select = dialog.querySelector(".event-start-timezone");

  Assert.equal(
    select.value,
    timezone.tzid,
    "The time zone field should select the timed draft's start zone."
  );

  await SimpleTest.promiseFocus(window);
  select.scrollIntoView({ block: "nearest", behavior: "instant" });

  const popupShown = BrowserTestUtils.waitForSelectPopupShown(window);

  EventUtils.synthesizeMouseAtCenter(select, {}, window);

  const popup = await popupShown;
  const selectedLabel = popup.parentNode.selectedItem?.label;

  popup.hidePopup();
  await BrowserTestUtils.waitForPopupEvent(popup, "hidden");

  Assert.equal(
    selectedLabel,
    timezone.displayName,
    "The native popup should show the full name of the selected time zone."
  );

  const service = Cc["@mozilla.org/accessibilityService;1"].getService(
    Ci.nsIAccessibilityService
  );

  const accessible = await TestUtils.waitForCondition(
    () => service.getAccessibleFor(select),
    "The time zone field should appear in the accessibility tree."
  );

  Assert.equal(
    accessible.value,
    timezone.displayName,
    "Assistive technology should receive the full time zone name."
  );

  await closeDialog(dialog);
});

add_task(async function test_unavailableTimezoneOptions() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  restrictedTimezoneCalendar = cal.manager.createCalendar(
    "memory",
    Services.io.newURI("moz-memory-calendar://")
  );
  restrictedTimezoneCalendar.name = "Calendar with time zone restrictions";

  restrictedTimezoneCalendar.setProperty(
    "capabilities.timezones.UTC.supported",
    false
  );

  restrictedTimezoneCalendar.setProperty(
    "capabilities.timezones.floating.supported",
    false
  );

  cal.manager.registerCalendar(restrictedTimezoneCalendar);

  const parser = Cc["@mozilla.org/calendar/ics-parser;1"].createInstance(
    Ci.calIIcsParser
  );

  parser.parseString(
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//Test//EN",
      "BEGIN:VTIMEZONE",
      "TZID:Custom/UnavailableEnd",
      "BEGIN:STANDARD",
      "DTSTART:19700101T000000",
      "TZOFFSETFROM:+0300",
      "TZOFFSETTO:+0300",
      "END:STANDARD",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "UID:event-with-unavailable-time-zones",
      "DTSTAMP:20261201T120000Z",
      "SUMMARY:Event with unavailable time zones",
      "DTSTART:20261212T103542Z",
      "DTEND;TZID=Custom/UnavailableEnd:20261213T140517",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n")
  );

  const [event] = parser.getItems();
  const savedEvent = await restrictedTimezoneCalendar.addItem(event);
  const dialogOpen = waitForRoutedCreateEditDialogOpen();

  modifyEventWithDialog(savedEvent, false);

  const dialog = await dialogOpen;
  const timezoneCases = [
    ["start", "UTC", "America/New_York"],
    ["end", "Custom/UnavailableEnd", "Europe/Berlin"],
  ];

  for (const [endpoint, savedZoneId, newZoneId] of timezoneCases) {
    const select = dialog.querySelector(`.event-${endpoint}-timezone`);

    Assert.equal(
      select.value,
      savedZoneId,
      `The ${endpoint} field should display its saved time zone.`
    );
    Assert.ok(
      select.selectedOptions[0].disabled,
      `The saved ${endpoint} zone should be unavailable as a choice.`
    );
    Assert.equal(
      select.querySelector('option[value="floating"]'),
      null,
      `The ${endpoint} list should omit floating time.`
    );

    select.value = newZoneId;
    select.dispatchEvent(new Event("change", { bubbles: true }));

    const draft = selectEventState(dialog, "selectCurrentDraft");

    Assert.equal(
      draft[endpoint].timezoneId,
      newZoneId,
      `The draft should store the new ${endpoint} time zone.`
    );
    Assert.equal(
      select.value,
      newZoneId,
      `The ${endpoint} field should display the new time zone.`
    );
    Assert.equal(
      select.querySelector(`option[value="${savedZoneId}"]`),
      null,
      `The ${endpoint} list should remove its old time zone.`
    );
  }

  await closeDialog(dialog);
});

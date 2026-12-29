/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals createEventWithDialog, modifyEventWithDialog */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
let calendar;
let restrictedTimezoneCalendar;
let clockSandbox;

add_setup(async function () {
  // Use a fixed regional format for assertions on displayed times.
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
    message:
      "The Date and Time dialog scenarios should pass accessibility checks",
  });

  registerCleanupFunction(async () => {
    clockSandbox?.restore();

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

    await CalendarTestUtils.closeCalendarTab(window);
  });
});

add_task(async function test_editLoadsFirstOccurrenceInItsTimeZone() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const timezone = cal.timezoneService.getTimezone("America/New_York");
  const event = new CalEvent();
  event.title = "Evening series";
  // Both times fall on the next calendar day in UTC.
  event.startDate = cal.createDateTime("20261212T193000");
  event.startDate.timezone = timezone;
  event.endDate = cal.createDateTime("20261212T200000");
  event.endDate.timezone = timezone;
  event.recurrenceInfo = new CalRecurrenceInfo(event);
  event.recurrenceInfo.appendRecurrenceItem(
    cal.createRecurrenceRule("RRULE:FREQ=DAILY;COUNT=2")
  );

  const savedEvent = await calendar.addItem(event);
  const occurrence = savedEvent.recurrenceInfo.getOccurrenceFor(
    savedEvent.startDate
  );
  const dialogOpen = waitForRoutedEventDialogOpen();
  modifyEventWithDialog(occurrence, false);
  const dialog = await dialogOpen;
  const { start, end } = selectEventState(dialog, "selectCurrentDraft");

  Assert.deepEqual(
    [start.icalString, end.icalString],
    ["20261212T193000", "20261212T200000"],
    "The draft should keep the first occurrence's local dates and times"
  );
  Assert.deepEqual(
    [start.timezoneId, end.timezoneId],
    [timezone.tzid, timezone.tzid],
    "The draft should keep the first occurrence's time zone at both ends"
  );

  await closeDialog(dialog);
});

add_task(async function test_editLoadsDateTimeValues() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = new CalEvent();
  event.title = "Two days";
  event.startDate = cal.createDateTime("20261212T103500Z");
  event.endDate = cal.createDateTime("20261213T112000");
  event.endDate.timezone = cal.timezoneService.getTimezone("America/New_York");

  const savedEvent = await calendar.addItem(event);
  const dialogOpen = waitForRoutedEventDialogOpen();
  modifyEventWithDialog(savedEvent, false);
  const dialog = await dialogOpen;

  Assert.deepEqual(
    selectEventState(dialog, "selectCurrentDraft").end,
    {
      icalString: "20261213T112000",
      isDate: false,
      nativeTime: String(savedEvent.endDate.nativeTime),
      timezoneId: "America/New_York",
    },
    "The draft should keep the end date, wall time and time zone in plain data"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").start.timezoneId,
    "UTC",
    "The draft should keep the separate start time zone"
  );
  Assert.ok(
    !selectEventState(dialog, "selectIsDirty"),
    "Loading dates should leave the edit draft clean"
  );
  Assert.equal(
    dialog.querySelector(".event-start-date").value,
    "2026-12-12",
    "The field should show the saved start date"
  );
  Assert.equal(
    dialog.querySelector(".event-end-date").value,
    "2026-12-13",
    "The field should show the saved end date"
  );
  Assert.equal(
    dialog.querySelector(".event-start-time").value,
    "10:35",
    "The start field should show the saved time in its own time zone"
  );
  Assert.equal(
    dialog.querySelector(".event-end-time").value,
    "11:20",
    "The end field should show the saved time in its own time zone"
  );

  const startDate = dialog.querySelector(".event-start-date");

  startDate.value = "2026-12-11";
  startDate.dispatchEvent(new Event("input", { bubbles: true }));

  const draftAfterStart = selectEventState(dialog, "selectCurrentDraft");

  Assert.deepEqual(
    [draftAfterStart.start.icalString, draftAfterStart.end.icalString],
    ["20261211T103500Z", "20261213T112000"],
    "Changing the start date should keep the start time and the original end."
  );

  const endDate = dialog.querySelector(".event-end-date");

  endDate.value = "2026-12-14";
  endDate.dispatchEvent(new Event("input", { bubbles: true }));

  const draftAfterEnd = selectEventState(dialog, "selectCurrentDraft");
  const storedAfterEnd = await calendar.getItem(savedEvent.id);

  Assert.deepEqual(
    [draftAfterEnd.start.icalString, draftAfterEnd.end.icalString],
    ["20261211T103500Z", "20261214T112000"],
    "Changing the end date should keep the edited start and the end time."
  );
  Assert.equal(
    draftAfterEnd.end.timezoneId,
    "America/New_York",
    "Changing the end date should keep its time zone."
  );
  Assert.deepEqual(
    [storedAfterEnd.startDate.icalString, storedAfterEnd.endDate.icalString],
    ["20261212T103500Z", "20261213T112000"],
    "The calendar should keep both original dates before Save."
  );

  await closeDialog(dialog);
});

add_task(async function test_endDatePickerKeepsFocusOnCollapse() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = new CalEvent();
  event.title = "Timed event with two dates";
  event.startDate = cal.createDateTime("20261212T103000Z");
  event.endDate = cal.createDateTime("20261219T113000Z");

  const savedEvent = await calendar.addItem(event);
  const dialogOpen = waitForRoutedEventDialogOpen();

  modifyEventWithDialog(savedEvent, false);

  const dialog = await dialogOpen;
  const endDate = dialog.querySelector(".event-end-date");
  const controls = dialog.querySelectorAll(
    ".calendar-event-date-time-controls > :is(input, select), " +
      ".calendar-event-time-field > input"
  );

  Assert.deepEqual(
    Array.from(controls, control => control.dataset.l10nId),
    [
      "calendar-event-start-date",
      "calendar-event-start-time",
      "calendar-event-start-timezone",
      "calendar-event-end-date",
      "calendar-event-end-time",
      "calendar-event-end-timezone",
    ],
    "The controls should follow the two-date order."
  );

  endDate.focus();

  const pickerShown = BrowserTestUtils.waitForDateTimePickerPanelShown(window);

  EventUtils.synthesizeKey(" ", {}, window);

  const picker = await pickerShown;
  const pickerWindow = picker.querySelector(
    "#DateTimePickerPanelPopupFrame"
  ).contentWindow;

  // Move to the start date one week earlier, then select that date.
  EventUtils.synthesizeKey("KEY_ArrowUp", {}, pickerWindow);
  EventUtils.synthesizeKey("KEY_Enter", {}, pickerWindow);

  await BrowserTestUtils.waitForPopupEvent(picker, "hidden");

  await BrowserTestUtils.waitForMutationCondition(
    endDate,
    { attributes: true, attributeFilter: ["hidden"] },
    () => endDate.hidden
  );

  Assert.equal(
    endDate.value,
    "2026-12-12",
    "The end date should match the start date after the picker closes"
  );

  Assert.equal(
    document.activeElement,
    dialog.querySelector(".event-end-time"),
    "The end time should have focus after the end date hides"
  );

  await closeDialog(dialog);
});

add_task(async function test_editShowsSavedAllDayDates() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = new CalEvent();
  event.title = "Three all-day dates";
  event.startDate = cal.createDateTime("20261212");
  event.endDate = cal.createDateTime("20261215");

  const savedEvent = await calendar.addItem(event);
  const dialogOpen = waitForRoutedEventDialogOpen();
  modifyEventWithDialog(savedEvent, false);
  const dialog = await dialogOpen;
  const { start, end } = selectEventState(dialog, "selectCurrentDraft");

  Assert.ok(
    start.isDate && end.isDate,
    "The draft should load both dates as all-day"
  );
  Assert.equal(
    end.icalString,
    "20261215",
    "The draft should keep the exclusive end date"
  );
  Assert.equal(
    dialog.querySelector(".event-start-date").value,
    "2026-12-12",
    "The start field should show the first saved day"
  );
  Assert.equal(
    dialog.querySelector(".event-end-date").value,
    "2026-12-14",
    "The end field should show the last included day"
  );
  Assert.equal(
    dialog.querySelector(".event-start-time").value,
    "",
    "The start time field should be empty for an all-day event"
  );
  Assert.equal(
    dialog.querySelector(".event-end-time").value,
    "",
    "The end time field should be empty for an all-day event"
  );

  const endDate = dialog.querySelector(".event-end-date");

  endDate.value = "2026-12-16";
  endDate.dispatchEvent(new Event("input", { bubbles: true }));

  const draft = selectEventState(dialog, "selectCurrentDraft");

  Assert.deepEqual(
    [draft.start.icalString, draft.end.icalString],
    ["20261212", "20261217"],
    "The last included day should change the exclusive end and keep the start."
  );

  await closeDialog(dialog);

  const storedEvent = await calendar.getItem(savedEvent.id);
  Assert.equal(
    storedEvent.startDate.icalString,
    "20261212",
    "Closing without Save should keep the stored start date."
  );
  Assert.equal(
    storedEvent.endDate.icalString,
    "20261215",
    "Closing without Save should keep the stored end date."
  );
});

add_task(async function test_createUsesSelectedDates() {
  await using _prefs = await SpecialPowers.prefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.events.defaultTransparency.standard.transparent", false],
      ["calendar.events.defaultTransparency.allday.transparent", true],
    ],
  });

  const start = cal.createDateTime("20261212T103500Z");
  const end = cal.createDateTime("20261212T112000Z");
  let dialogOpen = waitForRoutedEventDialogOpen();
  createEventWithDialog(calendar, start, end);
  let dialog = await dialogOpen;

  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").start.icalString,
    start.icalString,
    "A timed selection should keep its start time"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").end.icalString,
    end.icalString,
    "A timed selection should keep its end time"
  );
  Assert.equal(
    dialog.querySelector(".event-start-date").value,
    "2026-12-12",
    "The start field should show the selected date"
  );
  Assert.equal(
    dialog.querySelector(".event-end-time").value,
    "11:20",
    "The end field should show the selected time"
  );

  const startDate = dialog.querySelector(".event-start-date");

  startDate.value = "2026-12-13";
  startDate.dispatchEvent(new Event("input", { bubbles: true }));

  const draft = selectEventState(dialog, "selectCurrentDraft");

  Assert.deepEqual(
    [draft.start.icalString, draft.end.icalString],
    ["20261213T103500Z", "20261213T112000Z"],
    "Editing a one-day event should move both dates and keep both times."
  );

  await closeDialog(dialog);

  const allDayStartDate = "20261231";

  dialogOpen = waitForRoutedEventDialogOpen();

  createEventWithDialog(
    calendar,
    cal.createDateTime(allDayStartDate),
    null,
    null,
    null,
    true
  );

  dialog = await dialogOpen;
  const allDayDraft = selectEventState(dialog, "selectCurrentDraft");

  Assert.ok(allDayDraft.start.isDate, "The draft start should be date-only");
  Assert.ok(allDayDraft.end.isDate, "The draft end should be date-only");
  Assert.equal(
    allDayDraft.start.icalString,
    allDayStartDate,
    "An all-day selection should start on the selected date"
  );
  Assert.equal(
    allDayDraft.end.icalString,
    "20270101",
    "An all-day selection should end at the start of the following day"
  );
  Assert.equal(
    dialog.querySelector(".event-end-date").value,
    "2026-12-31",
    "The end field should display the last day included in the event"
  );
  Assert.equal(
    allDayDraft.availability,
    "free",
    "The all-day draft should default to Free"
  );
  assertDateTimeLayout(dialog, [["start-date", "end-date"]]);

  await closeDialog(dialog);
});

add_task(async function test_dateTimeRangeValidation() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const dialogOpen = waitForRoutedEventDialogOpen();
  const start = cal.createDateTime("20261212T103500Z");
  createEventWithDialog(calendar, start);
  const dialog = await dialogOpen;
  const title = dialog.querySelector(".event-title-input");
  const endTime = dialog.querySelector(".event-end-time");
  const saveButton = dialog.querySelector(".calendar-event-save");
  const error = dialog.querySelector(".calendar-event-date-time-error");

  const eventTitle = "Event with edited time";

  title.value = eventTitle;
  title.dispatchEvent(new Event("input", { bubbles: true }));
  endTime.value = "10:10";
  endTime.dispatchEvent(new Event("input", { bubbles: true }));
  endTime.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));

  Assert.ok(
    saveButton.disabled,
    "Save should be disabled for a reversed range"
  );
  Assert.equal(
    document.l10n.getAttributes(error).id,
    "calendar-event-date-time-range-error",
    "The row should explain the reversed range"
  );

  endTime.value = "13:07";
  endTime.dispatchEvent(new Event("input", { bubbles: true }));

  Assert.ok(!saveButton.disabled, "Correcting the range should enable Save");
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").end.icalString,
    "20261212T130700Z",
    "The draft should accept a time between quarter hours"
  );

  endTime.value = "13:";
  endTime.dispatchEvent(new Event("input", { bubbles: true }));
  const invalidSave = await dialog.save();

  Assert.equal(
    invalidSave.status,
    "invalid",
    "Save should reject an incomplete time before the user leaves the field"
  );

  const picker = endTime.parentElement.querySelector("select");
  const pickerButton = endTime.parentElement.querySelector("button");

  pickerButton.focus();
  EventUtils.synthesizeKey(" ", {}, window);

  Assert.equal(
    picker.options[0].value,
    "00:00",
    "The end time picker should start at midnight"
  );

  picker.value = "13:15";
  EventUtils.synthesizeKey("KEY_Enter", {}, window);

  const result = await dialog.save();

  Assert.equal(
    result.status,
    "success",
    "Choosing a valid time should allow Save"
  );

  const events = await calendar.getItemsAsArray(
    Ci.calICalendar.ITEM_FILTER_TYPE_EVENT,
    0,
    null,
    null
  );

  const saved = events.find(event => event.title == eventTitle);

  Assert.ok(saved, "The calendar should contain the saved event");
  Assert.equal(
    saved.endDate.icalString,
    "20261212T131500Z",
    "The event should save the chosen end time"
  );

  await closeDialog(dialog);
  await calendar.deleteItem(saved);
});

add_task(async function test_dateOptionsMenuOpensClosesAndRestoresFocus() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const dialogOpen = waitForRoutedEventDialogOpen();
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

  const dialogOpen = waitForRoutedEventDialogOpen();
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

  const dialogOpen = waitForRoutedEventDialogOpen();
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
  const dialogOpen = waitForRoutedEventDialogOpen();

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
  const dialogOpen = waitForRoutedEventDialogOpen();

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

add_task(async function test_createFromContextWithOnlyADay() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.event.defaultlength", 60],
    ],
  });

  clockSandbox = sinon.createSandbox();

  const now = cal.createDateTime("20261203T100500Z");
  clockSandbox.stub(cal.dtz, "now").callsFake(() => now.clone());

  const { type: previousView, selectedDay: previousDay } = window.currentView();
  const selectedDay = cal.createDateTime("20261212");
  const command = document.getElementById(
    "calendar-view-context-menu-newevent"
  );

  for (const view of ["day", "week", "multiweek", "month"]) {
    await CalendarTestUtils.setCalendarView(window, view);
    window.goToDate(selectedDay);
    await CalendarTestUtils.ensureViewLoaded(window);
    window.currentView().selectedDateTime = null;

    const dialogOpen = waitForRoutedEventDialogOpen();
    command.doCommand();
    const dialog = await dialogOpen;

    Assert.equal(
      dialog.querySelector(".event-start-date").value,
      "2026-12-12",
      `New Event in ${view} view should keep the selected day`
    );
    Assert.equal(
      dialog.querySelector(".event-start-time").value,
      "10:30",
      `New Event in ${view} view should use the next half-hour`
    );
    Assert.equal(
      dialog.querySelector(".event-end-time").value,
      "11:00",
      `New Event in ${view} view should end 30 minutes after the start`
    );

    await closeDialog(dialog);
  }

  clockSandbox.restore();
  clockSandbox = null;

  await CalendarTestUtils.setCalendarView(window, previousView);
  window.goToDate(previousDay);
  await CalendarTestUtils.ensureViewLoaded(window);
});

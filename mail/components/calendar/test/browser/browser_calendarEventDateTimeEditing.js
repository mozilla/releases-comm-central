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

const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
const tabmail = document.getElementById("tabmail");
const sandbox = sinon.createSandbox();
let calendar;
let previousCalendarView;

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
    message: "Date and time editing should pass axe checks",
  });

  registerCleanupFunction(async () => {
    sandbox.restore();
    await axeWatcher.finish();

    const dialog = dialogRoot.querySelector(
      "#calendarEventCreateEditDialog[open]"
    );

    if (dialog) {
      await closeDialog(dialog);
    }

    if (previousCalendarView) {
      await CalendarTestUtils.setCalendarView(
        window,
        previousCalendarView.type
      );
      window.goToDate(previousCalendarView.selectedDay);
      await CalendarTestUtils.ensureViewLoaded(window);
    }

    CalendarTestUtils.removeCalendar(calendar);
    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();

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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  let dialogOpen = waitForRoutedCreateEditDialogOpen();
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

  dialogOpen = waitForRoutedCreateEditDialogOpen();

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

  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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

add_task(async function test_createFromContextWithOnlyADay() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.event.defaultlength", 60],
    ],
  });

  const now = cal.createDateTime("20261203T100500Z");
  sandbox.stub(cal.dtz, "now").callsFake(() => now.clone());

  const currentCalendarView = window.currentView();
  previousCalendarView = {
    type: currentCalendarView.type,
    selectedDay: currentCalendarView.selectedDay,
  };

  const selectedDay = cal.createDateTime("20261212");
  const command = document.getElementById(
    "calendar-view-context-menu-newevent"
  );

  for (const view of ["day", "week", "multiweek", "month"]) {
    await CalendarTestUtils.setCalendarView(window, view);
    window.goToDate(selectedDay);
    await CalendarTestUtils.ensureViewLoaded(window);
    window.currentView().selectedDateTime = null;

    const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
});

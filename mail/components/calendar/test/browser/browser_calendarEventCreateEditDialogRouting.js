/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals createCalendar, createEvent, createEventWithDialog, createTodoWithDialog, modifyEventWithDialog, selectEventState, CalendarTestUtils */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);
const { CalTodo } = ChromeUtils.importESModule(
  "resource:///modules/CalTodo.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
const DELETE_PROMPT = "chrome://messenger/content/calendarPrompt.xhtml";
const tabmail = document.getElementById("tabmail");
let calendar;
let calendarEvent;
let recurringEvent;
let calendarTask;
let restrictedTimezoneCalendar;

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
  calendarEvent = await createEvent({
    calendar,
    name: "Create/Edit Route Event",
  });
  recurringEvent = await createEvent({
    calendar,
    name: "Create/Edit Route Recurring Event",
    repeats: true,
  });
  calendarTask = new CalTodo();
  calendarTask.title = "Create/Edit Route Task";
  calendarTask = await calendar.addItem(calendarTask);

  const axeWatcher = await startAxeMutationObserverInWindow(window, {
    container: document.querySelector(".calendar-dialog-root"),
    message: "The routed create/edit dialog stayed axe-clean",
  });

  registerCleanupFunction(async () => {
    await axeWatcher.finish();
    const dialog = getCreateEditDialog();
    if (dialog?.open) {
      dialog.close();
    }
    CalendarTestUtils.removeCalendar(calendar);

    if (restrictedTimezoneCalendar) {
      CalendarTestUtils.removeCalendar(restrictedTimezoneCalendar);
    }

    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
  });
});

function getCreateEditDialog() {
  return document.getElementById("calendarEventCreateEditDialog");
}

function assertNewEventRoute(dialog, source) {
  Assert.ok(dialog.open, `${source} opens the create/edit dialog`);
  Assert.equal(
    dialog.getAttribute("calendar-id"),
    null,
    `${source} has no calendar ID`
  );
  Assert.equal(
    dialog.getAttribute("event-id"),
    null,
    `${source} has no event ID`
  );
  Assert.equal(
    dialog.getAttribute("recurrence-id"),
    null,
    `${source} has no recurrence ID`
  );
  Assert.ok(
    !("calendarEvent" in dialog),
    `${source} does not give the dialog a raw Calendar event`
  );
}

function assertEditEventRoute(dialog, event, source) {
  Assert.ok(dialog.open, `${source} opens the create/edit dialog`);
  Assert.equal(
    dialog.getAttribute("calendar-id"),
    calendar.id,
    `${source} sets the calendar ID`
  );
  Assert.equal(
    dialog.getAttribute("event-id"),
    event.id,
    `${source} sets the event ID`
  );
}

function waitForCreateEditDialogOpen() {
  const dialogRoot = document.querySelector(".calendar-dialog-root");
  return BrowserTestUtils.waitForMutationCondition(
    dialogRoot,
    {
      attributes: true,
      attributeFilter: ["open"],
      childList: true,
      subtree: true,
    },
    () => getCreateEditDialog()?.open,
    "Waiting for the create/edit dialog to open"
  ).then(() => {
    const dialog = getCreateEditDialog();
    Assert.ok(BrowserTestUtils.isVisible(dialog), "The dialog is visible");
    Assert.ok(dialog.container, "The dialog has a positioning container");
    Assert.equal(
      dialog.margin,
      12,
      "The dialog has a finite positioning margin"
    );
    Assert.ok(dialog.style.left, "The dialog has a horizontal position");
    Assert.ok(dialog.style.top, "The dialog has a vertical position");
    Assert.ok(dialog.style.maxHeight, "The dialog has a height limit");
    return dialog;
  });
}

async function closeCreateEditDialog(dialog) {
  if (!dialog.open) {
    return;
  }
  const closed = BrowserTestUtils.waitForMutationCondition(
    dialog,
    {
      attributes: true,
      attributeFilter: ["open"],
    },
    () => !dialog.open,
    "Waiting for the create/edit dialog to close"
  );
  dialog.close();
  await closed;
}

async function closeLegacyEventDialog(dialogWindow) {
  const closed = BrowserTestUtils.domWindowClosed(dialogWindow);
  dialogWindow.document.querySelector("dialog").getButton("cancel").click();
  await closed;
}

add_task(async function test_prefEnabledRoutesEventsByIdentity() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const startDate = cal.createDateTime("20261212T103000Z");
  const endDate = cal.createDateTime("20261212T113000Z");

  let dialogOpen = waitForCreateEditDialogOpen();
  createEventWithDialog(calendar, startDate, endDate);
  let dialog = await dialogOpen;

  assertNewEventRoute(dialog, "New Event");

  assertDateTimeLayout(dialog, [
    ["start-date"],
    ["start-time", "end-time", "start-timezone"],
  ]);

  await closeCreateEditDialog(dialog);

  dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(calendarEvent, false);
  dialog = await dialogOpen;

  assertEditEventRoute(dialog, calendarEvent, "Edit");
  Assert.equal(
    dialog.getAttribute("recurrence-id"),
    null,
    "Editing a non-recurring event has no recurrence ID"
  );
  await closeCreateEditDialog(dialog);

  const occurrence = recurringEvent.recurrenceInfo.getNextOccurrence(
    recurringEvent.startDate
  );
  Assert.ok(occurrence, "The recurring event has an occurrence");

  dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(occurrence, false);
  dialog = await dialogOpen;

  assertEditEventRoute(dialog, recurringEvent, "Occurrence edit");
  Assert.equal(
    dialog.getAttribute("recurrence-id"),
    String(occurrence.recurrenceId.nativeTime),
    "Occurrence edit sets the exact recurrence ID"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").start.icalString,
    occurrence.startDate.icalString,
    "The draft should load the selected occurrence's start date"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").end.icalString,
    occurrence.endDate.icalString,
    "The draft should load the selected occurrence's end date"
  );

  await closeCreateEditDialog(dialog);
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
  const dialogOpen = waitForCreateEditDialogOpen();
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

  await closeCreateEditDialog(dialog);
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
  const dialogOpen = waitForCreateEditDialogOpen();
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

  await closeCreateEditDialog(dialog);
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
  const dialogOpen = waitForCreateEditDialogOpen();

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

  await closeCreateEditDialog(dialog);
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
  const dialogOpen = waitForCreateEditDialogOpen();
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

  await closeCreateEditDialog(dialog);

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
  let dialogOpen = waitForCreateEditDialogOpen();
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

  await closeCreateEditDialog(dialog);

  const allDayStartDate = "20261231";

  dialogOpen = waitForCreateEditDialogOpen();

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

  await closeCreateEditDialog(dialog);
});

add_task(async function test_dateTimeRangeValidation() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const dialogOpen = waitForCreateEditDialogOpen();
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

  await closeCreateEditDialog(dialog);
  await calendar.deleteItem(saved);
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
  const dialogOpen = waitForCreateEditDialogOpen();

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

  await closeCreateEditDialog(dialog);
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
  const dialogOpen = waitForCreateEditDialogOpen();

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

  await closeCreateEditDialog(dialog);
});

/**
 * Checks the visible controls, their reading order, and their grid rows.
 *
 * @param {HTMLElement} dialog - The open Calendar event dialog.
 * @param {string[][]} rows - The visible control names on each row.
 */
function assertDateTimeLayout(dialog, rows) {
  const controls = dialog.querySelector(".calendar-event-date-time-controls");
  const visible = [...controls.querySelectorAll("input, select")].filter(
    control => BrowserTestUtils.isVisible(control)
  );

  Assert.deepEqual(
    visible.map(control =>
      [...control.classList].find(name => name.startsWith("event-"))
    ),
    rows.flat().map(name => `event-${name}`),
    "The visible controls should follow the displayed reading order"
  );

  let previousTop = -Infinity;

  for (const row of rows) {
    const rectangles = row.map(name =>
      controls.querySelector(`.event-${name}`).getBoundingClientRect()
    );
    const { top } = rectangles[0];

    Assert.greater(top, previousTop, "Each row should follow the previous row");
    Assert.ok(
      rectangles.every(rect => rect.top === top),
      "Controls on the same row should align at the top"
    );

    previousTop = top;
  }
}

add_task(async function test_createFromContextWithOnlyADay() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.event.defaultlength", 60],
    ],
  });

  const sandbox = sinon.createSandbox();
  registerCleanupFunction(() => sandbox.restore());

  const now = cal.createDateTime("20261203T100500Z");
  sandbox.stub(cal.dtz, "now").callsFake(() => now.clone());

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

    const dialogOpen = waitForCreateEditDialogOpen();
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

    await closeCreateEditDialog(dialog);
  }

  sandbox.restore();

  await CalendarTestUtils.setCalendarView(window, previousView);
  window.goToDate(previousDay);
  await CalendarTestUtils.ensureViewLoaded(window);
});

add_task(async function test_newEventControlsRouteToDialog() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const controls = [
    ["calendar-new-event-menuitem", "File > New Event"],
    ["calNewEvent2", "Events and Tasks > New Event"],
    ["appmenu_calendar-new-event-menu-item", "App menu > New Event"],
    [
      "calendar-item-context-menu-newevent-menutitem",
      "Event context menu > New Event",
    ],
    ["calendar-view-context-menu-newevent", "View context menu > New Event"],
    ["todaypane-new-event-button", "Today Pane > New Event"],
  ];

  for (const [id, source] of controls) {
    const control = document.getElementById(id);
    Assert.ok(control, `${source} control exists`);
    const dialogOpen = waitForCreateEditDialogOpen();
    control.doCommand();
    const dialog = await dialogOpen;
    assertNewEventRoute(dialog, source);
    await closeCreateEditDialog(dialog);
  }

  const primaryButton = document.getElementById("sidePanelNewEvent");
  Assert.ok(primaryButton, "Calendar primary New Event button exists");
  const dialogOpen = waitForCreateEditDialogOpen();
  primaryButton.click();
  const dialog = await dialogOpen;
  assertNewEventRoute(dialog, "Calendar primary New Event button");
  await closeCreateEditDialog(dialog);

  const key = document.getElementById("calendar-new-event-key");
  Assert.equal(
    key.getAttribute("command"),
    "calendar_new_event_command",
    "New Event key uses the new event command"
  );

  const newEventToolbarButton =
    document.getElementById("newEventTemplate").content.firstElementChild;
  Assert.equal(
    newEventToolbarButton.getAttribute("command"),
    "calendar_new_event_command",
    "New Event toolbar button uses the new event command"
  );
});

add_task(async function test_templateEventRouteHasNoIdentity() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const templateEvent = calendarEvent.clone();
  const dialogOpen = waitForCreateEditDialogOpen();
  createEventWithDialog(null, null, null, null, templateEvent);
  const dialog = await dialogOpen;
  assertNewEventRoute(dialog, "Create Event from a template");
  await closeCreateEditDialog(dialog);
});

add_task(async function test_viewCreateAndEditRoutes() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.events.defaultActionEdit", true],
    ],
  });

  await CalendarTestUtils.setCalendarView(window, "day");
  window.goToDate(calendarEvent.startDate);
  await CalendarTestUtils.ensureViewLoaded(window);

  const hourBox = CalendarTestUtils.dayView.getHourBoxAt(window, 9);
  hourBox.scrollIntoView({ block: "center" });
  let dialogOpen = waitForCreateEditDialogOpen();
  EventUtils.synthesizeMouseAtCenter(hourBox, { clickCount: 2 }, window);
  let dialog = await dialogOpen;
  assertNewEventRoute(dialog, "Double-click on an empty time slot");
  await closeCreateEditDialog(dialog);

  const eventBox = await TestUtils.waitForCondition(
    () =>
      [...CalendarTestUtils.dayView.getEventBoxes(window)].find(
        box => box.occurrence.id === calendarEvent.id
      ),
    "Waiting for the event to edit"
  );
  eventBox.scrollIntoView({ block: "center" });
  dialogOpen = waitForCreateEditDialogOpen();
  EventUtils.synthesizeMouseAtCenter(eventBox, { clickCount: 2 }, window);
  dialog = await dialogOpen;
  assertEditEventRoute(dialog, calendarEvent, "Double-click on an event");
  await closeCreateEditDialog(dialog);
});

add_task(async function test_editEventCommandsRouteToDialog() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  await CalendarTestUtils.openCalendarTab(window);
  await CalendarTestUtils.ensureViewLoaded(window);
  window.currentView().focus();
  window.currentView().setSelectedItems([calendarEvent]);
  await TestUtils.waitForCondition(
    () =>
      !document
        .getElementById("calendar_modify_event_command")
        .hasAttribute("disabled"),
    "Waiting for the Edit Event command to be enabled"
  );

  const contextEdit = document.getElementById(
    "calendar-item-context-menu-modify-menuitem"
  );
  Assert.equal(
    contextEdit.getAttribute("command"),
    "calendar_modify_event_command",
    "Event context menu Edit uses the Edit Event command"
  );
  const contextMenu = document.getElementById("calendar-item-context-menu");
  const menuShown = BrowserTestUtils.waitForEvent(contextMenu, "popupshown");
  contextMenu.openPopup(window.currentView(), "after_start");
  await menuShown;
  Assert.ok(!contextEdit.disabled, "The context menu Edit item is enabled");
  const menuHidden = BrowserTestUtils.waitForEvent(contextMenu, "popuphidden");
  let dialogOpen = waitForCreateEditDialogOpen();
  EventUtils.synthesizeMouseAtCenter(contextEdit, {}, window);
  await menuHidden;
  let dialog = await dialogOpen;
  assertEditEventRoute(dialog, calendarEvent, "Event context menu Edit");
  await closeCreateEditDialog(dialog);

  const editEventToolbarButton =
    document.getElementById("editEventTemplate").content.firstElementChild;
  Assert.equal(
    editEventToolbarButton.getAttribute("command"),
    "calendar_modify_focused_item_command",
    "Edit Event toolbar button uses the focused item command"
  );
  dialogOpen = waitForCreateEditDialogOpen();
  document.getElementById("calendar_modify_focused_item_command").doCommand();
  dialog = await dialogOpen;
  assertEditEventRoute(dialog, calendarEvent, "Edit Event toolbar command");
  await closeCreateEditDialog(dialog);
});

add_task(async function test_prefDisabledUsesLegacyEventDialog() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, false],
      ["calendar.item.editInTab", false],
    ],
  });

  let legacyDialog = CalendarTestUtils.waitForEventDialog("edit");
  createEventWithDialog(calendar, null, null);
  await closeLegacyEventDialog(await legacyDialog);

  legacyDialog = CalendarTestUtils.waitForEventDialog("edit");
  modifyEventWithDialog(calendarEvent, false);
  await closeLegacyEventDialog(await legacyDialog);

  Assert.ok(
    !getCreateEditDialog()?.open,
    "The create/edit dialog stays closed when its pref is disabled"
  );
});

add_task(async function test_tabEditingAndTodosKeepLegacyRoutes() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", true],
    ],
  });

  const tabOpen = BrowserTestUtils.waitForEvent(
    tabmail.tabContainer,
    "TabOpen"
  );
  modifyEventWithDialog(calendarEvent, false);
  const {
    detail: { tabInfo },
  } = await tabOpen;

  Assert.equal(
    tabInfo.mode.name,
    "calendarEvent",
    "Edit in Tab opens the existing event tab"
  );
  Assert.ok(
    !getCreateEditDialog()?.open,
    "Edit in Tab does not open the create/edit dialog"
  );
  tabmail.closeTab(tabInfo);

  await SpecialPowers.pushPrefEnv({
    set: [["calendar.item.editInTab", false]],
  });
  const legacyDialog = CalendarTestUtils.waitForEventDialog("edit");
  createTodoWithDialog(calendar, null, null);
  await closeLegacyEventDialog(await legacyDialog);

  const taskEditDialog = CalendarTestUtils.waitForEventDialog("edit");
  modifyEventWithDialog(calendarTask, false);
  await closeLegacyEventDialog(await taskEditDialog);

  Assert.ok(
    !getCreateEditDialog()?.open,
    "Tasks do not open the event create/edit dialog"
  );
});

add_task(async function test_deleteEventAsksFirst() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = await createEvent({ calendar, name: "Create/Edit Delete" });
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(event, false);
  const dialog = await dialogOpen;
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  if (menuButton.hidden) {
    await BrowserTestUtils.waitForAttributeRemoval("hidden", menuButton);
  }
  const status = dialog.querySelector(".calendar-event-save-status-text");
  let requests = 0;
  const countRequest = () => requests++;
  dialog.addEventListener("deleteevent", countRequest);

  try {
    // The user cancels the prompt. The event and the dialog stay. A second
    // request while the prompt is open is ignored.
    const cancelPrompt = BrowserTestUtils.promiseAlertDialogOpen(
      null,
      DELETE_PROMPT,
      {
        async callback(win) {
          await document.l10n.translateFragment(dialog);
          Assert.equal(
            document.l10n.getAttributes(status).id,
            "calendar-event-deleting",
            "The status should show Delete progress while the prompt is open."
          );
          Assert.notEqual(
            status.textContent,
            "",
            "The Delete progress text should be displayed."
          );

          // Send the command directly, past the disabled menu item, to test
          // the dialog's own check.
          Assert.ok(
            deleteItem.disabled,
            "Delete should be disabled while the prompt is open."
          );
          deleteItem.dispatchEvent(new Event("command", { bubbles: true }));
          Assert.equal(requests, 1, "A second request should be ignored.");
          win.document.querySelector("#cancel").click();
        },
      }
    );
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    menu.activateItem(deleteItem);
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
    await cancelPrompt;

    Assert.ok(dialog.open, "Cancel should leave the dialog open.");
    Assert.equal(
      document.l10n.getAttributes(status).id,
      null,
      "Cancel should clear the status message ID."
    );
    Assert.equal(
      status.textContent,
      "",
      "Cancel should clear the Delete progress text."
    );
    const kept = await calendar.getItem(event.id);
    Assert.ok(kept, "Cancel should keep the event.");
  } finally {
    dialog.removeEventListener("deleteevent", countRequest);
    await closeCreateEditDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
  }
});

add_task(async function test_deleteEventFailureKeepsDraft() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = await createEvent({ calendar, name: "Create/Edit Delete" });
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(event, false);
  const dialog = await dialogOpen;
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  const status = dialog.querySelector(".calendar-event-save-status-text");
  if (menuButton.hidden) {
    await BrowserTestUtils.waitForAttributeRemoval("hidden", menuButton);
  }

  // The user opens the More menu and chooses Delete.
  async function chooseDelete() {
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    menu.activateItem(deleteItem);
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  }

  try {
    // The user edits the title, then the calendar becomes read-only while the
    // prompt is open. The delete fails, so the dialog, the unsaved title and
    // the event stay and the user can try again.
    dialog.updateDraftSection("title", { title: "Unsaved edit" });
    const failedPrompt = BrowserTestUtils.promiseAlertDialogOpen(
      null,
      DELETE_PROMPT,
      {
        callback(win) {
          calendar.readOnly = true;
          EventUtils.synthesizeMouseAtCenter(
            win.document.querySelector("#confirm"),
            {},
            win
          );
        },
      }
    );
    // The calendar reports the write failure in its own error window.
    const errorWindow = BrowserTestUtils.promiseAlertDialogOpen(
      "accept",
      "chrome://calendar/content/calendar-error-prompt.xhtml"
    );
    await chooseDelete();
    await failedPrompt;
    await errorWindow;
    await SimpleTest.promiseFocus(window);
    await BrowserTestUtils.waitForMutationCondition(
      status,
      { attributes: true },
      () =>
        document.l10n.getAttributes(status).id ==
        "calendar-event-delete-failed",
      { msg: "The dialog should set the Delete failure status." }
    );

    Assert.ok(dialog.open, "A failed delete should leave the dialog open.");
    const failed = await calendar.getItem(event.id);
    Assert.ok(failed, "A failed delete should keep the event.");
    Assert.equal(
      selectEventState(dialog, "selectCurrentDraft").title,
      "Unsaved edit",
      "A failed delete should keep the unsaved title."
    );
    Assert.ok(!deleteItem.disabled, "Delete should be available to retry.");

    // The user tries again after the calendar can be changed. The event is
    // deleted.
    calendar.readOnly = false;
    const confirmPrompt = BrowserTestUtils.promiseAlertDialogOpen(
      "confirm",
      DELETE_PROMPT
    );
    await chooseDelete();
    await confirmPrompt;
    await TestUtils.waitForCondition(
      async () => !(await calendar.getItem(event.id)),
      "The event should be deleted."
    );

    Assert.ok(!dialog.open, "Confirm should close the dialog.");
  } finally {
    calendar.readOnly = false;
    await closeCreateEditDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
  }
});

add_task(async function test_deleteEventNoLongerAvailable() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = await createEvent({ calendar, name: "Create/Edit Delete" });
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(event, false);
  const dialog = await dialogOpen;
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  const status = dialog.querySelector(".calendar-event-save-status-text");
  if (menuButton.hidden) {
    await BrowserTestUtils.waitForAttributeRemoval("hidden", menuButton);
  }

  const subviewManager = dialog.querySelector(
    "calendar-dialog-subview-manager"
  );
  const descriptionSubview = dialog.querySelector(
    "#calendarEventCreateEditDescriptionSubview"
  );

  try {
    // The user is in the Description subview. A calendar sync removes the event
    // while the dialog is open. The user chooses Delete. No prompt opens and the
    // dialog explains what happened.
    subviewManager.showSubview("calendarEventCreateEditDescriptionSubview");
    await calendar.deleteItem(event);
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    menu.activateItem(deleteItem);
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
    await BrowserTestUtils.waitForMutationCondition(
      status,
      { attributes: true },
      () =>
        document.l10n.getAttributes(status).id ==
        "calendar-event-delete-unavailable",
      { msg: "The dialog should set the Delete unavailable status." }
    );

    Assert.ok(
      dialog.open,
      "An unavailable event should leave the dialog open."
    );
    Assert.ok(
      !subviewManager.isDefaultSubviewVisible(),
      "The dialog should stay in the Description subview."
    );
    Assert.ok(
      BrowserTestUtils.isVisible(descriptionSubview),
      "The Description subview should stay visible."
    );
    Assert.ok(
      BrowserTestUtils.isVisible(status),
      "The Delete error should be visible in the Description subview."
    );
  } finally {
    await closeCreateEditDialog(dialog);
  }
});

add_task(async function test_deleteEventNoPromptByPref() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.item.promptDelete", false],
    ],
  });

  const event = await createEvent({ calendar, name: "Create/Edit Delete" });
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(event, false);
  const dialog = await dialogOpen;
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  if (menuButton.hidden) {
    await BrowserTestUtils.waitForAttributeRemoval("hidden", menuButton);
  }

  try {
    // The user chooses Delete. No prompt opens and the event is deleted.
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    menu.activateItem(deleteItem);
    await TestUtils.waitForCondition(
      async () => !(await calendar.getItem(event.id)),
      "The event should be deleted."
    );

    Assert.ok(!dialog.open, "Delete should close the dialog.");
  } finally {
    await closeCreateEditDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_deleteOccurrenceKeepsSeries() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = await createEvent({
    calendar,
    name: "Create/Edit Delete Recurring",
    repeats: true,
  });
  const occurrence = event.recurrenceInfo.getNextOccurrence(event.startDate);
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(occurrence, false);
  const dialog = await dialogOpen;
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  if (menuButton.hidden) {
    await BrowserTestUtils.waitForAttributeRemoval("hidden", menuButton);
  }

  try {
    // The user keeps "This event" selected and confirms the prompt.
    const prompt = BrowserTestUtils.promiseAlertDialogOpen(
      null,
      DELETE_PROMPT,
      {
        callback(win) {
          const promptDialog = win.document.querySelector("dialog");
          Assert.ok(
            BrowserTestUtils.isVisible(
              promptDialog.querySelector("#calendarPromptRadioOptions")
            ),
            "The prompt should offer one or all occurrences."
          );
          EventUtils.synthesizeMouseAtCenter(
            promptDialog.querySelector("#confirm"),
            {},
            win
          );
        },
      }
    );
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    menu.activateItem(deleteItem);
    await prompt;
    await TestUtils.waitForCondition(
      async () =>
        (await calendar.getItem(event.id)).recurrenceInfo
          .getRecurrenceItems()
          .some(item => item.isNegative),
      "The occurrence should be excluded."
    );

    const stored = await calendar.getItem(event.id);
    const exclusions = stored.recurrenceInfo
      .getRecurrenceItems()
      .filter(item => item.isNegative);
    Assert.equal(exclusions.length, 1, "One occurrence should be excluded.");
    Assert.equal(
      exclusions[0].date.compare(occurrence.recurrenceId),
      0,
      "The chosen occurrence should be the excluded one."
    );
    Assert.ok(
      stored.recurrenceInfo.getNextOccurrence(occurrence.recurrenceId),
      "The series should keep its later occurrences."
    );
  } finally {
    await closeCreateEditDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
  }
});

add_task(async function test_deleteSeriesFromOccurrence() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.item.promptDelete", false],
    ],
  });

  const event = await createEvent({
    calendar,
    name: "Create/Edit Delete Recurring",
    repeats: true,
  });
  const occurrence = event.recurrenceInfo.getNextOccurrence(event.startDate);
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(occurrence, false);
  const dialog = await dialogOpen;
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  if (menuButton.hidden) {
    await BrowserTestUtils.waitForAttributeRemoval("hidden", menuButton);
  }

  try {
    // A recurring event still prompts when `calendar.item.promptDelete` is
    // false. The user selects "All events" and confirms the prompt.
    const prompt = BrowserTestUtils.promiseAlertDialogOpen(
      null,
      DELETE_PROMPT,
      {
        callback(win) {
          const promptDialog = win.document.querySelector("dialog");
          EventUtils.synthesizeMouseAtCenter(
            promptDialog.querySelector("#allEventsRadioOption"),
            {},
            win
          );
          EventUtils.synthesizeMouseAtCenter(
            promptDialog.querySelector("#confirm"),
            {},
            win
          );
        },
      }
    );
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    menu.activateItem(deleteItem);
    await prompt;
    await TestUtils.waitForCondition(
      async () => !(await calendar.getItem(event.id)),
      "The series should be deleted."
    );
  } finally {
    await closeCreateEditDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_deleteBlocksRouteChange() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = await createEvent({ calendar, name: "Create/Edit Delete" });
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(event, false);
  const dialog = await dialogOpen;
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  if (menuButton.hidden) {
    await BrowserTestUtils.waitForAttributeRemoval("hidden", menuButton);
  }

  try {
    // The dialog is asked to show another event while Delete waits for the
    // prompt. It stays on the event being deleted, which the user confirms.
    const prompt = BrowserTestUtils.promiseAlertDialogOpen(
      null,
      DELETE_PROMPT,
      {
        callback(win) {
          dialog.setCalendarEventRoute({
            calendarId: calendar.id,
            eventId: calendarEvent.id,
          });
          Assert.equal(
            dialog.getAttribute("event-id"),
            event.id,
            "Delete should keep the dialog on its event."
          );
          EventUtils.synthesizeMouseAtCenter(
            win.document.querySelector("#confirm"),
            {},
            win
          );
        },
      }
    );
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, window);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    menu.activateItem(deleteItem);
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
    await prompt;
    await TestUtils.waitForCondition(
      async () => !(await calendar.getItem(event.id)),
      "The event should be deleted."
    );

    const other = await calendar.getItem(calendarEvent.id);
    Assert.ok(other, "The other event should stay.");
    Assert.ok(!dialog.open, "Confirm should close the dialog.");
  } finally {
    await closeCreateEditDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
  }
});

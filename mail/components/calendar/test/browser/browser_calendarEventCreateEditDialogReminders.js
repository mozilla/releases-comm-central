/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { startAxeMutationObserver } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const tabmail = document.getElementById("tabmail");

let dialog;
let calendar;
let limitedCalendar;
let browser;
let axeWatcher;

add_setup(async function () {
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarEventCreateEditDialog.xhtml",
  });

  browser = tab.browser;

  await BrowserTestUtils.browserLoaded(browser, undefined, url =>
    url.endsWith("calendarEventCreateEditDialog.xhtml")
  );
  await SimpleTest.promiseFocus(browser);

  const { document: fixtureDocument } = browser.contentWindow;
  dialog = fixtureDocument.querySelector(
    '[is="calendar-event-create-edit-dialog"]'
  );
  dialog.container = fixtureDocument.getElementById("calendarDisplayBox");

  limitedCalendar = createCalendar({
    name: "Limited reminders",
    type: "memory",
  });
  limitedCalendar.setProperty("calendar-main-in-composite", true);
  limitedCalendar.deleteProperty("calendar-main-default");
  calendar = createCalendar();
  calendar.setProperty("calendar-main-in-composite", true);
  const documentElement = fixtureDocument.documentElement;
  const originalDensity = documentElement.getAttribute("uidensity");

  cal.view.getCompositeCalendar(browser.contentWindow).defaultCalendar =
    calendar;

  // The fixture window forwards Save to the Thunderbird window.
  browser.contentWindow.promptOccurrenceModification = event => [event];
  browser.contentWindow.doTransaction = (...args) =>
    window.doTransaction(...args);

  registerCleanupFunction(async () => {
    await axeWatcher?.finish();
    await closeDialog(dialog);

    if (originalDensity === null) {
      documentElement.removeAttribute("uidensity");
    } else {
      documentElement.setAttribute("uidensity", originalDensity);
    }

    tabmail.closeTab(tab);
    CalendarTestUtils.removeCalendar(limitedCalendar);
    CalendarTestUtils.removeCalendar(calendar);
  });
});

add_task(async function test_eventRemindersRender() {
  const defaultRemindersEvent = await createEvent({
    calendar,
    name: "No Reminders Event",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: defaultRemindersEvent.id,
  });

  const reminderLabel = dialog.querySelector("#remindersLabel");
  const remindersList = dialog.querySelector("#reminderList");
  await dialog.show();

  const { l10n } = reminderLabel.ownerDocument;
  const fluentData = l10n.getAttributes(reminderLabel);

  Assert.equal(
    remindersList.childNodes.length,
    0,
    "An event without reminders should have an empty list of reminders"
  );

  Assert.equal(
    fluentData.id,
    "calendar-dialog-reminders-label",
    "The Reminders heading should use the localized label"
  );

  Assert.equal(
    reminderLabel.textContent,
    await l10n.formatValue(fluentData.id),
    "The Reminders heading should show its localized text"
  );

  await closeDialog(dialog);

  // Set an event with reminders, with an out of order list, to check if they
  // show up in order.
  const dayReminder = createAlarmFromDuration("-P1D");
  const absoluteReminder = createAlarmFromDuration("-PT10M");
  absoluteReminder.related = Ci.calIAlarm.ALARM_RELATED_ABSOLUTE;
  absoluteReminder.alarmDate = cal.createDateTime("20201101T000000Z");
  const alarms = [absoluteReminder, dayReminder];

  const remindersEvent = await createEvent({
    calendar,
    name: "Reminders Event",
    alarms,
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: remindersEvent.id,
  });

  await dialog.show();

  Assert.equal(
    remindersList.childNodes.length,
    2,
    "There should be the right number reminder elements created"
  );

  const firstReminder = remindersList.firstElementChild;
  const summary = firstReminder.querySelector(
    ".calendar-event-reminder-summary"
  );
  const fields = firstReminder.querySelector(".calendar-event-reminder-fields");

  Assert.ok(summary, "The relative reminder should have a summary control");
  const summaryL10n = l10n.getAttributes(summary);

  Assert.ok(
    BrowserTestUtils.isVisible(summary),
    "The relative reminder should show its summary"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(fields),
    "The editor should remain hidden until the reminder is activated"
  );
  Assert.equal(
    summaryL10n.id,
    "calendar-dialog-reminder-summary",
    "The reminder summary should use the localized edit tooltip"
  );

  const [summaryMessage] = await l10n.formatMessages([{ id: summaryL10n.id }]);
  const title = summaryMessage.attributes.find(
    attribute => attribute.name == "title"
  );

  Assert.equal(
    summary.title,
    title.value,
    "The reminder summary should show the translated edit tooltip"
  );
  Assert.equal(
    summary.textContent,
    dayReminder.toString(),
    "The relative reminder should show the saved alarm label"
  );
  Assert.equal(
    firstReminder.querySelector('[name="amount"]').valueAsNumber,
    1,
    "The first reminder should show an offset of one"
  );
  Assert.equal(
    firstReminder.querySelector('[name="unit"]').value,
    "days",
    "The reminder closest to the event should have its offset in days"
  );
  Assert.equal(
    remindersList.lastElementChild.querySelector(
      ".calendar-event-reminder-date"
    ).textContent,
    absoluteReminder.toString(),
    "The absolute reminder should show its saved date and time"
  );

  await closeDialog(dialog);
});

add_task(async function test_defaultReminderMatchesSavedReminder() {
  await using _prefs = await SpecialPowers.prefEnv({
    set: [
      ["calendar.alarms.onforevents", 1],
      ["calendar.alarms.eventalarmlen", 60],
      ["calendar.alarms.eventalarmunit", "minutes"],
    ],
  });

  const event = await createEvent({
    calendar,
    name: "Event with a one-hour reminder",
    alarms: [createAlarmFromDuration("-PT1H")],
  });

  const summarySelector = "#reminderList .calendar-event-reminder-summary";

  dialog.setCalendarEventRoute();
  await dialog.show();

  const defaultLabel = dialog.querySelector(summarySelector).textContent;
  await closeDialog(dialog);

  dialog.setCalendarEventRoute({ calendarId: calendar.id, eventId: event.id });
  await dialog.show();

  const savedLabel = dialog.querySelector(summarySelector).textContent;

  Assert.equal(
    defaultLabel,
    savedLabel,
    "The default reminder label should match the saved one-hour reminder label."
  );

  await closeDialog(dialog);
});

add_task(async function test_addEditAndRemoveRemindersInTheDraft() {
  const savedEvent = await createEvent({ calendar, name: "Edit reminders" });
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: savedEvent.id,
  });
  await dialog.show();

  const { contentWindow } = browser;
  const doc = dialog.ownerDocument;
  const row = dialog.querySelector("calendar-event-create-edit-reminders-row");
  const addButton = row.querySelector(".add-reminder-button");
  const list = row.querySelector("#reminderList");

  await doc.l10n.translateFragment(row);
  axeWatcher = await startAxeMutationObserver(browser, {
    container: "calendar-event-create-edit-reminders-row",
    message: "Reminder controls should pass accessibility checks",
    autoFinish: false,
    specialPowers: SpecialPowers,
  });

  await SimpleTest.promiseFocus(browser);

  Assert.ok(doc.hasFocus(), "The event dialog document should have focus");
  Assert.ok(
    BrowserTestUtils.isVisible(addButton),
    "Add reminder should be visible"
  );
  Assert.ok(!addButton.disabled, "Add reminder should be enabled");
  Assert.equal(list.childElementCount, 0, "The reminder list should be empty");

  addButton.focus();

  Assert.equal(doc.activeElement, addButton, "Add reminder should have focus");

  EventUtils.synthesizeKey("KEY_Enter", {}, contentWindow);

  const item = await BrowserTestUtils.waitForMutationCondition(
    list,
    { childList: true },
    () => list.firstElementChild,
    { msg: "Pressing Enter on Add reminder should insert a reminder" }
  );

  const amount = item.querySelector('[name="amount"]');
  const preset = item.querySelector('[name="amount-preset"]');
  const summary = item.querySelector(".calendar-event-reminder-summary");
  const unit = item.querySelector('[name="unit"]');
  const timing = item.querySelector('[name="timing"]');
  const remove = item.querySelector(".calendar-event-remove-reminder");
  const [initialReminder] = selectEventState(dialog, "selectReminders");

  Assert.equal(
    doc.activeElement,
    preset,
    "Adding a reminder should focus its amount drop-down"
  );
  Assert.deepEqual(
    initialReminder.offset,
    { amount: 10, unit: "minutes", relation: "before", anchor: "start" },
    "A new draft reminder should default to 10 minutes before the event starts"
  );
  Assert.equal(preset.value, "10", "The amount drop-down should show 10");

  preset.value = "15";
  preset.dispatchEvent(new contentWindow.Event("change", { bubbles: true }));

  const updatedReminder = {
    ...initialReminder,
    offset: { ...initialReminder.offset, amount: 15 },
  };

  await assertEventState(
    dialog,
    "selectReminders",
    [updatedReminder],
    "Selecting an amount should update the draft"
  );

  await SimpleTest.promiseFocus(browser);
  preset.value = "custom";
  preset.dispatchEvent(new contentWindow.Event("change", { bubbles: true }));

  Assert.equal(
    doc.activeElement,
    amount,
    "Selecting Custom should focus the number input"
  );

  amount.value = "";
  amount.dispatchEvent(new contentWindow.Event("input", { bubbles: true }));
  addButton.focus();

  Assert.equal(
    doc.activeElement,
    addButton,
    "Add reminder should have focus while the amount is invalid"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(amount),
    "An invalid amount should remain visible when focus leaves the row"
  );

  const saveResult = await dialog.save();

  Assert.equal(
    saveResult.status,
    "invalid",
    "An empty amount should block Save"
  );
  await assertEventState(
    dialog,
    "selectReminders",
    [updatedReminder],
    "An invalid amount should leave the last valid draft reminder intact"
  );

  await SimpleTest.promiseFocus(browser);
  amount.focus();

  Assert.equal(
    doc.activeElement,
    amount,
    "The number input should have focus before correcting the amount"
  );

  amount.value = "7";
  amount.dispatchEvent(new contentWindow.Event("input", { bubbles: true }));
  unit.value = "hours";
  unit.dispatchEvent(new contentWindow.Event("change", { bubbles: true }));
  timing.value = "after-end";
  timing.dispatchEvent(new contentWindow.Event("change", { bubbles: true }));

  await assertEventState(
    dialog,
    "selectReminders",
    [
      {
        id: initialReminder.id,
        offset: { amount: 7, unit: "hours", relation: "after", anchor: "end" },
      },
    ],
    "The controls should update the same draft reminder"
  );

  await SimpleTest.promiseFocus(browser);
  amount.focus();

  Assert.ok(doc.hasFocus(), "The event dialog document should have focus");
  Assert.equal(
    doc.activeElement,
    amount,
    "The corrected amount should have focus before leaving the reminder"
  );
  Assert.ok(amount.validity.valid, "The corrected amount should be valid");

  addButton.focus();

  Assert.equal(
    doc.activeElement,
    addButton,
    "Add reminder should have focus after correcting the amount"
  );

  await BrowserTestUtils.waitForMutationCondition(
    summary,
    { attributes: true, attributeFilter: ["hidden"] },
    () => !summary.hidden,
    { msg: "The edited reminder should show its summary when focus leaves" }
  );

  const equivalentAlarm = createAlarmFromDuration("PT7H");
  equivalentAlarm.related = Ci.calIAlarm.ALARM_RELATED_END;

  Assert.ok(
    BrowserTestUtils.isVisible(summary),
    "The edited reminder should return to its summary when focus leaves"
  );
  Assert.equal(
    summary.textContent,
    equivalentAlarm.toString(),
    "The reminder should show the saved alarm label for seven hours after the event ends"
  );

  await SimpleTest.promiseFocus(browser);
  summary.focus();

  Assert.ok(doc.hasFocus(), "The event dialog document should have focus");
  Assert.equal(doc.activeElement, summary, "The summary should have focus");

  EventUtils.synthesizeKey("KEY_Enter", {}, contentWindow);

  await BrowserTestUtils.waitForMutationCondition(
    summary,
    { attributes: true, attributeFilter: ["hidden"] },
    () => summary.hidden,
    { msg: "Pressing Enter on the summary should open the editor" }
  );

  Assert.equal(doc.activeElement, preset, "The summary should open its editor");
  Assert.equal(
    preset.value,
    "7",
    "The drop-down should retain a custom amount"
  );

  const nextControls = [unit, timing, remove, addButton];

  for (const control of nextControls) {
    EventUtils.synthesizeKey("KEY_Tab", {}, contentWindow);
    Assert.equal(
      doc.activeElement,
      control,
      "Tab should reach the next reminder control"
    );
  }

  await BrowserTestUtils.waitForMutationCondition(
    summary,
    { attributes: true, attributeFilter: ["hidden"] },
    () => !summary.hidden,
    { msg: "Leaving the reminder with Tab should show its summary" }
  );

  Assert.ok(
    BrowserTestUtils.isVisible(summary),
    "Leaving the reminder with Tab should close the editor"
  );

  addButton.click();
  const nextRemove = list.lastElementChild.querySelector(
    ".calendar-event-remove-reminder"
  );
  await doc.l10n.translateFragment(row);
  await SimpleTest.promiseFocus(browser);
  remove.focus();

  Assert.ok(doc.hasFocus(), "The event dialog document should have focus");
  Assert.equal(doc.activeElement, remove, "Remove reminder should have focus");

  EventUtils.synthesizeKey(" ", {}, contentWindow);

  await BrowserTestUtils.waitForMutationCondition(
    list,
    { childList: true },
    () => list.childElementCount == 1,
    { msg: "Pressing Space on Remove reminder should remove its row" }
  );

  Assert.equal(
    doc.activeElement,
    nextRemove,
    "Removing a reminder should focus the next remove button"
  );
  Assert.equal(
    list.childElementCount,
    1,
    "Removing a reminder should remove its row"
  );
  nextRemove.click();

  Assert.equal(
    doc.activeElement,
    addButton,
    "Removing the last reminder should focus Add reminder"
  );
  await assertEventState(
    dialog,
    "selectDirtySections",
    [],
    "Restoring the original reminder list should leave the draft clean"
  );

  addButton.click();
  const staleRemove = list.firstElementChild.querySelector(
    ".calendar-event-remove-reminder"
  );
  await closeDialog(dialog);
  staleRemove.click();

  const reloaded = await calendar.getItem(savedEvent.id);
  Assert.equal(
    reloaded.getAlarms().length,
    0,
    "Closing the dialog should discard draft reminders"
  );
  await assertEventState(
    dialog,
    "selectCurrentDraft",
    null,
    "A detached reminder button should leave the closed draft cleared"
  );
});

add_task(async function test_customAmountLimit() {
  const event = await createEvent({
    calendar,
    name: "Custom reminder",
    alarms: [createAlarmFromDuration("-PT100001S")],
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: event.id,
  });
  await dialog.show();

  const item = dialog.querySelector(".calendar-event-reminder");
  const preset = item.querySelector('[name="amount-preset"]');
  const amount = item.querySelector('[name="amount"]');
  const unit = item.querySelector('[name="unit"]');
  const [initialReminder] = selectEventState(dialog, "selectReminders");

  item.querySelector(".calendar-event-reminder-summary").click();
  Assert.equal(
    preset.value,
    "100001",
    "The amount drop-down should include the saved custom value"
  );

  unit.value = "weeks";
  unit.dispatchEvent(
    new browser.contentWindow.Event("change", { bubbles: true })
  );

  Assert.ok(
    BrowserTestUtils.isVisible(amount),
    "The invalid value should be shown in the custom amount field"
  );
  Assert.ok(
    amount.validity.rangeOverflow,
    "The custom amount should exceed the maximum for weeks"
  );
  await assertEventState(
    dialog,
    "selectReminders",
    [initialReminder],
    "An invalid unit change should preserve the last valid reminder"
  );

  amount.value = "2";
  amount.dispatchEvent(
    new browser.contentWindow.Event("input", { bubbles: true })
  );
  await assertEventState(
    dialog,
    "selectReminders",
    [
      {
        ...initialReminder,
        offset: {
          amount: 2,
          unit: "weeks",
          relation: "before",
          anchor: "start",
        },
      },
    ],
    "A valid custom amount should apply the selected unit"
  );

  await closeDialog(dialog);
});

add_task(async function test_reminderListScrollsAtEachDensity() {
  const event = await createEvent({ calendar, name: "Many reminders" });
  const { documentElement } = dialog.ownerDocument;
  const row = dialog.querySelector("calendar-event-create-edit-reminders-row");
  const addButton = row.querySelector(".add-reminder-button");
  const list = row.querySelector("#reminderList");
  const originalDensity = documentElement.getAttribute("uidensity");

  for (const density of ["compact", "normal", "touch"]) {
    documentElement.setAttribute("uidensity", density);
    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: event.id,
    });
    await dialog.show();

    for (let count = 0; count < 8; count++) {
      addButton.click();
    }

    const listHeight = list.clientHeight;
    Assert.greater(
      list.scrollHeight,
      listHeight,
      `The reminder list should scroll at ${density} density`
    );
    addButton.click();

    const activeItem = list.lastElementChild;
    const preset = activeItem.querySelector('[name="amount-preset"]');
    const amount = activeItem.querySelector('[name="amount"]');
    const fields = activeItem.querySelector(".calendar-event-reminder-fields");
    const remove = activeItem.querySelector(".calendar-event-remove-reminder");

    Assert.equal(
      list.clientHeight,
      listHeight,
      `Adding another reminder should leave the list height fixed at ${density} density`
    );
    Assert.equal(
      dialog.ownerDocument.activeElement,
      preset,
      `The last amount drop-down should receive focus at ${density} density`
    );

    const firstSummary = list.querySelector(".calendar-event-reminder-summary");
    const firstRemove = list.querySelector(".calendar-event-remove-reminder");
    const summaryRect = firstSummary.getBoundingClientRect();
    const firstRemoveRect = firstRemove.getBoundingClientRect();
    const fieldsRect = fields.getBoundingClientRect();
    const removeRect = remove.getBoundingClientRect();

    Assert.ok(
      BrowserTestUtils.isVisible(firstSummary),
      `Earlier reminders should show their summary at ${density} density`
    );
    Assert.ok(
      firstRemoveRect.left >= summaryRect.right &&
        firstRemoveRect.top < summaryRect.bottom &&
        firstRemoveRect.bottom > summaryRect.top,
      `Remove should follow the summary in the same row at ${density} density`
    );
    Assert.ok(
      removeRect.left >= fieldsRect.right &&
        removeRect.top < fieldsRect.bottom &&
        removeRect.bottom > fieldsRect.top,
      `Remove should remain beside the editor at ${density} density`
    );

    // Compact density allows the list and button edges to touch. Allow for
    // fractional pixel rounding at those edges.
    const tolerance = 0.1;

    Assert.greaterOrEqual(
      addButton.getBoundingClientRect().top,
      list.getBoundingClientRect().bottom - tolerance,
      `Add reminder should appear below the list at ${density} density`
    );

    preset.value = "custom";
    preset.dispatchEvent(
      new browser.contentWindow.Event("change", { bubbles: true })
    );
    const narrowWidth = amount.getBoundingClientRect().width;

    Assert.equal(
      browser.contentWindow.getComputedStyle(amount).appearance,
      "textfield",
      `The custom amount should hide the spinner at ${density} density`
    );

    amount.value = "100001";
    amount.dispatchEvent(
      new browser.contentWindow.Event("input", { bubbles: true })
    );
    Assert.greater(
      amount.getBoundingClientRect().width,
      narrowWidth,
      `The amount field should grow to fit a longer value at ${density} density`
    );

    await closeDialog(dialog);
  }

  if (originalDensity === null) {
    documentElement.removeAttribute("uidensity");
  } else {
    documentElement.setAttribute("uidensity", originalDensity);
  }
});

add_task(async function test_calendarReminderLimit() {
  limitedCalendar.setProperty("capabilities.alarms.maxCount", 1);

  const event = await createEvent({
    calendar: limitedCalendar,
    name: "Limited reminders",
  });
  dialog.setCalendarEventRoute({
    calendarId: limitedCalendar.id,
    eventId: event.id,
  });
  await dialog.show();

  const { contentWindow } = browser;
  const doc = dialog.ownerDocument;
  const addButton = dialog.querySelector(".add-reminder-button");
  const list = dialog.querySelector("#reminderList");
  const calendarSelect = dialog.querySelector(".calendar-selector");

  Assert.ok(
    BrowserTestUtils.isVisible(addButton),
    "Add reminder should be visible below the calendar's limit"
  );

  addButton.click();

  const item = list.firstElementChild;
  const preset = item.querySelector('[name="amount-preset"]');
  const remove = item.querySelector(".calendar-event-remove-reminder");

  Assert.ok(
    BrowserTestUtils.isHidden(addButton),
    "Add reminder should be hidden at the calendar's limit"
  );
  Assert.equal(
    doc.activeElement,
    preset,
    "Adding the final allowed reminder should focus its amount drop-down"
  );

  addButton.click();
  Assert.equal(
    list.childElementCount,
    1,
    "A click on the hidden Add reminder button should not create another reminder"
  );
  Assert.equal(
    doc.activeElement,
    preset,
    "Clicking a hidden Add reminder button should keep the editor focused"
  );

  preset.value = "15";
  preset.dispatchEvent(new contentWindow.Event("change", { bubbles: true }));

  Assert.equal(
    selectEventState(dialog, "selectReminders")[0].offset.amount,
    15,
    "The reminder should remain editable at the calendar's limit"
  );

  remove.click();

  Assert.ok(
    BrowserTestUtils.isVisible(addButton),
    "Removing a reminder should restore Add reminder below the limit"
  );
  Assert.equal(
    doc.activeElement,
    addButton,
    "Removing the last reminder below the limit should focus Add reminder"
  );

  addButton.click();
  calendarSelect.value = calendar.id;
  calendarSelect.dispatchEvent(
    new contentWindow.Event("change", { bubbles: true })
  );

  Assert.ok(
    BrowserTestUtils.isVisible(addButton),
    "Switching to an unlimited calendar should restore Add reminder"
  );

  addButton.click();

  Assert.equal(
    list.childElementCount,
    2,
    "An unlimited calendar should allow another reminder"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(addButton),
    "An unlimited calendar should continue to show Add reminder"
  );

  calendarSelect.value = limitedCalendar.id;
  calendarSelect.dispatchEvent(
    new contentWindow.Event("change", { bubbles: true })
  );

  Assert.ok(
    BrowserTestUtils.isHidden(addButton),
    "Switching to a calendar with a lower limit should hide Add reminder"
  );
  Assert.equal(
    list.childElementCount,
    2,
    "Changing calendars should preserve the existing reminders"
  );

  list.lastElementChild
    .querySelector(".calendar-event-remove-reminder")
    .click();

  Assert.ok(
    BrowserTestUtils.isHidden(addButton),
    "Add reminder should remain hidden when the count equals the limit"
  );

  // The provider changes its limit while the event is still open.
  limitedCalendar.setProperty("capabilities.alarms.maxCount", 0);
  await TestUtils.waitForCondition(
    () =>
      selectEventState(dialog, "selectSelectedCalendar")?.maxReminderCount ===
      0,
    "The selected calendar should reflect the new limit"
  );

  list.lastElementChild
    .querySelector(".calendar-event-remove-reminder")
    .click();

  Assert.equal(
    list.childElementCount,
    0,
    "A calendar with a zero limit should still allow removing existing reminders"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(addButton),
    "Add reminder should stay hidden when the calendar supports no reminders"
  );
  Assert.equal(
    doc.activeElement,
    dialog,
    "Removing the last reminder when Add reminder is hidden should focus the dialog"
  );

  await closeDialog(dialog);
});

add_task(async function test_zeroReminderLimitSkipsDefault() {
  await SpecialPowers.pushPrefEnv({
    set: [["calendar.alarms.onforevents", 1]],
  });
  limitedCalendar.setProperty("capabilities.alarms.maxCount", 0);
  const composite = cal.view.getCompositeCalendar(browser.contentWindow);
  composite.defaultCalendar = limitedCalendar;

  dialog.setCalendarEventRoute();
  await dialog.show();

  const addButton = dialog.querySelector(".add-reminder-button");

  Assert.equal(
    selectEventState(dialog, "selectCalendarId"),
    limitedCalendar.id,
    "The create dialog should select the calendar with a zero reminder limit"
  );
  Assert.deepEqual(
    selectEventState(dialog, "selectReminders"),
    [],
    "A calendar with a zero limit should not receive a default reminder"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(addButton),
    "A calendar with a zero limit should hide Add reminder"
  );

  await closeDialog(dialog);
  composite.defaultCalendar = calendar;
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_dialog_save_replaces_and_clears_reminders() {
  const savedEvent = await createEvent({
    calendar,
    name: "Save reminder changes",
    alarms: [createAlarmFromDuration("-PT30M")],
  });
  const route = { calendarId: calendar.id, eventId: savedEvent.id };
  const row = dialog.querySelector("calendar-event-create-edit-reminders-row");

  dialog.setCalendarEventRoute(route);
  await dialog.show();
  row.querySelector(".calendar-event-remove-reminder").click();
  row.querySelector(".add-reminder-button").click();

  let result = await dialog.save();

  Assert.equal(
    result.status,
    "success",
    "Save should write the edited reminders"
  );
  await TestUtils.waitForCondition(
    () => !dialog.open,
    "The dialog should close after saving reminders"
  );
  const modified = await calendar.getItem(savedEvent.id);

  Assert.deepEqual(
    modified.getAlarms().map(alarm => alarm.offset.inSeconds),
    [-600],
    "The saved event should contain the new 10-minute reminder"
  );

  dialog.setCalendarEventRoute(route);
  await dialog.show();
  row.querySelector(".calendar-event-remove-reminder").click();

  result = await dialog.save();

  Assert.equal(
    result.status,
    "success",
    "Save should accept a reminder list with no rows"
  );
  await TestUtils.waitForCondition(
    () => !dialog.open,
    "The dialog should close after saving reminders"
  );
  const cleared = await calendar.getItem(savedEvent.id);

  Assert.equal(
    cleared.getAlarms().length,
    0,
    "Removing the last reminder should clear the saved alarms"
  );
});

add_task(async function test_moveWithUnsupportedReminder() {
  limitedCalendar.setProperty("capabilities.alarms.maxCount", 2);
  const displayAlarm = createAlarmFromDuration("-PT15M");
  displayAlarm.description = "Keep this reminder";
  const audioAlarm = createAlarmFromDuration("-PT30M");
  audioAlarm.action = "AUDIO";
  const savedEvent = await createEvent({
    calendar,
    name: "Move event with reminders",
    offset: 30,
    alarms: [displayAlarm, audioAlarm],
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: savedEvent.id,
  });
  await dialog.show();

  const { contentWindow } = browser;
  const { l10n } = dialog.ownerDocument;
  const calendarSelect = dialog.querySelector(".calendar-selector");
  const list = dialog.querySelector("#reminderList");

  calendarSelect.value = limitedCalendar.id;
  calendarSelect.dispatchEvent(
    new contentWindow.Event("change", { bubbles: true })
  );

  Assert.equal(
    list.childElementCount,
    2,
    "Selecting another calendar should preserve both reminder rows"
  );
  const [displayItem, audioItem] = list.children;
  const audioWarning = audioItem.querySelector(
    ".calendar-event-reminder-unsupported"
  );

  Assert.ok(
    BrowserTestUtils.isHidden(
      displayItem.querySelector(".calendar-event-reminder-unsupported")
    ),
    "The supported reminder should have no warning"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(audioWarning),
    "The unsupported reminder should show a warning"
  );
  Assert.equal(
    l10n.getAttributes(audioWarning).id,
    "calendar-dialog-reminder-unsupported",
    "The warning should use the localized unsupported reminder message"
  );
  Assert.equal(
    audioWarning.textContent,
    await l10n.formatValue("calendar-dialog-reminder-unsupported"),
    "The unsupported reminder should display the localized warning"
  );
  Assert.ok(
    audioItem.firstElementChild.ariaDescribedByElements.includes(audioWarning),
    "The unsupported reminder controls should expose the warning as a description"
  );

  calendarSelect.value = calendar.id;
  calendarSelect.dispatchEvent(
    new contentWindow.Event("change", { bubbles: true })
  );

  Assert.ok(
    BrowserTestUtils.isHidden(audioWarning),
    "Returning to the source calendar should hide the warning"
  );

  calendarSelect.value = limitedCalendar.id;
  calendarSelect.dispatchEvent(
    new contentWindow.Event("change", { bubbles: true })
  );

  const failed = await dialog.save();

  Assert.equal(
    failed.status,
    "error",
    "Save should reject a move with unsupported reminders"
  );
  Assert.equal(
    l10n.getAttributes(dialog.querySelector(".calendar-event-save-status-text"))
      .id,
    "calendar-event-reminder-action-unsupported",
    "The Save error should identify the unsupported reminder"
  );
  Assert.ok(dialog.open, "The dialog should remain open to correct reminders");
  Assert.equal(
    await limitedCalendar.getItem(savedEvent.id),
    null,
    "A rejected move should leave the destination empty"
  );
  Assert.deepEqual(
    (await calendar.getItem(savedEvent.id))
      .getAlarms()
      .map(alarm => alarm.icalString)
      .toSorted(),
    savedEvent
      .getAlarms()
      .map(alarm => alarm.icalString)
      .toSorted(),
    "A rejected move should preserve the source event's reminders"
  );

  audioItem.querySelector(".calendar-event-remove-reminder").click();
  dialog.querySelector(".add-reminder-button").click();
  const result = await dialog.save();

  Assert.equal(
    result.status,
    "success",
    "Save should move the event after replacing the unsupported reminder"
  );
  await TestUtils.waitForCondition(
    () => !dialog.open,
    "The dialog should close after moving the event"
  );

  Assert.equal(
    await calendar.getItem(savedEvent.id),
    null,
    "The successful move should remove the source event"
  );
  const moved = await limitedCalendar.getItem(savedEvent.id);
  const alarms = moved.getAlarms();

  Assert.deepEqual(
    alarms.map(alarm => [alarm.offset.inSeconds, alarm.action]),
    [
      [-900, "DISPLAY"],
      [-600, "DISPLAY"],
    ],
    "The moved event should have the original and new supported reminders"
  );
  Assert.equal(
    alarms.find(alarm => alarm.offset.inSeconds == -900).icalString,
    savedEvent.getAlarms().find(alarm => alarm.action == "DISPLAY").icalString,
    "The supported original reminder should retain all of its settings"
  );
});

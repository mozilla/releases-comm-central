/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const tabmail = document.getElementById("tabmail");

let dialog;
let calendar;
let browser;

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

  calendar = createCalendar();

  registerCleanupFunction(async () => {
    try {
      await closeDialog(dialog);
    } finally {
      tabmail.closeTab(tab);
      CalendarTestUtils.removeCalendar(calendar);
    }
  });

  cal.view.getCompositeCalendar(browser.contentWindow).defaultCalendar =
    calendar;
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

  const reminderLabel = dialog.querySelector("#reminderCount");
  const remindersList = dialog.querySelector("#reminderList");
  await dialog.show();

  let fluentData =
    reminderLabel.ownerDocument.l10n.getAttributes(reminderLabel);

  Assert.equal(
    remindersList.childNodes.length,
    0,
    "An event without reminders should have an empty list of reminders"
  );

  Assert.equal(
    fluentData.id,
    "calendar-dialog-reminder-count",
    "Reminder count label should be set"
  );

  Assert.equal(
    fluentData.args.count,
    0,
    "Reminder count label should have the right count"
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

  fluentData = reminderLabel.ownerDocument.l10n.getAttributes(reminderLabel);

  Assert.equal(
    fluentData.id,
    "calendar-dialog-reminder-count",
    "Reminder count label should be set"
  );

  Assert.equal(
    fluentData.args.count,
    2,
    "Reminder count label should have the right count"
  );

  Assert.equal(
    remindersList.childNodes.length,
    2,
    "There should be the right number reminder elements created"
  );

  const firstReminder = remindersList.childNodes[0];
  Assert.equal(
    firstReminder.textContent,
    dayReminder.toString(),
    "The first reminder should be the one closest to the event start"
  );

  Assert.equal(
    remindersList.lastElementChild.textContent,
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

  dialog.setCalendarEventRoute();
  await dialog.show();

  const defaultLabel = dialog.querySelector("#reminderList > li").textContent;
  await closeDialog(dialog);

  dialog.setCalendarEventRoute({ calendarId: calendar.id, eventId: event.id });
  await dialog.show();

  const savedLabel = dialog.querySelector("#reminderList > li").textContent;

  Assert.equal(
    defaultLabel,
    savedLabel,
    "The default reminder label should match the saved one-hour reminder label."
  );

  await closeDialog(dialog);
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals createEventWithDialog, modifyEventWithDialog */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

let calendar;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["calendar.event.createEditDialog.enabled", true],
      ["calendar.item.editInTab", false],
    ],
  });

  await CalendarTestUtils.openCalendarTab(window);
  calendar = createCalendar();

  const dialogRoot = document.querySelector(".calendar-dialog-root");

  const axeWatcher = await startAxeMutationObserverInWindow(window, {
    autoFinish: false,
    container: dialogRoot,
    message: "The Repeat row should pass axe checks",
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

    const tabmail = document.getElementById("tabmail");

    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
    await SpecialPowers.popPrefEnv();
  });
});

function waitForCreateEditDialogOpen() {
  return BrowserTestUtils.waitForMutationCondition(
    document.querySelector(".calendar-dialog-root"),
    {
      attributes: true,
      attributeFilter: ["open"],
      childList: true,
      subtree: true,
    },
    root => root.querySelector("#calendarEventCreateEditDialog[open]"),
    { msg: "The create/edit dialog should open" }
  );
}

async function toggleRepeatFromMenu(dialog) {
  const optionsButton = dialog.querySelector(".date-time-options-button");
  const menu = dialog.querySelector(".calendar-event-date-time-options");

  EventUtils.synthesizeMouseAtCenter(optionsButton, {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  await BrowserTestUtils.activateMenuItem(
    menu.querySelector(".calendar-event-repeat-action")
  );
}

async function saveNewEventWithRepeatSetting({ title, shouldRepeat }) {
  const start = cal.createDateTime("20261212T103500Z");
  const end = cal.createDateTime("20261212T112000Z");

  const dialogOpen = waitForCreateEditDialogOpen();
  createEventWithDialog(calendar, start, end);
  const dialog = await dialogOpen;
  const repeatRow = dialog.querySelector(".calendar-event-repeat-row");
  const titleInput = dialog.querySelector(".event-title-input");

  Assert.ok(
    BrowserTestUtils.isHidden(repeatRow),
    "A new event should start with Repeat off"
  );

  titleInput.value = title;
  titleInput.dispatchEvent(new Event("input", { bubbles: true }));

  await toggleRepeatFromMenu(dialog);

  Assert.ok(
    BrowserTestUtils.isVisible(repeatRow),
    "Add recurrence should show the Repeat row"
  );

  if (!shouldRepeat) {
    await toggleRepeatFromMenu(dialog);
  }

  const result = await dialog.save();

  Assert.equal(result.status, "success", `${title} should save successfully`);

  const events = await calendar.getItemsAsArray(
    Ci.calICalendar.ITEM_FILTER_TYPE_EVENT,
    0,
    null,
    null
  );

  const savedEvent = events.find(event => event.title == title);

  Assert.ok(savedEvent, `The calendar should contain ${title}`);

  await closeDialog(dialog);

  return savedEvent;
}

add_task(async function test_createSavesWeeklyRecurrence() {
  const savedEvent = await saveNewEventWithRepeatSetting({
    title: "New weekly event",
    shouldRepeat: true,
  });

  const nextOccurrence = savedEvent.recurrenceInfo?.getNextOccurrence(
    savedEvent.startDate
  );

  Assert.equal(
    nextOccurrence?.startDate.icalString,
    "20261219T103500Z",
    "The saved event should repeat one week later at the same time"
  );

  await calendar.deleteItem(savedEvent);
});

add_task(async function test_createSavesWithRepeatOff() {
  const savedEvent = await saveNewEventWithRepeatSetting({
    title: "New event with Repeat turned off",
    shouldRepeat: false,
  });

  Assert.equal(
    savedEvent.recurrenceInfo,
    null,
    "Saving with Repeat off should omit the rule for a new event"
  );

  await calendar.deleteItem(savedEvent);
});

add_task(async function test_editRemovesSavedRecurrence() {
  const originalEvent = await createEvent({
    calendar,
    name: "Existing daily event",
    baseDate: new Date("2026-12-12T10:35:00Z"),
    repeats: true,
    rrule: "RRULE:FREQ=DAILY;COUNT=3",
  });

  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(originalEvent, false);
  const dialog = await dialogOpen;
  const repeatRow = dialog.querySelector(".calendar-event-repeat-row");

  Assert.ok(
    BrowserTestUtils.isVisible(repeatRow),
    "Opening a saved series should show the Repeat row"
  );

  await toggleRepeatFromMenu(dialog);

  Assert.ok(
    BrowserTestUtils.isHidden(repeatRow),
    "Remove recurrence should hide the Repeat row"
  );

  const storedEvent = await calendar.getItem(originalEvent.id);

  Assert.equal(
    storedEvent.recurrenceInfo?.getRecurrenceItems()[0]?.icalString,
    originalEvent.recurrenceInfo.getRecurrenceItems()[0].icalString,
    "Remove recurrence should leave the saved rule intact before Save"
  );

  await toggleRepeatFromMenu(dialog);

  Assert.ok(
    BrowserTestUtils.isVisible(repeatRow),
    "Adding recurrence again should show the Repeat row"
  );

  Assert.deepEqual(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule,
    { FREQ: "DAILY", COUNT: "3" },
    "Adding recurrence again should restore the original daily rule"
  );

  await toggleRepeatFromMenu(dialog);

  const result = await dialog.save();

  Assert.equal(
    result.status,
    "success",
    "Saving with Repeat off should succeed"
  );

  const savedEvent = await calendar.getItem(originalEvent.id);

  Assert.equal(
    savedEvent.recurrenceInfo,
    null,
    "Saving with Repeat off should remove the repeat rule from the calendar"
  );

  await closeDialog(dialog);
  await calendar.deleteItem(savedEvent);
});

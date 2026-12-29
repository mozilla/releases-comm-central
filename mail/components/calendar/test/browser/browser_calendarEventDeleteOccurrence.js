/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals modifyEventWithDialog */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
const DELETE_PROMPT = "chrome://messenger/content/calendarPrompt.xhtml";
let calendar;

add_setup(async function () {
  await CalendarTestUtils.openCalendarTab(window);

  calendar = createCalendar();

  const dialogRoot = document.querySelector(".calendar-dialog-root");
  const axeWatcher = await startAxeMutationObserverInWindow(window, {
    autoFinish: false,
    container: dialogRoot,
    message:
      "The occurrence and series Delete scenarios should pass accessibility checks",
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

    await CalendarTestUtils.closeCalendarTab(window);
  });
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
    await closeDialog(dialog);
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
    await closeDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
    await SpecialPowers.popPrefEnv();
  }
});

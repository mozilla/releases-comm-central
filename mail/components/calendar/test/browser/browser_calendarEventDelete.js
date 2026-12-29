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
      "The single-event Delete scenarios should pass accessibility checks",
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

add_task(async function test_deleteEventAsksFirst() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = await createEvent({ calendar, name: "Create/Edit Delete" });
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
    await closeDialog(dialog);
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
    await closeDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
    await closeDialog(dialog);
    const leftover = await calendar.getItem(event.id);
    if (leftover) {
      await calendar.deleteItem(leftover);
    }
    await SpecialPowers.popPrefEnv();
  }
});

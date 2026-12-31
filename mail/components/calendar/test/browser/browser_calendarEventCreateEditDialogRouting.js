/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals createCalendar, createEvent, createEventWithDialog,
 * createTodoWithDialog, modifyEventWithDialog, openEventDialogForViewing,
 * selectEventState, CalendarTestUtils, waitForRoutedCreateEditDialogOpen,
 * assertDateTimeLayout */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);
const { CalTodo } = ChromeUtils.importESModule(
  "resource:///modules/CalTodo.sys.mjs"
);

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
const DELETE_PROMPT = "chrome://messenger/content/calendarPrompt.xhtml";
const doTransaction = window.doTransaction;
const tabmail = document.getElementById("tabmail");
let calendar;
let calendarEvent;
let recurringEvent;
let calendarTask;
let releasePendingSave;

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
    autoFinish: false,
    container: document.querySelector(".calendar-dialog-root"),
    message: "The routed create/edit dialog should pass accessibility checks",
  });

  registerCleanupFunction(async () => {
    releasePendingSave?.();
    window.doTransaction = doTransaction;
    await axeWatcher.finish();

    const dialog = getCreateEditDialog();

    if (dialog?.open) {
      await closeCreateEditDialog(dialog);
    }

    CalendarTestUtils.removeCalendar(calendar);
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

/**
 * Replaces the title using the editor's text field.
 *
 * @param {HTMLDialogElement} dialog - The Calendar event editor.
 * @param {string} title - The new title.
 */
function enterEventTitle(dialog, title) {
  const input = dialog.querySelector(".event-title-input");

  input.focus();
  input.select();
  EventUtils.sendString(title, window);
}

add_task(async function test_switchingEventsConfirmsDiscard() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const replacementEvent = await createEvent({
    calendar,
    name: "Replacement event",
  });
  const dialogOpen = waitForRoutedCreateEditDialogOpen();

  modifyEventWithDialog(calendarEvent, false);

  const dialog = await dialogOpen;
  const changedTitle = "Kept when going back";

  enterEventTitle(dialog, changedTitle);
  modifyEventWithDialog(recurringEvent, false);

  const confirmation = await waitForEventDiscardConfirmation(dialog);

  confirmation.querySelector(".calendar-event-discard-back").click();

  Assert.equal(
    dialog.getAttribute("event-id"),
    calendarEvent.id,
    "Back should keep editing the original event"
  );
  Assert.equal(
    dialog.querySelector(".event-title-input").value,
    changedTitle,
    "Back should retain the original draft"
  );

  modifyEventWithDialog(replacementEvent, false);
  await confirmDiscardEventChanges(dialog);
  await TestUtils.waitForCondition(
    () =>
      dialog.open &&
      dialog.getAttribute("event-id") === replacementEvent.id &&
      dialog.querySelector(".event-title-input").value ===
        replacementEvent.title,
    "Discard should open the newly requested event with its own title"
  );

  enterEventTitle(dialog, "Changed before viewing another event");
  openEventDialogForViewing(calendarEvent);
  await waitForEventDiscardConfirmation(dialog);

  Assert.ok(
    dialog.isConnected,
    "The dirty editor should stay in the dialog root"
  );

  await confirmDiscardEventChanges(dialog);

  const readDialog = await TestUtils.waitForCondition(() => {
    const element = document.getElementById("calendarDialog");

    return element?.open ? element : null;
  }, "Discard should allow the read dialog to open");

  Assert.ok(
    !dialog.isConnected,
    "The read dialog should replace the discarded editor"
  );
  Assert.equal(
    readDialog.querySelector(".calendar-dialog-title").textContent,
    calendarEvent.title,
    "The read dialog should show the requested event with its stored title"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft"),
    null,
    "The replaced editor should have no draft"
  );

  readDialog.close();
});

add_task(async function test_pendingSaveBlocksClosingAndSwitching() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  for (const mode of ["create", "edit"]) {
    const originalEvent = mode === "edit" ? calendarEvent : null;
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const dialogOpen = waitForRoutedCreateEditDialogOpen();

    releasePendingSave = finish.resolve;
    window.doTransaction = () => {
      window.doTransaction = doTransaction;
      started.resolve();

      return finish.promise;
    };

    if (originalEvent) {
      modifyEventWithDialog(originalEvent, false);
    } else {
      document.getElementById("sidePanelNewEvent").click();
    }

    const dialog = await dialogOpen;
    const draftTitle = "Pending " + mode;

    enterEventTitle(dialog, draftTitle);
    dialog.querySelector(".calendar-event-save").focus();
    EventUtils.synthesizeKey("KEY_Enter", {}, window);
    await started.promise;

    dialog.querySelector(".close-button").click();

    Assert.ok(dialog.open, "Close should keep the editor open during Save.");
    Assert.ok(
      !dialog.querySelector(".calendar-event-discard-panel"),
      "Close should skip confirmation during Save."
    );

    // Wait for the same route request that New Event or Edit starts.
    await window.showCalendarEventCreateEditDialog(
      originalEvent ? null : recurringEvent
    );

    Assert.equal(
      dialog.getAttribute("event-id"),
      originalEvent?.id ?? null,
      "The Calendar command should leave the original route open during Save."
    );
    Assert.equal(
      dialog.querySelector(".event-title-input").value,
      draftTitle,
      "The Calendar command should preserve the draft during Save."
    );
    Assert.ok(
      !dialog.querySelector(".calendar-event-discard-panel"),
      "The Calendar command should skip confirmation during Save."
    );

    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: recurringEvent.id,
    });

    Assert.equal(
      dialog.getAttribute("event-id"),
      originalEvent?.id ?? null,
      "A direct route change should keep the original event ID during Save."
    );

    dialog.setAttribute("event-id", recurringEvent.id);

    Assert.equal(
      dialog.getAttribute("event-id"),
      originalEvent?.id ?? null,
      "An attribute change should keep the original event ID during Save."
    );
    Assert.equal(
      dialog.querySelector(".event-title-input").value,
      draftTitle,
      "Direct route and attribute changes should preserve the draft during Save."
    );

    const closed = BrowserTestUtils.waitForEvent(dialog, "close");

    finish.resolve();
    await closed;

    releasePendingSave = null;
  }
});

add_task(async function test_prefEnabledRoutesEventsByIdentity() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const startDate = cal.createDateTime("20261212T103000Z");
  const endDate = cal.createDateTime("20261212T113000Z");

  let dialogOpen = waitForRoutedCreateEditDialogOpen();
  createEventWithDialog(calendar, startDate, endDate);
  let dialog = await dialogOpen;

  assertNewEventRoute(dialog, "New Event");

  assertDateTimeLayout(dialog, [
    ["start-date"],
    ["start-time", "end-time", "start-timezone"],
  ]);

  await closeCreateEditDialog(dialog);

  dialogOpen = waitForRoutedCreateEditDialogOpen();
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

  dialogOpen = waitForRoutedCreateEditDialogOpen();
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
    const dialogOpen = waitForRoutedCreateEditDialogOpen();
    control.doCommand();
    const dialog = await dialogOpen;
    assertNewEventRoute(dialog, source);
    await closeCreateEditDialog(dialog);
  }

  const primaryButton = document.getElementById("sidePanelNewEvent");
  Assert.ok(primaryButton, "Calendar primary New Event button exists");
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  const dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  let dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  let dialogOpen = waitForRoutedCreateEditDialogOpen();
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
  dialogOpen = waitForRoutedCreateEditDialogOpen();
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

add_task(async function test_deleteEventNoLongerAvailable() {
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

add_task(async function test_deleteBlocksRouteChange() {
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

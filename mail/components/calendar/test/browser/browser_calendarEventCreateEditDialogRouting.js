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

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
const DELETE_PROMPT = "chrome://messenger/content/calendarPrompt.xhtml";
const waitForCreateEditDialogOpen = waitForRoutedEventDialogOpen;
const tabmail = document.getElementById("tabmail");
let calendar;
let calendarEvent;
let recurringEvent;
let calendarTask;

add_setup(async function () {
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
    await axeWatcher.finish();

    const dialog = getCreateEditDialog();

    if (dialog?.open) {
      await closeDialog(dialog);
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

add_task(async function test_repeatSubview() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const dialogOpen = waitForCreateEditDialogOpen();
  createEventWithDialog(calendar, cal.createDateTime("20261212T103500Z"));
  const dialog = await dialogOpen;
  const options = dialog.querySelector(".date-time-options-button");
  const menu = dialog.querySelector(".calendar-event-date-time-options");
  const repeatAction = menu.querySelector(".calendar-event-repeat-action");
  const repeatRow = dialog.querySelector(".calendar-event-repeat-row");
  const subview = dialog.querySelector("#calendarEventRepeatSubview");

  Assert.ok(
    BrowserTestUtils.isHidden(repeatRow),
    "A new event should start without a Repeat row"
  );

  EventUtils.synthesizeMouseAtCenter(options, {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  Assert.lessOrEqual(
    menu.getBoundingClientRect().right,
    dialog.getBoundingClientRect().right,
    "The Repeat options menu should fit inside the dialog"
  );
  Assert.equal(
    menu.scrollWidth,
    menu.clientWidth,
    "The Repeat options menu should fit its items without horizontal scrolling"
  );

  await BrowserTestUtils.activateMenuItem(repeatAction);

  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.FREQ,
    "WEEKLY",
    "Adding recurrence should start with a weekly rule"
  );

  const repeatButton = repeatRow.shadowRoot.querySelector("button");
  repeatButton.click();

  Assert.ok(
    BrowserTestUtils.isVisible(subview),
    "The Repeat subview should open"
  );
  Assert.equal(
    document.activeElement.id,
    "calendarEventRepeatHeading",
    "The Repeat heading should receive focus on entry"
  );

  Assert.ok(
    !dialog.querySelector(
      ".calendar-event-create-edit-dialog-header .back-button"
    ),
    "The Repeat header should have no Back button"
  );

  const preset = subview.querySelector(".calendar-event-repeat-preset");
  Assert.equal(
    preset.value,
    "weekly",
    "The subview should show the weekly preset"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(
      subview.querySelector(".calendar-event-repeat-custom-fields")
    ),
    "A preset should hide the custom fields"
  );

  preset.value = "quarterly";
  preset.dispatchEvent(new Event("change", { bubbles: true }));

  Assert.deepEqual(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule,
    { FREQ: "MONTHLY", INTERVAL: "3" },
    "Quarterly should repeat once every three months"
  );

  const quarterlySummaryId = "calendar-event-repeat-summary-quarterly";
  const repeatSummary = subview.querySelector(".calendar-event-repeat-summary");
  const repeatRowLabel = repeatRow.querySelector('[slot="label"]');

  Assert.equal(
    document.l10n.getAttributes(repeatSummary).id,
    quarterlySummaryId,
    "The Repeat subview should use the Quarterly summary message"
  );
  Assert.equal(
    document.l10n.getAttributes(repeatRowLabel).id,
    quarterlySummaryId,
    "The Repeat row should use the Quarterly summary message"
  );

  const backButton = subview.shadowRoot.querySelector(".back-button");

  Assert.ok(
    BrowserTestUtils.isVisible(backButton),
    "The Repeat subview should show Back in the footer"
  );

  EventUtils.synthesizeMouseAtCenter(backButton, {}, window);

  Assert.ok(
    BrowserTestUtils.isHidden(subview),
    "Back should hide the Repeat subview"
  );
  Assert.equal(
    repeatRow.shadowRoot.activeElement,
    repeatButton,
    "Back should return focus to the Repeat row"
  );

  repeatButton.click();
  const reopenedPreset = subview.querySelector(".calendar-event-repeat-preset");

  Assert.strictEqual(
    reopenedPreset,
    preset,
    "Reopening Repeat after Back should reuse the same preset control"
  );
  Assert.equal(
    reopenedPreset.value,
    "quarterly",
    "Reopening Repeat should show the selected Quarterly preset"
  );

  EventUtils.synthesizeMouseAtCenter(backButton, {}, window);

  EventUtils.synthesizeMouseAtCenter(options, {}, window);
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  await BrowserTestUtils.activateMenuItem(repeatAction);

  Assert.ok(
    BrowserTestUtils.isHidden(repeatRow),
    "Removing Repeat should hide its row"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.INTERVAL,
    "3",
    "Removing Repeat should retain the rule in the draft"
  );

  await closeCreateEditDialog(dialog);
});

add_task(async function test_repeatEndsBeforeMovedStart() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const event = new CalEvent();
  event.title = "Series with an end date";
  event.startDate = cal.createDateTime("20261212T103500Z");
  event.endDate = cal.createDateTime("20261212T110500Z");
  event.recurrenceInfo = new CalRecurrenceInfo(event);
  event.recurrenceInfo.appendRecurrenceItem(
    cal.createRecurrenceRule("RRULE:FREQ=DAILY;UNTIL=20261213T235959Z")
  );

  const saved = await calendar.addItem(event);
  const dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(saved, false);
  const dialog = await dialogOpen;
  const startDate = dialog.querySelector(".event-start-date");

  startDate.value = "2026-12-14";
  startDate.dispatchEvent(new Event("input", { bubbles: true }));

  Assert.ok(
    BrowserTestUtils.isVisible(
      dialog.querySelector(".calendar-event-repeat-error")
    ),
    "The dialog should show an error when the repeat cutoff precedes the new start"
  );
  Assert.ok(
    dialog.querySelector(".calendar-event-save").disabled,
    "Save should be disabled while Repeat ends before the event starts"
  );

  const result = await dialog.save();
  Assert.equal(
    result.status,
    "invalid",
    "Save should reject a start moved past the end of a series"
  );

  await closeCreateEditDialog(dialog);
});

add_task(async function test_repeatPatternVariants() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
      ["calendar.week.start", 1],
    ],
  });

  const dialogOpen = waitForCreateEditDialogOpen();
  createEventWithDialog(calendar, cal.createDateTime("20261127T103500Z"));
  const dialog = await dialogOpen;
  const menu = dialog.querySelector(".calendar-event-date-time-options");
  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector(".date-time-options-button"),
    {},
    window
  );
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  menu.activateItem(menu.querySelector(".calendar-event-repeat-action"));
  await BrowserTestUtils.waitForPopupEvent(menu, "hidden");

  const repeatRow = dialog.querySelector(".calendar-event-repeat-row");
  repeatRow.shadowRoot.querySelector("button").click();
  const subview = dialog.querySelector("#calendarEventRepeatSubview");

  /**
   * Changes a visible control in Repeat.
   *
   * @param {string} selector - The selector for the control.
   * @param {string} value - The new control value.
   */
  function change(selector, value) {
    const field = subview.querySelector(selector);
    Assert.ok(
      BrowserTestUtils.isVisible(field),
      `${selector} should be visible`
    );

    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  change(".calendar-event-repeat-preset", "custom");
  change(".repeat-frequency", "DAILY");
  change(".repeat-interval", "2");
  change(".repeat-frequency", "WEEKLY");
  const monday = subview.querySelector('.repeat-weekdays button[value="MO"]');

  Assert.ok(
    BrowserTestUtils.isVisible(monday),
    "The weekday buttons should be visible for a weekly rule"
  );
  monday.focus();
  EventUtils.synthesizeKey(" ", {}, window);
  Assert.equal(monday.ariaPressed, "true", "Space should select Monday");
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.BYDAY,
    "MO,FR",
    "The weekly rule should keep both selected days"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.WKST,
    "MO",
    "The weekly rule should use the preferred first day of the week"
  );

  change(".repeat-frequency", "MONTHLY");

  Assert.ok(
    BrowserTestUtils.isHidden(monday),
    "The weekday buttons should be hidden for a monthly rule"
  );

  change(".repeat-day", "2");
  change(".repeat-day-direction", "-1");
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.BYMONTHDAY,
    "-2",
    "The monthly rule should count the selected day from the end"
  );

  change(".repeat-frequency", "YEARLY");

  Assert.ok(
    BrowserTestUtils.isHidden(monday),
    "The weekday buttons should be hidden for a yearly rule"
  );

  change(".repeat-pattern", "year-day");
  change(".repeat-day", "366");
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.BYYEARDAY,
    "366",
    "The yearly day rule should accept the last day of a leap year"
  );

  change(".repeat-pattern", "year-month-day");
  change(".repeat-month", "2");
  change(".repeat-day", "29");

  const back = subview.shadowRoot.querySelector(".back-button");
  const day = subview.querySelector(".repeat-day");

  day.value = "30";
  back.click();
  Assert.ok(
    BrowserTestUtils.isVisible(subview),
    "Footer Back should keep Repeat open when the selected day is invalid"
  );

  change(".repeat-day", "29");
  back.click();
  Assert.ok(
    BrowserTestUtils.isHidden(subview),
    "Footer Back should close Repeat"
  );
  Assert.equal(
    repeatRow.shadowRoot.activeElement,
    repeatRow.shadowRoot.querySelector("button"),
    "Footer Back should return focus to the Repeat row"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.BYMONTHDAY,
    "29",
    "The yearly month and day rule should preserve February 29"
  );

  await closeCreateEditDialog(dialog);
});

add_task(async function test_importedRepeatPatternCanClose() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  const importedRules = [
    "RRULE:FREQ=YEARLY;BYDAY=-2MO;UNTIL=20261126T235959Z",
    "RRULE:FREQ=YEARLY;BYWEEKNO=48;BYDAY=FR;COUNT=1",
  ];

  for (const ruleText of importedRules) {
    const event = new CalEvent();
    event.title = "Imported repeat pattern";
    event.startDate = cal.createDateTime("20261127T103500Z");
    event.endDate = cal.createDateTime("20261127T110500Z");
    event.recurrenceInfo = new CalRecurrenceInfo(event);
    const rule = cal.createRecurrenceRule(ruleText);
    event.recurrenceInfo.appendRecurrenceItem(rule);

    const saved = await calendar.addItem(event);
    const dialogOpen = waitForCreateEditDialogOpen();
    modifyEventWithDialog(saved, false);
    const dialog = await dialogOpen;
    dialog
      .querySelector(".calendar-event-repeat-row")
      .shadowRoot.querySelector("button")
      .click();
    const subview = dialog.querySelector("#calendarEventRepeatSubview");
    Assert.ok(
      BrowserTestUtils.isHidden(
        subview.querySelector(".calendar-event-repeat-custom-fields")
      ),
      `The pattern controls should be hidden for ${ruleText}`
    );

    subview.shadowRoot.querySelector(".back-button").click();

    Assert.ok(
      BrowserTestUtils.isHidden(subview),
      `Back should close Repeat for ${ruleText}`
    );

    const titleInput = dialog.querySelector(".event-title-input");
    titleInput.value = "Edited imported event";
    titleInput.dispatchEvent(new Event("input", { bubbles: true }));

    const result = await dialog.save();
    Assert.equal(
      result.status,
      "success",
      `Saving a title edit should succeed for ${ruleText}`
    );
    await closeCreateEditDialog(dialog);

    const stored = await calendar.getItem(saved.id);
    Assert.equal(
      stored.recurrenceInfo.getRecurrenceItems()[0].icalString,
      rule.icalString,
      `Saving a title edit should preserve ${ruleText}`
    );
  }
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

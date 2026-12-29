/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals createCalendar, createEventWithDialog, modifyEventWithDialog, CalendarTestUtils */

"use strict";

const { startAxeMutationObserverInWindow } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const CREATE_EDIT_DIALOG_PREF = "calendar.event.createEditDialog.enabled";
const tabmail = document.getElementById("tabmail");
let calendar;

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
    message: "The Repeat subview should pass axe checks",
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
    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
  });
});

async function waitForCreateEditDialogOpen() {
  const dialog = await BrowserTestUtils.waitForMutationCondition(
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

  Assert.ok(BrowserTestUtils.isVisible(dialog), "The dialog should be visible");
  Assert.ok(dialog.container, "The dialog should have a positioning container");
  Assert.equal(
    dialog.margin,
    12,
    "The dialog should have a finite positioning margin"
  );
  Assert.ok(dialog.style.left, "The dialog should have a horizontal position");
  Assert.ok(dialog.style.top, "The dialog should have a vertical position");
  Assert.ok(dialog.style.maxHeight, "The dialog should have a height limit");

  return dialog;
}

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

  const quarterlyInterval = await document.l10n.formatValue(
    "calendar-event-repeat-summary-interval",
    { frequency: "monthly", interval: 3 }
  );
  const repeatSummary = subview.querySelector(".calendar-event-repeat-summary");
  const repeatRowLabel = repeatRow.querySelector('[slot="label"]');

  Assert.stringContains(
    repeatSummary.textContent,
    quarterlyInterval,
    "The Repeat subview should describe the Quarterly interval"
  );
  Assert.equal(
    repeatRowLabel.textContent,
    repeatSummary.textContent,
    "The Repeat row should show the same summary as the subview"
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

  await closeDialog(dialog);
});

add_task(async function test_customRepeatRoundTrip() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  let dialogOpen = waitForCreateEditDialogOpen();
  createEventWithDialog(calendar, cal.createDateTime("20261212T103500Z"));
  let dialog = await dialogOpen;
  const title = "Custom repeat round trip";
  const titleInput = dialog.querySelector(".event-title-input");
  titleInput.value = title;
  titleInput.dispatchEvent(new Event("input", { bubbles: true }));

  const menu = dialog.querySelector(".calendar-event-date-time-options");
  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector(".date-time-options-button"),
    {},
    window
  );
  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  menu.activateItem(menu.querySelector(".calendar-event-repeat-action"));
  await BrowserTestUtils.waitForPopupEvent(menu, "hidden");

  dialog
    .querySelector(".calendar-event-repeat-row")
    .shadowRoot.querySelector("button")
    .click();
  let subview = dialog.querySelector("#calendarEventRepeatSubview");

  for (const [selector, value] of [
    [".calendar-event-repeat-preset", "custom"],
    [".repeat-frequency", "MONTHLY"],
    [".repeat-pattern", "weekday"],
    [".repeat-ordinal", "-1"],
    [".repeat-weekday", "MO"],
    [".repeat-end-kind", "count"],
    [".repeat-end-count", "3"],
  ]) {
    const field = subview.querySelector(selector);
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  Assert.deepEqual(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule,
    { FREQ: "MONTHLY", INTERVAL: "1", BYDAY: "-1MO", COUNT: "3" },
    "The custom draft should repeat on the last Monday for three occurrences"
  );

  subview.shadowRoot.querySelector(".back-button").click();

  const result = await dialog.save();
  Assert.equal(
    result.status,
    "success",
    "Save should create the repeating event"
  );
  await closeDialog(dialog);

  const events = await calendar.getItemsAsArray(
    Ci.calICalendar.ITEM_FILTER_TYPE_EVENT,
    0,
    null,
    null
  );
  const saved = events.find(event => event.title == title);
  Assert.ok(saved, "Calendar should contain the new repeating event");
  Assert.equal(
    saved.recurrenceInfo.getRecurrenceItems()[0].count,
    3,
    "The saved rule should retain the occurrence limit"
  );

  dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(saved, false);
  dialog = await dialogOpen;
  dialog
    .querySelector(".calendar-event-repeat-row")
    .shadowRoot.querySelector("button")
    .click();
  subview = dialog.querySelector("#calendarEventRepeatSubview");

  Assert.equal(
    subview.querySelector(".repeat-ordinal").value,
    "-1",
    "Reopening the rule should show the last week of the month"
  );
  Assert.equal(
    subview.querySelector(".repeat-weekday").value,
    "MO",
    "Reopening the rule should show Monday"
  );

  await closeDialog(dialog);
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

  await closeDialog(dialog);
});

add_task(async function test_repeatEndDateAfterTimezoneChange() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [CREATE_EDIT_DIALOG_PREF, true],
      ["calendar.item.editInTab", false],
    ],
  });

  // Repeat from January 4 to 7 at 23:30 in Toronto. The saved UTC cutoff
  // falls on January 8.
  const timezone = cal.timezoneService.getTimezone("America/Toronto");
  const event = new CalEvent();

  event.title = "Repeat ending in Toronto";
  event.startDate = cal
    .createDateTime("20270105T043000Z")
    .getInTimezone(timezone);
  event.endDate = cal
    .createDateTime("20270105T044500Z")
    .getInTimezone(timezone);

  event.recurrenceInfo = new CalRecurrenceInfo(event);
  event.recurrenceInfo.appendRecurrenceItem(
    cal.createRecurrenceRule("RRULE:FREQ=DAILY;UNTIL=20270108T045959Z")
  );

  const saved = await calendar.addItem(event);
  let dialogOpen = waitForCreateEditDialogOpen();

  modifyEventWithDialog(saved, false);

  let dialog = await dialogOpen;
  const startTimezone = dialog.querySelector(".event-start-timezone");

  Assert.equal(
    startTimezone.value,
    "America/Toronto",
    "The start time zone should be Toronto"
  );

  startTimezone.value = "floating";
  startTimezone.dispatchEvent(new Event("change", { bubbles: true }));

  dialog
    .querySelector(".calendar-event-repeat-row")
    .shadowRoot.querySelector("button")
    .click();

  let subview = dialog.querySelector("#calendarEventRepeatSubview");

  Assert.ok(
    BrowserTestUtils.isVisible(subview.querySelector(".repeat-end-date")),
    "The repeat end date should be visible"
  );
  Assert.equal(
    subview.querySelector(".repeat-end-date").value,
    "2027-01-07",
    "Changing to Local Time should keep January 7 as the repeat end date"
  );

  const preset = subview.querySelector(".calendar-event-repeat-preset");

  preset.value = "weekdays";
  preset.dispatchEvent(new Event("change", { bubbles: true }));

  Assert.equal(
    subview.querySelector(".repeat-end-date").value,
    "2027-01-07",
    "Changing the repeat preset should preserve the end date"
  );

  subview.shadowRoot.querySelector(".back-button").click();

  const result = await dialog.save();

  Assert.equal(result.status, "success", "Save should update the repeat rule");

  await closeDialog(dialog);

  const stored = await calendar.getItem(saved.id);
  const storedRule = stored.recurrenceInfo.getRecurrenceItems()[0];

  Assert.ok(
    stored.startDate.timezone.isFloating,
    "The saved start should use Local Time"
  );
  Assert.equal(
    storedRule.type,
    "WEEKLY",
    "Save should store the weekdays repeat pattern"
  );
  Assert.equal(
    storedRule.untilDate.icalString,
    "20270107T235959",
    "Save should store the January 7 cutoff in Local Time"
  );

  dialogOpen = waitForCreateEditDialogOpen();
  modifyEventWithDialog(stored, false);
  dialog = await dialogOpen;

  dialog
    .querySelector(".calendar-event-repeat-row")
    .shadowRoot.querySelector("button")
    .click();

  subview = dialog.querySelector("#calendarEventRepeatSubview");

  Assert.equal(
    subview.querySelector(".repeat-end-date").value,
    "2027-01-07",
    "Reopening the event should show the same repeat end date"
  );

  await closeDialog(dialog);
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
  change(".repeat-end-kind", "date");
  change(".repeat-end-date", "2027-11-27");
  Assert.deepEqual(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule,
    { FREQ: "DAILY", INTERVAL: "2", endDate: "2027-11-27" },
    "The daily schedule should keep the interval and end date"
  );
  Assert.stringContains(
    subview.querySelector(".calendar-event-repeat-summary").textContent,
    "Every 2 days",
    "The summary should describe the selected interval"
  );

  change(".repeat-frequency", "WEEKLY");
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").recurrenceRule.endDate,
    "2027-11-27",
    "Changing the frequency should preserve the end date"
  );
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

  await closeDialog(dialog);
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
    const customSummary = await document.l10n.formatValue(
      "calendar-event-repeat-summary-custom"
    );

    Assert.ok(
      BrowserTestUtils.isHidden(
        subview.querySelector(".calendar-event-repeat-custom-fields")
      ),
      `The pattern controls should be hidden for ${ruleText}`
    );
    Assert.ok(
      BrowserTestUtils.isHidden(subview.querySelector(".repeat-ending")),
      `The ending controls should be hidden for ${ruleText}`
    );
    Assert.equal(
      subview.querySelector(".calendar-event-repeat-summary").textContent,
      customSummary,
      `The summary should describe ${ruleText} as a custom rule`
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
    await closeDialog(dialog);

    const stored = await calendar.getItem(saved.id);
    Assert.equal(
      stored.recurrenceInfo.getRecurrenceItems()[0].icalString,
      rule.icalString,
      `Saving a title edit should preserve ${ruleText}`
    );
  }
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const tabmail = document.getElementById("tabmail");

let dialog;
let calendar;
let transaction;
let browser;
let redux;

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

  // Tests can replace transaction to fail a write from the dialog.
  transaction = (event, oldEvent, response) =>
    window.doTransaction(
      "modify",
      event,
      event.calendar,
      oldEvent,
      null,
      response
    );

  // The dialog calls doTransaction on its own top-level window. In this test,
  // that window is the fixture document. Forward the call so each test can
  // replace the write function.
  browser.contentWindow.doTransaction = (
    action,
    event,
    selected,
    oldEvent,
    listener,
    response
  ) => transaction(event, oldEvent, response);

  browser.contentWindow.promptOccurrenceModification = event => [event];

  redux = browser.contentWindow.ReduxTestUtils;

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

add_task(async function test_privacyControlValues() {
  const defaultPrivacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: defaultPrivacyEvent.id,
  });

  await dialog.show();

  Assert.equal(
    dialog.querySelector("#privacySelect").value,
    "default",
    "An event without privacy set should have the default privacy value"
  );

  await closeDialog(dialog);

  // Set an event with CONFIDENTIAL privacy.
  const confidentialPrivacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
    privacy: "CONFIDENTIAL",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: confidentialPrivacyEvent.id,
  });

  await dialog.show();

  Assert.equal(
    dialog.querySelector("#privacySelect").value,
    "datetime",
    "The confidential event should have the correct privacy value set"
  );

  await closeDialog(dialog);

  // Set an event with CONFIDENTIAL privacy.
  const privatePrivacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
    privacy: "PRIVATE",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: privatePrivacyEvent.id,
  });

  await dialog.show();

  Assert.equal(
    dialog.querySelector("#privacySelect").value,
    "private",
    "The private event should have the correct privacy value set"
  );

  await closeDialog(dialog);
});

add_task(async function test_changingAndSavingPrivacyControl() {
  // Set up event dialog with a default privacy.
  const privacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: privacyEvent.id,
  });

  await dialog.show();

  const privacySelect = dialog.querySelector("#privacySelect");
  const initialDraft = selectEventState(dialog, "selectCurrentDraft");

  Assert.equal(
    initialDraft.privacy,
    "default",
    "The edit draft should start with the default privacy"
  );

  Assert.equal(
    privacySelect.value,
    "default",
    "The privacy select should have the default value"
  );

  // Change the privacy property and confirm the state updates.
  const confidentialPrivacy = "datetime";

  const actionPromise = browser.contentWindow.ReduxTestUtils.waitForAction(
    "calendarEventDraft/updateSection"
  );

  let dispatchCount = 0;
  const unsubscribe = redux.subscribe(() => dispatchCount++);

  privacySelect.value = confidentialPrivacy;
  privacySelect.dispatchEvent(
    new browser.contentWindow.Event("change", { bubbles: true })
  );

  unsubscribe();
  const action = await actionPromise;

  Assert.equal(
    dispatchCount,
    1,
    "Selection should dispatch exactly one action"
  );

  Assert.deepEqual(
    action.payload,
    {
      sessionKey: dialog.calendarEventSessionKey,
      section: "privacy",
      patch: { privacy: confidentialPrivacy },
    },
    "Selection should dispatch only the privacy section patch"
  );

  await assertEventState(
    dialog,
    "selectCurrentDraft",
    { ...initialDraft, privacy: confidentialPrivacy },
    "Selection should change only the draft privacy"
  );

  await assertEventState(
    dialog,
    "selectDirtySections",
    ["privacy"],
    "Privacy should be the only section that is dirty"
  );

  // Save the event and confirm the event is updated.
  let dialogClosed = BrowserTestUtils.waitForEvent(dialog, "close");

  const saveButton = dialog.querySelector(".calendar-event-save");
  saveButton.click();
  await dialogClosed;

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: privacyEvent.id,
  });

  await dialog.show();

  let savedEvent = await calendar.getItem(privacyEvent.id);

  Assert.equal(
    savedEvent.getProperty("CLASS"),
    "CONFIDENTIAL",
    "The saved event should have updated privacy"
  );

  Assert.equal(
    privacySelect.value,
    "datetime",
    "The privacy select should show the correct saved value"
  );

  // Repeat for private option in the privacy select.
  privacySelect.value = "private";
  privacySelect.dispatchEvent(
    new browser.contentWindow.Event("change", { bubbles: true })
  );

  dialogClosed = BrowserTestUtils.waitForEvent(dialog, "close");

  saveButton.click();
  await dialogClosed;

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: privacyEvent.id,
  });

  await dialog.show();

  savedEvent = await calendar.getItem(privacyEvent.id);

  Assert.equal(
    savedEvent.getProperty("CLASS"),
    "PRIVATE",
    "The saved event should have updated privacy"
  );

  Assert.equal(
    privacySelect.value,
    "private",
    "The privacy select should show the correct saved value"
  );

  await closeDialog(dialog);
});

add_task(async function test_pendingSaveDisablesPrivacyControls() {
  // Set up event dialog with a default privacy.
  const privacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: privacyEvent.id,
  });

  await dialog.show();

  const realTransaction = transaction;
  const saveStarted = Promise.withResolvers();
  const saveFinished = Promise.withResolvers();

  const privacySelect = dialog.querySelector("#privacySelect");
  privacySelect.value = "private";
  privacySelect.dispatchEvent(
    new browser.contentWindow.Event("change", { bubbles: true })
  );

  // Cause an artificial error during save to check that the updated privacy
  // isn't saved, and that the field is disabled during save.
  transaction = async () => {
    saveStarted.resolve();
    await saveFinished.promise;
    throw new Error("Provider failed");
  };

  const pendingSave = dialog.save();

  try {
    Assert.equal(
      await Promise.race([
        saveStarted.promise.then(() => "started"),
        pendingSave.then(result => result.status),
      ]),
      "started",
      "Save should reach the transaction before it completes."
    );

    Assert.ok(
      privacySelect.disabled,
      "Pending Save should disable the privacy select"
    );
  } finally {
    saveFinished.resolve();
    transaction = realTransaction;
  }

  const saveResult = await pendingSave;
  const draft = selectEventState(dialog, "selectCurrentDraft");

  Assert.equal(
    saveResult.status,
    "error",
    "A provider failure should report an error"
  );
  Assert.equal(
    draft.privacy,
    "private",
    "A failed save should retain the updated privacy"
  );

  const unchangedPrivacyEvent = await calendar.getItem(privacyEvent.id);

  Assert.ok(
    !unchangedPrivacyEvent.getProperty("CLASS"),
    "A failed save should not have updated the privacy of the event"
  );

  await closeDialog(dialog);
});

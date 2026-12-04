/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Tests saving the Location text through the dialog's real Save pipeline and a
 * calendar stored in the profile database. Covers create, reopen, edit,
 * removal, initial expansion and a failed write.
 */

const { startAxeMutationObserver } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const savedLocation = "Room 5, Main Building";
const newLocation = "Room 6";

let browser;
let doc;
let dialog;
let row;
let checkbox;
let locationInput;
let calendar;
let transaction;

add_setup(async function () {
  const tabmail = document.getElementById("tabmail");

  calendar = createCalendar();
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarEventCreateEditDialog.xhtml",
  });
  browser = tab.browser;

  await BrowserTestUtils.browserLoaded(browser, undefined, url =>
    url.endsWith("calendarEventCreateEditDialog.xhtml")
  );
  await SimpleTest.promiseFocus(browser);

  doc = browser.contentDocument;
  dialog = doc.querySelector('[is="calendar-event-create-edit-dialog"]');
  row = dialog.querySelector("calendar-event-create-edit-location-row");
  checkbox = row.shadowRoot.querySelector(".toggle-checkbox");
  locationInput = row.querySelector(".calendar-event-location-input");

  dialog.style.inlineSize = "600px";
  cal.view.getCompositeCalendar(browser.contentWindow).defaultCalendar =
    calendar;
  browser.contentWindow.promptOccurrenceModification = event => [event];
  // Tests can replace transaction to fail a write from the dialog.
  transaction = (...args) => window.doTransaction(...args);
  browser.contentWindow.doTransaction = (...args) => transaction(...args);

  // The fixture has no date controls, so supply a date save handler.
  Object.assign(dialog.saveFields, {
    dateTime: {
      keys: ["start", "end"],
      apply(event, values) {
        event.startDate = cal.createDateTime(values.start.icalString);
        event.endDate = cal.createDateTime(values.end.icalString);
      },
    },
  });

  await startAxeMutationObserver(browser, {
    container: '[is="calendar-event-create-edit-dialog"]',
    message: "Location Save states should pass accessibility checks.",
    specialPowers: SpecialPowers,
  });

  registerCleanupFunction(() => {
    dialog?.close();
    tabmail.closeTab(tab);
    CalendarTestUtils.removeCalendar(calendar);
  });
});

/**
 * Opens the dialog for a saved event, or for a new event with test values.
 *
 * @param {?calIEvent} [event=null] - The event to edit, or null to create one.
 * @returns {Promise<void>} Resolves after the dialog opens.
 */
async function show(event = null) {
  dialog.setCalendarEventRoute(
    event ? { calendarId: calendar.id, eventId: event.id } : {}
  );
  doc.getElementById("menuCreate").focus();

  const isOpen = await dialog.show();

  Assert.ok(isOpen, "The location Save dialog should open.");

  if (!event) {
    dialog.resetCreateDraft({
      calendarId: calendar.id,
      categories: [],
      enabledRows: { location: false },
      location: "",
      title: "Created with location",
      start: {
        icalString: "20261021T100000Z",
        timezoneId: "UTC",
        isDate: false,
      },
      end: { icalString: "20261021T110000Z", timezoneId: "UTC", isDate: false },
    });
  }
}

/**
 * Clicks Save and waits for the dialog to close after a successful write.
 *
 * @returns {Promise<void>}
 */
async function save() {
  const closed = BrowserTestUtils.waitForEvent(dialog, "close");

  dialog.querySelector(".calendar-event-save").click();
  await closed;
}

/**
 * Stores an event, optionally with a LOCATION line, in the test calendar.
 *
 * @param {string} [location=""] - The location text, or an empty string.
 * @returns {Promise<calIEvent>} Resolves to the stored event.
 */
function addEvent(location = "") {
  return calendar.addItem(
    new CalEvent(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        `UID:${cal.getUUID()}`,
        "SUMMARY:Location event",
        "DTSTART:20261021T100000Z",
        "DTEND:20261021T110000Z",
        ...(location ? [`LOCATION:${location}`] : []),
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n")
    )
  );
}

/**
 * Replaces the input's text by typing, as a user would.
 *
 * @param {string} text - The non-empty text to type.
 */
function typeLocation(text) {
  locationInput.focus();
  locationInput.select();
  EventUtils.sendString(text, browser.contentWindow);
}

add_task(async function test_createSavesThenEditShowsLocation() {
  await show();
  EventUtils.synthesizeMouseAtCenter(checkbox, {}, browser.contentWindow);
  typeLocation(`  ${savedLocation}  `);
  await save();

  const events = await calendar.getItemsAsArray(
    Ci.calICalendar.ITEM_FILTER_TYPE_EVENT,
    0,
    null,
    null
  );
  const saved = events.find(event => event.title == "Created with location");

  Assert.equal(
    saved.getProperty("LOCATION"),
    savedLocation,
    "Create Save should store the trimmed text."
  );

  await show(saved);

  Assert.ok(
    row.hasAttribute("checked"),
    "Editing an event with a location should show Location on."
  );
  Assert.equal(
    locationInput.value,
    savedLocation,
    "Editing should show the saved text."
  );

  dialog.close();
});

add_task(async function test_editChangesThenDisablesLocation() {
  const event = await addEvent(savedLocation);

  await show(event);
  await save();

  let saved = await calendar.getItem(event.id);

  Assert.equal(
    saved.getProperty("LOCATION"),
    savedLocation,
    "An unchanged Save should keep the location."
  );

  await show(saved);
  typeLocation(newLocation);

  const beforeSave = await calendar.getItem(event.id);

  Assert.equal(
    beforeSave.getProperty("LOCATION"),
    savedLocation,
    "Typing should not change the stored location before Save."
  );

  await save();
  saved = await calendar.getItem(event.id);

  Assert.equal(
    saved.getProperty("LOCATION"),
    newLocation,
    "Edit Save should store the new text."
  );

  await show(saved);
  EventUtils.synthesizeMouseAtCenter(checkbox, {}, browser.contentWindow);

  Assert.deepEqual(
    selectEventState(dialog, "selectDirtySections"),
    ["location"],
    "Turning Location off should change the location section."
  );
  Assert.equal(
    locationInput.value,
    newLocation,
    "Turning Location off should keep the text in the input."
  );

  await save();

  const removed = await calendar.getItem(event.id);

  Assert.ok(
    !removed.hasProperty("LOCATION"),
    "Saving with Location off should remove the saved location."
  );

  await show(removed);

  Assert.ok(
    !row.hasAttribute("checked"),
    "A reopened event without a location should show Location off."
  );
  Assert.equal(
    locationInput.value,
    "",
    "A reopened event without a location should show no text."
  );

  dialog.close();
});

add_task(async function test_existingLocationIsExpandedWhenDialogShows() {
  const event = await addEvent(savedLocation);

  await show(event);

  Assert.ok(
    row.hasAttribute("checked"),
    "Location should be on as soon as the dialog shows."
  );
  Assert.equal(
    locationInput.value,
    savedLocation,
    "The saved text should be in the input as soon as the dialog shows."
  );

  const heightBefore = dialog.getBoundingClientRect().height;
  const topBefore = dialog.getBoundingClientRect().top;

  await new Promise(resolve =>
    browser.contentWindow.requestAnimationFrame(() =>
      browser.contentWindow.requestAnimationFrame(resolve)
    )
  );

  Assert.equal(
    dialog.getBoundingClientRect().height,
    heightBefore,
    "The dialog should not resize after it shows."
  );
  Assert.equal(
    dialog.getBoundingClientRect().top,
    topBefore,
    "The dialog should not move after it shows."
  );

  dialog.close();
});

add_task(async function test_pendingSaveDisablesLocationControls() {
  const event = await addEvent(savedLocation);
  const realTransaction = transaction;
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();

  await show(event);
  typeLocation(newLocation);

  transaction = async () => {
    started.resolve();
    await finish.promise;
    throw new Error("Provider failed");
  };

  const pending = dialog.save();

  try {
    await started.promise;

    Assert.ok(
      checkbox.disabled,
      "Pending Save should disable the Location toggle."
    );
    Assert.ok(
      locationInput.disabled,
      "Pending Save should disable the Location input."
    );

    Assert.equal(
      locationInput.value,
      newLocation,
      "Pending Save should keep the text on screen."
    );
  } finally {
    finish.resolve();
    transaction = realTransaction;
  }

  const result = await pending;
  const draft = selectEventState(dialog, "selectCurrentDraft");

  Assert.equal(
    result.status,
    "error",
    "A provider failure should report an error."
  );
  Assert.ok(
    !checkbox.disabled,
    "A failed Save should enable the Location toggle again."
  );
  Assert.ok(
    !locationInput.disabled,
    "A failed Save should enable the Location input again."
  );
  Assert.equal(
    draft.location,
    newLocation,
    "A failed Save should retain the typed text in the draft."
  );
  Assert.ok(
    draft.enabledRows.location,
    "A failed Save should retain the Location toggle."
  );

  const unchanged = await calendar.getItem(event.id);

  Assert.equal(
    unchanged.getProperty("LOCATION"),
    savedLocation,
    "A failed Save should preserve the stored location."
  );

  await save();

  const retried = await calendar.getItem(event.id);

  Assert.equal(
    retried.getProperty("LOCATION"),
    newLocation,
    "Retry should save the retained text."
  );
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Tests saving the Location text without a dialog. The tests use the calendar
 * event draft store and the edit save function with an in-memory calendar.
 * Edit tests use loadCalendarEventSnapshot to load the saved event into the
 * draft.
 */

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);
const { CalEvent } = ChromeUtils.importESModule(
  "resource:///modules/CalEvent.sys.mjs"
);
const { updateAppInfo } = ChromeUtils.importESModule(
  "resource://testing-common/AppInfo.sys.mjs"
);
const { CalTransactionManager, CalModifyTransaction } =
  ChromeUtils.importESModule(
    "resource:///modules/CalTransactionManager.sys.mjs"
  );
const { store } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/base/content/state/store.mjs"
);
const { loadCalendarEventSnapshot, selectCalendarEventSourceSession } =
  ChromeUtils.importESModule(
    "moz-src:///comm/mail/components/calendar/content/state/calendar-event-source-state.mjs"
  );
const { resetFromSource, updateSection, selectCalendarEventDraftState } =
  ChromeUtils.importESModule(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs"
  );
const { startEditSession } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/state/calendarEventCreateEditSessionSlice.mjs"
);
const { calendarEventLocationSaveField } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/calendar-event-save-fields.mjs"
);
const { saveCalendarEventEdit } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/calendar-event-edit-save.mjs"
);

const sessionKey = "location-save-test";
const manager = CalTransactionManager.getInstance();
const fields = { location: calendarEventLocationSaveField };
const savedLocation = "Room 5, Main Building";
let calendar;

add_setup(function () {
  do_get_profile();
  updateAppInfo();
  calendar = cal.manager.createCalendar(
    "memory",
    Services.io.newURI("moz-memory-calendar://")
  );
  registerCleanupFunction(() => cal.manager.unregisterCalendar(calendar));
  cal.manager.registerCalendar(calendar);
});

/**
 * Stores an event in the test calendar.
 *
 * @param {string} [location=""] - The LOCATION text, or an empty string for an
 *   event without a location.
 * @returns {Promise<calIEvent>} Resolves to the stored event.
 */
function createEvent(location = "") {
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
 * Loads a saved event into a draft.
 * Reuses `sessionKey` so each test replaces the previous draft.
 *
 * @param {calIEvent} event - The saved event to edit.
 * @returns {Promise<void>} Resolves after the draft and mode are set in the store.
 */
async function start(event) {
  await store.dispatch(
    loadCalendarEventSnapshot({
      sessionKey,
      identity: {
        calendarId: calendar.id,
        eventId: event.id,
        recurrenceId: null,
      },
    })
  );
  const source = selectCalendarEventSourceSession(store.getState(), sessionKey);

  Assert.equal(
    source.status,
    "ready",
    "The edit source should finish loading."
  );

  store.dispatch(startEditSession({ sessionKey }));
  store.dispatch(resetFromSource({ sessionKey, snapshot: source.snapshot }));
}

/**
 * Sets the draft's location text and whether Save includes it.
 * A disabled row keeps its text in the draft.
 *
 * @param {boolean} isOn - Whether Save includes the text.
 * @param {string} text - The text as entered, including any surrounding space.
 */
function setLocation(isOn, text) {
  store.dispatch(
    updateSection({
      sessionKey,
      section: "location",
      patch: { enabledRows: { location: isOn }, location: text },
    })
  );
}

/**
 * Returns the draft state for this test's session.
 *
 * @returns {?CalendarEventDraftState} The draft state, or null before it exists.
 */
function draftState() {
  return selectCalendarEventDraftState(store.getState(), sessionKey);
}

/**
 * Saves the draft with a Calendar transaction, without sending invitations.
 * Tests can replace `transact` to fail the write.
 *
 * @param {object} [options={}] - Replacements for the default Save arguments.
 * @returns {Promise<{status: string}>} Resolves with the Save result.
 */
function save(options = {}) {
  return saveCalendarEventEdit({
    store,
    sessionKey,
    fields,
    chooseOccurrence: event => event,
    transact: (event, original) =>
      manager.commit(
        new CalModifyTransaction(event, event.calendar, original, {
          responseMode: Ci.calIItipItem.NONE,
        })
      ),
    ...options,
  });
}

add_task(function test_applyWritesTrimmedLocation() {
  const event = new CalEvent();

  calendarEventLocationSaveField.apply(event, {
    location: `  ${savedLocation}  `,
  });

  Assert.equal(
    event.getProperty("LOCATION"),
    savedLocation,
    "Apply should write the trimmed location."
  );
});

add_task(function test_applyWritesNothingForBlankLocation() {
  for (const location of ["", "   "]) {
    const event = new CalEvent();

    calendarEventLocationSaveField.apply(event, { location });

    Assert.ok(
      !event.hasProperty("LOCATION"),
      `Apply should write no location for "${location}".`
    );
  }
});

add_task(async function test_editHydratesLocation() {
  const withLocation = await createEvent(savedLocation);

  await start(withLocation);

  Assert.strictEqual(
    draftState().value.location,
    savedLocation,
    "The draft should hold the saved location."
  );
  Assert.strictEqual(
    draftState().value.enabledRows.location,
    true,
    "Location should be on for an event with a location."
  );
  Assert.deepEqual(
    draftState().dirtySections,
    [],
    "A loaded draft should have no changed sections."
  );

  const withoutLocation = await createEvent();

  await start(withoutLocation);

  Assert.strictEqual(
    draftState().value.location,
    "",
    "The draft should hold no location for an event without one."
  );
  Assert.strictEqual(
    draftState().value.enabledRows.location,
    false,
    "Location should be off for an event without a location."
  );
});

add_task(async function test_disablingOrClearingRemovesLocation() {
  const removalCases = [
    [false, savedLocation],
    [true, ""],
    [true, "   "],
  ];

  for (const [isOn, text] of removalCases) {
    const event = await createEvent(savedLocation);
    await start(event);
    setLocation(isOn, text);
    const draftBeforeSave = structuredClone(draftState().value);

    await save();

    const saved = await calendar.getItem(event.id);

    Assert.ok(
      !saved.hasProperty("LOCATION"),
      "Save should remove the saved location."
    );
    Assert.deepEqual(
      draftState().value,
      draftBeforeSave,
      "Save should retain the draft values and row state."
    );
  }
});

add_task(async function test_titleEditPreservesNewerLocation() {
  const newerLocation = "Room 9";
  const event = await createEvent(savedLocation);
  await start(event);

  // Simulate another editor changing the location while this draft is open.
  const updatedEvent = event.clone();
  updatedEvent.setProperty("LOCATION", newerLocation);
  await calendar.modifyItem(updatedEvent, event);

  const title = "Updated event title";

  store.dispatch(
    updateSection({ sessionKey, section: "title", patch: { title } })
  );

  const result = await save();
  const saved = await calendar.getItem(event.id);

  Assert.equal(result.status, "success", "The title edit should save.");
  Assert.equal(saved.title, title, "Save should update the event title.");
  Assert.equal(
    saved.getProperty("LOCATION"),
    newerLocation,
    "The title edit should preserve the location saved by the other editor."
  );
});

add_task(async function test_titleEditIgnoresLocationTypedWhileOff() {
  const newerLocation = "Room 9";
  const event = await createEvent();
  await start(event);

  setLocation(true, savedLocation);
  setLocation(false, savedLocation);

  // Simulate another editor adding a location while this draft is open.
  const updatedEvent = event.clone();
  updatedEvent.setProperty("LOCATION", newerLocation);
  await calendar.modifyItem(updatedEvent, event);

  const title = "Updated event title";

  store.dispatch(
    updateSection({ sessionKey, section: "title", patch: { title } })
  );

  const result = await save();
  const saved = await calendar.getItem(event.id);

  Assert.equal(result.status, "success", "The title edit should save.");
  Assert.equal(
    saved.getProperty("LOCATION"),
    newerLocation,
    "The title edit should preserve the location added by the other editor."
  );
});

add_task(async function test_failedSaveRetainsLocationDraft() {
  await start(await createEvent(savedLocation));
  setLocation(true, "  Room 6  ");
  const draftBeforeSave = structuredClone(draftState().value);

  const result = await save({
    transact: async () => {
      throw new Error("Provider failed");
    },
  });

  Assert.equal(
    result.status,
    "error",
    "A failed transaction should report an error."
  );
  Assert.deepEqual(
    draftState().value,
    draftBeforeSave,
    "Save should retain the draft values and row state."
  );

  const retryResult = await save();

  Assert.equal(
    retryResult.status,
    "success",
    "The retained draft should allow a retry."
  );
});

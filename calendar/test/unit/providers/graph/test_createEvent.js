/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/* import-globals-from ../head.js */

const { CalDateTime } = ChromeUtils.importESModule("resource:///modules/CalDateTime.sys.mjs");
const { CalTimezone } = ChromeUtils.importESModule("resource:///modules/CalTimezone.sys.mjs");
const { CalTimezoneService } = ChromeUtils.importESModule(
  "resource:///modules/CalTimezoneService.sys.mjs"
);

let graphServer;
let incomingServer;
let calendar;

add_setup(async function () {
  [graphServer, incomingServer] = setupBasicGraphTestServer();
  calendar = createGraphCalendar(incomingServer);
});

add_task(async function testCreateEventUTC() {
  const newEvent = new CalEvent();
  newEvent.title = "A new day";

  const startDate = new CalDateTime();
  startDate.resetTo(2026, 11, 9, 0, 0, 0, CalTimezoneService.UTC);
  newEvent.startDate = startDate;

  const endDate = new CalDateTime();
  endDate.resetTo(2026, 11, 9, 1, 0, 0, CalTimezoneService.UTC);
  newEvent.endDate = endDate;

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID by the server.");

  const newId = addedEvent.id;
  const retrievedEvent = await calendar.getItem(newId);
  Assert.ok(!!retrievedEvent, "Created event should be retrievable");
  Assert.deepEqual(
    retrievedEvent,
    addedEvent,
    "Retrieved and created events should have the same data."
  );
});

/**
 * Tests that the description of a locally-created event is correctly
 * communicated to the server.
 */
add_task(async function testCreateEventWithDescription() {
  const newEvent = new CalEvent();
  newEvent.title = "Test event with description";
  newEvent.startDate = new CalDateTime();
  newEvent.endDate = new CalDateTime();

  newEvent.descriptionHTML = "Test description";

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID by the server");
  const serverItem = graphServer.getCalendarEvent(addedEvent.id);

  Assert.equal(
    serverItem.body.content,
    newEvent.descriptionHTML,
    "Server-side copy of the event should have the right description"
  );
});

add_task(async function testCreateAllDayEvent() {
  const newEvent = new CalEvent();
  newEvent.title = "A new day";

  const startDate = new CalDateTime();
  startDate.resetTo(2026, 11, 9, 0, 0, 0, CalTimezoneService.UTC);
  startDate.isDate = true;
  newEvent.startDate = startDate;

  const endDate = new CalDateTime();
  endDate.resetTo(2026, 11, 9, 1, 0, 0, CalTimezoneService.UTC);
  newEvent.endDate = endDate;

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID by the server.");

  const newId = addedEvent.id;
  const retrievedEvent = await calendar.getItem(newId);
  Assert.ok(!!retrievedEvent, "Created event should be retrievable");
  Assert.ok(
    retrievedEvent.startDate.isDate,
    "Start date should refer to a full day (isDate should be true)."
  );
  const expectedEnd = new CalDateTime();
  expectedEnd.resetTo(2026, 11, 10, 0, 0, 0, CalTimezoneService.UTC);
  expectedEnd.isDate = true;
  Assert.equal(
    retrievedEvent.endDate.compare(expectedEnd),
    0,
    `End date ${retrievedEvent.endDate.toString()} should be 2026-11-10T00:00:00Z`
  );
  Assert.ok(retrievedEvent.endDate.isDate, "End date should refer to a full day.");
});

add_task(async function testCreateMultiDayEvent() {
  const newEvent = new CalEvent();
  newEvent.title = "Week of sadness";

  const startDate = new CalDateTime();
  startDate.resetTo(2026, 12, 13, 0, 0, 0, CalTimezoneService.UTC);
  startDate.isDate = true;
  newEvent.startDate = startDate;

  const endDate = new CalDateTime();
  endDate.resetTo(2026, 12, 20, 0, 0, 0, CalTimezoneService.UTC);
  newEvent.endDate = endDate;

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID by the server.");
  const retrievedEvent = await calendar.getItem(addedEvent.id);
  Assert.equal(
    retrievedEvent.endDate.subtractDate(retrievedEvent.startDate).weeks,
    1,
    "Should be a one week event."
  );
});

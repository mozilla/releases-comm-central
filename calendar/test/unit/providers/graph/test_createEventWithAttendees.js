/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* import-globals-from ../head.js */

const { CalDateTime } = ChromeUtils.importESModule("resource:///modules/CalDateTime.sys.mjs");
const { CalTimezone } = ChromeUtils.importESModule("resource:///modules/CalTimezone.sys.mjs");
const { CalTimezoneService } = ChromeUtils.importESModule(
  "resource:///modules/CalTimezoneService.sys.mjs"
);
const { CalAttendee } = ChromeUtils.importESModule("resource:///modules/CalAttendee.sys.mjs");

let graphServer;
let incomingServer;
let calendar;

add_setup(async function () {
  [graphServer, incomingServer] = setupBasicGraphTestServer();
  calendar = createGraphCalendar(incomingServer);
});

/**
 * Test creating an event with a single attendee.
 */
add_task(async function testCreateEventWithSingleAttendee() {
  const newEvent = new CalEvent();
  newEvent.title = "Meeting with one person";

  const startDate = new CalDateTime();
  startDate.resetTo(2026, 11, 9, 10, 0, 0, CalTimezoneService.UTC);
  newEvent.startDate = startDate;

  const endDate = new CalDateTime();
  endDate.resetTo(2026, 11, 9, 11, 0, 0, CalTimezoneService.UTC);
  newEvent.endDate = endDate;

  const attendee = new CalAttendee();
  attendee.id = "attendee@example.com";
  attendee.commonName = "Test Attendee";
  attendee.role = "REQ-PARTICIPANT";
  newEvent.addAttendee(attendee);

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID by the server");

  const serverItem = graphServer.getCalendarEvent(addedEvent.id);
  Assert.ok(!!serverItem, "Server should have the created event");
  Assert.ok(!!serverItem.attendees, "Server event should have attendees");
  Assert.equal(serverItem.attendees.length, 1, "Server event should have exactly one attendee");
  Assert.equal(
    serverItem.attendees[0].emailAddress.address,
    "attendee@example.com",
    "Server attendee should have the correct email address"
  );
  Assert.equal(
    serverItem.attendees[0].emailAddress.name,
    "Test Attendee",
    "Server attendee should have the correct common name"
  );
  Assert.equal(serverItem.attendees[0].type, "required", "Attendee type should be required");
});

/**
 * Test creating an event with multiple attendees.
 */
add_task(async function testCreateEventWithMultipleAttendees() {
  const newEvent = new CalEvent();
  newEvent.title = "Meeting with multiple attendees";

  const startDate = new CalDateTime();
  startDate.resetTo(2026, 11, 10, 14, 0, 0, CalTimezoneService.UTC);
  newEvent.startDate = startDate;

  const endDate = new CalDateTime();
  endDate.resetTo(2026, 11, 10, 15, 0, 0, CalTimezoneService.UTC);
  newEvent.endDate = endDate;

  // Add multiple attendees with different types
  const attendee1 = new CalAttendee();
  attendee1.id = "required@example.com";
  attendee1.commonName = "Required Attendee";
  attendee1.role = "REQ-PARTICIPANT";
  newEvent.addAttendee(attendee1);

  const attendee2 = new CalAttendee();
  attendee2.id = "optional@example.com";
  attendee2.commonName = "Optional Attendee";
  attendee2.role = "OPT-PARTICIPANT";
  newEvent.addAttendee(attendee2);

  const attendee3 = new CalAttendee();
  attendee3.id = "resource@example.com";
  attendee3.commonName = "Conference Room";
  attendee3.role = "NON-PARTICIPANT";
  newEvent.addAttendee(attendee3);

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID by the server");

  const serverItem = graphServer.getCalendarEvent(addedEvent.id);
  Assert.ok(!!serverItem, "Server should have the created event");
  Assert.ok(!!serverItem.attendees, "Server event should have attendees");
  Assert.equal(serverItem.attendees.length, 3, "Server event should have exactly three attendees");

  // Check required attendee
  Assert.equal(
    serverItem.attendees[0].emailAddress.address,
    "required@example.com",
    "First attendee should have the correct email address"
  );
  Assert.equal(serverItem.attendees[0].type, "required", "First attendee should be required");

  // Check optional attendee
  Assert.equal(
    serverItem.attendees[1].emailAddress.address,
    "optional@example.com",
    "Second attendee should have the correct email address"
  );
  Assert.equal(serverItem.attendees[1].type, "optional", "Second attendee should be optional");

  // Check resource attendee
  Assert.equal(
    serverItem.attendees[2].emailAddress.address,
    "resource@example.com",
    "Third attendee should have the correct email address"
  );
  Assert.equal(serverItem.attendees[2].type, "resource", "Third attendee should be a resource");
});

/**
 * Test creating an event with attendees but no description.
 */
add_task(async function testCreateEventWithAttendeesNoDescription() {
  const newEvent = new CalEvent();
  newEvent.title = "Meeting with attendees and no description";

  const startDate = new CalDateTime();
  startDate.resetTo(2026, 11, 11, 9, 0, 0, CalTimezoneService.UTC);
  newEvent.startDate = startDate;

  const endDate = new CalDateTime();
  endDate.resetTo(2026, 11, 11, 10, 0, 0, CalTimezoneService.UTC);
  newEvent.endDate = endDate;

  const attendee = new CalAttendee();
  attendee.id = "test@example.com";
  attendee.commonName = "Test User";
  newEvent.addAttendee(attendee);

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID by the server");

  const serverItem = graphServer.getCalendarEvent(addedEvent.id);
  Assert.ok(!!serverItem, "Server should have the created event");
  Assert.ok(!!serverItem.attendees, "Server event should have attendees");
  Assert.ok(!!serverItem.body, "Server event should have a body");
  Assert.equal(serverItem.body.content, "", "Server body content should be empty");
});

/**
 * Test that the attendee information is preserved when retrieving an event.
 */
add_task(async function testRetrievedEventHasAttendees() {
  // First create an event with attendees
  const newEvent = new CalEvent();
  newEvent.title = "Test event for retrieval";

  const startDate = new CalDateTime();
  startDate.resetTo(2026, 11, 12, 16, 0, 0, CalTimezoneService.UTC);
  newEvent.startDate = startDate;

  const endDate = new CalDateTime();
  endDate.resetTo(2026, 11, 12, 17, 0, 0, CalTimezoneService.UTC);
  newEvent.endDate = endDate;

  const attendee = new CalAttendee();
  attendee.id = "retrieval@example.com";
  attendee.commonName = "Retrieval Test User";
  attendee.role = "REQ-PARTICIPANT";
  newEvent.addAttendee(attendee);

  calendar.startBatch();
  const addedEvent = await calendar.addItem(newEvent);
  calendar.endBatch();

  Assert.ok(!!addedEvent.id, "Event should have been assigned an ID");

  // Retrieve the event
  const retrievedEvent = await calendar.getItem(addedEvent.id);
  Assert.ok(!!retrievedEvent, "Retrieved event should exist");
  Assert.ok(!!retrievedEvent.getAttendees({}), "Retrieved event should have attendees");

  const attendees = retrievedEvent.getAttendees({});
  Assert.equal(attendees.length, 1, "Retrieved event should have exactly one attendee");
  Assert.equal(
    attendees[0].id,
    "mailto:retrieval@example.com",
    "Retrieved attendee should have the correct email"
  );
  Assert.equal(
    attendees[0].commonName,
    "Retrieval Test User",
    "Retrieved attendee should have the correct common name"
  );
});

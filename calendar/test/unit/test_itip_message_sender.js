/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
const { CalAttendee } = ChromeUtils.importESModule("resource:///modules/CalAttendee.sys.mjs");
var { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");
var { CalItipMessageSender } = ChromeUtils.importESModule(
  "resource:///modules/CalItipMessageSender.sys.mjs"
);
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");

var { CalendarTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/calendar/CalendarTestUtils.sys.mjs"
);

const identityEmail = "user@example.com";
const eventOrganizerEmail = "eventorganizer@example.com";

/**
 * Creates a calendar event mimicking an event to which we have received an
 * invitation.
 *
 * @param {string} organizerEmail - The email address of the event organizer.
 * @param {string} attendeeEmail - The email address of an attendee who has
 *   accepted the invitation.
 * @returns {calIItemBase} - The new calendar event.
 */
function createIncomingEvent(organizerEmail, attendeeEmail) {
  const organizerId = cal.email.prependMailTo(organizerEmail);
  const attendeeId = cal.email.prependMailTo(attendeeEmail);

  const icalString = CalendarTestUtils.dedent`
      BEGIN:VEVENT
      CREATED:20210105T000000Z
      DTSTAMP:20210501T000000Z
      UID:c1a6cfe7-7fbb-4bfb-a00d-861e07c649a5
      SUMMARY:Test Invitation
      DTSTART:20210105T000000Z
      DTEND:20210105T100000Z
      STATUS:CONFIRMED
      SUMMARY:Test Event
      ORGANIZER;CN=${organizerEmail}:${organizerId}
      ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;
        RSVP=TRUE;CN=other@example.com;:mailto:other@example.com
      ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;
        RSVP=TRUE;CN=${attendeeEmail};:${attendeeId}
      X-MOZ-RECEIVED-SEQUENCE:0
      X-MOZ-RECEIVED-DTSTAMP:20210501T000000Z
      X-MOZ-GENERATION:0
      END:VEVENT
    `;

  return new CalEvent(icalString);
}

let calendar;

/**
 * Ensure the calendar manager is available, initialize the calendar and
 * identity we use for testing.
 */
add_setup(async function () {
  do_get_profile();

  calendar = CalendarTestUtils.createCalendar("Test", "memory");

  const identity = MailServices.accounts.createIdentity();
  identity.email = identityEmail;

  const account = MailServices.accounts.createAccount();
  account.incomingServer = MailServices.accounts.createIncomingServer(
    `${account.key}user`,
    "localhost",
    "none"
  );
  account.addIdentity(identity);

  registerCleanupFunction(() => {
    MailServices.accounts.removeIncomingServer(account.incomingServer, false);
    MailServices.accounts.removeAccount(account);
  });

  calendar.setProperty("imip.identity.key", identity.key);
  calendar.setProperty("organizerId", cal.email.prependMailTo(identityEmail));
});

add_task(async function testAddAttendeesToOwnEvent() {
  const icalString = CalendarTestUtils.dedent`
      BEGIN:VEVENT
      CREATED:20210105T000000Z
      DTSTAMP:20210501T000000Z
      UID:c1a6cfe7-7fbb-4bfb-a00d-861e07c649a5
      SUMMARY:Test Invitation
      DTSTART:20210105T000000Z
      DTEND:20210105T100000Z
      STATUS:CONFIRMED
      SUMMARY:Test Event
      X-MOZ-SEND-INVITATIONS:TRUE
      END:VEVENT
    `;

  const item = new CalEvent(icalString);
  const savedItem = await calendar.addItem(item);

  // Modify the event to include an attendee not in the original, as well as the
  // organizer. As of the writing of this test, this is the expected behavior
  // for adding an attendee to an event which previously had none.
  const newAttendeeEmail = "foo@example.com";
  const newAttendee = new CalAttendee();
  newAttendee.id = newAttendeeEmail;

  const organizer = new CalAttendee();
  organizer.isOrganizer = true;
  organizer.id = identityEmail;

  const organizerAsAttendee = new CalAttendee();
  organizerAsAttendee.id = identityEmail;

  const targetItem = savedItem.clone();
  targetItem.addAttendee(newAttendee);
  targetItem.addAttendee(organizer);
  targetItem.addAttendee(organizerAsAttendee);
  const modifiedItem = await calendar.modifyItem(targetItem, savedItem);

  // Test that a sender with an original item and for which the current user is
  // both an attendee and the organizer will generate a REQUEST, but not send a
  // message to the organizer.
  const sender = new CalItipMessageSender(savedItem, null);

  const result = sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, modifiedItem);
  Assert.equal(result, 1, "return value should indicate there are pending messages");
  Assert.equal(sender.pendingMessageCount, 1, "there should be one pending message");

  const [msg] = sender.pendingMessages;
  Assert.equal(msg.method, "REQUEST", "message method should be 'REQUEST'");
  Assert.equal(msg.recipients.length, 1, "message should have one recipient");

  const [recipient] = msg.recipients;
  Assert.equal(
    recipient.id,
    cal.email.prependMailTo(newAttendeeEmail),
    "recipient should be the non-organizer attendee"
  );

  await calendar.deleteItem(modifiedItem);

  // Now also cancel the event. No mail should be sent to self.
  const targetItem2 = modifiedItem.clone();

  targetItem2.setProperty("STATUS", "CANCELLED");
  targetItem2.setProperty("SEQUENCE", "2");
  const modifiedItem2 = await calendar.addItem(targetItem2);
  const sender2 = new CalItipMessageSender(modifiedItem2, null);

  const result2 = sender2.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, modifiedItem2);
  Assert.equal(result2, 1, "return value should indicate there are pending messages");
  Assert.equal(sender2.pendingMessageCount, 1, "there should be one pending message");

  const [msg2] = sender2.pendingMessages;
  Assert.equal(msg2.method, "CANCEL", "deletion message method should be 'CANCEL'");
  Assert.equal(msg2.recipients.length, 1, "deletion message should have one recipient");

  const [recipient2] = msg2.recipients;
  Assert.equal(
    recipient2.id,
    cal.email.prependMailTo(newAttendeeEmail),
    "for deletion message, recipient should be the non-organizer attendee"
  );
});

add_task(async function testAddAdditionalAttendee() {
  const icalString = CalendarTestUtils.dedent`
      BEGIN:VEVENT
      CREATED:20210105T000000Z
      DTSTAMP:20210501T000000Z
      UID:c1a6cfe7-7fbb-4bfb-a00d-861e07c649a5
      SUMMARY:Test Invitation
      DTSTART:20210105T000000Z
      DTEND:20210105T100000Z
      STATUS:CONFIRMED
      SUMMARY:Test Event
      ORGANIZER;CN=${identityEmail}:${cal.email.prependMailTo(identityEmail)}
      ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;
        RSVP=TRUE;CN=other@example.com;:mailto:other@example.com
      ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;
        RSVP=TRUE;CN=${identityEmail};:${cal.email.prependMailTo(identityEmail)}
      X-MOZ-SEND-INVITATIONS:TRUE
      END:VEVENT
    `;

  const item = new CalEvent(icalString);
  const savedItem = await calendar.addItem(item);

  // Modify the event to include an attendee not in the original.
  const newAttendeeEmail = "bar@example.com";
  const newAttendee = new CalAttendee();
  newAttendee.id = newAttendeeEmail;

  const organizer = new CalAttendee();
  organizer.isOrganizer = true;
  organizer.id = identityEmail;

  const organizerAsAttendee = new CalAttendee();
  organizerAsAttendee.id = identityEmail;

  const targetItem = savedItem.clone();
  targetItem.addAttendee(newAttendee);
  const modifiedItem = await calendar.modifyItem(targetItem, savedItem);

  // Test that adding an attendee won't cause messages to be sent to the
  // existing attendees.
  const sender = new CalItipMessageSender(savedItem, null);

  const result = sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, modifiedItem);
  Assert.equal(result, 1, "return value should indicate there are pending messages");
  Assert.equal(sender.pendingMessageCount, 1, "there should be one pending message");

  const [msg] = sender.pendingMessages;
  Assert.equal(msg.method, "REQUEST", "message method should be 'REQUEST'");
  Assert.equal(msg.recipients.length, 1, "message should have one recipient");

  const [recipient] = msg.recipients;
  Assert.equal(
    recipient.id,
    cal.email.prependMailTo(newAttendeeEmail),
    "recipient should be the new attendee"
  );

  await calendar.deleteItem(modifiedItem);
});

/**
 * Attendees whose ids match built-in object property names are invited when
 * added and cancelled when removed, like any other attendee. Relies on
 * calendar.itip.updateInvitationForNewAttendeesOnly, which xpcshell.toml sets.
 */
add_task(async function testPrototypeNamedAttendees() {
  for (const attendeeId of ["constructor", "__proto__"]) {
    const icalString = CalendarTestUtils.dedent`
      BEGIN:VEVENT
      CREATED:20210105T000000Z
      DTSTAMP:20210501T000000Z
      UID:prototype-named-attendees
      SUMMARY:Test Event
      DTSTART:20210105T000000Z
      DTEND:20210105T100000Z
      ORGANIZER;CN=${identityEmail}:${cal.email.prependMailTo(identityEmail)}
      ATTENDEE;PARTSTAT=ACCEPTED:mailto:other@example.com
      ATTENDEE;PARTSTAT=ACCEPTED:${cal.email.prependMailTo(identityEmail)}
      X-MOZ-SEND-INVITATIONS:TRUE
      END:VEVENT
    `;
    const savedItem = await calendar.addItem(new CalEvent(icalString));

    const attendee = new CalAttendee();
    attendee.id = attendeeId;
    const withAttendee = savedItem.clone();
    withAttendee.addAttendee(attendee);
    const addedItem = await calendar.modifyItem(withAttendee, savedItem);

    let sender = new CalItipMessageSender(savedItem, null);
    sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, addedItem);
    Assert.deepEqual(
      sender.pendingMessages.map(msg => [msg.method, msg.recipients.map(r => r.id)]),
      [["REQUEST", [attendeeId]]],
      `only the added attendee ${attendeeId} should be invited`
    );

    const withoutAttendee = addedItem.clone();
    withoutAttendee.removeAttendee(withoutAttendee.getAttendeeById(attendeeId));
    const removedItem = await calendar.modifyItem(withoutAttendee, addedItem);

    sender = new CalItipMessageSender(addedItem, null);
    sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, removedItem);
    const cancels = sender.pendingMessages.filter(msg => msg.method == "CANCEL");
    Assert.deepEqual(
      cancels.map(msg => msg.recipients.map(r => r.id)),
      [[attendeeId]],
      `only the removed attendee ${attendeeId} should be cancelled`
    );

    await calendar.deleteItem(removedItem);
  }
});

add_task(async function testOccurrenceDeletedFromOwnEvent() {
  const icalString = CalendarTestUtils.dedent`
      BEGIN:VEVENT
      CREATED:20210105T000000Z
      DTSTAMP:20210501T000000Z
      UID:2a3f5bd6-0d7e-4c1c-9a4b-3c1d4e8b8f21
      DTSTART:20210105T090000Z
      DTEND:20210105T100000Z
      RRULE:FREQ=DAILY;COUNT=10
      EXDATE:20210106T090000Z,20210107T090000Z
      EXDATE;VALUE=DATE:20210108
      STATUS:CONFIRMED
      SUMMARY:Test Event
      ORGANIZER;CN=${identityEmail}:${cal.email.prependMailTo(identityEmail)}
      ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;
        RSVP=TRUE;CN=other@example.com;:mailto:other@example.com
      X-MOZ-SEND-INVITATIONS:TRUE
      END:VEVENT
    `;

  const savedItem = await calendar.addItem(new CalEvent(icalString));

  const occurrenceDate = cal.createDateTime("20210110T090000Z");
  const targetItem = savedItem.clone();
  targetItem.recurrenceInfo.removeOccurrenceAt(occurrenceDate);
  const modifiedItem = await calendar.modifyItem(targetItem, savedItem);

  const sender = new CalItipMessageSender(savedItem, null);
  const result = sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, modifiedItem);
  Assert.equal(result, 1, "return value should indicate there are pending messages");

  const [msg] = sender.pendingMessages;
  Assert.equal(msg.method, "CANCEL", "message method should be 'CANCEL'");
  Assert.equal(
    msg.item.recurrenceId.compare(occurrenceDate),
    0,
    "message should cancel the removed occurrence"
  );

  const renamedItem = modifiedItem.clone();
  renamedItem.title = "Renamed Event";
  renamedItem.setProperty("SEQUENCE", "1");
  const savedRenamedItem = await calendar.modifyItem(renamedItem, modifiedItem);

  const sender2 = new CalItipMessageSender(modifiedItem, null);
  const result2 = sender2.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, savedRenamedItem);
  Assert.equal(result2, 1, "return value should indicate there are pending messages");
  Assert.equal(
    sender2.pendingMessages[0].method,
    "REQUEST",
    "message method should be 'REQUEST' when the existing EXDATEs are unchanged"
  );

  await calendar.deleteItem(savedRenamedItem);
});

add_task(async function testInvitationReceived() {
  const item = createIncomingEvent(eventOrganizerEmail, identityEmail);
  const savedItem = await calendar.addItem(item);

  const attendeeId = cal.email.prependMailTo(identityEmail);

  // Test that a sender with no original item and for which the current user is
  // an attendee but not the organizer (representing a new incoming invitation)
  // generates a single pending REPLY message on ADD.
  const currentUserAsAttendee = savedItem.getAttendeeById(attendeeId);
  const sender = new CalItipMessageSender(null, currentUserAsAttendee);

  const result = sender.buildOutgoingMessages(Ci.calIOperationListener.ADD, savedItem);
  Assert.equal(result, 1, "return value should indicate there are pending messages");
  Assert.equal(sender.pendingMessageCount, 1, "there should be one pending message");

  const [msg] = sender.pendingMessages;
  Assert.equal(msg.method, "REPLY", "message method should be 'REPLY'");
  Assert.equal(msg.recipients.length, 1, "message should have one recipient");

  const [recipient] = msg.recipients;
  Assert.equal(
    recipient.id,
    cal.email.prependMailTo(eventOrganizerEmail),
    "recipient should be the event organizer"
  );

  const attendeeList = msg.item.getAttendees();
  Assert.equal(attendeeList.length, 1, "there should be one attendee listed in the message");

  const [attendee] = attendeeList;
  Assert.equal(attendee.id, attendeeId, "listed attendee should be the current user");
  Assert.equal(
    attendee.participationStatus,
    "ACCEPTED",
    "current user's participation status should be 'ACCEPTED'"
  );

  await calendar.deleteItem(savedItem);
});

add_task(async function testParticipationStatusUpdated() {
  const item = createIncomingEvent(eventOrganizerEmail, identityEmail);
  const savedItem = await calendar.addItem(item);

  const attendeeId = cal.email.prependMailTo(identityEmail);

  // Modify the event to update the user's participation status.
  const targetItem = savedItem.clone();
  const currentUserAsAttendee = targetItem.getAttendeeById(attendeeId);
  currentUserAsAttendee.participationStatus = "TENTATIVE";
  const modifiedItem = await calendar.modifyItem(targetItem, savedItem);

  // Test that a sender for which the current user is an attendee but not the
  // organizer will generate a pending REPLY message on MODIFY.
  const sender = new CalItipMessageSender(savedItem, currentUserAsAttendee);
  const result = sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, modifiedItem);

  Assert.equal(result, 1, "return value should indicate there are pending messages");
  Assert.equal(sender.pendingMessageCount, 1, "there should be one pending message");

  const [msg] = sender.pendingMessages;
  Assert.equal(msg.method, "REPLY", "message method should be 'REPLY'");
  Assert.equal(msg.recipients.length, 1, "message should have one recipient");

  const [recipient] = msg.recipients;
  Assert.equal(
    recipient.id,
    cal.email.prependMailTo(eventOrganizerEmail),
    "recipient should be the event organizer"
  );

  const attendeeList = msg.item.getAttendees();
  Assert.equal(attendeeList.length, 1, "there should be one attendee listed in the message");

  const [attendee] = attendeeList;
  Assert.equal(attendee.id, attendeeId, "listed attendee should be the current user");
  Assert.equal(
    attendee.participationStatus,
    "TENTATIVE",
    "current user's participation status should be 'TENTATIVE'"
  );

  await calendar.deleteItem(modifiedItem);
});

add_task(async function testEventDeleted() {
  const item = createIncomingEvent(eventOrganizerEmail, identityEmail);
  const savedItem = await calendar.addItem(item);

  const attendeeId = cal.email.prependMailTo(identityEmail);

  await calendar.deleteItem(savedItem);
  const currentUserAsAttendee = savedItem.getAttendeeById(attendeeId);

  // Test that a sender with no original item and for which the current user is
  // an attendee but not the organizer (representing the user deleting an event
  // from their calendar) generates a single REPLY message to the organizer on
  // DELETE.
  const sender = new CalItipMessageSender(null, currentUserAsAttendee);
  const result = sender.buildOutgoingMessages(Ci.calIOperationListener.DELETE, savedItem);

  Assert.equal(result, 1, "return value should indicate there are pending messages");
  Assert.equal(sender.pendingMessageCount, 1, "there should be one pending message");

  const [msg] = sender.pendingMessages;
  Assert.equal(msg.method, "REPLY", "message method should be 'REPLY'");
  Assert.equal(msg.recipients.length, 1, "message should have one recipient");

  const [recipient] = msg.recipients;
  Assert.equal(
    recipient.id,
    cal.email.prependMailTo(eventOrganizerEmail),
    "recipient should be the event organizer"
  );

  const attendeeList = msg.item.getAttendees();
  Assert.equal(attendeeList.length, 1, "there should be one attendee listed in the message");

  const [attendee] = attendeeList;
  Assert.equal(attendee.id, attendeeId, "listed attendee should be the current user");
  Assert.equal(
    attendee.participationStatus,
    "DECLINED",
    "current user's participation status should be 'DECLINED'"
  );
});

add_task(async function testNoMessagesForEncryptedInvitation() {
  const item = createIncomingEvent(eventOrganizerEmail, identityEmail);
  item.setProperty("X-MOZ-RECEIVED-ENCRYPTED", "TRUE");
  const savedItem = await calendar.addItem(item);
  const attendeeId = cal.email.prependMailTo(identityEmail);
  const transport = {
    sentCount: 0,
    sendItems() {
      this.sentCount++;
      return true;
    },
  };

  const targetItem = savedItem.clone();
  const currentUserAsAttendee = targetItem.getAttendeeById(attendeeId);
  currentUserAsAttendee.participationStatus = "DECLINED";
  const modifiedItem = await calendar.modifyItem(targetItem, savedItem);

  const sender = new CalItipMessageSender(savedItem, currentUserAsAttendee);
  sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, modifiedItem);
  Assert.equal(sender.pendingMessageCount, 1, "there should be one pending REPLY");
  Assert.ok(!sender.send(transport), "sending should be refused");
  Assert.equal(transport.sentCount, 0, "nothing should be passed to the transport");

  const unmarkedItem = modifiedItem.clone();
  unmarkedItem.deleteProperty("X-MOZ-RECEIVED-ENCRYPTED");
  const unencryptedSender = new CalItipMessageSender(savedItem, currentUserAsAttendee);
  unencryptedSender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, unmarkedItem);
  Assert.ok(unencryptedSender.send(transport), "sending should succeed without the marker");
  Assert.equal(transport.sentCount, 1, "the REPLY should be passed to the transport");

  await calendar.deleteItem(modifiedItem);
});

add_task(async function testNoMessagesForEncryptedInvitationException() {
  const organizerId = cal.email.prependMailTo(eventOrganizerEmail);
  const attendeeId = cal.email.prependMailTo(identityEmail);
  const vevent = (extra, summary) => [
    "BEGIN:VEVENT",
    "UID:encrypted-series@example.com",
    "DTSTAMP:20261209T090000Z",
    ...extra,
    "SEQUENCE:0",
    `SUMMARY:${summary}`,
    `ORGANIZER:${organizerId}`,
    `ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:${attendeeId}`,
    "END:VEVENT",
  ];
  const itipItem = Cc["@mozilla.org/calendar/itip-item;1"].createInstance(Ci.calIItipItem);
  itipItem.init(
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//Test//EN",
      "METHOD:REQUEST",
      ...vevent(
        ["DTSTART:20261215T100000Z", "DTEND:20261215T110000Z", "RRULE:FREQ=WEEKLY;COUNT=3"],
        "Series"
      ),
      ...vevent(
        ["RECURRENCE-ID:20261222T100000Z", "DTSTART:20261222T130000Z", "DTEND:20261222T140000Z"],
        "Moved occurrence"
      ),
      "END:VCALENDAR",
      "",
    ].join("\r\n")
  );
  cal.itip.markReceivedEncrypted(itipItem);

  const [item] = itipItem.getItemList();
  const rid = cal.createDateTime("20261222T100000Z");
  Assert.equal(
    item.recurrenceInfo.getExceptionFor(rid).getProperty("X-MOZ-RECEIVED-ENCRYPTED"),
    "TRUE",
    "the overridden occurrence should be marked as received encrypted"
  );

  // Events stored before exceptions got the marker only have it on the master.
  const exception = item.recurrenceInfo.getExceptionFor(rid).clone();
  exception.deleteProperty("X-MOZ-RECEIVED-ENCRYPTED");
  item.recurrenceInfo.modifyException(exception, true);
  const savedItem = await calendar.addItem(item);

  const transport = {
    sentCount: 0,
    sendItems() {
      this.sentCount++;
      return true;
    },
  };
  const savedException = savedItem.recurrenceInfo.getExceptionFor(rid);
  Assert.equal(
    savedException.getProperty("X-MOZ-RECEIVED-ENCRYPTED"),
    null,
    "the stored overridden occurrence should not have the marker"
  );
  const changedException = savedException.clone();
  const currentUserAsAttendee = changedException.getAttendeeById(attendeeId);
  currentUserAsAttendee.participationStatus = "DECLINED";

  const sender = new CalItipMessageSender(savedException, currentUserAsAttendee);
  sender.buildOutgoingMessages(Ci.calIOperationListener.MODIFY, changedException);
  Assert.equal(sender.pendingMessageCount, 1, "there should be one pending REPLY");
  Assert.ok(!sender.send(transport), "sending should be refused");
  Assert.equal(transport.sentCount, 0, "nothing should be passed to the transport");

  await calendar.deleteItem(savedItem);
});

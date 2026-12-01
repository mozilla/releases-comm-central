/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { CalRecurrenceDate } = ChromeUtils.importESModule(
  "resource:///modules/CalRecurrenceDate.sys.mjs"
);
const { CalRecurrenceRule } = ChromeUtils.importESModule(
  "resource:///modules/CalRecurrenceRule.sys.mjs"
);

add_task(async () => {
  do_get_profile(true);

  const storage = getStorageCal();
  const str = [
    "BEGIN:VEVENT",
    "UID:attachItem",
    "DTSTART:20120101T010101Z",
    "ATTACH;FMTTYPE=text/calendar;ENCODING=BASE64;FILENAME=test.ics:http://example.com/test.ics",
    "ATTENDEE;RSVP=TRUE;CUTYPE=INDIVIDUAL;CN=Name;PARTSTAT=ACCEPTED;ROLE=REQ-PARTICIPANT;X-THING=BAR:mailto:test@example.com",
    "RELATED-TO;RELTYPE=SIBLING;FOO=BAR:VALUE",
    "RRULE:FREQ=MONTHLY;INTERVAL=2;COUNT=5;BYDAY=MO",
    "RDATE:20120201T010101Z",
    "EXDATE:20120301T010101Z",
    "END:VEVENT",
  ].join("\r\n");

  const storageItem = createEventFromIcalString(str);

  const addedItemId = (await storage.addItem(storageItem)).id;

  // Make sure the cache is cleared, otherwise we'll get the cached item.
  storage.wrappedJSObject.mItemModel.itemCache.delete(addedItemId);

  const item = await storage.getItem(addedItemId);

  // Check start date
  equal(item.startDate.compare(cal.createDateTime("20120101T010101Z")), 0);

  // Check attachment
  const attaches = item.getAttachments();
  const attach = attaches[0];
  equal(attaches.length, 1);
  equal(attach.uri.spec, "http://example.com/test.ics");
  equal(attach.formatType, "text/calendar");
  equal(attach.encoding, "BASE64");
  equal(attach.getParameter("FILENAME"), "test.ics");

  // Check attendee
  const attendees = item.getAttendees();
  const attendee = attendees[0];
  equal(attendees.length, 1);
  equal(attendee.id, "mailto:test@example.com");
  equal(attendee.commonName, "Name");
  equal(attendee.rsvp, "TRUE");
  equal(attendee.isOrganizer, false);
  equal(attendee.role, "REQ-PARTICIPANT");
  equal(attendee.participationStatus, "ACCEPTED");
  equal(attendee.userType, "INDIVIDUAL");
  equal(attendee.getProperty("X-THING"), "BAR");

  // Check relation
  const relations = item.getRelations();
  const rel = relations[0];
  equal(relations.length, 1);
  equal(rel.relType, "SIBLING");
  equal(rel.relId, "VALUE");
  equal(rel.getParameter("FOO"), "BAR");

  // Check recurrence item
  for (const ritem of item.recurrenceInfo.getRecurrenceItems()) {
    if (ritem instanceof CalRecurrenceRule || ritem instanceof Ci.calIRecurrenceRule) {
      equal(ritem.type, "MONTHLY");
      equal(ritem.interval, 2);
      equal(ritem.count, 5);
      equal(ritem.isByCount, true);
      equal(ritem.getComponent("BYDAY").toString(), [2].toString());
      equal(ritem.isNegative, false);
    } else if (ritem instanceof CalRecurrenceDate || ritem instanceof Ci.calIRecurrenceDate) {
      if (ritem.isNegative) {
        equal(ritem.date.compare(cal.createDateTime("20120301T010101Z")), 0);
      } else {
        equal(ritem.date.compare(cal.createDateTime("20120201T010101Z")), 0);
      }
    } else {
      do_throw("Found unknown recurrence item " + ritem);
    }
  }
});

/**
 * Tests that an EXRULE is still one after being stored, rather than turning
 * into an RRULE that adds occurrences.
 */
add_task(async function testExruleIsKept() {
  const storage = getStorageCal();
  const storageItem = createEventFromIcalString(
    [
      "BEGIN:VEVENT",
      "UID:exruleItem",
      "DTSTART:20120101T010101Z",
      "RRULE:FREQ=DAILY;COUNT=3",
      "EXRULE:FREQ=WEEKLY",
      "END:VEVENT",
    ].join("\r\n")
  );

  const addedItemId = (await storage.addItem(storageItem)).id;
  storage.wrappedJSObject.mItemModel.itemCache.delete(addedItemId);
  const item = await storage.getItem(addedItemId);

  deepEqual(
    item.recurrenceInfo.getRecurrenceItems().map(ritem => ritem.isNegative),
    [false, true],
    "the EXRULE should still be negative"
  );
  ok(item.icalString.includes("\r\nEXRULE:FREQ=WEEKLY\r\n"), "the EXRULE should be written");
});

/**
 * Tests that modifying an item does not leave its old property parameters
 * behind in the database. A stale DESCRIPTION;ALTREP would make the HTML
 * description disagree with the plaintext one.
 */
add_task(async function testModifyDropsOldPropertyParameters() {
  do_get_profile(true);

  const storage = getStorageCal();
  const itemModel = storage.wrappedJSObject.mItemModel;
  const makeTodo = description =>
    createTodoFromIcalString(
      ["BEGIN:VTODO", "UID:altrepItem", "DTSTAMP:20250101T010101Z", description, "END:VTODO"].join(
        "\r\n"
      )
    );

  const addedItemId = (
    await storage.addItem(makeTodo('DESCRIPTION;ALTREP="data:text/html,old%20html":old text'))
  ).id;
  itemModel.itemCache.delete(addedItemId);

  let item = await storage.getItem(addedItemId);
  equal(item.descriptionText, "old text", "plaintext description should round-trip");
  equal(item.descriptionHTML, "old html", "HTML description should round-trip");

  // Replace it with a revision that has no ALTREP, as another client would.
  await storage.modifyItem(makeTodo("DESCRIPTION:new text"), item);
  itemModel.itemCache.delete(addedItemId);

  item = await storage.getItem(addedItemId);
  equal(item.descriptionText, "new text", "plaintext description should be updated");
  equal(
    item.getPropertyParameter("DESCRIPTION", "ALTREP"),
    null,
    "the old ALTREP parameter should be gone"
  );
  equal(item.descriptionHTML, "new text", "HTML description should be updated");
});

/**
 * Tests that wiping the calendar empties the item caches along with the
 * database. Whatever they keep reappears as an item the server no longer has.
 */
add_task(async function testDeleteCalendarEmptiesTheCaches() {
  do_get_profile(true);

  const storage = getStorageCal();
  const ids = ["plainEvent", "plainTodo", "repeatingEvent", "repeatingTodo"];
  const items = [
    createEventFromIcalString(
      ["BEGIN:VEVENT", "UID:plainEvent", "DTSTART:20250101T010101Z", "END:VEVENT"].join("\r\n")
    ),
    createEventFromIcalString(
      [
        "BEGIN:VEVENT",
        "UID:repeatingEvent",
        "DTSTART:20250101T010101Z",
        "RRULE:FREQ=DAILY;COUNT=3",
        "END:VEVENT",
      ].join("\r\n")
    ),
    createTodoFromIcalString(
      ["BEGIN:VTODO", "UID:plainTodo", "DTSTAMP:20250101T010101Z", "END:VTODO"].join("\r\n")
    ),
    createTodoFromIcalString(
      [
        "BEGIN:VTODO",
        "UID:repeatingTodo",
        "DTSTAMP:20250101T010101Z",
        "DTSTART:20250101T010101Z",
        "RRULE:FREQ=DAILY;COUNT=3",
        "END:VTODO",
      ].join("\r\n")
    ),
  ];
  for (const item of items) {
    await storage.addItem(item);
  }

  // Build the caches from the rows that are about to go.
  const filter = Ci.calICalendar.ITEM_FILTER_ALL_ITEMS;
  const storedIds = (await storage.getItemsAsArray(filter, 0, null, null)).map(item => item.id);
  Assert.deepEqual(storedIds.sort(), [...ids].sort(), "all four items should be stored");

  await storage.QueryInterface(Ci.calICalendarProvider).deleteCalendar(storage);

  for (const id of ids) {
    Assert.equal(await storage.getItem(id), null, `${id} should be gone after the wipe`);
  }
  Assert.deepEqual(
    (await storage.getItemsAsArray(filter, 0, null, null)).map(item => item.id),
    [],
    "no item should be left after the wipe"
  );
});

/**
 * Tests that wiping the calendar keeps the offline flags of recurring items
 * readable. Nothing rebuilds those caches, and the playback of offline changes
 * looks a recurring item's flag up there.
 */
add_task(async function testDeleteCalendarKeepsOfflineFlagsReadable() {
  do_get_profile(true);

  const series = createEventFromIcalString(
    [
      "BEGIN:VEVENT",
      "UID:offlineSeries",
      "DTSTART:20250101T010101Z",
      "RRULE:FREQ=DAILY;COUNT=3",
      "END:VEVENT",
    ].join("\r\n")
  );

  const first = getStorageCal();
  await first.addItem(series);
  await first.QueryInterface(Ci.calIOfflineStorage).addOfflineItem(series);

  // Reopen the same calendar, the way a restart does. Only a model built from
  // rows that already carry a flag ever holds one.
  const storage = Cc["@mozilla.org/calendar/calendar;1?type=storage"].createInstance(
    Ci.calISyncWriteCalendar
  );
  storage.uri = first.uri;
  storage.id = first.id;
  const offlineStorage = storage.QueryInterface(Ci.calIOfflineStorage);

  const filter =
    Ci.calICalendar.ITEM_FILTER_ALL_ITEMS | Ci.calICalendar.ITEM_FILTER_OFFLINE_CREATED;
  const offlineIds = async () =>
    (await storage.getItemsAsArray(filter, 0, null, null)).map(item => item.id);

  Assert.deepEqual(
    await offlineIds(),
    ["offlineSeries"],
    "the offline flag of a series should be readable before the wipe"
  );

  // What a synchronization does: wipe, then put the offline change back.
  await storage.QueryInterface(Ci.calICalendarProvider).deleteCalendar(storage);
  await storage.addItem(series);
  await offlineStorage.addOfflineItem(series);

  Assert.deepEqual(
    await offlineIds(),
    ["offlineSeries"],
    "the offline flag of a series should still be readable after the wipe"
  );
});

add_task(async function testConferenceRoundTrip() {
  const storage = getStorageCal();
  const getConferences = item => item.getIcalProperties("CONFERENCE");
  const expectedUris = ["https://example.test/room", "tel:+15550100;ext=42"];
  const createItems = [
    ["VEVENT", createEventFromIcalString],
    ["VTODO", createTodoFromIcalString],
  ];

  for (const [component, createItem] of createItems) {
    const item = createItem(
      [
        `BEGIN:${component}`,
        `UID:conference-${component}`,
        "DTSTART:20250101T010101Z",
        "CONFERENCE;VALUE=URI;FEATURE=AUDIO,VIDEO;LABEL=Web:https://example.test/room",
        "CONFERENCE;VALUE=URI;FEATURE=PHONE:tel:+15550100;ext=42",
        `END:${component}`,
      ].join("\r\n")
    );

    const clonedProperties = getConferences(item.clone());
    deepEqual(
      clonedProperties.map(property => property.value),
      expectedUris,
      "Both conference URIs should survive import and clone"
    );

    const properties = getConferences(item);
    properties[0].setParameter("LABEL", "Meeting");
    equal(
      getConferences(item)[0].getParameter("LABEL"),
      "Web",
      "Editing a returned property should leave the item unchanged"
    );

    item.setIcalProperties("CONFERENCE", properties);

    const saved = await storage.addItem(item);
    storage.wrappedJSObject.mItemModel.itemCache.delete(saved.id);
    const reloaded = await storage.getItem(saved.id);

    const conferences = getConferences(reloaded);
    deepEqual(
      conferences.map(property => property.value),
      expectedUris,
      "Both conference URIs should survive storage in order"
    );
    deepEqual(
      conferences.map(property => property.getParameter("LABEL") || null),
      ["Meeting", null],
      "Each conference should retain only its own label"
    );
    ok(
      conferences[0].icalString.includes("FEATURE=AUDIO,VIDEO"),
      "Export should write FEATURE as separate tokens"
    );
    ok(
      conferences.every(property => property.getParameter("VALUE") == "URI"),
      "Export should include VALUE=URI on each conference"
    );
    deepEqual(
      [...cal.iterate.icalProperty(reloaded.icalComponent, "CONFERENCE")].map(
        property => property.value
      ),
      expectedUris,
      "The exported item should include both conference URIs"
    );
  }
});

add_task(async function testConferenceOnRecurringException() {
  const storage = getStorageCal();
  const getConferences = item => item.getIcalProperties("CONFERENCE");
  const setConferences = (item, properties) => item.setIcalProperties("CONFERENCE", properties);
  const item = createEventFromIcalString(
    [
      "BEGIN:VEVENT",
      "UID:recurring-conference",
      "DTSTART:20250101T010101Z",
      "RRULE:FREQ=DAILY;COUNT=3",
      "CONFERENCE;VALUE=URI:https://example.test/series",
      "END:VEVENT",
    ].join("\r\n")
  );
  const changedDate = cal.createDateTime("20250102T010101Z");
  const clearedDate = cal.createDateTime("20250103T010101Z");
  const changed = item.recurrenceInfo.getOccurrenceFor(changedDate).clone();
  const cleared = item.recurrenceInfo.getOccurrenceFor(clearedDate).clone();

  equal(
    getConferences(changed)[0].value,
    "https://example.test/series",
    "An occurrence should inherit the series conference"
  );

  const conference = cal.icsService.createIcalProperty("CONFERENCE");
  conference.value = "https://example.test/exception";
  setConferences(changed, [conference]);
  setConferences(cleared, []);
  item.recurrenceInfo.modifyException(changed, true);
  item.recurrenceInfo.modifyException(cleared, true);

  const saved = await storage.addItem(item);
  storage.wrappedJSObject.mItemModel.itemCache.delete(saved.id);
  const reloaded = await storage.getItem(saved.id);

  equal(
    getConferences(reloaded)[0].value,
    "https://example.test/series",
    "The series should keep its conference after storage reload"
  );
  equal(
    getConferences(reloaded.recurrenceInfo.getExceptionFor(changedDate))[0].value,
    "https://example.test/exception",
    "The modified occurrence should keep its own conference after storage reload"
  );
  equal(
    getConferences(reloaded.recurrenceInfo.getExceptionFor(clearedDate)).length,
    0,
    "The cleared occurrence should have no conference after storage reload"
  );
});

add_task(function testPrivateModeratorConference() {
  const { CalItipOutgoingMessage } = ChromeUtils.importESModule(
    "resource:///modules/CalItipOutgoingMessage.sys.mjs"
  );
  const item = createEventFromIcalString(
    [
      "BEGIN:VEVENT",
      "UID:private-conference",
      "DTSTART:20250101T010101Z",
      "DTSTAMP:20250101T010101Z",
      "LAST-MODIFIED:20250101T010101Z",
      "ATTENDEE:mailto:attendee@example.test",
      "CONFERENCE;VALUE=URI;FEATURE=PHONE,MODERATOR:tel:+15550101",
      "CONFERENCE;VALUE=URI;FEATURE=PHONE:tel:+15550100",
      "END:VEVENT",
    ].join("\r\n")
  );
  const message = new CalItipOutgoingMessage("REQUEST", item.getAttendees(), item, null, {
    mode: Ci.calIItipItem.AUTO,
  });

  const transport = {
    sendItems(recipients, invitation) {
      const [sentItem] = invitation.getItemList();
      const conferences = [...cal.iterate.icalProperty(sentItem.icalComponent, "CONFERENCE")];
      deepEqual(
        conferences.map(property => property.value),
        ["tel:+15550100"],
        "The invitation should contain only the public conference"
      );
      equal(
        sentItem.stampTime.icalString,
        item.stampTime.icalString,
        "Removing private data should preserve the scheduling timestamp"
      );
      return true;
    },
  };

  ok(message.send(transport), "The invitation should be passed to the transport");
  equal(
    item.getIcalProperties("CONFERENCE").length,
    2,
    "Both entries should stay on the organizer's item"
  );
});

add_task(async function testRepeatableExtensionProperty() {
  const storage = getStorageCal();
  const item = createEventFromIcalString(
    [
      "BEGIN:VEVENT",
      "UID:repeatable-extension-property",
      "DTSTART:20250101T010101Z",
      "X-DETAIL;LABEL=First:one",
      "X-DETAIL;VALUE=TEXT:two  ",
      "END:VEVENT",
    ].join("\r\n")
  );

  equal(item.getProperty("X-DETAIL"), "two  ", "The scalar getter should read the last entry");
  equal(
    item.getPropertyParameter("X-DETAIL", "LABEL"),
    null,
    "The scalar getter should read parameters from the same entry"
  );

  item.setPropertyParameter("X-DETAIL", "LABEL", "Second");
  const properties = item.getIcalProperties("x-detail");
  properties[0].value = "updated";
  item.setIcalProperties("x-detail", properties);

  const saved = await storage.addItem(item);
  storage.wrappedJSObject.mItemModel.itemCache.delete(saved.id);
  const reloaded = await storage.getItem(saved.id);

  deepEqual(
    reloaded
      .getIcalProperties("X-DETAIL")
      .map(property => [property.value, property.getParameter("LABEL")]),
    [
      ["updated", "First"],
      ["two  ", "Second"],
    ],
    "Both extension entries should retain their own values and labels after storage reload"
  );

  const clone = reloaded.clone();
  clone.setProperty("X-DETAIL", "replacement");
  deepEqual(
    clone.getIcalProperties("X-DETAIL").map(property => property.value),
    ["replacement"],
    "A scalar setter should replace the property list"
  );
  clone.deleteProperty("X-DETAIL");
  equal(clone.getIcalProperties("X-DETAIL").length, 0, "Deletion should remove the property");
});

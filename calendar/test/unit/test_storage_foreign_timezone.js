/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that events carrying an embedded VTIMEZONE whose rules differ from
 * our own definition for the same TZID keep their wall-clock time after being
 * stored in and reloaded from the storage calendar (bug 2031313).
 */

const BOGUS_BERLIN_VTIMEZONE = dedent`
  BEGIN:VTIMEZONE
  TZID:Europe/Berlin
  BEGIN:STANDARD
  DTSTART:19700101T000000
  TZOFFSETFROM:+0000
  TZOFFSETTO:+0000
  END:STANDARD
  END:VTIMEZONE
`;

const OUTLOOK_VTIMEZONE = dedent`
  BEGIN:VTIMEZONE
  TZID:W. Europe Standard Time
  BEGIN:STANDARD
  DTSTART:16010101T030000
  TZOFFSETFROM:+0200
  TZOFFSETTO:+0100
  RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10
  END:STANDARD
  BEGIN:DAYLIGHT
  DTSTART:16010101T020000
  TZOFFSETFROM:+0100
  TZOFFSETTO:+0200
  RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3
  END:DAYLIGHT
  END:VTIMEZONE
`;

const CUSTOM_VTIMEZONE = dedent`
  BEGIN:VTIMEZONE
  TZID:Custom/Zone
  BEGIN:STANDARD
  DTSTART:19700101T000000
  TZOFFSETFROM:+0300
  TZOFFSETTO:+0300
  END:STANDARD
  END:VTIMEZONE
`;

function makeCalendar(vtimezone, uid, tzid, start, end) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Test//Test//EN",
    vtimezone,
    "BEGIN:VEVENT",
    `UID:${uid}`,
    "DTSTAMP:20260320T211948Z",
    "SUMMARY:Test",
    `DTSTART;TZID="${tzid}":${start}`,
    `DTEND;TZID="${tzid}":${end}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

async function storeAndReload(icalString) {
  const storage = getStorageCal();
  const event = createEventFromIcalString(icalString);
  const id = (await storage.addItem(event)).id;
  storage.wrappedJSObject.mItemModel.itemCache.delete(id);
  return storage.getItem(id);
}

function checkDates(item, hour, utcStart, utcEnd, description) {
  const berlin = cal.timezoneService.getTimezone("Europe/Berlin");
  equal(item.startDate.hour, hour, `${description}: start hour should be ${hour}`);
  equal(
    item.startDate.getInTimezone(berlin).hour,
    hour,
    `${description}: start hour in Europe/Berlin should be ${hour}`
  );
  equal(
    item.startDate.nativeTime,
    cal.createDateTime(utcStart).nativeTime,
    `${description}: start should be ${utcStart}`
  );
  equal(
    item.endDate.nativeTime,
    cal.createDateTime(utcEnd).nativeTime,
    `${description}: end should be ${utcEnd}`
  );
}

add_task(async function test_bogusEmbeddedBerlinDefinition() {
  for (const [uid, start, end, utcStart, utcEnd] of [
    ["summer", "20261016T190000", "20261016T210000", "20261016T170000Z", "20261016T190000Z"],
    ["winter", "20261218T190000", "20261218T210000", "20261218T180000Z", "20261218T200000Z"],
  ]) {
    const ics = makeCalendar(BOGUS_BERLIN_VTIMEZONE, uid, "Europe/Berlin", start, end);
    checkDates(createEventFromIcalString(ics), 19, utcStart, utcEnd, `${uid} as parsed`);
    checkDates(await storeAndReload(ics), 19, utcStart, utcEnd, `${uid} after reload`);
  }
});

add_task(async function test_outlookEmbeddedDefinition() {
  for (const [uid, start, end, utcStart, utcEnd] of [
    [
      "outlook-summer",
      "20261016T090000",
      "20261016T100000",
      "20261016T070000Z",
      "20261016T080000Z",
    ],
    [
      "outlook-winter",
      "20261201T090000",
      "20261201T100000",
      "20261201T080000Z",
      "20261201T090000Z",
    ],
  ]) {
    const ics = makeCalendar(OUTLOOK_VTIMEZONE, uid, "W. Europe Standard Time", start, end);
    checkDates(createEventFromIcalString(ics), 9, utcStart, utcEnd, `${uid} as parsed`);
    checkDates(await storeAndReload(ics), 9, utcStart, utcEnd, `${uid} after reload`);
  }
});

add_task(async function test_unknownEmbeddedDefinition() {
  const ics = makeCalendar(
    CUSTOM_VTIMEZONE,
    "custom",
    "Custom/Zone",
    "20261016T120000",
    "20261016T130000"
  );
  for (const [item, description] of [
    [createEventFromIcalString(ics), "as parsed"],
    [await storeAndReload(ics), "after reload"],
  ]) {
    equal(
      item.startDate.timezone.tzid,
      "Custom/Zone",
      `${description}: start timezone should be Custom/Zone`
    );
    equal(item.startDate.hour, 12, `${description}: start hour should be 12`);
    equal(
      item.startDate.nativeTime,
      cal.createDateTime("20261016T090000Z").nativeTime,
      `${description}: start should use the embedded +0300 offset`
    );
    equal(
      item.endDate.nativeTime,
      cal.createDateTime("20261016T100000Z").nativeTime,
      `${description}: end should use the embedded +0300 offset`
    );
  }
});

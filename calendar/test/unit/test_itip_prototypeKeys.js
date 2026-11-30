/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that iTIP messages for events whose UIDs match built-in object property
 * names are processed like any other.
 */

var { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
var { calendarDeactivator } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calCalendarDeactivator.sys.mjs"
);
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
var { CalendarTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/calendar/CalendarTestUtils.sys.mjs"
);
var { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");

const UIDS = ["__proto__", "constructor", "toString"];
const USER = "attendee@example.com";
const ORGANIZER = "organizer@example.com";

let calendar;

function buildIcs({ uid, method, extra = [] }) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//Test//EN"];
  if (method) {
    lines.push("METHOD:" + method);
  }
  lines.push(
    "BEGIN:VEVENT",
    "UID:" + uid,
    "SUMMARY:Meeting",
    "DTSTART:20260317T120000Z",
    "DTEND:20260317T130000Z",
    "DTSTAMP:20260301T120000Z",
    "SEQUENCE:0",
    "ORGANIZER:mailto:" + ORGANIZER,
    "ATTENDEE;PARTSTAT=ACCEPTED:mailto:" + USER,
    ...extra,
    "END:VEVENT",
    "END:VCALENDAR"
  );
  return lines.join("\r\n") + "\r\n";
}

/**
 * Process an incoming iTIP message.
 *
 * @param {string} method - The iTIP method.
 * @param {string} ics - The serialized VCALENDAR.
 * @returns {Promise<?object>} The result code and action function passed to the
 *   options function, or null if it was not called.
 */
async function processItip(method, ics) {
  const itipItem = Cc["@mozilla.org/calendar/itip-item;1"].createInstance(Ci.calIItipItem);
  itipItem.init(ics);
  itipItem.receivedMethod = method;
  itipItem.autoResponse = Ci.calIItipItem.USER;
  itipItem.sender = ORGANIZER;
  itipItem.targetCalendar = calendar;

  const result = await Promise.race([
    new Promise(resolve => {
      cal.itip.processItipItem(itipItem, (item, rc, actionFunc) => resolve({ rc, actionFunc }));
    }),
    new Promise(resolve => do_timeout(5000, () => resolve(null))),
  ]);
  cal.itip.cleanupItipItem(itipItem);
  return result;
}

function runAction(actionFunc) {
  return new Promise(resolve => {
    actionFunc({
      QueryInterface: ChromeUtils.generateQI(["calIOperationListener"]),
      onOperationComplete(_calendar, status) {
        resolve(status);
      },
      onGetResult() {},
    });
  });
}

add_setup(async function () {
  do_get_profile();

  const identity = MailServices.accounts.createIdentity();
  identity.email = USER;
  const account = MailServices.accounts.createAccount();
  account.incomingServer = MailServices.accounts.createIncomingServer(
    `${account.key}user`,
    "localhost",
    "none"
  );
  account.addIdentity(identity);

  const originalTransport = cal.itip.getImipTransport;
  cal.itip.getImipTransport = () => ({
    scheme: "mailto",
    type: "email",
    senderAddress: "mailto:" + USER,
    sendItems() {
      return true;
    },
  });

  calendar = CalendarTestUtils.createCalendar("Attendee", "memory");
  calendar.setProperty("imip.identity.key", identity.key);

  const wasActivated = calendarDeactivator.isCalendarActivated;
  calendarDeactivator.isCalendarActivated = true;

  registerCleanupFunction(() => {
    calendarDeactivator.isCalendarActivated = wasActivated;
    cal.itip.getImipTransport = originalTransport;
    cal.manager.unregisterCalendar(calendar);
    MailServices.accounts.removeIncomingServer(account.incomingServer, false);
    MailServices.accounts.removeAccount(account);
  });
});

add_task(async function testRequest() {
  for (const uid of UIDS) {
    const result = await processItip("REQUEST", buildIcs({ uid, method: "REQUEST" }));
    Assert.ok(result, `the invitation ${uid} should be processed`);
    Assert.ok(Components.isSuccessCode(result?.rc), `processing ${uid} should succeed`);
    Assert.equal(result?.actionFunc?.method, "REQUEST", `${uid} should be offered as invitation`);
  }
});

add_task(async function testCancelOccurrence() {
  for (const uid of UIDS) {
    await calendar.addItem(new CalEvent(buildIcs({ uid, extra: ["RRULE:FREQ=DAILY;COUNT=3"] })));

    const result = await processItip(
      "CANCEL",
      buildIcs({ uid, method: "CANCEL", extra: ["RECURRENCE-ID:20260318T120000Z"] })
    );
    Assert.ok(result?.actionFunc, `the cancellation for ${uid} should be offered`);
    Assert.ok(
      Components.isSuccessCode(await runAction(result.actionFunc)),
      `cancelling the occurrence of ${uid} should succeed`
    );

    const occurrences = (await calendar.getItem(uid)).recurrenceInfo.getOccurrences(
      cal.createDateTime("20260301T000000Z"),
      cal.createDateTime("20260401T000000Z"),
      0
    );
    Assert.deepEqual(
      occurrences.map(occurrence => occurrence.startDate.icalString),
      ["20260317T120000Z", "20260319T120000Z"],
      `only the cancelled occurrence of ${uid} should be removed`
    );
    await calendar.deleteItem(await calendar.getItem(uid));
  }
});

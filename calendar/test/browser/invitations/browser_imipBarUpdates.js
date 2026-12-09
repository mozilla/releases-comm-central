/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests for receiving minor and major updates to invitations via the imip-bar.
 */

"use strict";

var { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");

var { CalendarTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/calendar/CalendarTestUtils.sys.mjs"
);

let identity;
let calendar;
let transport;

/**
 * Initialize account, identity and calendar.
 */
add_setup(async function () {
  requestLongerTimeout(5);
  const account = MailServices.accounts.createAccount();
  account.incomingServer = MailServices.accounts.createIncomingServer(
    "receiver",
    "example.com",
    "imap"
  );
  identity = MailServices.accounts.createIdentity();
  identity.email = "receiver@example.com";
  account.addIdentity(identity);

  await CalendarTestUtils.setCalendarView(window, "month");
  window.goToDate(cal.createDateTime("20220316T191602Z"));

  calendar = CalendarTestUtils.createCalendar("Test");
  transport = new EmailTransport(account, identity);

  const getImipTransport = cal.itip.getImipTransport;
  cal.itip.getImipTransport = () => transport;

  const deleteMgr = Cc["@mozilla.org/calendar/deleted-items-manager;1"].getService(
    Ci.calIDeletedItems
  ).wrappedJSObject;
  const markDeleted = deleteMgr.markDeleted;
  deleteMgr.markDeleted = () => {};

  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(account, true);
    cal.itip.getImipTransport = getImipTransport;
    deleteMgr.markDeleted = markDeleted;
    CalendarTestUtils.removeCalendar(calendar);
  });
});

/**
 * Tests a minor update to an already accepted event.
 */
add_task(async function testMinorUpdateToAccepted() {
  transport.reset();
  const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
  const win = await openImipMessage(invite);
  await clickAction(win, "imipAcceptButton");

  await BrowserTestUtils.closeWindow(win);
  await doMinorUpdateTest({
    transport,
    calendar,
    partStat: "ACCEPTED",
  });
});

/**
 * Tests a minor update to an already tentatively accepted event.
 */
add_task(async function testMinorUpdateToTentative() {
  transport.reset();
  const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
  const win = await openImipMessage(invite);
  await clickAction(win, "imipTentativeButton");

  await BrowserTestUtils.closeWindow(win);
  await doMinorUpdateTest({ transport, calendar, invite, partStat: "TENTATIVE" });
});

/**
 * Tests a minor update to an already declined event.
 */
add_task(async function testMinorUpdateToDeclined() {
  transport.reset();
  const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
  const win = await openImipMessage(invite);
  await clickAction(win, "imipDeclineButton");

  await BrowserTestUtils.closeWindow(win);
  await doMinorUpdateTest({ transport, calendar, invite, partStat: "DECLINED" });
});

/**
 * Tests a major update to an already accepted event.
 */
add_task(async function testMajorUpdateToAcceptedWithResponse() {
  for (const partStat of ["ACCEPTED", "TENTATIVE", "DECLINED"]) {
    transport.reset();
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipAcceptButton");

    await BrowserTestUtils.closeWindow(win);
    await doMajorUpdateTest({
      transport,
      identity,
      calendar,
      partStat,
    });
  }
});

/**
 * Tests a major update to an already tentatively accepted event.
 */
add_task(async function testMajorUpdateToTentativeWithResponse() {
  for (const partStat of ["ACCEPTED", "TENTATIVE", "DECLINED"]) {
    transport.reset();
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipTentativeButton");

    await BrowserTestUtils.closeWindow(win);
    await doMajorUpdateTest({
      transport,
      identity,
      calendar,
      partStat,
    });
  }
});

/**
 * Tests a major update to an already declined event.
 */
add_task(async function testMajorUpdateToDeclinedWithResponse() {
  for (const partStat of ["ACCEPTED", "TENTATIVE", "DECLINED"]) {
    transport.reset();
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipDeclineButton");

    await BrowserTestUtils.closeWindow(win);
    await doMajorUpdateTest({
      transport,
      identity,
      calendar,
      partStat,
    });
  }
});

/**
 * Tests a major update to an already accepted event without replying to the
 * update.
 */
add_task(async function testMajorUpdateToAcceptedWithoutResponse() {
  for (const partStat of ["ACCEPTED", "TENTATIVE", "DECLINED"]) {
    transport.reset();
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipAcceptButton");

    await BrowserTestUtils.closeWindow(win);
    await doMajorUpdateTest({
      transport,
      calendar,
      partStat,
      noReply: true,
    });
  }
});

/**
 * Tests a major update to an already tentatively accepted event without replying
 * to the update.
 */
add_task(async function testMajorUpdateToTentativeWithoutResponse() {
  for (const partStat of ["ACCEPTED", "TENTATIVE", "DECLINED"]) {
    transport.reset();
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipTentativeButton");

    await BrowserTestUtils.closeWindow(win);
    await doMajorUpdateTest({
      transport,
      calendar,
      partStat,
      noReply: true,
    });
  }
});

/**
 * Tests a major update to an already declined event.
 */
add_task(async function testMajorUpdateToDeclinedWithoutResponse() {
  for (const partStat of ["ACCEPTED", "TENTATIVE", "DECLINED"]) {
    transport.reset();
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipDeclineButton");

    await BrowserTestUtils.closeWindow(win);
    await doMajorUpdateTest({
      transport,
      calendar,
      partStat,
      noReply: true,
    });
  }
});

let calendarIdentities;

/**
 * Sets the calendar's email identity to one that is not on the guest list of
 * the test invitations, so accepting them shows the identity prompt.
 *
 * @returns {{uninvitedIdentity: nsIMsgIdentity}} An identity that is not on
 *   the guest list either, to pick in the prompt.
 */
function setUpCalendarIdentities() {
  if (calendarIdentities) {
    return calendarIdentities;
  }
  const otherAccount = MailServices.accounts.createAccount();
  otherAccount.incomingServer = MailServices.accounts.createIncomingServer(
    "calendar",
    "example.com",
    "imap"
  );
  const calendarIdentity = MailServices.accounts.createIdentity();
  calendarIdentity.email = "calendar@example.com";
  otherAccount.addIdentity(calendarIdentity);
  const uninvitedIdentity = MailServices.accounts.createIdentity();
  uninvitedIdentity.email = "uninvited@example.com";
  otherAccount.addIdentity(uninvitedIdentity);
  calendar.setProperty("imip.identity.key", calendarIdentity.key);

  registerCleanupFunction(() => {
    calendar.deleteProperty("imip.identity.key");
    MailServices.accounts.removeAccount(otherAccount, true);
  });

  calendarIdentities = { uninvitedIdentity };
  return calendarIdentities;
}

/**
 * Waits for the identity prompt and responds as the given identity.
 *
 * @param {nsIMsgIdentity} pickedIdentity
 * @returns {Promise}
 */
function promiseIdentityPrompt(pickedIdentity) {
  return BrowserTestUtils.promiseAlertDialog(
    null,
    "chrome://calendar/content/calendar-itip-identity-dialog.xhtml",
    {
      async callback(win) {
        const menulist = win.document.getElementById("identity-menu");
        for (let i = 0; i < menulist.itemCount; i++) {
          if (menulist.getItemAtIndex(i).value == pickedIdentity.fullAddress) {
            menulist.selectedIndex = i;
          }
        }
        win.document.querySelector("dialog").getButton("accept").click();
      },
    }
  );
}

/**
 * Tests that a major update keeps using the attendee picked in the identity
 * prompt when the calendar's email identity is not on the guest list.
 */
add_task(async function testMajorUpdateKeepsPromptedIdentity() {
  setUpCalendarIdentities();

  for (const partStat of ["ACCEPTED", "DECLINED"]) {
    transport.reset();
    const dialogPromise = promiseIdentityPrompt(identity);
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipAcceptButton");
    await dialogPromise;

    const event = (await CalendarTestUtils.monthView.waitForItemAt(window, 3, 4, 1)).item;
    compareProperties(event.getAttendeeById(`mailto:${identity.email}`), {
      commonName: "Receiver",
      userType: "INDIVIDUAL",
      rsvp: "TRUE",
      participationStatus: "ACCEPTED",
    });

    await BrowserTestUtils.closeWindow(win);
    await doMajorUpdateTest({
      transport,
      identity,
      calendar,
      partStat,
      invitedAttendeeId: `mailto:${identity.email}`,
    });
  }
});

/**
 * Tests that a major update keeps the attendee picked in the identity prompt
 * when neither it nor the calendar's email identity is on the guest list.
 */
add_task(async function testMajorUpdateKeepsUninvitedPromptedIdentity() {
  const { uninvitedIdentity } = setUpCalendarIdentities();
  const id = `mailto:${uninvitedIdentity.email}`;

  transport.reset();
  const dialogPromise = promiseIdentityPrompt(uninvitedIdentity);
  const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
  const win = await openImipMessage(invite);
  await clickAction(win, "imipAcceptButton");
  await dialogPromise;
  await BrowserTestUtils.closeWindow(win);

  let event = (await CalendarTestUtils.monthView.waitForItemAt(window, 3, 4, 1)).item.parentItem;
  Assert.equal(
    event.getAttendeeById(id)?.participationStatus,
    "ACCEPTED",
    "the picked identity should be added as an accepted attendee"
  );
  const prevEventIcs = event.icalString;

  transport.reset();
  const updateWin = await openImipMessage(
    new FileUtils.File(getTestFilePath("data/update-major.eml"))
  );
  await clickAction(updateWin, "imipDeclineButton");
  await TestUtils.waitForCondition(async () => {
    event = (await CalendarTestUtils.monthView.waitForItemAt(window, 3, 4, 1)).item.parentItem;
    return event.icalString != prevEventIcs;
  }, "event updated");
  await BrowserTestUtils.closeWindow(updateWin);

  Assert.equal(event.getProperty("SEQUENCE"), "2", "the update should be applied");
  Assert.equal(
    event.getProperty("X-MOZ-INVITED-ATTENDEE"),
    id,
    "X-MOZ-INVITED-ATTENDEE should be kept on the updated event"
  );
  Assert.equal(
    event.getAttendeeById(id)?.participationStatus,
    "DECLINED",
    "the picked identity should have declined the update"
  );
  Assert.ok(
    !event.getAttendeeById("mailto:calendar@example.com"),
    "the calendar's identity should not be added as an attendee"
  );
  Assert.equal(transport.sentItems.length, 1, "a response should be sent");
  Assert.equal(
    transport.sentItems[0].fromAttendee.id,
    id,
    "the response should be sent as the picked identity"
  );

  await calendar.deleteItem(event);
});

/**
 * Tests that a major update shows the identity prompt again when the invited
 * attendee of the stored event is not known and the calendar's email identity
 * is not on the guest list.
 */
add_task(async function testMajorUpdatePromptsForUnknownIdentity() {
  setUpCalendarIdentities();

  for (const partStat of ["ACCEPTED", "DECLINED"]) {
    transport.reset();
    let dialogPromise = promiseIdentityPrompt(identity);
    const invite = new FileUtils.File(getTestFilePath("data/single-event.eml"));
    const win = await openImipMessage(invite);
    await clickAction(win, "imipAcceptButton");
    await dialogPromise;
    await BrowserTestUtils.closeWindow(win);

    const event = (await CalendarTestUtils.monthView.waitForItemAt(window, 3, 4, 1)).item
      .parentItem;
    const changedEvent = event.clone();
    changedEvent.deleteProperty("X-MOZ-INVITED-ATTENDEE");
    await calendar.modifyItem(changedEvent, event);

    dialogPromise = promiseIdentityPrompt(identity);
    await doMajorUpdateTest({
      transport,
      identity,
      calendar,
      partStat,
      invitedAttendeeId: `mailto:${identity.email}`,
    });
    await dialogPromise;
  }
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const tabmail = document.getElementById("tabmail");
let fixtureDocument;
let attendeeElement;
const baseAttendee = {
  commonName: "",
  id: "mailto:john@example.com",
  role: "REQ-PARTICIPANT",
  participationStatus: "ACCEPTED",
  isOrganizer: false,
};

add_setup(async function () {
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarDialogAttendee.xhtml",
  });
  registerCleanupFunction(() => tabmail.closeTab(tab));

  await BrowserTestUtils.browserLoaded(tab.browser, undefined, url =>
    url.endsWith("calendarDialogAttendee.xhtml")
  );
  tab.browser.focus();
  fixtureDocument = tab.browser.contentWindow.document;
  attendeeElement = fixtureDocument.querySelector("calendar-dialog-attendee");
  Assert.ok(attendeeElement, "The fixture should have an attendee row");
});

add_task(function test_calendarDialogAttendeeName() {
  const commonName = "John Doe";
  const primary = attendeeElement.shadowRoot.querySelector(".attendee-primary");
  const secondary = attendeeElement.shadowRoot.querySelector(
    ".attendee-secondary"
  );
  attendeeElement.setCalendarAttendee({ ...baseAttendee, commonName });

  Assert.equal(
    primary.textContent,
    commonName,
    "The primary field should show the attendee's name"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(primary),
    "The attendee's name should be visible"
  );
  Assert.equal(
    secondary.textContent,
    "john@example.com",
    "The secondary field should show the attendee's email address"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(secondary),
    "The attendee's email address should be visible"
  );

  attendeeElement.setCalendarAttendee({ ...baseAttendee, commonName: "" });

  Assert.equal(
    primary.textContent,
    "john@example.com",
    "The primary field should show the email address when there is no name"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(secondary),
    "The secondary field should be hidden when there is no name"
  );

  attendeeElement.setCalendarAttendee({
    ...baseAttendee,
    commonName: "john@example.com",
    id: "mailto:john@example.com",
  });

  Assert.ok(
    BrowserTestUtils.isHidden(secondary),
    "The secondary field should be hidden when the name matches the address"
  );
});

add_task(function test_calendarDialogAttendeeEmail() {
  attendeeElement.setCalendarAttendee({
    ...baseAttendee,
    id: "mailto:guest@example.com",
  });

  Assert.equal(
    attendeeElement.shadowRoot.querySelector(".attendee-primary").textContent,
    "guest@example.com",
    "The row should show the email address without the mailto prefix"
  );
});

add_task(function test_calendarDialogAttendeeLabel() {
  attendeeElement.setCalendarAttendee({
    ...baseAttendee,
    isOrganizer: false,
    role: "REQ-PARTICIPANT",
  });

  const labelElement =
    attendeeElement.shadowRoot.querySelector(".attendee-label");

  Assert.ok(
    BrowserTestUtils.isHidden(labelElement),
    "The role label should be hidden for a required attendee"
  );

  attendeeElement.setCalendarAttendee({
    ...baseAttendee,
    isOrganizer: false,
    role: "OPT-PARTICIPANT",
  });

  Assert.equal(
    fixtureDocument.l10n.getAttributes(labelElement).id,
    "calendar-dialog-attendee-optional",
    "The role label should use the Optional message for an optional attendee"
  );

  attendeeElement.setCalendarAttendee({
    ...baseAttendee,
    isOrganizer: true,
    role: "REQ-PARTICIPANT",
  });

  Assert.equal(
    fixtureDocument.l10n.getAttributes(labelElement).id,
    "calendar-dialog-attendee-organizer",
    "The role label should use the Organizer message for a required organizer"
  );

  attendeeElement.setCalendarAttendee({
    ...baseAttendee,
    isOrganizer: true,
    role: "OPT-PARTICIPANT",
  });

  Assert.equal(
    fixtureDocument.l10n.getAttributes(labelElement).id,
    "calendar-dialog-attendee-organizer",
    "The role label should use the Organizer message for an optional organizer"
  );
});

add_task(function test_calendarDialogAttendeeIcon() {
  const icon = attendeeElement.shadowRoot.querySelector(".attendee-rsvp");
  const responses = [
    ["ACCEPTED", "attending", "calendar-dialog-icon-attending"],
    ["TENTATIVE", "maybe", "calendar-dialog-icon-maybe"],
    ["DECLINED", "declined", "calendar-dialog-icon-declined"],
    ["NEEDS-ACTION", "maybe", "calendar-dialog-icon-maybe"],
  ];
  for (const [participationStatus, iconClass, messageId] of responses) {
    attendeeElement.setCalendarAttendee({
      ...baseAttendee,
      participationStatus,
    });

    Assert.ok(
      icon.classList.contains(iconClass),
      `The RSVP icon should show ${iconClass} for ${participationStatus}`
    );
    Assert.equal(
      fixtureDocument.l10n.getAttributes(icon).id,
      messageId,
      `The RSVP icon should use the expected message for ${participationStatus}`
    );
  }
});

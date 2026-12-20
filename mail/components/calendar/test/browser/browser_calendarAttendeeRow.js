/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const tabmail = document.getElementById("tabmail");
let fixtureDocument;
let attendeeElement;
let primaryText;
let secondaryText;
let roleLabel;
let rsvpIndicator;
let menuButton;
let removeButton;

add_setup(async function () {
  const url =
    "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarAttendeeRow.xhtml";
  const tab = tabmail.openTab("contentTab", { url });
  registerCleanupFunction(() => tabmail.closeTab(tab));

  await BrowserTestUtils.browserLoaded(tab.browser, false, url);

  fixtureDocument = tab.browser.contentWindow.document;

  const attendeeList = fixtureDocument.querySelector("ul");
  const row = fixtureDocument.createElement("li");
  attendeeElement = fixtureDocument.createElement("calendar-dialog-attendee");
  attendeeElement.setAttendee({ email: "" });
  row.append(attendeeElement);
  attendeeList.append(row);

  const { shadowRoot } = attendeeElement;
  primaryText = shadowRoot.querySelector(".attendee-primary");
  secondaryText = shadowRoot.querySelector(".attendee-secondary");
  roleLabel = shadowRoot.querySelector(".attendee-label");
  rsvpIndicator = shadowRoot.querySelector(".attendee-rsvp");
  menuButton = shadowRoot.querySelector(".attendee-menu");
  removeButton = shadowRoot.querySelector(".attendee-remove");

  const style = shadowRoot.querySelector('link[rel="stylesheet"]');
  if (!style.sheet) {
    await BrowserTestUtils.waitForEvent(style, "load");
  }
});

add_task(function test_displaysAttendeeNameAndEmail() {
  attendeeElement.setAttendee({
    displayName: "Jordan",
    email: "jordan@example.com",
  });

  Assert.equal(
    primaryText.textContent,
    "Jordan",
    "The primary field should show the name"
  );
  Assert.equal(
    secondaryText.textContent,
    "jordan@example.com",
    "The secondary field should show the email"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(secondaryText),
    "The email should be visible."
  );
});

add_task(function test_usesEmailWhenAttendeeHasNoName() {
  attendeeElement.setAttendee({ email: "jordan@example.com" });

  Assert.equal(
    primaryText.textContent,
    "jordan@example.com",
    "The primary field should show the email when there is no name"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(primaryText),
    "The email should be visible"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(secondaryText),
    "The secondary field should be hidden."
  );
});

add_task(function test_hidesRoleLabelForRequiredAttendee() {
  const email = "jordan@example.com";
  attendeeElement.setAttendee({ email, role: "optional" });

  Assert.ok(
    BrowserTestUtils.isVisible(roleLabel),
    "The Optional label should be visible before the role changes"
  );

  attendeeElement.setAttendee({ email, role: "required" });

  Assert.ok(
    BrowserTestUtils.isHidden(roleLabel),
    "The role label should be hidden for a required attendee"
  );
  Assert.strictEqual(
    fixtureDocument.l10n.getAttributes(roleLabel).id,
    null,
    "The role label should no longer have a Fluent ID"
  );
});

add_task(function test_showsOptionalLabelForOptionalAttendee() {
  attendeeElement.setAttendee({
    email: "jordan@example.com",
    role: "optional",
  });

  Assert.ok(
    BrowserTestUtils.isVisible(roleLabel),
    "The Optional label should be visible"
  );
  Assert.equal(
    fixtureDocument.l10n.getAttributes(roleLabel).id,
    "calendar-dialog-attendee-optional",
    "The label should use the Optional message."
  );
});

add_task(function test_showsOrganizerLabelForOrganizer() {
  const organizer = { email: "jordan@example.com", isOrganizer: true };
  attendeeElement.setAttendee(organizer);

  Assert.ok(
    BrowserTestUtils.isVisible(roleLabel),
    "The Organizer label should be visible"
  );
  Assert.equal(
    fixtureDocument.l10n.getAttributes(roleLabel).id,
    "calendar-dialog-attendee-organizer",
    "The label should use the Organizer message"
  );

  attendeeElement.setAttendee({ ...organizer, role: "optional" });

  Assert.ok(
    BrowserTestUtils.isVisible(roleLabel),
    "The Organizer label should stay visible when the organizer is optional"
  );
  Assert.equal(
    fixtureDocument.l10n.getAttributes(roleLabel).id,
    "calendar-dialog-attendee-organizer",
    "The label should still use the Organizer message"
  );
});

add_task(function test_showsRecognizedRsvpStatus() {
  const rsvpMessages = [
    ["ACCEPTED", "calendar-dialog-icon-attending"],
    ["DECLINED", "calendar-dialog-icon-declined"],
    ["TENTATIVE", "calendar-dialog-icon-maybe"],
    ["NEEDS-ACTION", "calendar-dialog-icon-maybe"],
  ];

  for (const [rsvpStatus, l10nId] of rsvpMessages) {
    attendeeElement.setAttendee({
      email: "jordan@example.com",
      rsvpStatus,
    });

    Assert.ok(
      BrowserTestUtils.isVisible(rsvpIndicator),
      `The RSVP indicator should be visible for ${rsvpStatus}`
    );
    Assert.equal(
      fixtureDocument.l10n.getAttributes(rsvpIndicator).id,
      l10nId,
      `The RSVP indicator should use the message for ${rsvpStatus}`
    );
  }
});

add_task(function test_hidesUnavailableRsvpStatus() {
  const email = "jordan@example.com";
  const unavailableStatuses = [
    [{ email }, "missing"],
    [{ email, rsvpStatus: "UNKNOWN" }, "unknown"],
  ];

  for (const [attendeeData, reason] of unavailableStatuses) {
    attendeeElement.setAttendee({ email, rsvpStatus: "ACCEPTED" });

    Assert.ok(
      BrowserTestUtils.isVisible(rsvpIndicator),
      `The Accepted RSVP indicator should be visible before the status is ${reason}`
    );

    attendeeElement.setAttendee(attendeeData);

    Assert.ok(
      BrowserTestUtils.isHidden(rsvpIndicator),
      `The RSVP indicator should be hidden when the status is ${reason}`
    );
    Assert.strictEqual(
      fixtureDocument.l10n.getAttributes(rsvpIndicator).id,
      null,
      `The RSVP indicator should have no Fluent ID when the status is ${reason}`
    );
  }
});

add_task(function test_showsControlsForRemovingAttendees() {
  const attendee = { email: "jordan@example.com" };
  attendeeElement.setAttendee({ ...attendee, isEditable: true });

  Assert.ok(
    BrowserTestUtils.isVisible(menuButton),
    "The Menu button should be visible in edit mode"
  );
  Assert.equal(
    fixtureDocument.l10n.getAttributes(menuButton).id,
    "calendar-attendee-row-menu",
    "The Menu button should use the Menu message"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(removeButton),
    "The Remove button should be visible in edit mode"
  );
  Assert.equal(
    fixtureDocument.l10n.getAttributes(removeButton).id,
    "calendar-attendee-row-remove",
    "The Remove button should use the Remove message"
  );

  attendeeElement.setAttendee(attendee);

  Assert.ok(
    BrowserTestUtils.isHidden(menuButton),
    "The Menu button should be hidden in read mode"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(removeButton),
    "The Remove button should be hidden in read mode"
  );
});

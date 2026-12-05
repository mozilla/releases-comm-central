/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const tabmail = document.getElementById("tabmail");
const addAttachmentsLabel = "calendar-event-add-attachment";
const attachmentCountLabel = "calendar-dialog-attachments-summary-label";

let dialog;
let calendar;
let eventWithNoAttachments;
let eventWithOneAttachment;
let eventWithMultipleAttachments;

add_setup(async function () {
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarEventCreateEditDialog.xhtml",
  });
  const { browser } = tab;
  await BrowserTestUtils.browserLoaded(browser, undefined, url =>
    url.endsWith("calendarEventCreateEditDialog.xhtml")
  );
  await SimpleTest.promiseFocus(browser);

  const { document: fixtureDocument } = browser.contentWindow;
  dialog = fixtureDocument.querySelector(
    '[is="calendar-event-create-edit-dialog"]'
  );
  dialog.container = fixtureDocument.getElementById("calendarDisplayBox");

  calendar = createCalendar();
  registerCleanupFunction(async () => {
    try {
      await closeDialog(dialog);
    } finally {
      tabmail.closeTab(tab);
      CalendarTestUtils.removeCalendar(calendar);
    }
  });

  cal.view.getCompositeCalendar(browser.contentWindow).defaultCalendar =
    calendar;

  eventWithNoAttachments = await createEvent({
    calendar,
    name: "Event with no attachments",
  });
  eventWithOneAttachment = await createEvent({
    calendar,
    name: "Event with one attachment",
    attachments: ["https://example.com/private-agenda.pdf"],
  });
  eventWithMultipleAttachments = await createEvent({
    calendar,
    name: "Event with multiple attachments",
    attachments: [
      "https://example.com/private-agenda.pdf",
      "file:///calendar-attachment-test/private-notes.pdf",
    ],
  });
});

/**
 * Checks that the dialog's attachment row and its label are visible.
 * Checks the label's Fluent message ID and `count` argument.
 *
 * @param {string} expectedId - The expected Fluent message ID for the label.
 * @param {number} [expectedCount] - The expected Fluent `count` argument.
 *   Omit this parameter when the label has no `count` argument.
 */
function assertAttachmentLabel(expectedId, expectedCount) {
  const attachmentRow = dialog.querySelector("calendar-event-attachments-row");
  Assert.ok(attachmentRow, "The dialog should have an attachment row");
  Assert.ok(
    BrowserTestUtils.isVisible(attachmentRow),
    "The attachment row should be visible"
  );

  const attachmentLabel = attachmentRow.querySelector('[slot="label"]');
  Assert.ok(attachmentLabel, "The attachment row should have a label");
  Assert.ok(
    BrowserTestUtils.isVisible(attachmentLabel),
    "The attachment label should be visible"
  );
  const { id, args } = dialog.ownerDocument.l10n.getAttributes(attachmentLabel);
  Assert.strictEqual(
    id,
    expectedId,
    "The attachment label should use the expected Fluent message"
  );
  Assert.strictEqual(
    args?.count,
    expectedCount,
    "The attachment label should have the expected count argument"
  );
}

add_task(async function test_showsAddAttachmentsForNewEvent() {
  dialog.setCalendarEventRoute();
  const shown = await dialog.show();

  Assert.ok(shown, "The dialog should open for a new event");
  assertAttachmentLabel(addAttachmentsLabel);

  await closeDialog(dialog);
});

add_task(
  async function test_showsAddAttachmentsForSavedEventWithoutAttachments() {
    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: eventWithNoAttachments.id,
    });
    const shown = await dialog.show();

    Assert.ok(shown, "The dialog should open for the saved event");
    Assert.strictEqual(
      dialog.querySelector(".event-title-input").value,
      eventWithNoAttachments.title,
      "The dialog should display the saved event's title"
    );
    assertAttachmentLabel(addAttachmentsLabel);

    await closeDialog(dialog);
  }
);

add_task(async function test_showsCountForSingleAttachment() {
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: eventWithOneAttachment.id,
  });
  const shown = await dialog.show();

  Assert.ok(shown, "The dialog should open for the event with one attachment");
  Assert.strictEqual(
    dialog.querySelector(".event-title-input").value,
    eventWithOneAttachment.title,
    "The dialog should display the saved event's title"
  );
  assertAttachmentLabel(attachmentCountLabel, 1);

  await closeDialog(dialog);
});

add_task(async function test_showsCountForMultipleAttachments() {
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: eventWithMultipleAttachments.id,
  });
  const shown = await dialog.show();

  Assert.ok(shown, "The dialog should open for the event with attachments");
  Assert.strictEqual(
    dialog.querySelector(".event-title-input").value,
    eventWithMultipleAttachments.title,
    "The dialog should display the saved event's title"
  );
  assertAttachmentLabel(attachmentCountLabel, 2);

  await closeDialog(dialog);
});

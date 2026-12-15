/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const tabmail = document.getElementById("tabmail");

let dialog;
let calendar;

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
});

add_task(async function test_privacyControlValues() {
  const defaultPrivacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: defaultPrivacyEvent.id,
  });

  await dialog.show();

  Assert.equal(
    dialog.querySelector("#privacySelect").value,
    "default",
    "An event without privacy set should have the default privacy value"
  );

  await closeDialog(dialog);

  // Set an event with CONFIDENTIAL privacy.
  const confidentialPrivacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
    privacy: "CONFIDENTIAL",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: confidentialPrivacyEvent.id,
  });

  await dialog.show();

  Assert.equal(
    dialog.querySelector("#privacySelect").value,
    "datetime",
    "The confidential event should have the correct privacy value set"
  );

  await closeDialog(dialog);

  // Set an event with CONFIDENTIAL privacy.
  const privatePrivacyEvent = await createEvent({
    calendar,
    name: "Privacy Event",
    privacy: "PRIVATE",
  });

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: privatePrivacyEvent.id,
  });

  await dialog.show();

  Assert.equal(
    dialog.querySelector("#privacySelect").value,
    "private",
    "The private event should have the correct privacy value set"
  );

  await closeDialog(dialog);
});

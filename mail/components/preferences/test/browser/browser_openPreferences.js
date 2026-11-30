/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

function getStoredLastSelected() {
  return Services.xulStore.getValue(
    "about:preferences",
    "paneDeck",
    "lastSelected"
  );
}

add_task(async () => {
  // Check that openPreferencesTab with no arguments and no stored value opens the first pane.
  Services.xulStore.removeDocument("about:preferences");

  const { prefsWindow } = await openNewPrefsTab();
  is(prefsWindow.gLastCategory.category, "paneGeneral");

  await closePrefsTab();
});

add_task(async function test_calendarCategoryAvailability() {
  const allCalendars = cal.manager.getCalendars().map(calendar => ({
    calendar,
    isDisabled: calendar.getProperty("disabled"),
  }));

  try {
    // Disable all the calendars for the test.
    for (const { calendar } of allCalendars) {
      calendar.setProperty("disabled", true);
    }

    const { prefsDocument } = await openNewPrefsTab("paneGeneral");
    Assert.ok(
      !prefsDocument.getElementById("category-calendar"),
      "'Calendar' should not be shown in sidenav when no calendar is enabled"
    );
  } finally {
    try {
      await closePrefsTab();
    } finally {
      // Reset the calendars back to their original state.
      for (const { calendar, isDisabled } of allCalendars) {
        if (isDisabled === null) {
          calendar.setProperty("disabled", false);
          calendar.deleteProperty("disabled");
        } else {
          calendar.setProperty("disabled", isDisabled);
        }
      }
    }
  }
});

add_task(async () => {
  // Check that openPreferencesTab with one argument opens the right pane…
  Services.xulStore.removeDocument("about:preferences");

  await openNewPrefsTab("panePrivacy");
  is(getStoredLastSelected(), "panePrivacy");

  await closePrefsTab();

  // … even with a value in the XULStore.
  await openNewPrefsTab("paneCompose");
  is(getStoredLastSelected(), "paneCompose");

  await closePrefsTab();
});

add_task(async function test_searchInputFocusedOnOpen() {
  const { prefsDocument } = await openNewPrefsTab("paneGeneral");

  Assert.equal(
    prefsDocument.activeElement,
    prefsDocument.getElementById("searchInput"),
    "The search input should be focused after the preferences tab opens"
  );

  await closePrefsTab();
});

add_task(async function test_subdialogKeepsFocusBeforeLoad() {
  const tabmail = document.getElementById("tabmail");
  Assert.equal(
    tabmail.tabModes.preferencesTab.tabs.length,
    0,
    "No preferences tab should be open before the test"
  );
  const tabOpened = openPreferencesTab("paneGeneral");
  registerCleanupOnce();

  // Open a subdialog after DOMContentLoaded, while the preferences page is
  // still loading. The subdialog delays the load event of the page.
  const { browser } = tabmail.tabModes.preferencesTab.tabs[0];
  await BrowserTestUtils.waitForEvent(
    browser,
    "DOMContentLoaded",
    false,
    event => event.target.documentURI.startsWith("about:preferences")
  );
  const prefsWindow = browser.contentWindow;
  Assert.equal(
    prefsWindow.document.readyState,
    "interactive",
    "The preferences page should still be loading"
  );

  const dialogURL = "chrome://messenger/content/preferences/connection.xhtml";
  const dialogOpened = BrowserTestUtils.promiseAlertDialogOpen(
    undefined,
    dialogURL,
    { isSubDialog: true }
  );
  const dialogShown = BrowserTestUtils.waitForEvent(prefsWindow, "dialogopen");
  const pageLoaded = BrowserTestUtils.waitForEvent(prefsWindow, "load");
  prefsWindow.gSubDialog.open(dialogURL);

  const dialogWindow = await dialogOpened;
  await dialogShown;
  await pageLoaded;
  await tabOpened;

  Assert.equal(
    Services.focus.focusedWindow,
    dialogWindow,
    "The subdialog should keep focus after the preferences page loads"
  );

  await closePrefsTab();
});

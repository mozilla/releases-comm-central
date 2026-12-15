/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that a hidden calendar stays hidden when its provider is disabled and
 * re-enabled, instead of coming back shown.
 *
 * Hiding a calendar is recorded by deleting calendar-main-in-composite.
 * Unregistering a provider deletes it for every calendar of that type, so all
 * of them then read as hidden. Registering finds no property, takes each for a
 * calendar it has never seen, and shows the lot. Only the ones the user hid
 * come out of that round trip wrong, which is why both states are checked at
 * each step.
 */

var { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
var { CalReadableStreamFactory } = ChromeUtils.importESModule(
  "resource:///modules/CalReadableStreamFactory.sys.mjs"
);

/**
 * Creates a minimal dynamic calendar provider class, so enabling/disabling it
 * swaps the calendar for a dummy - the path a provider add-on uses.
 *
 * @param {string} providerType - Value for the calendars' type property.
 * @returns {Function} - The provider's calendar implementation class.
 */
function makeProvider(providerType) {
  /** A calendar of the dynamically registered provider. */
  return class CalendarProvider extends cal.provider.BaseClass {
    QueryInterface = ChromeUtils.generateQI(["calICalendar"]);
    type = providerType;

    constructor() {
      super();
      this.initProviderBase();
    }

    getItems() {
      return CalReadableStreamFactory.createEmptyReadableStream();
    }
  };
}

/**
 * Whether the calendar with the given id is shown in the calendar views.
 *
 * @param {string} id - Id of the calendar to check.
 * @returns {boolean} - True when the calendar is shown.
 */
function isShown(id) {
  return !!cal.manager.getCalendarById(id)?.getProperty("calendar-main-in-composite");
}

/**
 * Removes all registered calendars with one of the given names.
 *
 * @param {string[]} names - Names of the calendars to remove.
 */
function removeByName(names) {
  for (const calendar of cal.manager.getCalendars().filter(c => names.includes(c.name))) {
    cal.manager.removeCalendar(calendar);
  }
}

add_setup(async function () {
  await CalendarTestUtils.openCalendarTab(window);
});

/**
 * Tests that disabling and re-enabling a provider, which swaps its calendars
 * for dummies and back, leaves each one as shown or hidden as it was.
 */
add_task(async function testProviderSwapKeepsVisibility() {
  const CalendarProvider = makeProvider("vis");
  cal.manager.registerCalendarProvider("vis", CalendarProvider);
  registerCleanupFunction(() => {
    if (cal.manager.hasCalendarProvider("vis")) {
      cal.manager.unregisterCalendarProvider("vis");
    }
    removeByName(["VisHidden", "VisShown"]);
  });

  /**
   * Creates and registers a calendar of the dynamic provider.
   *
   * @param {string} name - Name for the new calendar.
   * @returns {calICalendar} - The registered calendar.
   */
  function registerProviderCalendar(name) {
    const calendar = cal.manager.createCalendar("vis", Services.io.newURI(`vis://${name}`));
    calendar.name = name;
    calendar.id = cal.getUUID();
    cal.manager.registerCalendar(calendar);
    return cal.manager.getCalendarById(calendar.id);
  }

  const hidden = registerProviderCalendar("VisHidden");
  const shown = registerProviderCalendar("VisShown");
  await TestUtils.waitForCondition(
    () => isShown(hidden.id) && isShown(shown.id),
    "both calendars should start out shown"
  );

  // Hide one of them, the way the calendar list's checkbox does.
  cal.view.getCompositeCalendar(window).removeCalendar(cal.manager.getCalendarById(hidden.id));
  Assert.ok(!isShown(hidden.id), "the calendar should be hidden");
  Assert.ok(isShown(shown.id), "the other one should still be shown");

  // Disable the provider: both are swapped for dummies, keeping their ids.
  cal.manager.unregisterCalendarProvider("vis");
  await TestUtils.waitForCondition(
    () => !cal.manager.hasCalendarProvider("vis"),
    "the provider should be disabled"
  );
  Assert.ok(!isShown(hidden.id), "the hidden calendar should still be hidden when disabled");
  Assert.ok(isShown(shown.id), "the shown calendar should still be shown when disabled");

  // Re-enable it.
  cal.manager.registerCalendarProvider("vis", CalendarProvider);
  await TestUtils.waitForCondition(
    () => cal.manager.hasCalendarProvider("vis"),
    "the provider should be enabled"
  );
  Assert.ok(!isShown(hidden.id), "the hidden calendar should still be hidden when enabled");
  Assert.ok(isShown(shown.id), "the shown calendar should still be shown when enabled");
});

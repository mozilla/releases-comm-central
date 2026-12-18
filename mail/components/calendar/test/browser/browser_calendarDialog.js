/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { MockExternalProtocolService } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MockExternalProtocolService.sys.mjs"
);

const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const { recurrenceStringFromItem } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calRecurrenceUtils.sys.mjs"
);

const tabmail = document.getElementById("tabmail");
let browser;
let dialog;
let calendarEvent;
let calendar;

add_setup(async function () {
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarDialog.xhtml",
  });

  await BrowserTestUtils.browserLoaded(tab.browser, undefined, url =>
    url.endsWith("calendarDialog.xhtml")
  );
  await SimpleTest.promiseFocus(tab.browser);
  // This test misbehaves if started immediately.
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 1000));

  browser = tab.browser;
  cal.view.colorTracker.registerWindow(browser.contentWindow);
  dialog = browser.contentWindow.document.querySelector("dialog");
  browser.contentWindow.openDialog = sinon.spy();

  const beforeUnloadGuard = () => {
    info("Unloading!");
    Assert.ok(false, "Should never call beforeunload");
  };
  browser.contentWindow.addEventListener("beforeunload", beforeUnloadGuard, {
    passive: false,
  });

  // Setting the color to the rgb value of #ffbbff so we don't have to do the
  // conversion for the computed color later.
  calendar = createCalendar({
    color: "rgb(255, 187, 255)",
    name: "TB CAL TEST",
  });
  calendarEvent = await createEvent({
    calendar,
    categories: ["TEST"],
    repeats: true,
    description: "foobar",
  });

  MockExternalProtocolService.init();

  registerCleanupFunction(() => {
    browser.contentWindow.removeEventListener(
      "beforeunload",
      beforeUnloadGuard,
      { passive: false }
    );
    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
    CalendarTestUtils.removeCalendar(calendar);
    MockExternalProtocolService.cleanup();
  });
});

function resetDialog() {
  dialog.removeAttribute("recurrence-id");
  dialog.close();
}

add_task(async function test_dialogStructure() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  const titlebar = dialog.querySelectorAll(".titlebar");
  const closeButton = dialog.querySelectorAll(".titlebar .close-button");

  Assert.equal(titlebar.length, 1, "Contains 1 titlebar");
  Assert.equal(closeButton.length, 1, "Titlebar contains 1 close button");
  Assert.equal(
    dialog.querySelectorAll(".footer").length,
    1,
    "Contains 1 footer bar"
  );
  Assert.equal(
    dialog.querySelectorAll(".content").length,
    1,
    "Contains 1 content container"
  );
});

add_task(async function test_dialogOpenAndClose() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();

  Assert.ok(dialog.open, "Dialog is updated to open");
  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector(".close-button"),
    {},
    browser.contentWindow
  );
  Assert.ok(!dialog.open, "Dialog is closed");

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  Assert.ok(dialog.open, "Dialog is updated to open");

  // Hitting escape should call the "cancel" event on the dialog.
  const cancelEventPromise = BrowserTestUtils.waitForEvent(
    dialog,
    "cancel",
    true
  );
  EventUtils.synthesizeKey("KEY_Escape");
  await cancelEventPromise;

  Assert.ok(!dialog.open, "Dialog is closed");
});

add_task(async function test_setCalendarEvent() {
  Assert.throws(
    () => {
      dialog.setCalendarEvent({
        isEvent() {
          return false;
        },
      });
    },
    /Can only display events/,
    "Only accepts events."
  );

  const nextOccurrence = calendarEvent.recurrenceInfo.getNextOccurrence(
    cal.dtz.now()
  );

  dialog.setCalendarEvent(nextOccurrence);

  Assert.equal(
    dialog.getAttribute("calendar-id"),
    calendar.id,
    "Should set the calendar-id attribute"
  );
  Assert.equal(
    dialog.getAttribute("event-id"),
    calendarEvent.id,
    "Should set the event-id attribute"
  );
  Assert.equal(
    dialog.getAttribute("recurrence-id"),
    nextOccurrence.recurrenceId.nativeTime,
    "Should set the recurrence-id attribute"
  );

  resetDialog();
});

add_task(async function test_sharedSourceLoader() {
  Assert.ok(
    dialog.constructor.observedAttributes.includes("recurrence-id"),
    "The dialog observes recurrence-id"
  );

  dialog.setCalendarEvent(calendarEvent);
  const showPromise = dialog.show();

  Assert.ok(
    !dialog.open,
    "The dialog is not shown before the shared source route has loaded"
  );
  await showPromise;

  Assert.equal(
    dialog.sourceState.status,
    "ready",
    "The read dialog has a ready source session"
  );
  Assert.equal(
    dialog.sourceState.snapshot.event.title,
    calendarEvent.title,
    "The read dialog renders the shared serializable source snapshot"
  );
  Assert.equal(
    dialog.sourceEvent.id,
    calendarEvent.id,
    "The read dialog receives the raw platform event outside Redux"
  );

  dialog.close();
  Assert.equal(
    dialog.sourceState,
    null,
    "Closing clears the read dialog's source session"
  );
  Assert.equal(dialog.sourceEvent, null, "Closing clears the raw source event");
});

add_task(async function test_dialogSubviewNavigation() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  const subviewManager = dialog.querySelector(
    "calendar-dialog-subview-manager"
  );
  const backButton = dialog.querySelector(".back-button");
  const mainSubview = dialog.querySelector("#calendarDialogMainSubview");
  const otherSubview = dialog.querySelector("#calendarDialogOtherSubview");

  Assert.ok(
    BrowserTestUtils.isHidden(backButton),
    "Back button should be hidden initially"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(mainSubview),
    "Main subview should be visible initially"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(otherSubview),
    "Other subview should be hidden initially"
  );

  subviewManager.showSubview(otherSubview.id);

  Assert.ok(
    BrowserTestUtils.isVisible(backButton),
    "Back button should be visible on other subview"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(mainSubview),
    "Main subview should be hidden"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(otherSubview),
    "Other subview should be visible now"
  );

  EventUtils.synthesizeMouseAtCenter(backButton, {}, browser.contentWindow);

  Assert.ok(
    BrowserTestUtils.isHidden(backButton),
    "Back button should be hidden again"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(mainSubview),
    "Main subview should be visible again"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(otherSubview),
    "Other subview should be hidden again"
  );
  resetDialog();
});

add_task(async function test_setCalendarEventResetsSubview() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  const subviewManager = dialog.querySelector(
    "calendar-dialog-subview-manager"
  );
  subviewManager.showSubview("calendarDialogOtherSubview");

  Assert.ok(
    !subviewManager.isDefaultSubviewVisible(),
    "Should be showing another subiew 1"
  );

  dialog.setCalendarEvent(calendarEvent);
  await BrowserTestUtils.waitForMutationCondition(
    dialog,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => subviewManager.isDefaultSubviewVisible()
  );
  Assert.ok(
    subviewManager.isDefaultSubviewVisible(),
    "Setting event data should return to default subivew"
  );

  subviewManager.showSubview("calendarDialogOtherSubview");
  Assert.ok(
    !subviewManager.isDefaultSubviewVisible(),
    "Should be showing another subiew 2"
  );
  const title = dialog.querySelector(".calendar-dialog-title");
  await TestUtils.waitForCondition(
    () => title.textContent.trim() == "Test Event",
    "waiting for title to be updated"
  );

  resetDialog();

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();

  await BrowserTestUtils.waitForMutationCondition(
    dialog,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => subviewManager.isDefaultSubviewVisible()
  );

  Assert.ok(
    subviewManager.isDefaultSubviewVisible(),
    "Clearing event data should return to default subivew"
  );
});

add_task(async function test_dialogTitle() {
  const title = dialog.querySelector(".calendar-dialog-title");

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    title,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => title.textContent == calendarEvent.title
  );

  Assert.equal(
    title.textContent,
    calendarEvent.title,
    "The dialog title has correct title after setting data"
  );

  resetDialog();
});

add_task(async function test_dialogTitleOccurrenceException() {
  const title = dialog.querySelector(".calendar-dialog-title");
  const start = cal.dtz.jsDateToDateTime(new Date(todayDate), 0);
  let end = new Date(todayDate);
  end.setDate(todayDate.getDate() + 1);
  end = cal.dtz.jsDateToDateTime(end, 0);
  const event = new CalEvent();
  event.title = "Recurring with exception";
  event.startDate = start;
  event.endDate = end;
  event.recurrenceInfo = new CalRecurrenceInfo(event);
  const rule = cal.createRecurrenceRule("RRULE:FREQ=DAILY;COUNT=30");
  event.recurrenceInfo.appendRecurrenceItem(rule);
  // Add an exception with a different title.
  const nextOccurrence = event.recurrenceInfo.getNextOccurrence(cal.dtz.now());
  nextOccurrence.title = "Exception";
  event.recurrenceInfo.modifyException(nextOccurrence, true);

  const savedEvent = await calendar.addItem(event);

  dialog.setCalendarEvent(savedEvent);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    title,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => title.textContent == savedEvent.title
  );

  Assert.equal(
    title.textContent,
    "Recurring with exception",
    "Should apply normal title for parent event"
  );

  const nextSavedOccurrence = savedEvent.recurrenceInfo.getNextOccurrence(
    cal.dtz.now()
  );
  dialog.setCalendarEvent(nextSavedOccurrence);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    title,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => title.textContent == nextSavedOccurrence.title
  );

  Assert.equal(
    title.textContent,
    "Exception",
    "Should apply title specific to exception"
  );

  resetDialog();
});

add_task(async function test_dialogLocation() {
  const locationLink = dialog.querySelector("#locationLink");
  const locationText = dialog.querySelector("#locationText");

  Assert.ok(
    BrowserTestUtils.isHidden(locationLink),
    "Location link should be hidden"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(locationText),
    "Location text should be hidden"
  );

  const physicalLocation = await createEvent({
    location: "foobar",
    name: "Physical location",
    calendar,
  });
  dialog.setCalendarEvent(physicalLocation);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    locationText,
    {
      attributes: true,
      attributeFilter: ["hidden"],
    },
    () => BrowserTestUtils.isVisible(locationText)
  );
  Assert.ok(
    BrowserTestUtils.isHidden(locationLink),
    "Location link should be hidden"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(locationText),
    "Location text should be visible"
  );
  Assert.equal(locationText.textContent, "foobar", "Should set location text");

  const internetLocation = await createEvent({
    location:
      "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/",
    name: "Internet location",
    calendar,
  });
  dialog.setCalendarEvent(internetLocation);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    locationLink,
    {
      attributes: true,
      attributeFilter: ["href"],
    },
    () => BrowserTestUtils.isVisible(locationLink)
  );
  Assert.ok(
    BrowserTestUtils.isVisible(locationLink),
    "Location link should be visible"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(locationText),
    "Location text should be hidden"
  );
  Assert.equal(
    locationLink.textContent,
    "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/",
    "Link text should update"
  );
  Assert.equal(
    locationLink.href,
    "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/",
    "Link href should update"
  );

  const loadPromise = MockExternalProtocolService.promiseLoad();
  EventUtils.synthesizeMouseAtCenter(locationLink, {}, browser.contentWindow);
  Assert.equal(
    await loadPromise,
    "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/"
  );

  resetDialog();

  Assert.equal(locationText.textContent, "", "Location text should be empty");
  Assert.ok(
    BrowserTestUtils.isHidden(locationText),
    "Location text should be hidden again"
  );
});

add_task(async function test_dialogDescription() {
  const calendarPlainTextDescription = dialog.querySelector(
    "#expandingDescription .plain-text-description"
  );
  const fullDescription = dialog.querySelector(
    "#expandedDescription .rich-description"
  );

  Assert.equal(
    calendarPlainTextDescription.textContent.trim(),
    "",
    "Description row content should be empty"
  );
  Assert.equal(
    fullDescription.contentDocument.body.childElementCount,
    0,
    "Full description should be empty"
  );

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    calendarPlainTextDescription,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => calendarPlainTextDescription.textContent.trim()
  );

  Assert.equal(
    calendarPlainTextDescription.textContent.trim(),
    "foobar",
    "Description row content should update"
  );
  Assert.equal(
    fullDescription.contentDocument.body.textContent.trim(),
    "foobar",
    "Full description content should update"
  );

  resetDialog();

  Assert.equal(
    calendarPlainTextDescription.textContent.trim(),
    "",
    "Description row content should be empty again"
  );
  Assert.equal(
    fullDescription.contentDocument.body.childElementCount,
    0,
    "Full description should be empty again"
  );
});

add_task(async function test_dialogCategories() {
  const categories = dialog.querySelector("calendar-dialog-categories");

  Assert.equal(
    categories.shadowRoot.querySelectorAll("li").length,
    0,
    "The dialog should have no categories"
  );

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    categories.shadowRoot.querySelector("ul"),
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => categories.shadowRoot.querySelectorAll("li").length > 0
  );

  Assert.equal(
    categories.shadowRoot.querySelectorAll("li").length,
    1,
    "The dialog should have a category after setting data"
  );

  resetDialog();

  Assert.equal(
    categories.shadowRoot.querySelectorAll("li").length,
    0,
    "The dialog should have no categories after removing the event association"
  );
});

add_task(async function test_dialogDate() {
  const dateRow = dialog.querySelector("calendar-dialog-date-row");
  const endDate = new Date(todayDate);
  endDate.setDate(todayDate.getDate());
  endDate.setMinutes(59);
  endDate.setSeconds(59);

  Assert.ok(
    !dateRow.hasAttribute("repeats"),
    "The dialog should not indicate a repeating event"
  );

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  await BrowserTestUtils.waitForMutationCondition(
    dateRow,
    {
      attributes: true,
      attributeFilter: ["start-date", "end-date", "repeats"],
    },
    () =>
      dateRow.hasAttribute("start-date") &&
      dateRow.hasAttribute("end-date") &&
      dateRow.hasAttribute("repeats")
  );

  Assert.equal(
    dateRow.getAttribute("start-date"),
    todayDate.toISOString(),
    "The start date should be transferred to the date row"
  );

  Assert.equal(
    dateRow.getAttribute("end-date"),
    endDate.toISOString(),
    "The end date should be transferred to the date row"
  );

  Assert.equal(
    dateRow.getAttribute("repeats"),
    recurrenceStringFromItem(calendarEvent, "recurrence-rule-too-complex"),
    "The repeat instructions should be transferred to the date row"
  );

  resetDialog();

  Assert.ok(
    !dateRow.hasAttribute("repeats"),
    "The dialog should not indicate a repeating event again"
  );
});

add_task(async function test_dialogCalendarBarColor() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();

  await BrowserTestUtils.waitForMutationCondition(
    dialog,
    {
      attributes: true,
      attributeFilter: ["style"],
    },
    () => dialog.style.getPropertyValue("--calendar-bar-color")
  );

  const computedStyle = window.getComputedStyle(
    dialog.querySelector(".titlebar"),
    "::before"
  );

  Assert.equal(
    computedStyle.backgroundColor,
    calendar.getProperty("color"),
    "Should apply calendar color to top bar"
  );

  resetDialog();

  Assert.ok(
    !dialog.style.getPropertyValue("--calendar-bar-color"),
    "Should not have a bar color set without a loaded event"
  );
});

add_task(async function test_calendarDailogName() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  const nameElement = dialog.querySelector(".calendar-name");

  await new Promise(requestAnimationFrame);

  Assert.equal(
    nameElement.textContent,
    "TB CAL TEST",
    "Dialog has correct calendar name"
  );

  resetDialog();
  Assert.equal(nameElement.textContent, "", "Calendar name gets cleared");

  dialog.close();
});

add_task(async function test_calendarDailogTitleTooltip() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  const titleElement = dialog.querySelector(".calendar-dialog-title");

  await new Promise(requestAnimationFrame);

  Assert.equal(
    titleElement.title,
    `TB CAL TEST - ${calendarEvent.title}`,
    "Dialog has correct calendar title tooltip"
  );

  resetDialog();
  Assert.equal(titleElement.title, "", "Calendar title tooltop gets cleared");

  dialog.close();
});

add_task(async function test_dialogReminders() {
  const remindersRow = dialog.querySelector("calendar-dialog-reminders-row");
  const reminderLabel = remindersRow.querySelector("#reminderCount");
  const reminderList = remindersRow.querySelector("#reminderList");

  const hourReminder = createAlarmFromDuration("-PT1H");
  const alarms = [hourReminder];
  const oneReminder = await createEvent({
    name: "One Alarm",
    calendar,
    offset: 7,
    alarms,
  });
  dialog.setCalendarEvent(oneReminder);
  await dialog.show();

  await BrowserTestUtils.waitForMutationCondition(
    reminderList,
    {
      childList: true,
      subtree: true,
    },
    () =>
      reminderList.childNodes.length == 1 &&
      reminderList.childNodes[0].textContent == hourReminder.toString()
  );
  let fluentData = document.l10n.getAttributes(reminderLabel);

  Assert.equal(
    fluentData.id,
    "calendar-dialog-reminder-count",
    "Reminder count label should be set"
  );

  Assert.equal(
    fluentData.args.count,
    1,
    "Reminder count label should have the right count"
  );

  const dayReminder = createAlarmFromDuration("-P1D");
  const sixDayReminder = createAlarmFromDuration("-P6D");
  alarms.push(sixDayReminder);
  alarms.push(dayReminder);

  // Setting multiple reminders should show the load more text.
  const multipleReminders = await createEvent({
    name: "Multiple Alarms",
    calendar,
    offset: 7,
    alarms,
  });

  dialog.setCalendarEvent(multipleReminders);
  await dialog.show();

  await BrowserTestUtils.waitForMutationCondition(
    reminderList,
    {
      childList: true,
      subtree: true,
    },
    () => reminderList.childNodes.length == 3
  );

  fluentData = document.l10n.getAttributes(reminderLabel);
  Assert.equal(
    fluentData.args.count,
    3,
    "Reminder count label should have the right count"
  );

  // Reminders should be in sequential order.
  Assert.equal(
    reminderList.childNodes[0].textContent,
    hourReminder.toString(),
    "First reminder should be in correct order"
  );
  Assert.equal(
    reminderList.childNodes[1].textContent,
    dayReminder.toString(),
    "Second reminder should be in correct order"
  );
  Assert.equal(
    reminderList.childNodes[2].textContent,
    sixDayReminder.toString(),
    "Third reminder should be in correct order"
  );

  resetDialog();
  await BrowserTestUtils.waitForMutationCondition(
    reminderList,
    {
      childList: true,
      subtree: true,
    },
    () => reminderList.childNodes.length == 0
  );

  fluentData = document.l10n.getAttributes(reminderLabel);
  Assert.equal(
    fluentData.args.count,
    0,
    "Reminder count label should have the right count"
  );
});

add_task(async function test_toggleRowVisibilty() {
  let calendarEventData = {
    location: "foobar",
    name: "Physical location",
    description: "Foo",
    categories: ["TEST"],
    attachments: ["https://example.com/"],
    calendar,
  };
  let calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();

  // Test row visibility.
  const descriptionRow = dialog.querySelector("#descriptionRow");
  const calendarPlainTextDescription = dialog.querySelector(
    "#expandingDescription .plain-text-description"
  );
  const categoriesRow = dialog.querySelector("calendar-dialog-categories");
  const locationRow = dialog.querySelector("#locationRow");
  const attachmentsRow = dialog.querySelector("#attachmentsRow");

  // Wait for calendar dialog data to be updated.
  await BrowserTestUtils.waitForMutationCondition(
    calendarPlainTextDescription,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => calendarPlainTextDescription.textContent.trim()
  );

  Assert.ok(
    BrowserTestUtils.isVisible(descriptionRow),
    "Description row should be visible"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(categoriesRow),
    "Categories row should be visible"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(locationRow),
    "Location row should be visible"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(attachmentsRow),
    "Attachments row should be visible"
  );

  const descriptionEventPromise = BrowserTestUtils.waitForEvent(
    descriptionRow.querySelector("calendar-dialog-description-row"),
    "toggleRowVisibility"
  );
  const categoriesEventPromise = BrowserTestUtils.waitForEvent(
    categoriesRow,
    "toggleRowVisibility"
  );

  // Remove event properties to hide the rows.
  calendarEventData = {
    name: "Physical location",
    calendar,
  };
  calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();

  // The toggleRowVisibility event should have fired from each component.
  await descriptionEventPromise;
  await categoriesEventPromise;

  Assert.ok(
    BrowserTestUtils.isHidden(descriptionRow),
    "Description row should be hidden"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(categoriesRow),
    "Categories row should be hidden"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(locationRow),
    "Location row should be hidden"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(attachmentsRow),
    "Attachments row should be hidden"
  );

  resetDialog();
});

add_task(async function test_joinMeetingButton() {
  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();
  const calendarPlainTextDescription = dialog.querySelector(
    "#expandingDescription .plain-text-description"
  );
  const joinMeetingButton = dialog.querySelector("#joinMeeting");

  // Wait for description text to be updated.
  await BrowserTestUtils.waitForMutationCondition(
    calendarPlainTextDescription,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => calendarPlainTextDescription.textContent.trim()
  );

  Assert.ok(
    BrowserTestUtils.isHidden(joinMeetingButton),
    "Join meeting button should be hidden"
  );

  // Setting an event with a meeting link in the description should show the
  // join meeting button.
  const meetingEvent = await createEvent({
    name: "Meeting Event",
    calendar,
    description: "https://test.zoom.us/wc/join/12345",
  });
  dialog.setCalendarEvent(meetingEvent);
  await dialog.show();

  // Wait for description text to be updated.
  await BrowserTestUtils.waitForMutationCondition(
    calendarPlainTextDescription,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => calendarPlainTextDescription.textContent.trim()
  );

  Assert.ok(
    BrowserTestUtils.isVisible(joinMeetingButton),
    "Join meeting button should be visible"
  );

  const loadPromise = MockExternalProtocolService.promiseLoad();
  const joinButtonClickedPromise = BrowserTestUtils.waitForEvent(
    joinMeetingButton,
    "click"
  );
  EventUtils.synthesizeMouseAtCenter(
    joinMeetingButton,
    {},
    browser.contentWindow
  );

  await joinButtonClickedPromise;
  Assert.equal(
    await loadPromise,
    "https://test.zoom.us/wc/join/12345",
    "Should load meeting url"
  );

  resetDialog();
});

add_task(async function test_joinMeetingButtonUsesConference() {
  const conferenceUrl = "https://meet.example.com/room-1";
  const zoomUrl = "https://test.zoom.us/wc/join/12345";
  const phoneConference = "tel:+1-412-555-0123";
  const invalidConference = "not a url";
  const protocolService = Cc[
    "@mozilla.org/uriloader/external-protocol-service;1"
  ].getService(Ci.nsIExternalProtocolService);
  const handlerStub = sinon
    .stub(protocolService.wrappedJSObject, "externalProtocolHandlerExists")
    .callsFake(scheme => scheme == "tel");
  const cases = [
    {
      name: "a CONFERENCE URL",
      conferenceUrls: [conferenceUrl],
      description: "",
      expected: conferenceUrl,
    },
    {
      name: "the first of two CONFERENCE URLs",
      conferenceUrls: [conferenceUrl, "https://meet.example.com/room-2"],
      description: zoomUrl,
      expected: conferenceUrl,
    },
    {
      name: "a CONFERENCE URL over a description link",
      conferenceUrls: [conferenceUrl],
      description: zoomUrl,
      expected: conferenceUrl,
    },
    {
      name: "a tel: CONFERENCE over a description link",
      conferenceUrls: [phoneConference],
      description: zoomUrl,
      expected: phoneConference,
    },
    {
      name: "a description link for a CONFERENCE scheme without a handler",
      conferenceUrls: ["zoommtg://zoom.us/join?confno=123456789"],
      description: zoomUrl,
      expected: zoomUrl,
    },
    {
      name: "a description link for an invalid CONFERENCE",
      conferenceUrls: [invalidConference],
      description: zoomUrl,
      expected: zoomUrl,
    },
    {
      name: "a description link when the first CONFERENCE is invalid",
      conferenceUrls: [invalidConference, conferenceUrl],
      description: zoomUrl,
      expected: zoomUrl,
    },
    {
      name: "a description link for a data: CONFERENCE",
      conferenceUrls: ["data:text/plain,Dial in on 555-0123"],
      description: zoomUrl,
      expected: zoomUrl,
    },
    {
      name: "a description link for a blocked CONFERENCE scheme",
      conferenceUrls: ["webcal://meet.example.com/calendar.ics"],
      description: zoomUrl,
      expected: zoomUrl,
    },
    {
      name: "no link",
      conferenceUrls: [invalidConference],
      description: "",
      expected: null,
    },
  ];
  const joinMeetingButton = dialog.querySelector("#joinMeeting");

  for (const { name, conferenceUrls, description, expected } of cases) {
    const original = await createEvent({
      name: "Conference Event",
      calendar,
      description,
    });

    const event = original.clone();
    const conferences = conferenceUrls.map(url => {
      const conference = cal.icsService.createIcalProperty("CONFERENCE");
      conference.value = url;

      return conference;
    });

    event.setIcalProperties("CONFERENCE", conferences);
    await calendar.modifyItem(event, original);

    dialog.setCalendarEvent(event);
    await dialog.show();

    if (!expected) {
      Assert.ok(
        BrowserTestUtils.isHidden(joinMeetingButton),
        `The join meeting button should be hidden for ${name}`
      );
    } else {
      Assert.ok(
        BrowserTestUtils.isVisible(joinMeetingButton),
        `The join meeting button should be visible for ${name}`
      );

      const loadPromise = MockExternalProtocolService.promiseLoad();
      EventUtils.synthesizeMouseAtCenter(
        joinMeetingButton,
        {},
        browser.contentWindow
      );
      const loadedUrl = await loadPromise;

      Assert.equal(
        loadedUrl,
        expected,
        `The join meeting button should open the expected URL for ${name}`
      );
    }

    resetDialog();
  }

  handlerStub.restore();
});

add_task(async function test_dialogAttachmentsSubview() {
  const subviewManager = dialog.querySelector(
    "calendar-dialog-subview-manager"
  );
  const calEvent = await createEvent({
    attachments: ["https://example.com/"],
    calendar,
  });
  dialog.setCalendarEvent(calEvent);
  await dialog.show();
  subviewManager.showSubview("calendarAttachmentsSubview");
  const list = dialog.querySelector(
    "#calendarAttachmentsList .attachments-list"
  );

  await BrowserTestUtils.waitForMutationCondition(
    list,
    {
      subtree: true,
      childList: true,
    },
    () => list.childElementCount > 0
  );

  Assert.equal(list.childElementCount, 1, "Should have one attachment");
  Assert.equal(
    list.children[0].getAttribute("url"),
    "https://example.com/",
    "Should pass url to attachment"
  );
  Assert.equal(
    list.children[0].getAttribute("label"),
    "https://example.com/",
    "Should pass url as label"
  );
  Assert.equal(
    list.children[0].getAttribute("icon"),
    "moz-icon://dummy.html",
    "Should show an icon for the attachment"
  );

  resetDialog();

  dialog.setCalendarEvent(calendarEvent);

  await dialog.show();
  subviewManager.showSubview("calendarAttachmentsSubview");

  await BrowserTestUtils.waitForMutationCondition(
    list,
    {
      subtree: true,
      childList: true,
    },
    () => list.childElementCount == 0
  );

  Assert.equal(list.childElementCount, 0, "Should have no attachments");
});

add_task(async function test_dialogAttachmentsRow() {
  const subviewManager = dialog.querySelector(
    "calendar-dialog-subview-manager"
  );
  const row = dialog.querySelector("#attachmentsRow");
  const calEvent = await createEvent({
    attachments: ["https://example.com/", "https://example.org/"],
    calendar,
  });
  dialog.setCalendarEvent(calEvent);
  await dialog.show();
  await BrowserTestUtils.waitForAttributeRemoval("hidden", row);

  const rowAttributes = document.l10n.getAttributes(
    row.querySelector(".row-label")
  );

  Assert.deepEqual(
    rowAttributes,
    {
      id: "calendar-dialog-attachments-summary-label",
      args: {
        count: 2,
      },
    },
    "Should update the l10n attributes of the row label"
  );

  const subviewChanged = BrowserTestUtils.waitForEvent(
    dialog,
    "subviewchanged",
    true
  );
  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector("#expandAttachments"),
    {},
    browser.contentWindow
  );
  await subviewChanged;

  Assert.ok(
    !subviewManager.isDefaultSubviewVisible(),
    "Should have switched to a different subview on click"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(
      dialog.querySelector("#calendarAttachmentsSubview")
    ),
    "Attachments subview should be visible"
  );

  const rowHidden = BrowserTestUtils.waitForAttribute("hidden", row);

  resetDialog();

  info("Waiting for attachment row to be hidden...");
  await rowHidden;
});

add_task(async function testAttendeesRowVisibility() {
  calendar.setProperty(
    "organizerId",
    cal.email.prependMailTo("john@example.com")
  );

  const calendarEventData = {
    location: "foobar",
    name: "Physical location",
    description: "Foo",
    categories: ["TEST"],
    calendar,
    attendees: [
      {
        commonName: "",
        id: "mailto:john@example.com",
        role: "REQ-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
    ],
    isEvent: () => true,
  };
  let calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();

  const attendeesRow = dialog.querySelector("calendar-dialog-attendees-row");

  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(attendeesRow),
    "Attendees row should be visible"
  );

  resetDialog();

  calendarEventData.attendees = [];
  calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();

  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isHidden(attendeesRow),
    "Attendees row should be hidden"
  );

  // Clean up.
  calendar.setProperty("organizerId", "");
  resetDialog();
});

add_task(async function testAttendeesRowData() {
  const email = "john@example.com";
  const event = await createEvent({
    calendar,
    attendees: [{ id: `mailto:${email}` }],
  });
  dialog.setCalendarEvent(event);
  await dialog.show();

  const attendeesList = dialog.querySelector(
    "calendar-dialog-attendees-row .attendees-list"
  );
  const attendee = await BrowserTestUtils.waitForMutationCondition(
    attendeesList,
    { childList: true },
    list => list.querySelector("calendar-dialog-attendee"),
    { msg: "The attendee should be displayed in the list" }
  );

  Assert.equal(
    attendee.shadowRoot.querySelector(".attendee-primary").textContent,
    email,
    "The primary field should show the attendee's email address"
  );

  resetDialog();
});

add_task(async function testAttendeesRowOrganizer() {
  const attendeesRow = dialog.querySelector(
    `calendar-dialog-attendees-row:not([type="full"])`
  );
  const attendeesList = attendeesRow.querySelector(".attendees-list");

  const organizer = new CalAttendee();
  organizer.id = "mailto:organizer@example.com";
  organizer.commonName = "Event Organizer";
  organizer.isOrganizer = true;

  // An organizer who isn't also an attendee should still be displayed.
  let event = await createEvent({
    name: "Organizer only",
    calendar,
  });

  let modifiedEvent = event.clone();
  modifiedEvent.organizer = organizer;
  event = await calendar.modifyItem(modifiedEvent, event);

  dialog.setCalendarEvent(event);
  await dialog.show();

  await TestUtils.waitForCondition(
    () => attendeesList.querySelectorAll("li").length == 1,
    "The organizer should be displayed in the attendee list"
  );

  let attendeeRoot = attendeesList.querySelector(
    "calendar-dialog-attendee"
  ).shadowRoot;
  Assert.equal(
    attendeeRoot.querySelector(".attendee-primary").textContent,
    "Event Organizer",
    "The primary field should show the organizer's name"
  );
  Assert.equal(
    document.l10n.getAttributes(attendeeRoot.querySelector(".attendee-label"))
      .id,
    "calendar-dialog-attendee-organizer",
    "Should identify the attendee as the organizer"
  );
  Assert.ok(
    BrowserTestUtils.isHidden(attendeeRoot.querySelector(".attendee-rsvp")),
    "Should not display a participation status for an organizer who isn't an attendee"
  );

  resetDialog();

  // If the organizer is also an attendee, don't display them twice. Use
  // different casing to ensure IDs are compared case-insensitively.
  const organizerWithDifferentCase = organizer.clone();
  organizerWithDifferentCase.id = "MAILTO:ORGANIZER@EXAMPLE.COM";

  event = await createEvent({
    name: "Organizer and attendee",
    calendar,
    attendees: [
      {
        id: "mailto:organizer@example.com",
        commonName: "Event Organizer",
        role: "REQ-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
    ],
  });

  modifiedEvent = event.clone();
  modifiedEvent.organizer = organizerWithDifferentCase;
  event = await calendar.modifyItem(modifiedEvent, event);

  dialog.setCalendarEvent(event);
  await dialog.show();

  await TestUtils.waitForCondition(
    () => attendeesList.querySelectorAll("li").length == 1,
    "The organizer who is also an attendee should be displayed once"
  );

  attendeeRoot = attendeesList.querySelector(
    "calendar-dialog-attendee"
  ).shadowRoot;

  Assert.equal(
    document.l10n.getAttributes(attendeeRoot.querySelector(".attendee-label"))
      .id,
    "calendar-dialog-attendee-organizer",
    "The role label should identify the attendee as the organizer"
  );
  Assert.equal(
    document.l10n.getAttributes(attendeeRoot.querySelector(".attendee-rsvp"))
      .id,
    "calendar-dialog-icon-attending",
    "The RSVP icon should show that the organizer is attending"
  );

  const storedEvent = await calendar.getItem(event.id);
  const storedAttendee = storedEvent.getAttendeeById(
    "mailto:organizer@example.com"
  );

  Assert.ok(
    !storedAttendee.isOrganizer,
    "Displaying the organizer should not modify the stored event attendee"
  );

  resetDialog();
});

add_task(async function testAttendeesRowExpandButton() {
  calendar.setProperty(
    "organizerId",
    cal.email.prependMailTo("john@example.com")
  );

  const calendarEventData = {
    location: "foobar",
    name: "Physical location",
    description: "Foo",
    categories: ["TEST"],
    calendar,
    attendees: [
      {
        commonName: "",
        id: "mailto:john@example.com",
        role: "OPT-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
      {
        commonName: "",
        id: "mailto:john2@example.com",
        role: "OPT-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
      {
        commonName: "",
        id: "mailto:john3@example.com",
        role: "OPT-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
      {
        commonName: "",
        id: "mailto:john4@example.com",
        role: "OPT-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
    ],
    isEvent: () => true,
  };
  const calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();

  const attendeesRow = dialog.querySelector(
    `calendar-dialog-attendees-row:not([type="full"])`
  );

  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(attendeesRow),
    "Attendees row should be visible"
  );

  Assert.ok(
    BrowserTestUtils.isVisible(dialog.querySelector("#expandAttendees")),
    "Expand attendees button should be visible"
  );

  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector("#expandAttendees"),
    {},
    browser.contentWindow
  );

  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isHidden(attendeesRow),
    "Inline attendees row should be hidden"
  );

  Assert.ok(
    BrowserTestUtils.isVisible(
      dialog.querySelector(`calendar-dialog-attendees-row[type="full"]`)
    ),
    "Attendees row subview should be visible"
  );

  // Clean up.
  calendar.setProperty("organizerId", "");
  resetDialog();
});

add_task(async function testAttendeesRowExpandButtonHiddenTooFewAttendees() {
  calendar.setProperty(
    "organizerId",
    cal.email.prependMailTo("john@example.com")
  );

  const calendarEventData = {
    location: "foobar",
    name: "Physical location",
    description: "Foo",
    categories: ["TEST"],
    calendar,
    attendees: [
      {
        commonName: "",
        id: "mailto:john@example.com",
        role: "OPT-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
      {
        commonName: "",
        id: "mailto:john2@example.com",
        role: "OPT-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
    ],
    isEvent: () => true,
  };
  const calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();

  const attendeesRow = dialog.querySelector("calendar-dialog-attendees-row");

  await TestUtils.waitForCondition(
    () => BrowserTestUtils.isVisible(attendeesRow),
    "Attendees row should be visible"
  );

  Assert.ok(
    BrowserTestUtils.isHidden(dialog.querySelector("#expandAttendees")),
    "Expand attendees button should be hidden"
  );
});

add_task(async function test_attendeeResponseStatus() {
  // We set the calendar organizer as the same email as the attendee below.
  calendar.setProperty(
    "organizerId",
    cal.email.prependMailTo("john@example.com")
  );

  const acceptanceWidget = dialog.querySelector("calendar-dialog-acceptance");
  let statusPromise = BrowserTestUtils.waitForAttribute(
    "status",
    acceptanceWidget
  );

  const attendees = [
    {
      commonName: "",
      id: "mailto:john@example.com",
      role: "CHAIR",
      participationStatus: "ACCEPTED",
      isOrganizer: true,
    },
  ];
  const calendarEventData = {
    name: "Physical location",
    calendar,
    attendees,
    isEvent: () => true,
  };

  let calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  dialog.show();
  await statusPromise;

  // Acceptance widget should have a status attribute now.
  Assert.equal(
    acceptanceWidget.getAttribute("status"),
    "ACCEPTED",
    "Acceptance widget should have ACCEPTED as status attribute value"
  );
  Assert.equal(
    acceptanceWidget.shadowRoot.querySelector("input:checked").value,
    "ACCEPTED",
    "Going should be checked in the acceptance widget"
  );

  attendees[0].participationStatus = "NEEDS-ACTION";
  calendarEventData.attendees = attendees;

  statusPromise = BrowserTestUtils.waitForAttribute("status", acceptanceWidget);

  calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  dialog.show();
  await statusPromise;

  Assert.equal(
    acceptanceWidget.getAttribute("status"),
    "NEEDS-ACTION",
    "Acceptance widget should have NEEDS-ACTION as status attribute value"
  );
  Assert.ok(
    !acceptanceWidget.shadowRoot.querySelector("input:checked"),
    "There shouldn't be any response checked in the acceptance widget"
  );

  // Clean up.
  calendar.setProperty("organizerId", "");
  resetDialog();
});

add_task(async function test_userAttendanceResponse() {
  // We set the calendar organizer as the same email as the attendee below.
  calendar.setProperty(
    "organizerId",
    cal.email.prependMailTo("john@example.com")
  );

  const acceptanceWidget = dialog.querySelector("calendar-dialog-acceptance");
  let statusPromise = BrowserTestUtils.waitForAttribute(
    "status",
    acceptanceWidget
  );

  const calendarEventData = {
    name: "Physical location",
    calendar,
    attendees: [
      {
        commonName: "",
        id: "mailto:john@example.com",
        role: "CHAIR",
        participationStatus: "ACCEPTED",
        isOrganizer: true,
      },
    ],
    isEvent: () => true,
  };

  const calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();
  await statusPromise;

  // Acceptance widget should have "going" checked.
  Assert.equal(
    acceptanceWidget.shadowRoot.querySelector("input:checked").value,
    "ACCEPTED",
    "Going should be checked in the acceptance widget"
  );

  browser.contentWindow.doTransaction = async (
    action,
    newEvent,
    targetCalendar,
    oldEvent,
    listeners
  ) => {
    Assert.equal(action, "modify", "Transaction should be of the correct type");
    listeners.onTransactionComplete(newEvent.clone());
  };

  // Clicking "maybe" should fire setEventResponse and update the status attribute of
  // the acceptance widget.
  const setEventReponseEvent = BrowserTestUtils.waitForEvent(
    acceptanceWidget,
    "setEventResponse"
  );
  statusPromise = BrowserTestUtils.waitForAttribute("status", acceptanceWidget);
  await new Promise(resolve => setTimeout(resolve));
  const maybeLabel =
    acceptanceWidget.shadowRoot.querySelector('label[for="maybe"]');
  maybeLabel.scrollIntoView({ block: "nearest", behavior: "instant" });
  EventUtils.synthesizeMouseAtCenter(maybeLabel, {}, browser.contentWindow);
  await setEventReponseEvent;
  await statusPromise;
  Assert.equal(
    acceptanceWidget.getAttribute("status"),
    "TENTATIVE",
    "Acceptance widget should have TENTATIVE as status attribute value"
  );
  Assert.equal(
    acceptanceWidget.shadowRoot.querySelector("input:checked").value,
    "TENTATIVE",
    "Maybe should be checked in the acceptance widget"
  );

  delete browser.contentWindow.doTransaction;

  // Clean up.
  calendar.setProperty("organizerId", "");
  resetDialog();
});

add_task(async function test_userAttendanceResponsePreservesOrganizer() {
  // We set the calendar organizer as the same email as the attendee below.
  calendar.setProperty(
    "organizerId",
    cal.email.prependMailTo("john@example.com")
  );

  const acceptanceWidget = dialog.querySelector("calendar-dialog-acceptance");
  let statusPromise = BrowserTestUtils.waitForAttribute(
    "status",
    acceptanceWidget
  );

  const organizer = new CalAttendee();
  organizer.id = "mailto:organizer@example.com";

  const calendarEventData = {
    name: "Physical location",
    calendar,
    organizer,
    attendees: [
      {
        commonName: "",
        id: "mailto:john@example.com",
        role: "REQ-PARTICIPANT",
        participationStatus: "ACCEPTED",
        isOrganizer: false,
      },
    ],
    isEvent: () => true,
  };

  const calEvent = await createEvent(calendarEventData);
  dialog.setCalendarEvent(calEvent);
  await dialog.show();
  await statusPromise;

  // Acceptance widget should have "going" checked.
  Assert.equal(
    acceptanceWidget.shadowRoot.querySelector("input:checked").value,
    "ACCEPTED",
    "Going should be checked in the acceptance widget"
  );

  browser.contentWindow.doTransaction = async (
    action,
    newEvent,
    targetCalendar,
    oldEvent,
    listeners
  ) => {
    Assert.equal(action, "modify", "Transaction should be of the correct type");
    listeners.onTransactionComplete(newEvent.clone());
  };

  // Clicking "maybe" should fire setEventResponse and update the status attribute of
  // the acceptance widget.
  const setEventReponseEvent = BrowserTestUtils.waitForEvent(
    acceptanceWidget,
    "setEventResponse"
  );
  statusPromise = BrowserTestUtils.waitForAttribute("status", acceptanceWidget);
  await new Promise(resolve => setTimeout(resolve));
  const maybeLabel =
    acceptanceWidget.shadowRoot.querySelector('label[for="maybe"]');
  maybeLabel.scrollIntoView({ block: "nearest", behavior: "instant" });
  EventUtils.synthesizeMouseAtCenter(maybeLabel, {}, browser.contentWindow);
  await setEventReponseEvent;
  await statusPromise;
  Assert.equal(
    acceptanceWidget.getAttribute("status"),
    "TENTATIVE",
    "Acceptance widget should have TENTATIVE as status attribute value"
  );

  const attendeesRow = dialog.querySelector("calendar-dialog-attendees-row");
  await TestUtils.waitForTick();

  Assert.equal(
    attendeesRow.querySelectorAll(".attendees-list li").length,
    2,
    "Should still have two attendees"
  );

  delete browser.contentWindow.doTransaction;

  // Clean up.
  calendar.setProperty("organizerId", "");
  resetDialog();
});

add_task(async function test_calendarDialogMenu() {
  const title = dialog.querySelector(".calendar-dialog-title");
  const menu = dialog.querySelector("menupopup");

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();

  await BrowserTestUtils.waitForMutationCondition(
    title,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => title.textContent == calendarEvent.title
  );

  Assert.ok(
    BrowserTestUtils.isHidden(menu),
    "The menupopup should initially be hidden"
  );

  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector(".menu-button"),
    {},
    browser.contentWindow
  );

  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  Assert.ok(
    BrowserTestUtils.isVisible(menu),
    "The menupopup should visible after clicking menu button"
  );

  menu.hidePopup();
  await BrowserTestUtils.waitForPopupEvent(menu, "hidden");

  // Clean up.
  resetDialog();
});

add_task(async function test_calendarDialogDeleteEvent() {
  const title = dialog.querySelector(".calendar-dialog-title");
  const menu = dialog.querySelector("menupopup");

  dialog.setCalendarEvent(calendarEvent);
  await dialog.show();

  await BrowserTestUtils.waitForMutationCondition(
    title,
    {
      subtree: true,
      childList: true,
      characterData: true,
    },
    () => title.textContent == calendarEvent.title
  );

  Assert.ok(
    BrowserTestUtils.isHidden(menu),
    "The menupopup should initially be hidden"
  );

  EventUtils.synthesizeMouseAtCenter(
    dialog.querySelector(".menu-button"),
    {},
    browser.contentWindow
  );

  await BrowserTestUtils.waitForPopupEvent(menu, "shown");

  Assert.ok(
    BrowserTestUtils.isVisible(menu),
    "The menupopup should be visible after clicking menu button"
  );

  const deleteEventPromise = BrowserTestUtils.waitForEvent(
    dialog,
    "command",
    true
  );

  menu.activateItem(menu.querySelector("#deleteEvent"));
  await deleteEventPromise;

  // Clean up.
  resetDialog();
});

add_task(async function test_calendarDialogUpdateEventMultipleTimes() {
  // We set the calendar organizer as the same email as the attendee below.
  calendar.setProperty(
    "organizerId",
    cal.email.prependMailTo("john@example.com")
  );
  const calendarEventData = {
    name: "Physical location",
    calendar,
    attendees: [
      {
        commonName: "",
        id: "mailto:john@example.com",
        role: "CHAIR",
        participationStatus: "ACCEPTED",
        isOrganizer: true,
      },
    ],
    isEvent: () => true,
  };

  const calEvent = await createEvent(calendarEventData);
  let currentEvent = calEvent;
  let eventUpdate = Promise.withResolvers();
  dialog.setCalendarEvent(
    currentEvent,
    async (newEvent, targetCalendar, oldEvent, listeners) => {
      Assert.strictEqual(
        oldEvent,
        currentEvent,
        "Should pass in the current event as old event"
      );
      Assert.notEqual(
        newEvent,
        oldEvent,
        "New event should be a different event instance"
      );
      Assert.equal(
        targetCalendar,
        oldEvent.calendar,
        "Should be acting on the same calendar still"
      );
      Assert.equal(typeof listeners, "object", "Should get a listeners object");

      // Update the current event to one generated by this callback.
      currentEvent = newEvent.clone();
      listeners.onTransactionComplete(currentEvent);
      eventUpdate.resolve();
      eventUpdate = Promise.withResolvers();
      info("end of handle update");
    }
  );
  await dialog.show();

  info("Update status to TENTATIVE");
  let updatePromise = eventUpdate.promise;
  const dialogUpdated = BrowserTestUtils.waitForAttribute(
    "status",
    dialog.querySelector("calendar-dialog-acceptance"),
    "TENTATIVE"
  );
  dialog.handleEvent({
    type: "setEventResponse",
    detail: { status: "TENTATIVE" },
  });
  info("Waiting for update...");
  await updatePromise;
  info("Waiting for state to be reflected in dialog...");
  await dialogUpdated;

  info("Update status to ACCEPTED");
  updatePromise = eventUpdate.promise;
  const dialogStateReset = BrowserTestUtils.waitForAttribute(
    "status",
    dialog.querySelector("calendar-dialog-acceptance"),
    "ACCEPTED"
  );
  dialog.handleEvent({
    type: "setEventResponse",
    detail: { status: "ACCEPTED" },
  });
  info("Waiting for update...");
  await updatePromise;
  // Let the update handling complete.
  await dialogStateReset;

  calendar.setProperty("organizerId", "");
  resetDialog();
});

add_task(async function test_calendarDialogNewReminder() {
  const remindersRow = dialog.querySelector("calendar-dialog-reminders-row");
  const reminderLabel = remindersRow.querySelector("#reminderCount");
  const reminderList = remindersRow.querySelector("#reminderList");

  const hourReminder = createAlarmFromDuration("-PT1H");
  const twoHoursReminder = createAlarmFromDuration("-PT2H");
  const alarms = [hourReminder];
  const oneReminder = await createEvent({
    name: "One Alarm",
    calendar,
    offset: 7,
    alarms,
  });
  dialog.setCalendarEvent(
    oneReminder,
    async (newEvent, targetCalendar, oldEvent, listeners) => {
      Assert.strictEqual(
        oldEvent,
        oneReminder,
        "Should pass in the current event as old event"
      );
      Assert.notEqual(
        newEvent,
        oldEvent,
        "New event should be a different event instance"
      );
      Assert.equal(
        targetCalendar,
        oldEvent.calendar,
        "Should be acting on the same calendar still"
      );
      Assert.equal(typeof listeners, "object", "Should get a listeners object");

      const newAlarms = newEvent.getAlarms();
      Assert.equal(newAlarms.length, 2, "Should have two reminders");
      Assert.equal(
        newAlarms[1].action,
        "DISPLAY",
        "Should choose the display action"
      );
      Assert.equal(
        newAlarms[1].offset.hours,
        2,
        "Reminder should have new offset"
      );
      Assert.equal(
        newAlarms[1].offset.isNegative,
        true,
        "Reminder should be before target"
      );
      Assert.equal(
        newAlarms[1].related,
        Ci.calIAlarm.ALARM_RELATED_START,
        "Reminder should be relative to the start of the event."
      );

      // Update the current event to one generated by this callback.
      const currentEvent = newEvent.clone();
      listeners.onTransactionComplete(currentEvent);
      info("end of handle update");
    }
  );
  await dialog.show();

  const newReminderEvent = new CustomEvent("new-reminder", {
    bubbles: true,
    detail: {
      minutesBefore: 120,
    },
  });
  remindersRow.dispatchEvent(newReminderEvent);

  await BrowserTestUtils.waitForMutationCondition(
    reminderList,
    {
      childList: true,
      subtree: true,
    },
    () => reminderList.childNodes.length == 2,
    {
      msg: "Should show a second reminder",
    }
  );

  const fluentData = document.l10n.getAttributes(reminderLabel);
  Assert.equal(
    fluentData.args.count,
    2,
    "Reminder count label should have the right count"
  );

  // Reminders should be in sequential order.

  Assert.deepEqual(
    Array.from(reminderList.childNodes, node => node.textContent),
    [hourReminder.toString(), twoHoursReminder.toString()],
    "Should display the reminders in add order"
  );

  resetDialog();
});

add_task(async function test_editButtonDisabledState() {
  // Create stubs for cal.acl functions.
  const isCalendarWritableStub = sinon.stub(cal.acl, "isCalendarWritable");
  const userCanModifyItemStub = sinon.stub(cal.acl, "userCanModifyItem");

  const originalCapability = calendar.getProperty(
    "capabilities.events.supported"
  );

  const editButtonCases = [
    {
      writable: true,
      canModify: true,
      supported: true,
      expectedHidden: false,
      message: "Reminders should be editable",
    },
    {
      writable: false,
      canModify: true,
      supported: true,
      expectedHidden: true,
      message: "Reminders aren't editable when not writable",
    },
    {
      writable: true,
      canModify: false,
      supported: true,
      expectedHidden: true,
      message: "Reminders aren't editable when not modifiable",
    },
    {
      writable: true,
      canModify: true,
      supported: false,
      expectedHidden: true,
      message: "Reminders aren't editable when events are not supported",
    },
  ];

  const remindersRow = dialog.querySelector("calendar-dialog-reminders-row");

  const hourReminder = createAlarmFromDuration("-PT1H");
  const alarms = [hourReminder];
  const event = await createEvent({
    name: "One Alarm",
    calendar,
    offset: 7,
    alarms,
  });
  dialog.setCalendarEvent(event);

  // Loop through each test case to test the hidden state of edit button.
  for (const testCase of editButtonCases) {
    isCalendarWritableStub.returns(testCase.writable);
    userCanModifyItemStub.returns(testCase.canModify);

    calendar.setProperty("capabilities.events.supported", testCase.supported);

    await dialog.show();

    Assert.equal(
      remindersRow.disabled,
      testCase.expectedHidden,
      `Reminder row disabled: ${testCase.message}`
    );

    resetDialog();
  }

  // Clean up.
  isCalendarWritableStub.restore();
  userCanModifyItemStub.restore();

  if (originalCapability === null) {
    calendar.deleteProperty("capabilities.events.supported");
  } else {
    calendar.setProperty("capabilities.events.supported", originalCapability);
  }
});

add_task(async function test_updateRemindersFailure() {
  let resolvers = Promise.withResolvers();

  const event = await createEvent({
    name: "Test updating reminders",
    calendar,
    alarms: [createAlarmFromDuration("-PT1H")],
  });
  dialog.setCalendarEvent(event, async () => {
    resolvers.resolve();
    throw new Error("This transaction shall not succeed");
  });

  await dialog.show();

  const remindersRow = dialog.querySelector("calendar-dialog-reminders-row");

  info("Try to clear reminders...");
  const updateEvent = new CustomEvent("update-reminders", {
    bubbles: true,
    detail: {
      reminders: [],
    },
  });
  dialog.dispatchEvent(updateEvent);

  await resolvers.promise;
  // Let the throw actually happen.
  await TestUtils.waitForTick();

  Assert.equal(
    remindersRow.querySelectorAll("li").length,
    1,
    "Should be showing one reminder"
  );

  resolvers = Promise.withResolvers();
  info("Trying once is never, so try again...");
  dialog.dispatchEvent(updateEvent);

  await resolvers.promise;
  // Once again, the actual throw needs to propagate.
  await TestUtils.waitForTick();

  Assert.equal(
    remindersRow.querySelectorAll("li").length,
    1,
    "Should still be showing one reminder"
  );

  resetDialog();
});

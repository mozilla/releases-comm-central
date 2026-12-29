/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { formatDate, formatTime, saveAndCloseItemDialog, setData } = ChromeUtils.importESModule(
  "resource://testing-common/calendar/ItemEditingHelpers.sys.mjs"
);

var { cal } = ChromeUtils.importESModule("resource:///modules/calendar/calUtils.sys.mjs");
var { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");
const { sinon } = ChromeUtils.importESModule("resource://testing-common/Sinon.sys.mjs");

const TITLE1 = "Month View Event";
const TITLE2 = "Month View Event Changed";
const DESC = "Month View Event Description";
const sandbox = sinon.createSandbox();

add_setup(function () {
  document.getElementById("toolbar-menubar").removeAttribute("autohide");
  const calendar = CalendarTestUtils.createCalendar();
  registerCleanupFunction(() => {
    sandbox.restore();
    CalendarTestUtils.removeCalendar(calendar);
  });
});

add_task(async function testMonthView() {
  await CalendarTestUtils.setCalendarView(window, "month");
  await CalendarTestUtils.goToDate(window, 2009, 1, 1);

  // Verify date.
  await TestUtils.waitForCondition(() => {
    const dateLabel = document.querySelector("#month-view td[selected] > calendar-month-day-box");
    return dateLabel && dateLabel.mDate.icalString == "20090101";
  }, "Inspecting the date");

  // Create event.
  // Thursday of 2009-01-05 should be the selected box in the first row with default settings.
  const hour = new Date().getUTCHours(); // Remember time at click.
  let eventBox = CalendarTestUtils.monthView.getDayBox(window, 1, 5);
  let { dialogWindow, iframeWindow, iframeDocument } = await CalendarTestUtils.editNewEvent(
    window,
    eventBox
  );

  // Check that the start time is correct.
  // Next full hour except last hour hour of the day.
  const nextHour = hour == 23 ? hour : (hour + 1) % 24;
  const someDate = cal.dtz.now();
  someDate.resetTo(2009, 0, 5, nextHour, 0, 0, cal.dtz.UTC);

  const startPicker = iframeDocument.getElementById("event-starttime");
  Assert.equal(startPicker._datepicker._inputField.value, formatDate(someDate));
  Assert.equal(startPicker._timepicker._inputField.value, formatTime(someDate));

  // Fill in title, description and calendar.
  await setData(dialogWindow, iframeWindow, {
    title: TITLE1,
    description: DESC,
    calendar: "Test",
  });

  await saveAndCloseItemDialog(dialogWindow);

  // If it was created successfully, it can be opened.
  ({ dialogWindow, iframeWindow } = await CalendarTestUtils.monthView.editItemAt(window, 1, 5, 1));
  // Change title and save changes.
  await setData(dialogWindow, iframeWindow, { title: TITLE2 });
  await saveAndCloseItemDialog(dialogWindow);

  // Check if name was saved.
  let eventName;
  await TestUtils.waitForCondition(() => {
    eventBox = CalendarTestUtils.monthView.getItemAt(window, 1, 5, 1);
    if (!eventBox) {
      return false;
    }
    eventName = eventBox.querySelector(".event-name-label").textContent;
    return eventName == TITLE2;
  }, "event name did not update in time");

  Assert.equal(eventName, TITLE2);

  // Delete event.
  EventUtils.synthesizeMouseAtCenter(eventBox, {}, window);
  eventBox.focus();
  EventUtils.synthesizeKey("KEY_Delete", {}, window);
  await CalendarTestUtils.monthView.waitForNoItemAt(window, 1, 5, 1);

  Assert.ok(true, "Test ran to completion");
});

add_task(async function test_newEventDefaultsFromContextMenu() {
  await using _prefs = await SpecialPowers.prefEnv({
    set: [
      ["calendar.event.createEditDialog.enabled", false],
      ["calendar.item.editInTab", false],
      ["calendar.event.defaultlength", 45],
    ],
  });

  await CalendarTestUtils.setCalendarView(window, "month");
  window.goToDate(cal.createDateTime("20090105"));
  await CalendarTestUtils.ensureViewLoaded(window);

  const now = cal.createDateTime("20090103T100500Z");
  const newEventMenuItem = document.getElementById("calendar-view-context-menu-newevent");
  const dialogOpen = CalendarTestUtils.waitForEventDialog("edit");

  sandbox.stub(cal.dtz, "now").callsFake(() => now.clone());
  newEventMenuItem.doCommand();
  sandbox.restore();

  const dialogWindow = await dialogOpen;
  const { startDate, endDate } = dialogWindow.arguments[0].calendarEvent;

  await BrowserTestUtils.closeWindow(dialogWindow);

  Assert.equal(
    startDate.getInTimezone(cal.dtz.UTC).icalString,
    "20090105T110000Z",
    "New Event should start at the next full hour on the selected day"
  );

  Assert.equal(
    endDate.getInTimezone(cal.dtz.UTC).icalString,
    "20090105T114500Z",
    "New Event should end 45 minutes after the start"
  );
});

add_task(async function testMonthViewManyItems() {
  const calendar = CalendarTestUtils.createCalendar("Many Items", "memory");
  await CalendarTestUtils.setCalendarView(window, "month");
  await CalendarTestUtils.goToDate(window, 2009, 1, 1);

  const addEvent = (title, start = "20090105T100000Z") => {
    const event = new CalEvent();
    event.title = title;
    event.startDate = cal.createDateTime(start);
    event.endDate = cal.createDateTime("20090105T110000Z");
    return calendar.addItem(event);
  };
  const titles = (from, to) =>
    Array.from({ length: to - from + 1 }, (_, i) => `Event ${String(from + i).padStart(2, "0")}`);

  const items = [];
  for (let i = 1; i <= 60; i++) {
    items.push(await addEvent(titles(i, i)[0]));
  }

  const dayBox = CalendarTestUtils.monthView.getDayBox(window, 1, 5);
  const moreButton = dayBox.querySelector(".calendar-item-list-more-button");
  const getTitles = () =>
    CalendarTestUtils.monthView.getItemsAt(window, 1, 5).map(box => box.item.title);

  await TestUtils.waitForCondition(() => getTitles().length == 50, "first batch should render");
  Assert.deepEqual(getTitles(), titles(1, 50), "only the first 50 items should be rendered");
  Assert.ok(BrowserTestUtils.isVisible(moreButton), "more button should be visible");
  await TestUtils.waitForCondition(
    () => moreButton.textContent == "… and 10 more",
    "more button should count the hidden items"
  );

  info("adding an item that sorts first");
  await addEvent("Early", "20090105T090000Z");
  await TestUtils.waitForCondition(() => getTitles()[0] == "Early", "new item should render");
  Assert.deepEqual(
    getTitles(),
    ["Early", ...titles(1, 49)],
    "the last rendered item should be pushed out"
  );
  await TestUtils.waitForCondition(
    () => moreButton.textContent == "… and 11 more",
    "more button should count the pushed out item"
  );

  info("deleting a rendered item");
  await calendar.deleteItem(items[0]);
  await TestUtils.waitForCondition(
    () => getTitles()[1] == "Event 02",
    "deleted item should be removed"
  );
  Assert.deepEqual(
    getTitles(),
    ["Early", ...titles(2, 50)],
    "the first hidden item should be rendered"
  );
  await TestUtils.waitForCondition(
    () => moreButton.textContent == "… and 10 more",
    "more button should no longer count the rendered item"
  );

  info("showing more items");
  moreButton.scrollIntoView({ block: "nearest" });
  EventUtils.synthesizeMouseAtCenter(moreButton, {}, window);
  Assert.deepEqual(getTitles(), ["Early", ...titles(2, 60)], "all items should be rendered");
  Assert.equal(
    document.activeElement.item?.title,
    "Event 51",
    "the first newly shown item should be focused"
  );
  Assert.ok(BrowserTestUtils.isHidden(moreButton), "more button should be hidden");

  info("removing the calendar");
  CalendarTestUtils.removeCalendar(calendar);
  await TestUtils.waitForCondition(() => getTitles().length == 0, "items should be removed");
  Assert.ok(BrowserTestUtils.isHidden(moreButton), "more button should stay hidden");
});

add_task(async function testMonthViewSelectHiddenItem() {
  const calendar = CalendarTestUtils.createCalendar("Many Items", "memory");
  await CalendarTestUtils.setCalendarView(window, "month");
  await CalendarTestUtils.goToDate(window, 2009, 2, 1);

  const items = [];
  for (let i = 1; i <= 110; i++) {
    const event = new CalEvent();
    event.title = `Event ${String(i).padStart(3, "0")}`;
    event.startDate = cal.createDateTime("20090205T100000Z");
    event.endDate = cal.createDateTime("20090205T110000Z");
    items.push(await calendar.addItem(event));
  }

  const dayBox = document.querySelector(`#month-view calendar-month-day-box[month="2"][day="5"]`);
  const moreButton = dayBox.querySelector(".calendar-item-list-more-button");
  const getBoxes = () => [...dayBox.querySelectorAll("calendar-month-day-box-item")];
  await TestUtils.waitForCondition(() => getBoxes().length == 50, "first batch should render");

  document.getElementById("month-view").setSelectedItems([items[74]]);
  Assert.equal(getBoxes().length, 100, "batches up to the selected item should be rendered");
  Assert.ok(
    getBoxes().find(box => box.item.title == "Event 075").selected,
    "the selected item should be rendered as selected"
  );
  await TestUtils.waitForCondition(
    () => moreButton.textContent == "… and 10 more",
    "more button should count the items still not rendered"
  );

  document.getElementById("month-view").setSelectedItems([]);
  CalendarTestUtils.removeCalendar(calendar);
  await TestUtils.waitForCondition(() => getBoxes().length == 0, "items should be removed");
});

add_task(async function testMonthViewStartOfWeek() {
  await CalendarTestUtils.setCalendarView(window, "month");

  // Check the first day of the week is Thursday, set by the test manifest.
  Assert.equal(Services.prefs.getIntPref("calendar.week.start"), 4);

  // Check the view is displayed correctly.
  let labels = document.querySelectorAll("#month-view calendar-day-label");
  Assert.equal(labels.length, 7);
  Assert.deepEqual(
    Array.from(labels, label => label.weekDay),
    [4, 5, 6, 0, 1, 2, 3],
    "week day column days should be correct initially"
  );
  Assert.deepEqual(
    Array.from(labels, label => label.firstElementChild.value),
    ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"],
    "week day column labels should be correct initially"
  );
  Assert.deepEqual(
    Array.from(labels, label => label.lastElementChild.value),
    ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"],
    "week day column labels should be correct initially"
  );

  // Change the first day of the week to Monday.
  await SpecialPowers.pushPrefEnv({
    set: [["calendar.week.start", 1]],
  });

  // Check the view is updated correctly.
  labels = document.querySelectorAll("#month-view calendar-day-label");
  Assert.equal(labels.length, 7);
  Assert.deepEqual(
    Array.from(labels, label => label.weekDay),
    [1, 2, 3, 4, 5, 6, 0],
    "week day column days should have been rearranged"
  );
  Assert.deepEqual(
    Array.from(labels, label => label.firstElementChild.value),
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    "week day column labels should have been updated"
  );
  Assert.deepEqual(
    Array.from(labels, label => label.lastElementChild.value),
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    "week day column labels should have been updated"
  );

  // Reset the first day of the week to Thursday.
  await SpecialPowers.pushPrefEnv({
    set: [["calendar.week.start", 4]],
  });

  // Check the view is updated correctly.
  labels = document.querySelectorAll("#month-view calendar-day-label");
  Assert.equal(labels.length, 7);
  Assert.deepEqual(
    Array.from(labels, label => label.weekDay),
    [4, 5, 6, 0, 1, 2, 3],
    "week day column days should have been rearranged"
  );
  Assert.deepEqual(
    Array.from(labels, label => label.firstElementChild.value),
    ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"],
    "week day column labels should have been updated"
  );
  Assert.deepEqual(
    Array.from(labels, label => label.lastElementChild.value),
    ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"],
    "week day column labels should have been updated"
  );

  const expectedTodayColumn = [3, 4, 5, 6, 0, 1, 2][new Date().getUTCDay()];
  for (let i = 0; i < 7; i++) {
    if (i == expectedTodayColumn) {
      Assert.equal(
        labels[i].getAttribute("relation"),
        "today",
        `column ${i} should have the "today" relation`
      );
      Assert.equal(
        labels[i].firstElementChild.getAttribute("relation"),
        "today",
        `column ${i} should have the "today" relation`
      );
      Assert.equal(
        labels[i].lastElementChild.getAttribute("relation"),
        "today",
        `column ${i} should have the "today" relation`
      );
    } else {
      Assert.ok(
        !labels[i].hasAttribute("relation"),
        `column ${i} should not have the "today" relation`
      );
      Assert.ok(
        !labels[i].firstElementChild.hasAttribute("relation"),
        `column ${i} should not have the "today" relation`
      );
      Assert.ok(
        !labels[i].lastElementChild.hasAttribute("relation"),
        `column ${i} should not have the "today" relation`
      );
    }
  }
});

add_task(async function testMonthViewWorkDayHighlight() {
  // The test configuration sets Wednesday and Saturday as days off, so they
  // should have the weekend background.
  await CalendarTestUtils.setCalendarView(window, "month");
  await CalendarTestUtils.goToDate(window, 2022, 4, 10);

  for (let r = 1; r <= 4; r++) {
    for (let c = 1; c <= 7; c++) {
      const isDayOff = [3, 7].includes(c);
      const container = CalendarTestUtils.monthView.getDayBox(window, r, c);
      Assert.equal(
        container.classList.contains("calendar-month-day-box-day-off"),
        isDayOff,
        `the day at row ${r}, column ${c} ${isDayOff ? "should" : "should not"} be highlighted as day off`
      );
    }
  }
});

add_task(async function testMonthViewNavbar() {
  await CalendarTestUtils.setCalendarView(window, "month");
  await CalendarTestUtils.goToDate(window, 2022, 4, 13);

  const intervalDescription = CalendarTestUtils.getNavBarIntervalDescription(window);
  Assert.equal(
    intervalDescription.textContent,
    "April 2022",
    "interval description should contain a description of the displayed month"
  );

  await document.l10n.translateRoots();

  // Note that the value here tests calculation of the calendar week based on
  // the starting day of the week; if the calculation built in an assumption of
  // Sunday or Monday as the starting day of the week, we would get a different
  // value here.
  const calendarWeek = CalendarTestUtils.getNavBarCalendarWeekBox(window);
  Assert.equal(
    calendarWeek.textContent,
    "CWs: 13-17",
    "calendar week label should contain the displayed weeks"
  );
});

function checkDisplayedDate(expectedFirst) {
  const displayedDate = CalendarTestUtils.monthView.getDayBox(window, 1, 1).date;

  Assert.equal(displayedDate.year, expectedFirst.getUTCFullYear(), "year of first date");
  Assert.equal(displayedDate.month, expectedFirst.getUTCMonth(), "month of first date");
  Assert.equal(displayedDate.day, expectedFirst.getUTCDate(), "day of first date");
}

add_task(async function testMonthViewNavigationButtons() {
  await CalendarTestUtils.setCalendarView(window, "month");

  const previousButton = document.getElementById("previousViewButton");
  const todayButton = CalendarTestUtils.getNavBarTodayButton(window);
  const nextButton = document.getElementById("nextViewButton");

  Assert.deepEqual(
    document.l10n.getAttributes(previousButton),
    { id: "calendar-nav-button-prev-tooltip-month", args: null },
    "previous button label should have the right tooltip"
  );
  Assert.deepEqual(
    document.l10n.getAttributes(nextButton),
    { id: "calendar-nav-button-next-tooltip-month", args: null },
    "next button label should have the right tooltip"
  );

  const thisWeek = new Date();
  thisWeek.setUTCDate(1);
  thisWeek.setUTCDate([-2, -3, -4, -5, 1, 0, -1][thisWeek.getUTCDay()]);
  const lastWeek = new Date();
  lastWeek.setUTCDate(15);
  lastWeek.setUTCMonth(lastWeek.getUTCMonth() - 1);
  lastWeek.setUTCDate(1);
  lastWeek.setUTCDate([-2, -3, -4, -5, 1, 0, -1][lastWeek.getUTCDay()]);
  const nextWeek = new Date();
  nextWeek.setUTCDate(15);
  nextWeek.setUTCMonth(nextWeek.getUTCMonth() + 1);
  nextWeek.setUTCDate(1);
  nextWeek.setUTCDate([-2, -3, -4, -5, 1, 0, -1][nextWeek.getUTCDay()]);

  info("today button");
  EventUtils.synthesizeMouseAtCenter(todayButton, {}, window);
  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(thisWeek);

  info("forward button");
  EventUtils.synthesizeMouseAtCenter(nextButton, {}, window);
  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(nextWeek);

  info("back button");
  EventUtils.synthesizeMouseAtCenter(previousButton, {}, window);
  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(thisWeek);

  info("back button");
  EventUtils.synthesizeMouseAtCenter(previousButton, {}, window);
  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(lastWeek);

  info("forward button");
  EventUtils.synthesizeMouseAtCenter(nextButton, {}, window);
  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(thisWeek);
});

add_task(async function testMonthViewNavigationMenuItems() {
  await CalendarTestUtils.setCalendarView(window, "month");

  async function openMenus(...menus) {
    const menu = menus.shift();
    menu.openMenu(true);
    await BrowserTestUtils.waitForPopupEvent(menu.menupopup, "shown");
    if (menus.length) {
      await openMenus(...menus);
    }
  }

  async function closeMenus(...menus) {
    for (const menu of menus) {
      await BrowserTestUtils.waitForPopupEvent(menu.menupopup, "hidden");
    }
  }

  const goMenu = document.getElementById("menu_Go");
  const todayMenuItem = document.getElementById("calendar-go-to-today-menuitem");
  const nextMenu = document.getElementById("goNextMenu");
  const nextMenuItem = document.getElementById("calendar-go-menu-next");
  const previousMenu = document.getElementById("goPreviousMenu");
  const previousMenuItem = document.getElementById("calendar-go-menu-previous");

  const thisWeek = new Date();
  thisWeek.setUTCDate(1);
  thisWeek.setUTCDate([-2, -3, -4, -5, 1, 0, -1][thisWeek.getUTCDay()]);
  const lastWeek = new Date();
  lastWeek.setUTCDate(15);
  lastWeek.setUTCMonth(lastWeek.getUTCMonth() - 1);
  lastWeek.setUTCDate(1);
  lastWeek.setUTCDate([-2, -3, -4, -5, 1, 0, -1][lastWeek.getUTCDay()]);
  const nextWeek = new Date();
  nextWeek.setUTCDate(15);
  nextWeek.setUTCMonth(nextWeek.getUTCMonth() + 1);
  nextWeek.setUTCDate(1);
  nextWeek.setUTCDate([-2, -3, -4, -5, 1, 0, -1][nextWeek.getUTCDay()]);

  info("today menu item");
  await openMenus(goMenu);
  goMenu.menupopup.activateItem(todayMenuItem);
  await closeMenus(goMenu);

  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(thisWeek);

  info("forward menu item");
  await openMenus(goMenu, nextMenu);
  Assert.equal(nextMenuItem.label, "Month");
  Assert.equal(nextMenuItem.accessKey, "M");
  nextMenu.menupopup.activateItem(nextMenuItem);
  await closeMenus(nextMenu, goMenu);

  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(nextWeek);

  info("back menu item");
  await openMenus(goMenu, previousMenu);
  Assert.equal(previousMenuItem.label, "Month");
  Assert.equal(previousMenuItem.accessKey, "M");
  previousMenu.menupopup.activateItem(previousMenuItem);
  await closeMenus(previousMenu, goMenu);

  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(thisWeek);

  info("back menu item");
  await openMenus(goMenu, previousMenu);
  EventUtils.synthesizeMouseAtCenter(previousMenuItem, {}, window);
  await closeMenus(previousMenu, goMenu);

  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(lastWeek);

  info("forward menu item");
  await openMenus(goMenu, nextMenu);
  EventUtils.synthesizeMouseAtCenter(nextMenuItem, {}, window);
  await closeMenus(nextMenu, goMenu);

  await CalendarTestUtils.ensureViewLoaded(window);
  checkDisplayedDate(thisWeek);
}).skip(AppConstants.platform == "macosx");

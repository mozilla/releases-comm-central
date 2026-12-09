/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

 "use strict";

 const { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");

 const MINUTES_IN_DAY = 1440;
 const PX_PER_MINUTE = 1.25;
 const LIST_HEIGHT = MINUTES_IN_DAY * PX_PER_MINUTE;

add_setup(async function () {
  await CalendarTestUtils.openCalendarTab(window);

  window.switchToView("day");

  const view = document.getElementById("day-view");
  const wasRotated = view.rotated;

  if (wasRotated) {
    window.toggleOrientation();
  }

  registerCleanupFunction(async () => {
    if (wasRotated) {
      window.toggleOrientation();
    }

    await CalendarTestUtils.closeCalendarTab(window);
  });

  await TestUtils.waitForCondition(() => {
    const [column] = view.getEventColumns();
    return (
      column?.date &&
      column.getAttribute("orient") == "vertical" &&
      column.pixelsPerMinute > 0 &&
      column.eventsListElement.getBoundingClientRect().width > 0
    );
  }, "The day view is ready");
});

/**
 * Display events in the day view using controlled layout dimensions.
 *
 * @param {number} width - The width of the events list in CSS pixels.
 * @param {number[][]} ranges - Event start and end times in minutes.
 * @param {Function} check - Callback receiving the event and list rectangles.
 */
function withLayoutEvents(width, ranges, check) {
  const [column] = document.getElementById("day-view").getEventColumns();

  const list = column.eventsListElement;
  const calendar = window.getSelectedCalendar();

  const originalWidth = list.style.width;
  const originalHeight = list.style.height;
  const originalDirection = list.style.direction;
  const originalPixelsPerMinute = column.pixelsPerMinute;

  Assert.ok(calendar, "A calendar should be available");

  function dateAtMinute(minute) {
    const date = column.date.clone();
    date.isDate = false;
    date.hour = Math.floor(minute / 60);
    date.minute = minute % 60;
    date.second = 0;
    return date;
  }

  const events = ranges.map(([start, end], index) => {
    const event = new CalEvent();
    event.id = Services.uuid.generateUUID().toString();
    event.title = `Event ${index + 1}`;
    event.calendar = calendar;
    event.startDate = dateAtMinute(start);
    event.endDate = dateAtMinute(end);
    return event;
  });

  try {
    // The column derives the minimum display duration from its pixels per
    // minute, which the view computes from the window size and zoom level.
    // Pin it to the scale of the list below so the minimum display duration
    // is deterministic regardless of the environment.
    column.pixelsPerMinute = PX_PER_MINUTE;
    list.style.width = `${width}px`;

    // MINUTES_IN_DAY minutes at PX_PER_MINUTE pixels per minute to exercise
    // subpixel rounding.
    list.style.height = `${LIST_HEIGHT}px`;
    list.style.direction = "ltr";

    for (const event of events) {
      column.addEvent(event);
    }

    column.relayout();

    const rects = events.map(event => {
      const element = column.findElementForEventItem(event);

      Assert.ok(element, "The event should be displayed");

      return element.parentElement.getBoundingClientRect();
    });

    check(rects, list.getBoundingClientRect());
  } finally {
    for (const event of events) {
      column.deleteEvent(event);
    }

    list.style.width = originalWidth;
    list.style.height = originalHeight;
    list.style.direction = originalDirection;
    column.pixelsPerMinute = originalPixelsPerMinute;
  }
}


/**
 * Compare layout coordinates, allowing for floating-point precision.
 *
 * @param {number} actual - The measured value.
 * @param {number} expected - The expected value.
 * @param {string} message - The assertion message.
 */
function assertPosition(actual, expected, message) {
  Assert.less(Math.abs(actual - expected), 0.02, `${message}: expected ${expected}, got ${actual}`);
}

/**
 * Test that event positions and sizes are rounded to whole CSS pixels
 * without introducing gaps or overlaps between adjacent events.
 */
add_task(function testEventLayoutRounding() {
  withLayoutEvents(
    301,
    [
      [543, 605], // 09:03 - 10:05.
      [605, 667], // 10:05 - 11:07.
      [544, 667], // 09:04 - 11:07.
    ],
    ([first, second, overlapping], list) => {
      assertPosition(list.width, 301, "The list should have the expected width");

      assertPosition(list.height, LIST_HEIGHT, "The list should cover the entire day");

      // At PX_PER_MINUTE pixels per minute, the unrounded start and end
      // positions of the first event are 678.75 and 756.25.
      assertPosition(first.top - list.top, 679, "The event start should be rounded");

      assertPosition(first.height, 77, "The height should be calculated from the rounded edges");

      assertPosition(
        first.bottom,
        second.top,
        "Consecutive events should share the same temporal boundary"
      );

      assertPosition(first.left, second.left, "Consecutive events should occupy the same lane");

      assertPosition(first.width, 151, "The first lane should be rounded to a whole pixel");

      assertPosition(second.width, 151, "The second event should use the same lane width");

      assertPosition(
        overlapping.width,
        150,
        "The remaining lane should use the remaining whole pixels"
      );

      assertPosition(
        first.right,
        overlapping.left,
        "Adjacent lanes should share the same horizontal boundary"
      );

      assertPosition(
        overlapping.right,
        list.right,
        "The lanes should occupy the entire available width"
      );
    }
  );
});

/**
 * Test that minimum display duration does not cause logically
 * non-overlapping events to occupy different lanes.
 */
add_task(function testShortEventLayout() {
  withLayoutEvents(
    300,
    [
      [540, 544], // 09:00 - 09:04.
      [544, 604], // 09:04 - 10:04.

      [720, 780], // 12:00 - 13:00.
      [776, 780], // 12:56 - 13:00.
      [780, 840], // 13:00 - 14:00.

      [900, 904], // 15:00 - 15:04.
    ],
    ([first, second, long, short, following, isolated], list) => {
      // Consecutive events should occupy the entire available width.
      assertPosition(first.width, list.width, "The first short event should occupy the full width");

      assertPosition(second.width, list.width, "The following event should occupy the full width");

      assertPosition(first.left, second.left, "Consecutive events should occupy the same lane");

      assertPosition(first.height, 5, "The short event should be reduced to its actual duration");

      assertPosition(
        first.bottom,
        second.top,
        "The short event should not overlap the following event"
      );

      // Events that genuinely overlap must still use separate lanes.
      assertPosition(long.width, 150, "The longer overlapping event should occupy half the width");

      assertPosition(
        short.width,
        150,
        "The shorter overlapping event should occupy half the width"
      );

      assertPosition(
        long.right,
        short.left,
        "Genuinely overlapping events should occupy adjacent lanes"
      );

      // Once both events have ended, the next event should be able
      // to span both lanes, regardless of the minimum display duration.
      assertPosition(following.width, list.width, "The following event should span both lanes");

      assertPosition(
        short.bottom,
        following.top,
        "The short event should be clipped at the following event's start"
      );

      // An isolated short event should retain its minimum display size.
      Assert.greater(
        isolated.height,
        5,
        "An isolated short event should retain its minimum display duration"
      );
    }
  );
});

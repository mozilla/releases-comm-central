/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { dateTimeFromSnapshot } from "../calendar-event-save-fields.mjs";
import { snapshotDateTime } from "../calendar-event-source-loader.mjs";

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

/**
 * Returns the date in the form used by an HTML date input.
 *
 * @param {?CalendarEventDateTimeSnapshot} value - A draft endpoint.
 * @param {boolean} [isEnd=false] - True for the end of an event. An all-day
 *   event stores the day after its last day.
 * @returns {string} The visible date as YYYY-MM-DD, or an empty string.
 */
function dateInputValue(value, isEnd = false) {
  if (!value) {
    return "";
  }

  let day = value.icalString.slice(0, 8);

  if (isEnd && value.isDate) {
    const lastDay = cal.createDateTime(day);
    lastDay.day--;
    day = lastDay.icalString;
  }

  return `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
}

/**
 * Copies a selected day into a draft endpoint, keeping its time and time zone.
 *
 * @param {CalendarEventDateTimeSnapshot} value - The previous endpoint.
 * @param {string} day - The selected date as YYYY-MM-DD.
 * @param {boolean} [isEnd=false] - True for the end of an event.
 * @returns {CalendarEventDateTimeSnapshot} The updated endpoint.
 */
function setDay(value, day, isEnd = false) {
  const icalString = day.replaceAll("-", "") + value.icalString.slice(8);
  const date = dateTimeFromSnapshot({ ...value, icalString });

  if (isEnd && date.isDate) {
    date.day++;
  }

  return snapshotDateTime(date);
}

/**
 * Returns the time of day for a native time input.
 *
 * @param {?CalendarEventDateTimeSnapshot} value - A draft endpoint.
 * @returns {string} Hours and minutes as HH:MM, or an empty string.
 */
function timeInputValue(value) {
  if (!value || value.isDate) {
    return "";
  }

  return `${value.icalString.slice(9, 11)}:${value.icalString.slice(11, 13)}`;
}

/**
 * Applies hours and minutes to a draft endpoint.
 *
 * @param {CalendarEventDateTimeSnapshot} value - The previous endpoint.
 * @param {string} time - The new time as HH:MM.
 * @returns {CalendarEventDateTimeSnapshot} The updated endpoint.
 */
function setTime(value, time) {
  const date = dateTimeFromSnapshot(value);
  const [hour, minute] = time.split(":").map(Number);

  date.hour = hour;
  date.minute = minute;
  date.second = 0;

  return snapshotDateTime(date);
}

/**
 * Returns whether the row needs separate start and end date inputs.
 *
 * @param {CalendarEventDateTimeState} state - The draft fields.
 * @returns {boolean} True if the dates differ or a timed event uses two time zones.
 */
function usesSplitDateLayout({ start, end }) {
  return (
    dateInputValue(start) !== dateInputValue(end, true) ||
    (!start?.isDate && start?.timezoneId !== end?.timezoneId)
  );
}

/**
 * Returns the Date and Time layout, control availability, and error.
 *
 * @param {CalendarEventDateTimeState} state - The draft fields.
 * @returns {CalendarEventDateTimeViewModel} The values for the controls.
 */
export function projectDateTimeControls(state) {
  const { start, disabled, validity } = state;
  let layout = "single-day";

  if (start?.isDate) {
    layout = "all-day";
  } else if (usesSplitDateLayout(state)) {
    layout = "multi-day";
  }

  return { layout, disabled, messageId: validity?.messageId };
}

/**
 * Returns the date and time inputs for one endpoint.
 *
 * @param {?CalendarEventDateTimeSnapshot} value - The draft endpoint.
 * @param {?CalendarEventDraft} baseline - Identifies the current draft.
 * @param {boolean} [isEnd=false] - Whether this is the end of the event.
 * @returns {CalendarEventDateTimeEndpointViewModel} Values for the date and time fields.
 */
export function projectDateTimeEndpoint(value, baseline, isEnd = false) {
  return {
    baseline,
    fields: {
      date: dateInputValue(value, isEnd),
      time: timeInputValue(value),
    },
  };
}

/**
 * Returns the error for an incomplete or reversed draft range.
 *
 * @param {CalendarEventDateTimeState} state - The current draft fields.
 * @returns {string|undefined} The error's Fluent ID, or undefined if valid.
 */
export function getDateTimeRangeError({ start, end }) {
  if (!start || !end) {
    return "calendar-event-date-time-required";
  }

  const startDate = dateTimeFromSnapshot(start);
  const order = dateTimeFromSnapshot(end).compare(startDate);

  if (order < 0 || (order == 0 && startDate.isDate)) {
    return startDate.isDate
      ? "calendar-event-date-range-error"
      : "calendar-event-date-time-range-error";
  }

  return undefined;
}

/**
 * Builds a patch for a date or time edit.
 *
 * @param {CalendarEventDateTimeState} state - The draft's current endpoints.
 * @param {"start-date"|"end-date"|"start-time"|"end-time"} field
 *   - The field to edit.
 * @param {string} value - The new date as YYYY-MM-DD or time as HH:MM.
 * @returns {?{start: CalendarEventDateTimeSnapshot, end: CalendarEventDateTimeSnapshot}}
 *   Both draft endpoints, or null if the field or date format is unsupported.
 */
export function getDateTimeChange(state, field, value) {
  const { start, end } = state;
  const isDateField = field == "start-date" || field == "end-date";

  if (isDateField && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  switch (field) {
    case "start-date":
      return {
        start: setDay(start, value),
        end: usesSplitDateLayout(state) ? end : setDay(end, value, true),
      };
    case "end-date":
      return { start, end: setDay(end, value, true) };
    case "start-time":
      return { start: setTime(start, value), end };
    case "end-time":
      return { start, end: setTime(end, value) };
  }

  return null;
}

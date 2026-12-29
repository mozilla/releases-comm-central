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
 * Returns whether the row needs separate start and end date inputs.
 *
 * @param {CalendarEventDateTimeState} state - The current date fields.
 * @returns {boolean} True if the dates differ or a timed event uses two time zones.
 */
function usesSplitDateLayout({ start, end }) {
  return (
    dateInputValue(start) !== dateInputValue(end, true) ||
    (!start?.isDate && start?.timezoneId !== end?.timezoneId)
  );
}

/**
 * Returns the layout and values for the Date and Time controls.
 *
 * @param {CalendarEventDateTimeState} state - The draft fields.
 * @returns {CalendarEventDateTimeViewModel} The values for the controls.
 */
export function projectDateTimeControls(state) {
  const { start, end, baseline, disabled } = state;

  return {
    baseline,
    fields: {
      "start-date": { value: dateInputValue(start), disabled },
      "end-date": { value: dateInputValue(end, true), disabled },
      "start-time": { value: timeInputValue(start), disabled },
      "end-time": { value: timeInputValue(end), disabled },
    },
    usesSplitLayout: usesSplitDateLayout(state),
  };
}

/**
 * Returns the date and time inputs for one endpoint.
 *
 * @param {?CalendarEventDateTimeSnapshot} value - The draft endpoint.
 * @param {?CalendarEventDraft} baseline - Identifies the current draft.
 * @param {boolean} disabled - True while loading or saving.
 * @param {boolean} [isEnd=false] - Whether this is the end of the event.
 * @returns {CalendarEventDateTimeEndpointViewModel} Values for the native inputs.
 */
export function projectDateTimeEndpoint(
  value,
  baseline,
  disabled,
  isEnd = false
) {
  return {
    baseline,
    disabled,
    fields: {
      date: dateInputValue(value, isEnd),
      time: timeInputValue(value),
    },
  };
}

/**
 * Builds a patch for a date edit.
 *
 * @param {CalendarEventDateTimeState} state - The draft's current endpoints.
 * @param {"start-date"|"end-date"} field - The date field to edit.
 * @param {string} value - The new date in YYYY-MM-DD format.
 * @returns {?{start: CalendarEventDateTimeSnapshot, end: CalendarEventDateTimeSnapshot}}
 *   Both draft endpoints, or null if the field or date format is unsupported.
 */
export function getDateTimeChange(state, field, value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const { start, end } = state;

  switch (field) {
    case "start-date":
      return {
        start: setDay(start, value),
        end: usesSplitDateLayout(state) ? end : setDay(end, value, true),
      };
    case "end-date":
      return { start, end: setDay(end, value, true) };
  }

  return null;
}

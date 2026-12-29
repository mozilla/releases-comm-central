/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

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
 * Returns the values for the Date and Time controls.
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

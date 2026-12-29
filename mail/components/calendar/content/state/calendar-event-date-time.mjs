/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { lruMemoize } from "moz-src:///comm/third_party/redux/redux-toolkit/redux-toolkit.mjs";

import { dateTimeFromSnapshot } from "../calendar-event-save-fields.mjs";
import { snapshotDateTime } from "../calendar-event-source-loader.mjs";

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

/**
 * Timed values to restore when the user turns off All-day in the same draft.
 *
 * @typedef {object} CalendarEventTimedDates
 * @property {CalendarEventDateTimeSnapshot} start - The previous timed start.
 * @property {CalendarEventDateTimeSnapshot} end - The previous timed end.
 */

/**
 * @type {?{id: string, label: string}[]}
 */
let timezoneChoices = null;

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
 * Returns whether the draft has both dates needed to toggle All-day.
 *
 * @param {CalendarEventDateTimeState} state - The current start and end.
 * @returns {boolean} Whether the All-day option can change.
 */
function canToggleAllDay({ start, end }) {
  return !!start && !!end;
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
 * Reports whether the dates span more than one day or the user has asked for
 * separate date fields.
 *
 * @param {CalendarEventDateTimeState} state - The current date fields.
 * @returns {boolean} True if the row should show separate dates.
 */
function isMultiDay(state) {
  return (
    !!state.isMultiDay ||
    dateInputValue(state.start) !== dateInputValue(state.end, true)
  );
}

/**
 * Reports whether the start and end use separate time zone fields.
 *
 * @param {CalendarEventDateTimeState} state - The current date fields.
 * @returns {boolean} True if the row should show two time zones.
 */
function hasSeparateTimezones(state) {
  return (
    !state.start?.isDate &&
    (!!state.hasSeparateTimezones ||
      state.start?.timezoneId !== state.end?.timezoneId)
  );
}

// Cache a list for each of the four combinations of the UTC and floating flags.
// The row can then reuse its options while these flags stay the same.
const selectAllowedTimezones = lruMemoize(
  (allowsUTC, allowsFloating) => {
    timezoneChoices ??= [
      ...new Set(["UTC", "floating", ...cal.timezoneService.timezoneIds]),
    ]
      .map(id => ({
        id,
        label: cal.timezoneService.getTimezone(id)?.displayName ?? id,
      }))
      .sort((first, second) => first.label.localeCompare(second.label));

    return timezoneChoices.filter(
      ({ id }) =>
        (allowsUTC || id != "UTC") && (allowsFloating || id != "floating")
    );
  },
  { maxSize: 4 }
);

/**
 * Returns allowed time zone choices for a calendar. Reads the calendar's
 * current options so the next render can apply a capability change.
 *
 * @param {?string} calendarId - The selected calendar ID.
 * @returns {{id: string, label: string}[]} The time zones and their full names.
 */
export function getDateTimeTimezoneOptions(calendarId) {
  const calendar = calendarId && cal.manager.getCalendarById(calendarId);

  return selectAllowedTimezones(
    calendar?.getProperty("capabilities.timezones.UTC.supported") !== false,
    calendar?.getProperty("capabilities.timezones.floating.supported") !== false
  );
}

/**
 * Returns the Date and Time layout, control states, and validation.
 *
 * @param {CalendarEventDateTimeState} state - The draft fields.
 * @param {{id: string, label: string}[]} timezoneOptions - The available zones.
 * @returns {CalendarEventDateTimeViewModel} The values for the controls.
 */
export function projectDateTimeControls(state, timezoneOptions) {
  const { start, end, baseline, disabled, validity } = state;
  const isAllDay = !!start?.isDate;
  const showsEndTimezone = hasSeparateTimezones(state);
  const usesSplitLayout = isMultiDay(state) || showsEndTimezone;
  let layout = "single-day";

  if (isAllDay) {
    layout = "all-day";
  } else if (usesSplitLayout) {
    layout = "multi-day";
  }

  const timezone = (value, hidden) => ({
    id: value ? (value.timezoneId ?? cal.dtz.defaultTimezone.tzid) : null,
    hidden,
    disabled: disabled || hidden || !value || value.isDate,
  });

  return {
    baseline,
    layout,
    disabled,
    optionsDisabled: disabled || !start || !end,
    options: {
      allDay: { checked: isAllDay, disabled: !canToggleAllDay(state) },
      multiDay: { checked: usesSplitLayout, disabled: false },
      separateTimezones: { checked: showsEndTimezone, disabled: isAllDay },
    },
    timezones: {
      "start-timezone": timezone(start, isAllDay),
      "end-timezone": timezone(end, !showsEndTimezone),
    },
    timezoneOptions,
    messageId: validity?.messageId,
  };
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
 * Changes one time zone, or both when the event uses one zone.
 *
 * @param {CalendarEventDateTimeState} state - The prior dates and options.
 * @param {string} field - The time zone field that changed.
 * @param {string} zoneId - The selected time zone.
 * @returns {?CalendarEventDraft} The updated endpoints, or null for an unknown zone.
 */
function changeTimezone(state, field, zoneId) {
  const timezone = cal.timezoneService.getTimezone(zoneId);

  if (!timezone) {
    return null;
  }

  const start = dateTimeFromSnapshot(state.start);
  const end = dateTimeFromSnapshot(state.end);

  if (field == "end-timezone") {
    end.timezone = timezone;
  } else {
    start.timezone = timezone;

    if (!hasSeparateTimezones(state)) {
      end.timezone = timezone;
    }
  }

  return { start: snapshotDateTime(start), end: snapshotDateTime(end) };
}

/**
 * Changes a timed event to all-day or restores its previous times and zones.
 *
 * @param {CalendarEventDateTimeState} state - The prior dates and options.
 * @returns {CalendarEventDateTimeChange} The dates and optional timed backup.
 */
function toggleAllDay(state) {
  const start = dateTimeFromSnapshot(state.start);
  const end = dateTimeFromSnapshot(state.end);
  let previousTimedDates;

  if (start.isDate) {
    // The stored all-day end is midnight after the last visible date.
    end.day--;

    const endpoints = [
      [start, state.previousTimedDates?.start, 0],
      [end, state.previousTimedDates?.end, 30],
    ];

    for (const [date, savedValue, defaultMinute] of endpoints) {
      const savedDate = savedValue ? dateTimeFromSnapshot(savedValue) : null;
      const savedTime = savedDate?.isDate ? null : savedDate;

      date.isDate = false;
      date.timezone = savedDate?.timezone ?? cal.dtz.defaultTimezone;
      date.hour = savedTime?.hour ?? 9;
      date.minute = savedTime?.minute ?? defaultMinute;
      date.second = savedDate?.second ?? 0;
    }
  } else {
    previousTimedDates = { start: state.start, end: state.end };
    start.isDate = true;
    start.timezone = cal.dtz.floating;
    end.isDate = true;
    end.timezone = cal.dtz.floating;
    end.day++;
  }

  return {
    patch: { start: snapshotDateTime(start), end: snapshotDateTime(end) },
    previousTimedDates,
  };
}

/**
 * Changes the number of visible date or time zone fields.
 *
 * @param {CalendarEventDateTimeState} state - The prior dates and options.
 * @param {string} option - The setting the user toggled.
 * @returns {CalendarEventDateTimeChange} The dates and optional timed backup.
 */
function toggleDateOption(state, option) {
  const usesSeparateTimezones = hasSeparateTimezones(state);

  if (option == "separateTimezones" && !usesSeparateTimezones) {
    return { patch: { hasSeparateTimezones: true, isMultiDay: true } };
  }

  if (option == "multiDay" && !isMultiDay(state) && !usesSeparateTimezones) {
    return { patch: { isMultiDay: true } };
  }

  const end = dateTimeFromSnapshot(state.end);

  if (!end.isDate) {
    end.timezone = dateTimeFromSnapshot(state.start).timezone;
  }

  const patch = { end: snapshotDateTime(end), hasSeparateTimezones: undefined };

  if (option == "separateTimezones") {
    return { patch };
  }

  patch.end = setDay(patch.end, dateInputValue(state.start), true);
  patch.isMultiDay = undefined;

  const savedDates = end.isDate && state.previousTimedDates;

  if (!savedDates) {
    return { patch };
  }

  const savedEnd = dateTimeFromSnapshot(savedDates.end);
  savedEnd.timezone = dateTimeFromSnapshot(savedDates.start).timezone;

  return {
    patch,
    previousTimedDates: { ...savedDates, end: snapshotDateTime(savedEnd) },
  };
}

/**
 * The field or option to change.
 *
 * @typedef {
 *   "start-date"|"end-date"|"start-time"|"end-time"|
 *   "start-timezone"|"end-timezone"|"allDay"|"multiDay"|"separateTimezones"
 * } CalendarEventDateTimeField
 */

/**
 * The fields changed by one Date and Time action.
 *
 * @typedef {object} CalendarEventDateTimeChange
 * @property {CalendarEventDraft} patch - The changed draft field values.
 * @property {CalendarEventTimedDates} [previousTimedDates] - The timed backup to store.
 */

/**
 * Builds a draft patch for a date, time, time zone, or option change.
 *
 * @param {CalendarEventDateTimeState} state - The current dates and options.
 * @param {CalendarEventDateTimeField} field - The requested edit.
 * @param {string} [value] - Required for date, time, and time zone edits.
 *   Use a date as YYYY-MM-DD, a time as HH:MM, or a time zone ID.
 *   Omit the value for an option toggle.
 * @returns {?CalendarEventDateTimeChange} The draft patch and any timed backup.
 *   Returns null for an unsupported field, an incorrect date format, or an
 *   unknown time zone.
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
        patch: {
          start: setDay(start, value),
          end:
            isMultiDay(state) || hasSeparateTimezones(state)
              ? end
              : setDay(end, value, true),
        },
      };
    case "end-date":
      return { patch: { end: setDay(end, value, true) } };
    case "start-time":
      return { patch: { start: setTime(start, value) } };
    case "end-time":
      return { patch: { end: setTime(end, value) } };
    case "start-timezone":
    case "end-timezone": {
      const patch = changeTimezone(state, field, value);

      return patch ? { patch } : null;
    }
    case "allDay":
      return toggleAllDay(state);
    case "multiDay":
    case "separateTimezones":
      return toggleDateOption(state, field);
  }

  return null;
}

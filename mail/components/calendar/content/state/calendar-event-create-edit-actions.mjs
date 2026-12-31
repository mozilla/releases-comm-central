/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getDefaultEventReminders } from "../calendar-event-reminder-data.mjs";
import { canChangeSourceCalendar } from "../calendar-event-calendar-options.mjs";
import { saveCalendarEventCreate } from "../calendar-event-create-save.mjs";
import { createDefaultWeeklyRule } from "../calendar-event-repeat.mjs";
import { saveCalendarEventEdit } from "../calendar-event-edit-save.mjs";
import { calendarEventDateTimeSaveField } from "../calendar-event-save-fields.mjs";
import {
  getDateTimeChange,
  getDateTimeRangeError,
} from "./calendar-event-date-time.mjs";
import {
  availabilityFromTransparency,
  snapshotDateTime,
} from "../calendar-event-source-loader.mjs";
import {
  selectCalendarId,
  selectCreateCalendar,
  selectDateTimeState,
  selectIsRepeatEndInvalid,
  selectRecurrenceViewModel,
  selectDialogMode,
} from "./calendar-event-create-edit-selectors.mjs";
import { selectCalendarEventSourceSession } from "./calendar-event-source-state.mjs";
import {
  setCalendarOptions,
  setCalendarSelection,
} from "./calendarEventCalendarSlice.mjs";
import { startCreateSession } from "./calendarEventCreateEditSessionSlice.mjs";
import {
  createInitialCalendarEventDraft,
  initializeFields,
  resetForCreate,
  setSectionValidity,
  updateDateTimeFields,
  updateSection,
} from "./calendarEventDraftSlice.mjs";

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

/**
 * Date and time values that a create action supplies before applying defaults.
 *
 * @typedef {object} CalendarEventCreateDates
 * @property {?calIDateTime} [start] - The selected start day or date and time.
 * @property {?calIDateTime} [end] - The selected end, exclusive for all-day events.
 * @property {boolean} [isAllDay] - True if the action creates an all-day event.
 */

/**
 * Returns the initial start and end as plain data. A timed event without a
 * start time uses the next half-hour. Without an end, a timed event lasts
 * 30 minutes and an all-day event lasts one day.
 *
 * @param {?CalendarEventCreateDates} [dates] - The dates from the create action.
 * @returns {{start: CalendarEventDateTimeSnapshot, end: CalendarEventDateTimeSnapshot}}
 *   The initial start and end values for the draft.
 */
function getCreateDateTimeDefaults(dates) {
  const isAllDay = dates?.isAllDay ?? false;
  let start = dates?.start?.clone();

  if (!start || (start.isDate && !isAllDay)) {
    const now = cal.dtz.now();
    const roundedTime = now.getInTimezone(cal.dtz.UTC);

    // Calculate the minutes to the next local half-hour. Add them in UTC,
    // where the offset stays fixed when local clocks change.
    roundedTime.second = 0;
    roundedTime.minute += 30 - (now.minute % 30);

    const nextHalfHour = roundedTime.getInTimezone(now.timezone);

    // If rounding crosses midnight, today's event needs the next day's date.
    const shouldUseRoundedDate =
      !start ||
      (cal.dtz.sameDay(start, now) && !cal.dtz.sameDay(now, nextHalfHour));

    if (shouldUseRoundedDate) {
      start = nextHalfHour;
    } else {
      start.isDate = false;
      start.hour = nextHalfHour.hour;
      start.minute = nextHalfHour.minute;
      start.second = 0;
    }
  }

  if (isAllDay) {
    start.isDate = true;
    start.timezone = cal.dtz.floating;
  }

  let end = dates?.end?.clone() ?? start.clone();

  if (isAllDay) {
    end.isDate = true;
    end.timezone = cal.dtz.floating;

    if (end.compare(start) == 0) {
      end.day++;
    }
  } else if (!dates?.end) {
    // Add elapsed time in UTC so the duration stays 30 minutes when clocks change.
    end = start.getInTimezone(cal.dtz.UTC);
    end.addDuration(cal.createDuration("PT30M"));
    end = end.getInTimezone(start.timezone);
  }

  return { start: snapshotDateTime(start), end: snapshotDateTime(end) };
}

/**
 * Updates calendar choices and rechecks permission on the original calendar.
 *
 * @param {object} options - The session and its new choices.
 * @param {string} options.sessionKey - The fixed dialog key.
 * @param {CalendarEventCalendarData[]} options.calendars - The allowed choices.
 * @returns {function(Function, Function): void} The Redux thunk.
 */
export function refreshCalendarOptions({ sessionKey, calendars }) {
  return (dispatch, getState) => {
    const state = getState();
    const source = selectCalendarEventSourceSession(state, sessionKey);

    dispatch(
      setCalendarOptions({
        sessionKey,
        calendars,
        calendarId: selectCalendarId(state, sessionKey),
        canChange: canChangeSourceCalendar(source?.snapshot ?? null),
      })
    );
  };
}

/**
 * Starts the create draft with date, time, and availability defaults.
 *
 * @param {object} options - The current create route and its inputs.
 * @param {string} options.sessionKey - The fixed dialog key.
 * @param {CalendarEventDialogRouteRequest} options.route - The create route.
 * @param {?CalendarEventCreateDates} options.createDates - The dates from the
 *   action that opened the dialog, if it supplied any.
 * @returns {function(Function): void} The Redux thunk.
 */
export function initializeCreateDraft({ sessionKey, route, createDates }) {
  return dispatch => {
    const dates = getCreateDateTimeDefaults(createDates);
    const transparency = cal.item.getEventDefaultTransparency(
      dates.start.isDate
    );

    dispatch(startCreateSession({ sessionKey }));

    // Either dispatch can notify an observer that replaces the create route.
    if (!route.isCurrent()) {
      return;
    }

    dispatch(
      resetForCreate({
        sessionKey,
        initialDraft: {
          ...createInitialCalendarEventDraft(),
          availability: availabilityFromTransparency(transparency),
        },
      })
    );

    if (!route.isCurrent()) {
      return;
    }

    dispatch(initializeFields({ sessionKey, defaults: dates }));
  };
}

/**
 * Sets the calendar selection and draft defaults for a new event.
 *
 * @param {object} options - The route and its calendar default.
 * @param {string} options.sessionKey - The fixed dialog key.
 * @param {CalendarEventDialogRouteRequest} options.route - The create route.
 * @param {?CalendarEventCalendarData} options.defaultCalendar - The window default.
 * @returns {function(Function, Function): void} The Redux thunk.
 */
export function initializeCreateCalendar({
  sessionKey,
  route,
  defaultCalendar,
}) {
  return (dispatch, getState) => {
    if (!route.isCurrent()) {
      return;
    }

    const calendar = selectCreateCalendar(
      getState(),
      sessionKey,
      defaultCalendar
    );

    dispatch(
      setCalendarSelection({
        sessionKey,
        generation: route.generation,
        calendar,
        canChange: true,
      })
    );

    // An observer can replace the route when the selection changes.
    if (!route.isCurrent()) {
      return;
    }

    dispatch(
      initializeFields({
        sessionKey,
        defaults: {
          ...(calendar && {
            calendarId: calendar.id,
            enabledRows: { video: false, location: false },
            videoUrl: "",
            location: "",
            privacy: "default",
          }),
          reminders:
            calendar?.maxReminderCount === 0 ? [] : getDefaultEventReminders(),
        },
      })
    );
  };
}

/**
 * Stores the result of checking native date input and the current draft range.
 *
 * @param {object} options - The current session and native input check.
 * @param {string} options.sessionKey - The fixed dialog key.
 * @param {boolean} options.hasInvalidInput - Whether a native field is incomplete.
 * @returns {function(Function, Function): boolean} A Redux thunk that returns
 *   true if editing is unavailable or both checks pass.
 */
export function validateDateTime({ sessionKey, hasInvalidInput }) {
  return (dispatch, getState) => {
    const dateTime = selectDateTimeState(getState(), sessionKey);

    if (dateTime.disabled) {
      return true;
    }

    const messageId = hasInvalidInput
      ? "calendar-event-date-time-required"
      : getDateTimeRangeError(dateTime);

    if (dateTime.validity?.messageId !== messageId) {
      dispatch(
        setSectionValidity({
          sessionKey,
          section: "dateTime",
          validity: messageId ? { valid: false, messageId } : { valid: true },
        })
      );
    }

    return !messageId;
  };
}

/**
 * Applies one date, time, zone, or option change to the current draft.
 *
 * @param {object} options - The current session and input.
 * @param {string} options.sessionKey - The fixed dialog key.
 * @param {CalendarEventDateTimeField} options.field - The requested edit.
 * @param {string} [options.value] - Required for date, time, and time zone edits.
 *   Use a date as YYYY-MM-DD, a time as HH:MM, or a time zone ID.
 *   Omit the value for an option toggle.
 * @returns {function(Function, Function): void} The Redux thunk.
 */
export function changeDateTime({ sessionKey, field, value }) {
  return (dispatch, getState) => {
    const state = selectDateTimeState(getState(), sessionKey);
    const { start, end, isMultiDay, hasSeparateTimezones } = state;

    if (state.disabled || !start || !end) {
      return;
    }

    const changes = getDateTimeChange(state, field, value);

    if (!changes) {
      return;
    }

    dispatch(
      updateDateTimeFields({
        sessionKey,
        patch: {
          start,
          end,
          isMultiDay,
          hasSeparateTimezones,
          ...changes.patch,
        },
        previousTimedDates: changes.previousTimedDates,
      })
    );
  };
}

/**
 * Enables the previous or default Repeat rule, or turns Repeat off.
 *
 * @param {object} options - The current dialog session.
 * @param {string} options.sessionKey - The fixed dialog key.
 * @returns {function(Function, Function): void} The Redux thunk.
 */
export function toggleRepeat({ sessionKey }) {
  return (dispatch, getState) => {
    const { baseline, disabled, enabled, rule } = selectRecurrenceViewModel(
      getState(),
      sessionKey
    );

    if (disabled) {
      return;
    }

    const recurrenceRule =
      rule ??
      (baseline?.enabledRows?.recurrence ? null : createDefaultWeeklyRule());

    dispatch(
      updateSection({
        sessionKey,
        section: "recurrence",
        patch: { recurrenceRule, enabledRows: { recurrence: !enabled } },
      })
    );
  };
}

/**
 * The result of a Calendar dialog Save.
 *
 * @typedef {object} CalendarEventDialogSaveResult
 * @property {"success"|"invalid"|"unavailable"|"stale"|"cancelled"|"error"} status
 *   - The outcome of the Save request.
 * @property {CalendarEventSourceIdentity} [identity] - The saved IDs after edit.
 */

/**
 * Starts the Save operation for the current create or edit session.
 *
 * @param {object} options - Save inputs supplied by the dialog.
 * @param {string} options.sessionKey - The fixed dialog key.
 * @param {boolean} options.hasInvalidDateTimeInput
 *   - Whether an enabled date or time field is incomplete.
 * @param {boolean} options.isEditReady - Whether the edit controls are ready.
 * @param {Record<string, CalendarEventSaveField>} options.fields - Field helpers.
 * @param {CalendarEventSaveField} options.titleField - The default Create title helper.
 * @param {function(calIEvent): ?calIEvent} options.chooseOccurrence - The host prompt.
 * @param {function(calIEvent, ?calIEvent): Promise<void>} options.transact
 *   - Writes the event and receives the original for an edit.
 * @returns {function(Function, Function): Promise<CalendarEventDialogSaveResult>}
 *   The Redux thunk.
 *   Its promise resolves with the Save result, including saved IDs for an edit.
 */
export function saveCalendarEvent({
  sessionKey,
  isEditReady,
  hasInvalidDateTimeInput,
  fields,
  titleField,
  chooseOccurrence,
  transact,
}) {
  return async (dispatch, getState) => {
    const isDateTimeValid = dispatch(
      validateDateTime({ sessionKey, hasInvalidInput: hasInvalidDateTimeInput })
    );

    if (!isDateTimeValid) {
      return { status: "invalid" };
    }

    const state = getState();

    if (selectIsRepeatEndInvalid(state, sessionKey)) {
      return { status: "invalid" };
    }

    const mode = selectDialogMode(state, sessionKey);
    const store = { dispatch, getState };

    if (mode == "create") {
      return saveCalendarEventCreate({
        store,
        sessionKey,
        fields: {
          dateTime: calendarEventDateTimeSaveField,
          title: titleField,
          ...fields,
        },
        transact: event => transact(event, null),
      });
    }

    if (!isEditReady) {
      return { status: "unavailable" };
    }

    return saveCalendarEventEdit({
      store,
      sessionKey,
      fields,
      chooseOccurrence,
      transact,
    });
  };
}

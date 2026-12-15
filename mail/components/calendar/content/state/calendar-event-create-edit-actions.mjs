/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { canChangeSourceCalendar } from "../calendar-event-calendar-options.mjs";
import { saveCalendarEventCreate } from "../calendar-event-create-save.mjs";
import { saveCalendarEventEdit } from "../calendar-event-edit-save.mjs";
import {
  selectCalendarId,
  selectCreateCalendar,
  selectDialogMode,
} from "./calendar-event-create-edit-selectors.mjs";
import { selectCalendarEventSourceSession } from "./calendar-event-source-state.mjs";
import {
  setCalendarOptions,
  setCalendarSelection,
} from "./calendarEventCalendarSlice.mjs";
import { initializeFields } from "./calendarEventDraftSlice.mjs";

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
    if (!calendar || !route.isCurrent()) {
      return;
    }

    dispatch(
      initializeFields({
        sessionKey,
        defaults: {
          calendarId: calendar.id,
          enabledRows: { video: false, location: false },
          videoUrl: "",
          location: "",
          privacy: "default",
        },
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
  fields,
  titleField,
  chooseOccurrence,
  transact,
}) {
  return async (dispatch, getState) => {
    const mode = selectDialogMode(getState(), sessionKey);
    const store = { dispatch, getState };

    if (mode == "create") {
      return saveCalendarEventCreate({
        store,
        sessionKey,
        fields: { title: titleField, ...fields },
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

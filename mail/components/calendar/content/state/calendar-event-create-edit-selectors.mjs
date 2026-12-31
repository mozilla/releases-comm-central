/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { createSelector } from "moz-src:///comm/third_party/redux/redux-toolkit/redux-toolkit.mjs";

import {
  isCalendarEventDraftValid,
  selectCalendarEventDraftState,
} from "./calendarEventDraftSlice.mjs";
import { selectCalendarEventCreateEditSession } from "./calendarEventCreateEditSessionSlice.mjs";
import {
  selectCalendarChoices,
  selectCalendarSelection,
} from "./calendarEventCalendarSlice.mjs";
import {
  formatRepeatSummary,
  isRepeatEndBeforeStart,
} from "../calendar-event-repeat.mjs";
import { dateTimeFromSnapshot } from "../calendar-event-save-fields.mjs";
import { descriptionToPlainText } from "../calendar-event-description-format.mjs";
import {
  getDateTimeTimezoneOptions,
  projectDateTimeControls,
  projectDateTimeEndpoint,
} from "./calendar-event-date-time.mjs";
import { selectCategoryOptions } from "./calendarEventCategorySlice.mjs";
import { selectCalendarEventSourceSession } from "./calendar-event-source-state.mjs";

const EMPTY_ATTENDEES = Object.freeze([]);
const EMPTY_TIMEZONES = Object.freeze([]);

/**
 * A selector is a function that reads a value from the Redux application state.
 * `sessionKey` selects one dialog's data from the document's shared store.
 * These selectors combine data into view models: objects with the values that
 * controls display.
 *
 * `createSelector` keeps the previous result while its input values stay the
 * same. This is called memoization. The store observer compares the old and
 * new result by identity and skips controls whose selected result is unchanged.
 */

/**
 * Returns a value from the app state for the supplied dialog session key.
 *
 * @template T
 * @callback CalendarEventCreateEditSelector
 * @param {object} state - The application Redux state.
 * @param {string} sessionKey - The key for the dialog session.
 * @returns {T} The selected value.
 */

/**
 * Data for the title field.
 *
 * @typedef {object} CalendarEventTitleViewModel
 * @property {string} labelId - The Fluent ID for the title input.
 * @property {string} value - The title, or an empty string when absent.
 * @property {boolean} isInvalid - Whether the current title failed validation.
 * @property {?string} messageId - The Fluent ID for the error, or null.
 */

/**
 * Values for the Save button and status.
 *
 * @typedef {object} CalendarEventSaveViewModel
 * @property {boolean} isSaving - Whether a Save is pending.
 * @property {boolean} isSaveDisabled - Whether the Save button is disabled.
 * @property {boolean} isCalendarInvalid - Whether the status describes a
 *   calendar error.
 * @property {?string} statusMessageId - The Fluent ID for the Save or Delete
 *   status, or null when the status should be empty.
 */

/**
 * Identifies the draft and Save request that finished.
 *
 * @typedef {object} CalendarEventCompletedSave
 * @property {string} requestId - The successful Save request.
 * @property {?CalendarEventDraft} baseline - The starting values of its draft.
 */

/**
 * Values used to create one calendar option.
 *
 * @typedef {object} CalendarEventCalendarOption
 * @property {string} value - The calendar ID.
 * @property {string} label - The calendar name.
 * @property {boolean} disabled - Whether this option is unavailable.
 */

/**
 * Values applied together when the calendar control changes.
 *
 * @typedef {object} CalendarEventCalendarControlViewModel
 * @property {?number} generation - The request number, or null when selection
 *   state is absent.
 * @property {CalendarEventCalendarOption[]} options - The displayed choices.
 * @property {string} value - The selected calendar ID, or an empty string.
 */

/**
 * Values used to set the calendar control's disabled state and focus.
 *
 * @typedef {object} CalendarEventCalendarAvailabilityViewModel
 * @property {boolean} disabled - Whether calendar selection is unavailable.
 * @property {?number} generation - The request number, or null when selection
 *   state is absent.
 */

/**
 * Values that the dialog uses to render the calendar control.
 *
 * @typedef {object} CalendarEventCalendarViewModel
 * @property {?string} calendarId - The selected calendar ID, or null when absent.
 * @property {?number} generation - The route number that owns the choices,
 *   or null before choices are available.
 * @property {CalendarEventCalendarData[]} calendars - Allowed destination
 *   calendars.
 * @property {?CalendarEventCalendarData} calendar - Display data for
 *   `calendarId`, including an unavailable initial calendar, or null if no data
 *   matches.
 * @property {boolean} disabled - True if source permission or the list of
 *   destinations prevents selection.
 * @property {?CalendarEventDraftSectionValidity} validity - The validation
 *   result, or null when absent.
 */

/**
 * Data for the date and time fields.
 *
 * @typedef {object} CalendarEventDateTimeState
 * @property {?CalendarEventTimedDates} previousTimedDates - The timed backup.
 * @property {?CalendarEventDraft} baseline - Identifies the current draft.
 * @property {boolean} disabled - True while loading or saving.
 * @property {boolean} [isMultiDay] - Forces separate start/end dates.
 * @property {boolean} [hasSeparateTimezones] - Forces separate time zone fields.
 * @property {?CalendarEventDateTimeSnapshot} start - The start date and time,
 *   or null when absent.
 * @property {?CalendarEventDateTimeSnapshot} end - The end date and time,
 *   or null when absent.
 * @property {?CalendarEventDraftSectionValidity} validity - The validation
 *   result, or null when absent.
 */

/**
 * The layout, control states, and validation for the Date and Time row.
 *
 * @typedef {object} CalendarEventDateTimeViewModel
 * @property {?CalendarEventDraft} baseline - Identifies the current draft.
 * @property {string} layout - The grid layout name.
 * @property {boolean} disabled - True while loading or saving.
 * @property {boolean} optionsDisabled - Whether the options menu is disabled.
 * @property {Record<string, {checked: boolean, disabled: boolean}>} options
 *   - Menu item states, keyed by option name.
 * @property {Record<string, {id: ?string, disabled: boolean, hidden: boolean}>} timezones
 *   - Time zone control values, keyed by control name.
 * @property {{id: string, label: string}[]} timezoneOptions - Available choices.
 * @property {string} [messageId] - The Fluent ID of the current error.
 */

/**
 * The display values for one endpoint of the event.
 *
 * @typedef {object} CalendarEventDateTimeEndpointViewModel
 * @property {?CalendarEventDraft} baseline - Identifies the current draft.
 * @property {{date: string, time: string}} fields - The native input values.
 */

/**
 * Counts for the Guests row.
 *
 * @typedef {object} CalendarEventAttendeesViewModel
 * @property {number} invited - Total attendees, including the organizer.
 * @property {number} attending - Attendees with an ACCEPTED response.
 * @property {number} notAttending - Attendees with a DECLINED response.
 * @property {number} maybe - Attendees with a TENTATIVE response.
 * @property {number} pending - Attendees with a NEEDS-ACTION response.
 */

/**
 * Returns "create" or "edit" mode, or null when the session is absent.
 *
 * @type {CalendarEventCreateEditSelector<"create"|"edit"|null>}
 */
export const selectDialogMode = createSelector(
  [selectCalendarEventCreateEditSession],
  session => session?.mode ?? null
);

/**
 * Returns work status and error data, or null when the session is absent.
 * The operation request ID identifies a Save attempt. A route generation
 * identifies the event load and calendar choices. They have separate lifetimes.
 *
 * @type {CalendarEventCreateEditSelector<?CalendarEventCreateEditOperation>}
 */
export const selectCurrentOperation = createSelector(
  [selectCalendarEventCreateEditSession],
  session => session?.operation ?? null
);

/**
 * Returns whether the dialog can close now.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectCanCloseDialog = createSelector(
  [selectCurrentOperation],
  operation => operation?.status != "pending"
);

/**
 * Returns whether a pending edit prevents changing the route.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectIsEditRouteLocked = createSelector(
  [selectDialogMode, selectCanCloseDialog],
  (mode, canClose) => mode == "edit" && !canClose
);

/**
 * Returns editable values, or null before a draft exists.
 *
 * @type {CalendarEventCreateEditSelector<?CalendarEventDraft>}
 */
export const selectCurrentDraft = createSelector(
  [selectCalendarEventDraftState],
  draft => draft?.value ?? null
);

/**
 * Returns whether the dialog can show the More button.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectShowEventMenu = createSelector(
  [selectDialogMode, selectCurrentDraft],
  (mode, draft) => mode == "edit" && draft !== null
);

/**
 * Returns the source identity for Delete, or null if Delete is unavailable or
 * an operation is pending.
 *
 * @type {CalendarEventCreateEditSelector<?CalendarEventSourceIdentity>}
 */
export const selectEventToDelete = createSelector(
  [selectShowEventMenu, selectCalendarEventSourceSession, selectCanCloseDialog],
  (showMenu, source, canClose) =>
    (showMenu && canClose && source?.identity) || null
);

/**
 * Returns the Description document, or null before the route has a draft.
 *
 * @type {CalendarEventCreateEditSelector<?string>}
 */
export const selectDescriptionDocument = createSelector(
  [selectCurrentDraft],
  draft => (draft ? (draft.description ?? "") : null)
);

/**
 * Returns the text, slot, and label for the Description preview.
 *
 * @type {CalendarEventCreateEditSelector<{text: string, slot: string, labelId: string}>}
 */
export const selectDescriptionPreview = createSelector(
  [selectDescriptionDocument],
  description => {
    const text = description ? descriptionToPlainText(description).trim() : "";

    return {
      text,
      slot: text ? "content" : "",
      labelId: text
        ? "calendar-dialog-description-label"
        : "calendar-event-add-description",
    };
  }
);

/**
 * Returns names of field sections that differ from their starting values.
 * Returns an empty array when the draft is absent.
 *
 * @type {CalendarEventCreateEditSelector<string[]>}
 */
export const selectDirtySections = createSelector(
  [selectCalendarEventDraftState],
  draft => draft?.dirtySections ?? []
);

/**
 * Returns true when at least one section differs from its starting values.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectIsDirty = createSelector(
  [selectDirtySections],
  dirtySections => !!dirtySections.length
);

/**
 * Returns true when a draft exists, no work is pending, and stored results for
 * enabled sections are valid. Ignores results for disabled rows.
 * Does not run validators, require results for every field, or check current
 * calendar permissions. The dialog uses this result for edit Save.
 * Create mode can keep the Save button enabled when this result is false so
 * the user can run validators again after correcting input.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectCanSave = createSelector(
  [selectCurrentDraft, selectCalendarEventDraftState, selectCurrentOperation],
  // Field code supplies validation results. Disabled rows retain input and
  // validation, but their stored errors must not prevent saving active rows.
  (draft, draftState, operation) =>
    draft !== null &&
    operation?.status != "pending" &&
    isCalendarEventDraftValid(draftState)
);

/**
 * Returns the title, its label, and its validation message.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventTitleViewModel>}
 */
export const selectTitleViewModel = createSelector(
  [
    (state, key) => selectCurrentDraft(state, key)?.title ?? "",
    (state, key) => selectCalendarEventDraftState(state, key)?.validation.title,
    selectDialogMode,
  ],
  (value, validity, mode) => ({
    value,
    labelId:
      mode == "edit"
        ? "calendar-event-title-input-untitled"
        : "calendar-event-title-input-new",
    isInvalid: validity?.valid === false,
    messageId: validity?.messageId ?? null,
  })
);

/**
 * Returns the selected calendar ID, or null before a draft exists.
 *
 * @type {CalendarEventCreateEditSelector<?string>}
 */
export const selectCalendarId = createSelector(
  [selectCurrentDraft],
  draft => draft?.calendarId ?? null
);

/**
 * Returns the calendar to use for the new event.
 * If there are no allowed choices, keeps the window default for display.
 *
 * @param {object} state - The Redux state.
 * @param {string} sessionKey - The fixed dialog key.
 * @param {?CalendarEventCalendarData} defaultCalendar - The window default.
 * @returns {?CalendarEventCalendarData} The chosen calendar, or null.
 */
export function selectCreateCalendar(state, sessionKey, defaultCalendar) {
  const calendars = selectCalendarChoices(state, sessionKey);

  return (
    calendars.find(calendar => calendar.id == defaultCalendar?.id) ??
    calendars[0] ??
    defaultCalendar
  );
}

/**
 * Returns the request number for the calendar choices.
 * Returns null when selection state is absent.
 *
 * @type {CalendarEventCreateEditSelector<?number>}
 */
export const selectCalendarGeneration = createSelector(
  [selectCalendarSelection],
  selection => selection?.generation ?? null
);

/**
 * Returns the calendar field's validation result, or null when absent.
 *
 * @type {CalendarEventCreateEditSelector<?CalendarEventDraftSectionValidity>}
 */
export const selectCalendarValidity = createSelector(
  [selectCalendarEventDraftState],
  draft => draft?.validation.calendar ?? null
);

/**
 * Returns whether the selected calendar failed validation.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectIsCalendarInvalid = createSelector(
  [selectCalendarValidity],
  validity => validity?.valid === false
);

/**
 * Returns display data for the selected calendar, or null when no data matches.
 *
 * @type {CalendarEventCreateEditSelector<?CalendarEventCalendarData>}
 */
export const selectSelectedCalendar = createSelector(
  [selectCalendarId, selectCalendarSelection],
  (calendarId, selection) =>
    selection?.calendars.find(calendar => calendar.id == calendarId) ??
    (selection?.unavailableCalendar?.id === calendarId
      ? selection.unavailableCalendar
      : null) ??
    (selection?.calendar?.id === calendarId ? selection.calendar : null)
);

/**
 * Returns the calendar ID for the color swatch, or null if no data matches.
 *
 * @type {CalendarEventCreateEditSelector<?string>}
 */
export const selectCalendarColorId = createSelector(
  [selectSelectedCalendar],
  calendar => calendar?.id ?? null
);

/**
 * Returns true when calendar selection is unavailable.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectCalendarDisabled = createSelector(
  [selectCalendarSelection, selectCurrentOperation],
  (selection, operation) =>
    operation?.status == "pending" ||
    !selection?.canChange ||
    !selection.calendars.length
);

/**
 * Returns the disabled state and request number for calendar focus updates.
 * The request number lets the dialog clear pending focus after an unavailable
 * event loads.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventCalendarAvailabilityViewModel>}
 */
export const selectCalendarAvailability = createSelector(
  [selectCalendarDisabled, selectCalendarGeneration],
  (disabled, generation) => ({ disabled, generation })
);

/**
 * Returns true when both lists describe the same option nodes.
 *
 * @param {CalendarEventCalendarOption[]} first - The previous options.
 * @param {CalendarEventCalendarOption[]} second - The new options.
 * @returns {boolean} Whether values, labels, and disabled states match in order.
 */
function calendarOptionsEqual(first, second) {
  return (
    first.length == second.length &&
    first.every((option, index) => {
      const other = second[index];

      return (
        option.value == other.value &&
        option.label == other.label &&
        option.disabled == other.disabled
      );
    })
  );
}

/**
 * Creates a selector that reuses matching calendar option data.
 *
 * @returns {CalendarEventCreateEditSelector<CalendarEventCalendarOption[]>}
 *   The cached options selector.
 */
function createCalendarOptionsSelector() {
  return createSelector(
    [selectCalendarSelection, selectCalendarId, selectSelectedCalendar],
    (selection, calendarId, selectedCalendar) => {
      const options = (selection?.calendars ?? []).map(calendar => ({
        value: calendar.id,
        label: calendar.name,
        disabled: false,
      }));

      if (
        selectedCalendar &&
        !options.some(option => option.value == calendarId)
      ) {
        // Keep an unavailable selected calendar visible as a disabled option.
        options.unshift({
          value: selectedCalendar.id,
          label: selectedCalendar.name,
          disabled: true,
        });
      }

      return options;
    },
    { memoizeOptions: { resultEqualityCheck: calendarOptionsEqual } }
  );
}

/**
 * Returns the options to display, including a selected unavailable calendar.
 * Use a control-selector instance for independent dialog caches.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventCalendarOption[]>}
 */
export const selectCalendarOptions = createCalendarOptionsSelector();

/**
 * Creates a calendar control selector with a cache for one dialog.
 * Separate instances keep another dialog's choices out of option comparisons.
 *
 * @returns {CalendarEventCreateEditSelector<CalendarEventCalendarControlViewModel>}
 *   The selector to observe for one dialog.
 */
export function createCalendarControlSelector() {
  const selectOptions = createCalendarOptionsSelector();

  return createSelector(
    [selectCalendarGeneration, selectOptions, selectCalendarId],
    (generation, options, calendarId) => ({
      generation,
      options,
      value: calendarId ?? "",
    })
  );
}

/**
 * Returns the request, options, and selected value for the calendar control.
 * These values are applied together because replacing options resets selection.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventCalendarControlViewModel>}
 */
export const selectCalendarControlViewModel = createSelector(
  [selectCalendarGeneration, selectCalendarOptions, selectCalendarId],
  (generation, options, calendarId) => ({
    generation,
    options,
    value: calendarId ?? "",
  })
);

/**
 * Returns the calendar field values for consumers that need a combined result.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventCalendarViewModel>}
 */
export const selectCalendarViewModel = createSelector(
  [
    selectCalendarId,
    selectCalendarValidity,
    selectCalendarGeneration,
    selectCalendarSelection,
    selectSelectedCalendar,
    selectCalendarDisabled,
  ],
  (calendarId, validity, generation, selection, calendar, disabled) => ({
    calendarId,
    validity,
    generation,
    calendars: selection?.calendars ?? [],
    calendar,
    disabled,
  })
);

/**
 * Returns the starting values that identify the current draft lifetime.
 * Ordinary field edits preserve this object; resetting the draft replaces it.
 *
 * @type {CalendarEventCreateEditSelector<?CalendarEventDraft>}
 */
export const selectDraftBaseline = createSelector(
  [selectCalendarEventDraftState],
  draft => draft?.baseline ?? null
);

/**
 * Returns whether editable fields are unavailable during loading or Save.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
const selectDraftControlsDisabled = createSelector(
  [selectCurrentDraft, selectCurrentOperation],
  (draft, operation) =>
    !draft || operation?.status == "pending" || operation?.status == "success"
);

/**
 * Returns the date and time values, validation, and draft identity.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventDateTimeState>}
 */
export const selectDateTimeState = createSelector(
  [
    (state, key) => selectCurrentDraft(state, key)?.start ?? null,
    (state, key) => selectCurrentDraft(state, key)?.end ?? null,
    (state, key) =>
      selectCalendarEventDraftState(state, key)?.validation.dateTime ?? null,
    selectDraftBaseline,
    selectDraftControlsDisabled,
    (state, key) => selectCurrentDraft(state, key)?.isMultiDay,
    (state, key) => selectCurrentDraft(state, key)?.hasSeparateTimezones,
    (state, key) =>
      selectCalendarEventDraftState(state, key)?.previousTimedDates ?? null,
  ],
  (
    start,
    end,
    validity,
    baseline,
    disabled,
    isMultiDay,
    hasSeparateTimezones,
    previousTimedDates
  ) => ({
    start,
    end,
    validity,
    baseline,
    disabled,
    isMultiDay,
    hasSeparateTimezones,
    previousTimedDates,
  })
);

/**
 * Returns available zones for the current calendar and draft.
 *
 * @type {CalendarEventCreateEditSelector<{id: string, label: string}[]>}
 */
const selectDateTimeTimezoneOptions = (state, sessionKey) =>
  selectDraftBaseline(state, sessionKey)
    ? getDateTimeTimezoneOptions(selectCalendarId(state, sessionKey))
    : EMPTY_TIMEZONES;

/**
 * Returns the Date and Time layout, control states, and validation.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventDateTimeViewModel>}
 */
export const selectDateTimeViewModel = createSelector(
  [selectDateTimeState, selectDateTimeTimezoneOptions],
  projectDateTimeControls
);

/**
 * Returns the Date and Time inputs for the start of the event.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventDateTimeEndpointViewModel>}
 */
export const selectStartDateTimeViewModel = createSelector(
  [
    (state, key) => selectCurrentDraft(state, key)?.start ?? null,
    selectDraftBaseline,
  ],
  projectDateTimeEndpoint
);

/**
 * Returns the Date and Time inputs for the end of the event.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventDateTimeEndpointViewModel>}
 */
export const selectEndDateTimeViewModel = createSelector(
  [
    (state, key) => selectCurrentDraft(state, key)?.end ?? null,
    selectDraftBaseline,
  ],
  (value, baseline) => projectDateTimeEndpoint(value, baseline, true)
);

/**
 * Data for the main Repeat entry and Repeat subview.
 *
 * @typedef {object} CalendarEventRecurrenceViewModel
 * @property {?CalendarEventDraft} baseline - Identifies the current draft.
 * @property {boolean} disabled - True if this event cannot change its repeat rule.
 * @property {boolean} enabled - True if the event repeats.
 * @property {boolean} isOccurrence - True when editing one occurrence.
 * @property {?CalendarEventRepeatRule} rule - The retained repeat rule.
 * @property {?CalendarEventDateTimeSnapshot} start - The event's start date and time.
 */

/**
 * Returns the current repeat rule and whether the user can edit it.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventRecurrenceViewModel>}
 */
export const selectRecurrenceViewModel = createSelector(
  [
    (state, key) => selectCurrentDraft(state, key)?.recurrenceRule ?? null,
    (state, key) => !!selectCurrentDraft(state, key)?.enabledRows?.recurrence,
    (state, key) =>
      !!selectCalendarEventSourceSession(state, key)?.identity?.recurrenceId,
    selectDraftBaseline,
    selectDraftControlsDisabled,
    (state, key) => selectCurrentDraft(state, key)?.start ?? null,
  ],
  (rule, enabled, isOccurrence, baseline, disabled, start) => ({
    rule,
    enabled,
    baseline,
    disabled: disabled || isOccurrence,
    start,
    isOccurrence,
  })
);

/**
 * Returns whether the active Repeat rule has an end before the event starts.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectIsRepeatEndInvalid = createSelector(
  [selectRecurrenceViewModel],
  ({ enabled, isOccurrence, rule, start, baseline }) =>
    enabled &&
    !isOccurrence &&
    isRepeatEndBeforeStart(rule, start, baseline?.start)
);

/**
 * The Repeat entry and menu item in the Date and Time row.
 *
 * @typedef {object} CalendarEventRepeatRowViewModel
 * @property {boolean} hidden - Whether to hide the Repeat entry.
 * @property {boolean} disabled - Whether the Repeat action is disabled.
 * @property {string} labelId - The Fluent ID for the Repeat action.
 * @property {string} summary - The text to show on the Repeat entry.
 * @property {boolean} hasInvalidEnd - Whether to show the end date error.
 */

/**
 * Returns the Repeat row values and the same end error that blocks Save.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventRepeatRowViewModel>}
 */
export const selectRepeatRowViewModel = createSelector(
  [selectRecurrenceViewModel, selectIsRepeatEndInvalid],
  ({ enabled, disabled, rule, start }, hasInvalidEnd) => ({
    hidden: !enabled,
    disabled,
    labelId: enabled
      ? "calendar-event-repeat-remove"
      : "calendar-event-repeat-add",
    summary: enabled
      ? formatRepeatSummary(rule, start && dateTimeFromSnapshot(start))
      : "",
    hasInvalidEnd,
  })
);

/**
 * Returns the availability value without initializing a missing draft field.
 *
 * @type {CalendarEventCreateEditSelector<?string>}
 */
export const selectAvailability = createSelector(
  [selectCurrentDraft],
  draft => draft?.availability ?? null
);

/**
 * Returns the privacy value without initializing a missing draft field.
 *
 * @type {CalendarEventCreateEditSelector<?string>}
 */
export const selectPrivacy = createSelector(
  [selectCurrentDraft],
  draft => draft?.privacy ?? null
);

/**
 * Returns the Save button state and the status message ID for Save or Delete.
 * Create Save can retry field validation while Edit Save uses stored results.
 * Keep Save disabled after success until the dialog closes.
 *
 * @type {function(object, string, boolean): CalendarEventSaveViewModel}
 */
export const selectSaveViewModel = createSelector(
  [
    selectDialogMode,
    selectCurrentOperation,
    (state, key) => selectCurrentDraft(state, key) !== null,
    selectCanSave,
    selectIsCalendarInvalid,
    selectIsRepeatEndInvalid,
    (state, key) =>
      selectCalendarEventDraftState(state, key)?.validation.dateTime?.valid !==
      false,
    (_state, _key, isEditReady) => isEditReady,
  ],
  (
    mode,
    operation,
    hasDraft,
    canSave,
    hasInvalidCalendar,
    isRepeatEndInvalid,
    hasValidDateTime,
    isEditReady
  ) => {
    const isSaving = operation?.status == "pending";
    const canEnableSave =
      mode == "create" ? hasDraft && hasValidDateTime : isEditReady && canSave;
    const errorCode = operation?.error?.code;
    const isCalendarInvalid =
      errorCode == "event-validation-failed" && hasInvalidCalendar;
    let statusMessageId = null;

    if (isSaving) {
      statusMessageId =
        operation.kind == "delete"
          ? "calendar-event-deleting"
          : "calendar-event-saving";
    } else if (errorCode == "event-save-failed") {
      statusMessageId = "calendar-event-save-failed";
    } else if (errorCode == "event-reminder-action-unsupported") {
      statusMessageId = "calendar-event-reminder-action-unsupported";
    } else if (errorCode == "event-reminder-limit-exceeded") {
      statusMessageId = "calendar-event-reminder-limit-exceeded";
    } else if (errorCode == "event-delete-failed") {
      statusMessageId = "calendar-event-delete-failed";
    } else if (errorCode == "event-delete-unavailable") {
      statusMessageId = "calendar-event-delete-unavailable";
    } else if (isCalendarInvalid) {
      statusMessageId = "calendar-event-calendar-unavailable";
    }

    return {
      isSaving,
      isSaveDisabled:
        !canEnableSave ||
        isRepeatEndInvalid ||
        isSaving ||
        operation?.status == "success",
      isCalendarInvalid,
      statusMessageId,
    };
  }
);

/**
 * Returns the request and draft that completed Save, or null.
 *
 * @type {CalendarEventCreateEditSelector<?CalendarEventCompletedSave>}
 */
export const selectCompletedSave = createSelector(
  [selectCurrentOperation, selectDraftBaseline],
  (operation, baseline) => {
    if (operation?.kind != "save" || operation.status != "success") {
      return null;
    }

    return { requestId: operation.requestId, baseline };
  }
);

/**
 * Returns whether a newly completed Save still owns the current draft.
 * A draft reset can leave the completed request in the store. It must not
 * trigger another close for that request.
 *
 * @param {object} state - The Redux state.
 * @param {string} sessionKey - The fixed dialog key.
 * @param {CalendarEventCompletedSave|null} [completedSave] - The observed completion.
 * @param {CalendarEventCompletedSave|null} [previousSave] - The previous completion.
 * @returns {boolean} Whether to close the dialog.
 */
export function selectCanCloseAfterSave(
  state,
  sessionKey,
  completedSave,
  previousSave
) {
  if (!completedSave || previousSave?.requestId === completedSave.requestId) {
    return false;
  }

  const currentSave = selectCompletedSave(state, sessionKey);

  return (
    currentSave !== null &&
    currentSave.requestId === completedSave.requestId &&
    currentSave.baseline === completedSave.baseline
  );
}

/**
 * Returns whether an input is unavailable during loading or Save.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectInputDisabled = createSelector(
  [selectCurrentDraft, selectCurrentOperation],
  (draft, operation) =>
    !draft || operation?.status == "pending" || operation?.status == "success"
);

/**
 * Returns stable values for the availability control and its draft lifetime.
 * The baseline is an identity token, not a source of availability defaults.
 *
 * @type {CalendarEventCreateEditSelector<{
 *   value: ?string, baseline: ?CalendarEventDraft, disabled: boolean
 * }>}
 */
export const selectAvailabilityControl = createSelector(
  [selectAvailability, selectDraftBaseline, selectDraftControlsDisabled],
  (value, baseline, disabled) => ({ value, baseline, disabled })
);

/**
 * Returns values for the privacy control, the draft baseline, and the disabled
 * state of the select.
 *
 * @type {CalendarEventCreateEditSelector<{
 *   value: ?string, baseline: ?CalendarEventDraft, disabled: boolean
 * }>}
 */
export const selectPrivacyControl = createSelector(
  [selectPrivacy, selectDraftBaseline, selectDraftControlsDisabled],
  (value, baseline, disabled) => ({ value, baseline, disabled })
);

/**
 * Reuses one empty array so `createSelector` can keep its cached result.
 *
 * @type {ReadonlyArray<string>}
 */
const EMPTY_CATEGORIES = Object.freeze([]);

/**
 * Returns a copy of selected names without observing other draft fields.
 * Reuses the previous array when names and order match, so the store observer
 * does not rebuild category controls for an unchanged selection.
 *
 * @type {CalendarEventCreateEditSelector<string[]>}
 */
export const selectCategories = createSelector(
  [
    (state, sessionKey) =>
      selectCurrentDraft(state, sessionKey)?.categories ?? EMPTY_CATEGORIES,
  ],
  categories => [...categories],
  {
    memoizeOptions: {
      resultEqualityCheck: (previous, current) =>
        previous.length == current.length &&
        previous.every((category, index) => category == current[index]),
    },
  }
);

/**
 * Values that the category row reads through the session mixin.
 *
 * @typedef {object} CalendarEventCategoryViewModel
 * @property {string[]} categories - The selected names in draft order.
 * @property {"create"|"edit"|null} mode - The current route mode, or null after cleanup.
 * @property {boolean} hasDraft - True when editable values are present.
 * @property {?CalendarEventCategoryOption[]} options - Available names and
 *   colors. An empty array is a completed load; null means no options loaded.
 * @property {boolean} disabled - True if the draft or options are absent, or
 *   Save is pending. The row disables its controls and ignores change requests
 *   while this is true.
 */

/**
 * Returns the category row's display data and whether changes are disabled.
 * Observes options separately so loading choices also updates an empty row.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventCategoryViewModel>}
 */
export const selectCategoryViewModel = createSelector(
  [
    selectCategories,
    selectCategoryOptions,
    selectDialogMode,
    (state, sessionKey) => selectCurrentDraft(state, sessionKey) !== null,
    (state, sessionKey) =>
      selectCurrentOperation(state, sessionKey)?.status == "pending",
  ],
  (categories, options, mode, hasDraft, saving) => ({
    categories,
    options,
    mode,
    hasDraft,
    disabled: !hasDraft || options === null || saving,
  })
);

/**
 * Returns the saved attachment count, or zero when there is no loaded event.
 *
 * @type {CalendarEventCreateEditSelector<number>}
 */
export const selectAttachmentCount = createSelector(
  [selectCalendarEventSourceSession],
  session => session?.snapshot?.event.attachmentCount ?? 0
);

/**
 * Returns whether the Video row is on in the draft. Returns false when the
 * draft or the flag is absent.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectVideoEnabled = createSelector(
  [selectCurrentDraft],
  draft => draft?.enabledRows?.video === true
);

/**
 * Returns the video URL text in the draft. Returns an empty string when the
 * draft or the URL is absent.
 *
 * @type {CalendarEventCreateEditSelector<string>}
 */
export const selectVideoUrl = createSelector(
  [selectCurrentDraft],
  draft => draft?.videoUrl ?? ""
);

/**
 * Returns whether the Video controls are unavailable. They are unavailable
 * without a draft and while Save is pending.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectVideoDisabled = createSelector(
  [selectCurrentDraft, selectCurrentOperation],
  (draft, operation) => !draft || operation?.status == "pending"
);

/**
 * Returns whether the Location row is on in the draft. Returns false when the
 * draft or the flag is absent.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectLocationEnabled = createSelector(
  [selectCurrentDraft],
  draft => draft?.enabledRows?.location === true
);

/**
 * Returns the location text in the draft. Returns an empty string when the
 * draft or the text is absent.
 *
 * @type {CalendarEventCreateEditSelector<string>}
 */
export const selectLocationText = createSelector(
  [selectCurrentDraft],
  draft => draft?.location ?? ""
);

/**
 * Returns whether the Location controls are unavailable. They are unavailable
 * without a draft and while Save is pending.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectLocationControlsDisabled = createSelector(
  [selectCurrentDraft, selectCurrentOperation],
  (draft, operation) => !draft || operation?.status == "pending"
);

const EMPTY_REMINDERS = Object.freeze([]);

/**
 * Returns the reminders in the draft. Returns an empty array when the
 * draft or the reminders are absent.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventReminderSnapshot[]>}
 */
export const selectReminders = createSelector(
  [selectCurrentDraft],
  draft => draft?.reminders ?? EMPTY_REMINDERS
);

/**
 * Returns the IDs of reminders whose actions the destination does not support.
 * Checks the reminders when the user selects a different calendar in edit mode.
 *
 * @type {CalendarEventCreateEditSelector<string[]>}
 */
export const selectUnsupportedReminderIds = createSelector(
  [
    selectDialogMode,
    selectDraftBaseline,
    selectSelectedCalendar,
    selectReminders,
  ],
  (mode, baseline, calendar, reminders) => {
    if (
      mode != "edit" ||
      !baseline ||
      !calendar ||
      baseline.calendarId == calendar.id
    ) {
      return [];
    }

    const actions = calendar.reminderActions ?? ["DISPLAY"];

    // New reminders use a supported action unless the calendar supports none.
    return reminders
      .filter(reminder => !actions.includes(reminder.action ?? actions[0]))
      .map(reminder => reminder.id);
  }
);

/**
 * Returns whether the selected calendar allows another reminder.
 * A calendar without a limit allows any number of reminders.
 *
 * @type {CalendarEventCreateEditSelector<boolean>}
 */
export const selectCanAddReminder = createSelector(
  [selectSelectedCalendar, selectReminders],
  (calendar, reminders) => {
    const maxReminderCount = calendar?.maxReminderCount;

    return maxReminderCount == null || reminders.length < maxReminderCount;
  }
);

/**
 * Returns the invited count and four response counts. Counts attendees with
 * other responses and an organizer outside the attendee list in the
 * invited total only.
 *
 * @type {CalendarEventCreateEditSelector<CalendarEventAttendeesViewModel>}
 */
export const selectAttendeesViewModel = createSelector(
  [
    (state, sessionKey) =>
      selectCurrentDraft(state, sessionKey)?.attendees ?? EMPTY_ATTENDEES,
    (state, sessionKey) =>
      selectCurrentDraft(state, sessionKey)?.organizer ?? null,
  ],
  (attendees, organizer) => {
    const organizerIsAttendee =
      organizer?.id &&
      attendees.some(
        attendee => attendee.id.toLowerCase() == organizer.id.toLowerCase()
      );
    const counts = {
      invited: attendees.length + (organizer && !organizerIsAttendee ? 1 : 0),
      attending: 0,
      notAttending: 0,
      maybe: 0,
      pending: 0,
    };
    for (const attendee of attendees) {
      switch (attendee.participationStatus) {
        case "ACCEPTED":
          counts.attending++;
          break;
        case "DECLINED":
          counts.notAttending++;
          break;
        case "TENTATIVE":
          counts.maybe++;
          break;
        case "NEEDS-ACTION":
          counts.pending++;
          break;
      }
    }
    return counts;
  }
);

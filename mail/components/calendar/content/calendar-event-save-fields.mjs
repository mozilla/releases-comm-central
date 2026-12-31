/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { applyDescription } from "./calendar-event-description-format.mjs";
import { REMINDER_UNIT_SECONDS } from "./calendar-event-reminder-data.mjs";
import { applyRepeatRule, repeatUntilDate } from "./calendar-event-repeat.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CalAlarm: "resource:///modules/CalAlarm.sys.mjs",
});

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);
const { CalTimezone } = ChromeUtils.importESModule(
  "resource:///modules/CalTimezone.sys.mjs"
);
const { default: ICAL } = ChromeUtils.importESModule(
  "resource:///modules/calendar/Ical.sys.mjs"
);

/**
 * Defines how Save checks and copies one section of unsaved values.
 * A section groups related fields, such as the start and end times.
 * `keys` lists the draft properties passed to `apply` and `validate`.
 * For example, a location helper copies `location` to the event's LOCATION
 * property. The event is a Calendar object; the draft contains plain data.
 *
 * For enabled fields, create Save calls `validate` when supplied. After
 * validation succeeds, create Save calls `apply` for those fields.
 * Disabled fields add no properties to a new event.
 * Edit Save skips unchanged categories, availability, privacy, Video, and Location. For
 * each field it saves, edit Save calls `apply` for an enabled row or `remove`
 * for a disabled row.
 * Both paths keep disabled fields' input in the draft for retry.
 * Field code supplies defaults and checks permissions for its own values.
 *
 * @typedef {object} CalendarEventSaveField
 * @property {string[]} keys - Draft properties owned by this field.
 * @property {(event: calIEvent, values: CalendarEventDraft) => void} apply
 *   - Copies enabled values to an event whose properties can still change.
 * @property {(event: calIEvent) => void} [remove] - Removes this field's old
 *   properties from the mutable event copy. Required for optional rows used by
 *   edit Save.
 * @property {(values: CalendarEventDraft) => CalendarEventDraftSectionValidity}
 *   [validate] - Checks enabled values and displays errors during create Save.
 *   Returns the result for Save to store. Edit Save uses stored results instead.
 */

/**
 * Copies selected category names to the event being saved.
 *
 * Keeps each name intact, including commas and names absent from preferences.
 * Missing or empty categories clear the event's categories. Edit Save uses
 * this helper when the enabled state or enabled selection changes. Turning
 * off the row calls `remove`. Create Save skips a disabled row. The draft
 * keeps its selected names for retry. Save writes the event through a Calendar
 * transaction after this helper updates it.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventCategorySaveField = {
  keys: ["categories"],
  apply: (event, values) => event.setCategories(values.categories ?? []),
  remove: event => event.setCategories([]),
};

/**
 * Returns whether the event's CONFERENCE property is a video conference.
 * Only a FEATURE parameter that lists VIDEO makes it one. A property without
 * FEATURE, or with other features such as PHONE, belongs to no row.
 *
 * @param {calIEvent} event - The event to read.
 * @returns {boolean} True if the FEATURE parameter lists VIDEO.
 */
function isVideoConference(event) {
  const features = event.getPropertyParameter("CONFERENCE", "FEATURE") ?? "";

  return features.toUpperCase().split(",").includes("VIDEO");
}

/**
 * Returns the URL of the event's video conference, or an empty string.
 * Phone, chat, and other conferences return an empty string. Save leaves them
 * unchanged unless the user adds a new video URL.
 *
 * @param {calIEvent} event - The event to read.
 * @returns {string} The video URL, or an empty string.
 */
export function getEventVideoUrl(event) {
  return isVideoConference(event)
    ? (event.getProperty("CONFERENCE") ?? "")
    : "";
}

/**
 * Copies the Video URL to the event's CONFERENCE property.
 *
 * Writes the trimmed URL with `VALUE=URI` and `FEATURE=VIDEO`. An empty URL
 * writes nothing and removes an old video conference. If the event already has
 * the same video URL, leaves the property and its other parameters unchanged.
 * A new URL replaces any existing CONFERENCE property, because an event keeps
 * one value for each property name. Edit Save skips this row if the draft has
 * the same URL and enabled state as its starting values. Otherwise, it calls
 * `remove` for a disabled row, which removes only a video conference. Create
 * Save skips a disabled row. The draft keeps its URL for retry.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventVideoSaveField = {
  keys: ["videoUrl"],
  apply: (event, values) => {
    const url = values.videoUrl?.trim() ?? "";

    if (!url) {
      calendarEventVideoSaveField.remove(event);
      return;
    }

    if (getEventVideoUrl(event) == url) {
      return;
    }

    event.deleteProperty("CONFERENCE");
    event.setProperty("CONFERENCE", url);
    event.setPropertyParameter("CONFERENCE", "VALUE", "URI");
    event.setPropertyParameter("CONFERENCE", "FEATURE", "VIDEO");
  },
  remove: event => {
    if (isVideoConference(event)) {
      event.deleteProperty("CONFERENCE");
    }
  },
};

/**
 * Copies the Location text to the event's LOCATION property.
 *
 * Writes the trimmed text. Empty or blank text removes the saved location,
 * because an event drops a property that is set to an empty string. Edit Save
 * skips this row if the draft has the same text and enabled state as its
 * starting values. Otherwise, it calls `remove` for a disabled row. Create Save
 * skips a disabled row. The draft keeps its text, untrimmed, for retry.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventLocationSaveField = {
  keys: ["location"],
  apply: (event, values) =>
    event.setProperty("LOCATION", values.location?.trim() ?? ""),
  remove: event => event.deleteProperty("LOCATION"),
};

/**
 * Writes Busy or Free to the event's `TRANSP` property. Default clears it.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventAvailabilitySaveField = {
  keys: ["availability"],
  apply(event, { availability }) {
    switch (availability) {
      case "busy":
        event.setProperty("TRANSP", "OPAQUE");
        break;
      case "free":
        event.setProperty("TRANSP", "TRANSPARENT");
        break;
      case "default":
        event.deleteProperty("TRANSP");
        break;
    }
  },
};

/**
 * Sets `CLASS` to `CONFIDENTIAL` for `datetime` or `PRIVATE` for `private`.
 * Removes `CLASS` for `default`.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventPrivacySaveField = {
  keys: ["privacy"],
  apply(event, { privacy }) {
    switch (privacy) {
      case "datetime":
        event.setProperty("CLASS", "CONFIDENTIAL");
        break;
      case "private":
        event.setProperty("CLASS", "PRIVATE");
        break;
      case "default":
        event.deleteProperty("CLASS");
        break;
    }
  },
};

/**
 * Returns an alarm for a draft reminder. Changing the trigger keeps the
 * original alarm's other settings. An absolute alarm keeps its original date.
 *
 * @param {calIEvent} event - The event on the destination calendar.
 * @param {CalendarEventReminderSnapshot} reminder - The draft reminder.
 * @returns {calIAlarm} The alarm to save.
 */
function alarmFromReminder(event, { icalString, offset }) {
  const alarm = new lazy.CalAlarm(icalString);

  if (!icalString) {
    const actions = event.calendar.getProperty(
      "capabilities.alarms.actionValues"
    ) || ["DISPLAY"];

    alarm.action = actions.includes("DISPLAY") ? "DISPLAY" : actions[0];
  }

  if (!offset) {
    return alarm;
  }

  const related =
    offset.anchor == "end"
      ? Ci.calIAlarm.ALARM_RELATED_END
      : Ci.calIAlarm.ALARM_RELATED_START;
  const seconds =
    offset.amount *
    REMINDER_UNIT_SECONDS[offset.unit] *
    (offset.relation == "before" ? -1 : 1);

  if (alarm.related != related || alarm.offset?.inSeconds != seconds) {
    const duration = cal.createDuration();

    duration.inSeconds = seconds;
    alarm.related = related;
    alarm.offset = duration;
  }

  return alarm;
}

/**
 * Returns a key for comparing alarms. Use the same duration for equivalent
 * offsets, such as one hour and 60 minutes. Keep the anchor, action, and
 * other alarm properties in the comparison.
 *
 * @param {calIAlarm} alarm - The alarm to compare.
 * @returns {string} The alarm's iCalendar text with a normalized offset.
 */
function getAlarmKey(alarm) {
  if (!alarm.offset) {
    return alarm.icalString;
  }

  const normalized = alarm.clone();
  const duration = cal.createDuration();
  duration.inSeconds = alarm.offset.inSeconds;
  normalized.offset = duration;

  return normalized.icalString;
}

/**
 * Copies reminders to the event being saved. If the edit draft did not change
 * reminders, keep the latest event alarms and remove only duplicates.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventRemindersSaveField = {
  keys: ["reminders"],
  apply(event, { reminders }) {
    const originalAlarms = event.getAlarms();
    const alarms = reminders
      ? reminders.map(reminder => alarmFromReminder(event, reminder))
      : originalAlarms;
    const uniqueAlarms = new Map();

    for (const alarm of alarms) {
      const key = getAlarmKey(alarm);
      if (!uniqueAlarms.has(key)) {
        uniqueAlarms.set(key, alarm);
      }
    }

    const originalKeys = new Set(originalAlarms.map(getAlarmKey));
    const hasSameAlarms =
      originalKeys.size == uniqueAlarms.size &&
      originalKeys.isSubsetOf(uniqueAlarms);

    if (hasSameAlarms && originalAlarms.length == uniqueAlarms.size) {
      return;
    }

    event.clearAlarms();
    for (const alarm of uniqueAlarms.values()) {
      event.addAlarm(alarm);
    }

    // Removing a duplicate leaves the remaining alarm's dismissal in effect.
    if (hasSameAlarms) {
      return;
    }

    event.alarmLastAck = null;
    for (const [propertyName] of event.properties) {
      if (propertyName.startsWith("X-MOZ-SNOOZE-TIME")) {
        event.deleteProperty(propertyName);
      }
    }
  },
};

/**
 * Copies field values for Save without clearing retained draft values.
 * Copies only the properties listed in each helper's `keys`.
 * An `enabledRows` flag of false disables a section. A missing flag keeps the
 * section enabled. Disabled sections receive an empty `values` object.
 *
 * @param {CalendarEventDraft} draft - The retained draft.
 * @param {Record<string, CalendarEventSaveField>} fields - Field conversion code.
 * @returns {Record<string, {enabled: boolean, values: CalendarEventDraft}>}
 *   Copied values and enabled state for each field.
 */
export function prepareCalendarEventSave(draft, fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([section, field]) => {
      const enabled = draft.enabledRows?.[section] !== false;
      const values = {};

      // Copy only properties owned by this field. Disabled rows keep an empty
      // values object while their draft values remain available for retry.
      if (enabled) {
        for (const key of field.keys) {
          if (Object.hasOwn(draft, key)) {
            values[key] = structuredClone(draft[key]);
          }
        }
      }

      return [section, { enabled, values }];
    })
  );
}

/**
 * Recreates a Calendar date and time from a draft value.
 *
 * @param {CalendarEventDateTimeSnapshot} value - The date and time to restore.
 * @returns {calIDateTime} The restored date, time, and time zone.
 */
export function dateTimeFromSnapshot(value) {
  const date = cal.createDateTime(value.icalString);
  const timezone = value.timezoneDefinition
    ? new CalTimezone(
        ICAL.Timezone.fromData({ component: value.timezoneDefinition })
      )
    : cal.timezoneService.getTimezone(value.timezoneId);

  if (timezone) {
    date.timezone = timezone;
  }

  date.isDate = value.isDate;

  return date;
}

/**
 * Returns the change from the saved occurrence to the edited date.
 *
 * @param {calIDateTime} editedDate - The date and time requested by the edit.
 * @param {calIDateTime} occurrenceDate - The current date and time of the occurrence.
 * @param {boolean} hasTimezoneChange - Whether the user changed the time zone
 *   of the timed date.
 * @returns {calIDuration} The change to apply to the series date.
 */
function getOccurrenceDateShift(editedDate, occurrenceDate, hasTimezoneChange) {
  const keepsLocalTime =
    editedDate.isDate === occurrenceDate.isDate &&
    editedDate.timezone.tzid === occurrenceDate.timezone.tzid &&
    editedDate.hour === occurrenceDate.hour &&
    editedDate.minute === occurrenceDate.minute &&
    editedDate.second === occurrenceDate.second;

  if (!hasTimezoneChange && !keepsLocalTime) {
    return editedDate.subtractDate(occurrenceDate);
  }

  // Use local dates and times. The time zone offsets can differ between the
  // occurrence and the start of the series.
  const { floating } = cal.dtz;
  const editedLocal = editedDate.getInTimezone(floating);
  const occurrenceLocal = occurrenceDate.getInTimezone(floating);

  return editedLocal.subtractDate(occurrenceLocal);
}

/**
 * Writes the validated start and end values when saving a new event.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventDateTimeSaveField = {
  keys: ["start", "end"],
  apply(event, { start, end }) {
    event.startDate = dateTimeFromSnapshot(start);
    event.endDate = dateTimeFromSnapshot(end);
  },
};

/**
 * Updates Repeat on the event copy used by a create or edit transaction.
 * On edit, the Save controller skips this field when its draft is unchanged.
 *
 * @type {CalendarEventSaveField}
 */
export const calendarEventRecurrenceSaveField = {
  keys: ["recurrenceRule"],
  apply: (event, { recurrenceRule }) => applyRepeatRule(event, recurrenceRule),
  remove(event) {
    if (!event.recurrenceId) {
      event.recurrenceInfo = null;
    }
  },
};

/**
 * Sets the event start and preserves existing repeat cutoffs.
 *
 * @param {calIEvent} event - The event copy whose dates can change.
 * @param {calIDateTime} start - The new start of the event or series.
 */
function setEventStartDate(event, start) {
  const originalStart = event.startDate;
  const recurrenceInfo = event.recurrenceInfo;

  if (!recurrenceInfo || event.recurrenceId || !originalStart) {
    event.startDate = start;

    return;
  }

  const { CalRecurrenceRule } = ChromeUtils.importESModule(
    "resource:///modules/CalRecurrenceRule.sys.mjs"
  );

  const cutoffs = [];

  for (const rule of recurrenceInfo.getRecurrenceItems()) {
    const isRecurrenceRule =
      rule instanceof CalRecurrenceRule ||
      rule instanceof Ci.calIRecurrenceRule;

    if (!isRecurrenceRule || rule.isByCount) {
      continue;
    }

    const cutoff = rule.untilDate;

    if (cutoff) {
      cutoffs.push([rule, cutoff.clone()]);
    }
  }

  // Setting DTSTART shifts exceptions with the series, and also shifts UNTIL.
  // The date fields move the event. Repeat controls set the cutoff.
  event.startDate = start;

  for (const [rule, cutoff] of cutoffs) {
    if (
      start.isDate == originalStart.isDate &&
      start.timezone.isFloating == originalStart.timezone.isFloating
    ) {
      rule.untilDate = cutoff;
      continue;
    }

    const local = cutoff.getInTimezone(originalStart.timezone);
    rule.untilDate = repeatUntilDate(local.icalString.slice(0, 8), start);
  }
}

/**
 * Copies changed title, description, and dates into a mutable event.
 * `baseline` contains the starting draft values. Comparing with that baseline
 * identifies user changes, even if another editor has since saved the event.
 * Unchanged values retain the event's latest saved data.
 *
 * An occurrence is one event in a repeating series. If the user chooses to edit
 * the whole series from an occurrence, applies that occurrence's date change
 * to the parent series. For example, moving the occurrence one hour later moves
 * the parent dates one hour later; it does not copy the occurrence's date.
 *
 * @param {calIEvent} event - The mutable event copy selected for Save.
 * @param {CalendarEventDraft} draft - Entered values.
 * @param {CalendarEventDraft} baseline - Values at the start of editing.
 * @param {calIEvent} occurrence - The requested live event or occurrence.
 */
export function applyCalendarEventDraft(event, draft, baseline, occurrence) {
  // Compare with the original draft, not the reloaded event. Values the user
  // did not change must preserve updates from earlier saves.
  if (draft.title !== baseline.title) {
    event.title = draft.title;
  }

  if (draft.description !== baseline.description) {
    applyDescription(event, draft.description);
  }

  for (const [key, property] of [
    ["start", "startDate"],
    ["end", "endDate"],
  ]) {
    if (JSON.stringify(draft[key]) === JSON.stringify(baseline[key])) {
      continue;
    }

    const value = draft[key];
    if (!value) {
      event[property] = null;
      continue;
    }

    const date = dateTimeFromSnapshot(value);
    let updatedDate = date;

    if (occurrence.recurrenceId && !event.recurrenceId) {
      // Apply the selected occurrence's date change to the parent series.
      const occurrenceDate = occurrence[property];
      const seriesDate = event[property];
      const hasTimezoneChange =
        baseline[key]?.isDate === false &&
        !date.isDate &&
        !occurrenceDate.isDate &&
        !seriesDate.isDate &&
        value.timezoneId !== baseline[key].timezoneId;
      const shifted = seriesDate.clone();

      shifted.addDuration(
        getOccurrenceDateShift(date, occurrenceDate, hasTimezoneChange)
      );

      shifted.isDate = date.isDate;

      if (hasTimezoneChange) {
        // Assign the new time zone to keep the local time after the shift.
        shifted.timezone = date.timezone;
        updatedDate = shifted;
      } else {
        updatedDate = shifted.getInTimezone(date.timezone);
      }
    }

    if (key == "start") {
      setEventStartDate(event, updatedDate);
    } else {
      event.endDate = updatedDate;
    }
  }
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export const REMINDER_UNIT_SECONDS = Object.freeze({
  weeks: 604800,
  days: 86400,
  hours: 3600,
  minutes: 60,
  seconds: 1,
});

/**
 * @typedef {object} CalendarEventReminderOffset
 * @property {number} amount - The nonnegative offset in the selected unit.
 * @property {string} unit - A key from REMINDER_UNIT_SECONDS.
 * @property {"before"|"after"} relation - Which side of the anchor to use.
 * @property {"start"|"end"} anchor - Which event date to use.
 */

/**
 * @typedef {object} CalendarEventReminderSnapshot
 * @property {string} id - The row ID for this draft.
 * @property {?CalendarEventReminderOffset} offset - Null for an absolute alarm.
 * @property {string} [action] - The saved alarm action, such as DISPLAY.
 * @property {string} [icalString] - The original alarm, including fields the row cannot edit.
 * @property {string} [textLabel] - The display text of the original alarm.
 */

/**
 * Returns the reminder defaults for a new event from the Calendar preferences.
 * If these preferences are unavailable, the default is a reminder 10 minutes
 * before the event starts.
 *
 * @returns {CalendarEventReminderSnapshot[]} The starting reminders.
 */
export function getDefaultEventReminders() {
  // Calendar's registered Off value applies when there is no user override.
  // If the preference itself is missing, allow the 10-minute fallback.
  if (Services.prefs.getIntPref("calendar.alarms.onforevents", 1) != 1) {
    return [];
  }

  const amount = Services.prefs.getIntPref("calendar.alarms.eventalarmlen", 10);
  const preferredUnit = Services.prefs.getStringPref(
    "calendar.alarms.eventalarmunit",
    "minutes"
  );
  const unit = Object.hasOwn(REMINDER_UNIT_SECONDS, preferredUnit)
    ? preferredUnit
    : "minutes";

  return [
    {
      id: Services.uuid.generateUUID().toString(),
      offset: {
        amount: Math.max(0, amount),
        unit,
        relation: "before",
        anchor: "start",
      },
    },
  ];
}

/**
 * Copies an alarm into the draft. Keep the original alarm so Save can preserve
 * options such as the action, repeat interval, and attendees.
 *
 * @param {calIAlarm} alarm - The saved alarm.
 * @returns {CalendarEventReminderSnapshot} The reminder draft row.
 */
export function snapshotEventReminder(alarm) {
  const result = {
    id: Services.uuid.generateUUID().toString(),
    action: alarm.action,
    icalString: alarm.icalString,
    textLabel: alarm.toString(),
    offset: null,
  };

  if (alarm.offset) {
    const seconds = Math.abs(alarm.offset.inSeconds);
    const unit = seconds
      ? Object.keys(REMINDER_UNIT_SECONDS).find(
          candidate => seconds % REMINDER_UNIT_SECONDS[candidate] == 0
        )
      : "minutes";

    result.offset = {
      amount: seconds / REMINDER_UNIT_SECONDS[unit],
      unit,
      relation: alarm.offset.isNegative ? "before" : "after",
      anchor: alarm.related == Ci.calIAlarm.ALARM_RELATED_END ? "end" : "start",
    };
  }

  return result;
}

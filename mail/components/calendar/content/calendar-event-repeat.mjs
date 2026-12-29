/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);
const { CalRecurrenceInfo } = ChromeUtils.importESModule(
  "resource:///modules/CalRecurrenceInfo.sys.mjs"
);

/**
 * The parts of an iCalendar repeat rule, stored as text in the event draft.
 * Keys include FREQ (frequency), INTERVAL, BYDAY (weekdays), COUNT and UNTIL.
 *
 * @typedef {Record<string, string>} CalendarEventRepeatRule
 */

/**
 * Copies the first positive repeat rule from a series. An event that repeats
 * only on specific dates can have recurrence info without a repeat rule.
 *
 * @param {?calIRecurrenceInfo} recurrence - The series recurrence data.
 * @returns {?CalendarEventRepeatRule} The rule parts, or null if there is no rule.
 */
export function readRepeatRule(recurrence) {
  const rule = recurrence
    ?.getRecurrenceItems()
    .find(item => item.icalProperty.propertyName == "RRULE");

  if (!rule) {
    return null;
  }

  return Object.fromEntries(
    rule.icalString
      .trim()
      .slice("RRULE:".length)
      .split(";")
      .map(part => part.split("="))
  );
}

/**
 * Writes a repeat rule to the mutable event copy used by Save.
 * Replaces only the first positive rule. Keeps any added or excluded dates
 * and any edited occurrences.
 *
 * @param {calIEvent} event - The event copy that Save will write.
 * @param {?CalendarEventRepeatRule} parts - The rule to write, if there is one.
 */
export function applyRepeatRule(event, parts) {
  if (!parts || event.recurrenceId) {
    return;
  }

  const value = Object.entries(parts)
    .map(([key, part]) => `${key}=${part}`)
    .join(";");
  const rule = cal.createRecurrenceRule(`RRULE:${value}`);

  event.recurrenceInfo ??= new CalRecurrenceInfo(event);

  const recurrence = event.recurrenceInfo;
  const index = recurrence
    .getRecurrenceItems()
    .findIndex(item => item.icalProperty.propertyName == "RRULE");

  if (index < 0) {
    recurrence.appendRecurrenceItem(rule);
    return;
  }

  recurrence.deleteRecurrenceItemAt(index);
  recurrence.insertRecurrenceItemAt(rule, index);
}

/**
 * Returns the default rule for newly enabled Repeat. With no BYDAY, Calendar
 * repeats on the event's start day and uses its start time.
 *
 * @returns {CalendarEventRepeatRule} A weekly repeat rule.
 */
export function createDefaultWeeklyRule() {
  const weekStart = Services.prefs.getIntPref("calendar.week.start", 0);
  const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

  return { FREQ: "WEEKLY", WKST: weekdays[weekStart] ?? "SU" };
}

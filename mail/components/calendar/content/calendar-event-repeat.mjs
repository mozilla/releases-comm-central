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
 * The iCalendar weekday codes from Sunday to Saturday.
 *
 * @type {string[]}
 */
export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const PRESETS = {
  daily: { FREQ: "DAILY" },
  weekdays: { FREQ: "WEEKLY", BYDAY: "MO,TU,WE,TH,FR" },
  weekly: { FREQ: "WEEKLY" },
  biweekly: { FREQ: "WEEKLY", INTERVAL: "2" },
  monthly: { FREQ: "MONTHLY" },
  quarterly: { FREQ: "MONTHLY", INTERVAL: "3" },
  yearly: { FREQ: "YEARLY" },
};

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
  return createPresetRule("weekly");
}

/**
 * Creates a new repeat rule for a preset. Uses the user's first day of the week
 * to group occurrences when a rule repeats every other week.
 *
 * @param {string} preset - The selected preset name.
 * @returns {?CalendarEventRepeatRule} The rule, or null for an unknown preset.
 */
export function createPresetRule(preset) {
  if (!Object.hasOwn(PRESETS, preset)) {
    return null;
  }

  const rule = PRESETS[preset];

  if (rule.FREQ !== "WEEKLY") {
    return { ...rule };
  }

  const weekStart = Services.prefs.getIntPref("calendar.week.start", 0);

  return { ...rule, WKST: WEEKDAYS[weekStart] ?? "SU" };
}

/**
 * Matches the recurrence pattern to a preset. The end condition does not
 * change the preset.
 *
 * @param {?CalendarEventRepeatRule} rule - The current repeat rule.
 * @returns {string} The matching preset, or "custom" if none matches.
 */
export function getRepeatPreset(rule) {
  if (
    !rule ||
    Object.keys(rule).some(
      key =>
        ![
          "FREQ",
          "INTERVAL",
          "BYDAY",
          "WKST",
          "COUNT",
          "UNTIL",
          "endDate",
        ].includes(key)
    )
  ) {
    return "custom";
  }

  if (
    ["DAILY", "WEEKLY"].includes(rule.FREQ) &&
    (rule.INTERVAL ?? "1") == "1" &&
    rule.BYDAY?.split(",").sort().join(",") == "FR,MO,TH,TU,WE"
  ) {
    return "weekdays";
  }

  for (const [presetName, preset] of Object.entries(PRESETS)) {
    if (
      preset.FREQ == rule.FREQ &&
      (preset.INTERVAL ?? "1") == (rule.INTERVAL ?? "1") &&
      preset.BYDAY == rule.BYDAY
    ) {
      return presetName;
    }
  }

  return "custom";
}

/**
 * Returns the Fluent message ID for the preset summary.
 *
 * @param {string} preset - A preset returned by `getRepeatPreset()`.
 * @returns {string} The summary message ID.
 */
export function getRepeatSummaryL10nId(preset) {
  return `calendar-event-repeat-summary-${preset}`;
}

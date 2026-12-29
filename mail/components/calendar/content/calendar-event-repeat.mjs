/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);
const { CalRecurrenceInfo } = ChromeUtils.importESModule(
  "resource:///modules/CalRecurrenceInfo.sys.mjs"
);

const lazy = {};
ChromeUtils.defineLazyGetter(
  lazy,
  "l10n",
  () => new Localization(["messenger/calendarDialog.ftl"], true)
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
 * The key endDate stores the last day as YYYY-MM-DD. A saved rule can retain
 * both values. Keep UNTIL exactly while its form matches the event start.
 *
 * @typedef {Record<string, string>} CalendarEventRepeatRule
 */

/**
 * Checks whether the cutoff has the date or time form required by the start.
 *
 * @param {calIDateTime} cutoff - The saved cutoff.
 * @param {calIDateTime} start - The event start.
 * @returns {boolean} True if both are dates or both times have the same
 *   floating status.
 */
function hasMatchingCutoffFormat(cutoff, start) {
  return (
    cutoff.isDate == start.isDate &&
    (cutoff.isDate || cutoff.timezone.isFloating == start.timezone.isFloating)
  );
}

/**
 * Checks whether to calculate the cutoff from the stored last day.
 * A saved cutoff keeps its exact time if its form matches the start.
 *
 * @param {CalendarEventRepeatRule} rule - The current rule.
 * @param {calIDateTime} start - The event start.
 * @returns {boolean} True if the last day determines the cutoff.
 */
function shouldUseRepeatEndDate(rule, start) {
  if (!rule.endDate) {
    return false;
  }

  return (
    !rule.UNTIL ||
    !hasMatchingCutoffFormat(cal.createDateTime(rule.UNTIL), start)
  );
}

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

  const parts = Object.fromEntries(
    rule.icalString
      .trim()
      .slice("RRULE:".length)
      .split(";")
      .map(part => part.split("="))
  );

  const originalStart = recurrence.item?.recurrenceStartDate;
  const cutoff = rule.untilDate;

  if (
    !parts.UNTIL ||
    !originalStart ||
    !cutoff ||
    !hasMatchingCutoffFormat(cutoff, originalStart)
  ) {
    return parts;
  }

  // Save keeps the original last day when the cutoff changes form.
  const localCutoff = cutoff.getInTimezone(originalStart.timezone);
  const day = localCutoff.icalString.slice(0, 8);

  parts.endDate = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;

  return parts;
}

/**
 * Writes a repeat rule to the mutable event copy used by Save.
 * Replaces only the first positive rule. Keeps any added or excluded dates
 * and any edited occurrences. Uses the event start's time zone when writing
 * a cutoff from the last day. Skips single occurrences and events without a
 * rule.
 *
 * @param {calIEvent} event - The event copy that Save will write.
 * @param {?CalendarEventRepeatRule} parts - The rule to write, if there is one.
 */
export function applyRepeatRule(event, parts) {
  if (!parts || event.recurrenceId) {
    return;
  }

  const { endDate, ...ruleParts } = parts;

  if (shouldUseRepeatEndDate(parts, event.startDate)) {
    ruleParts.UNTIL = repeatUntilDate(
      endDate.replaceAll("-", ""),
      event.startDate
    ).icalString;
  }

  const value = Object.entries(ruleParts)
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
 * Returns an inclusive iCalendar repeat end in the form required by the start.
 * Timed rules with a zone use UTC. Floating events use local clock time.
 *
 * @param {string} day - The last day to repeat, as YYYYMMDD.
 * @param {calIDateTime} start - The event start.
 * @returns {calIDateTime} The last date or instant included by the rule.
 */
export function repeatUntilDate(day, start) {
  const until = cal.createDateTime(day);

  if (start.isDate) {
    return until;
  }

  until.isDate = false;
  until.timezone = start.timezone;
  until.hour = 23;
  until.minute = 59;
  until.second = 59;

  return until.timezone.isFloating ? until : until.getInTimezone(cal.dtz.UTC);
}

/**
 * Checks whether a repeat cutoff precedes the event start. Checks a saved
 * cutoff only after the start changes so imported events can still load.
 *
 * @param {?CalendarEventRepeatRule} rule - The current repeat rule.
 * @param {?CalendarEventDateTimeSnapshot} start - The event's start.
 * @param {?CalendarEventDateTimeSnapshot} original - The start before editing.
 * @returns {boolean} True if saving would put the cutoff before the start.
 */
export function isRepeatEndBeforeStart(rule, start, original) {
  if (!rule || !start) {
    return false;
  }

  if (rule.endDate && !rule.UNTIL) {
    return rule.endDate.replaceAll("-", "") < start.icalString.slice(0, 8);
  }

  if (
    !rule.UNTIL ||
    (start.icalString == original?.icalString &&
      start.timezoneId == original?.timezoneId)
  ) {
    return false;
  }

  const cutoff = cal.createDateTime(rule.UNTIL);
  const isFloatingStart = start.timezoneId == "floating";
  const wasFloatingStart = original?.timezoneId == "floating";
  const changesCutoffFormat =
    original &&
    (start.isDate != original.isDate || isFloatingStart != wasFloatingStart);

  if (changesCutoffFormat || start.isDate || cutoff.isDate) {
    // Save keeps the last repeat day in the original time zone when the
    // cutoff changes format.
    let timezone;

    if (original?.timezoneDefinition) {
      const { CalTimezone } = ChromeUtils.importESModule(
        "resource:///modules/CalTimezone.sys.mjs"
      );
      const { default: ICAL } = ChromeUtils.importESModule(
        "resource:///modules/calendar/Ical.sys.mjs"
      );

      timezone = new CalTimezone(
        ICAL.Timezone.fromData({ component: original.timezoneDefinition })
      );
    } else {
      timezone = cal.timezoneService.getTimezone(original?.timezoneId);
    }

    const localCutoff =
      timezone && !cutoff.isDate ? cutoff.getInTimezone(timezone) : cutoff;

    return localCutoff.icalString.slice(0, 8) < start.icalString.slice(0, 8);
  }

  if (isFloatingStart || cutoff.timezone.isFloating) {
    return cutoff.icalString.slice(0, 15) < start.icalString.slice(0, 15);
  }

  return cutoff.nativeTime < Number(start.nativeTime);
}

/**
 * Returns the last day the rule will include with the event's current start.
 *
 * @param {CalendarEventRepeatRule} rule - The current rule.
 * @param {calIDateTime} start - The event start.
 * @returns {?calIDateTime} The cutoff day, or null if there is none.
 */
export function getRepeatEndDate(rule, start) {
  if (shouldUseRepeatEndDate(rule, start)) {
    return cal.createDateTime(rule.endDate.replaceAll("-", ""));
  }

  if (!rule.UNTIL) {
    return null;
  }

  const cutoff = cal.createDateTime(rule.UNTIL);

  return cutoff.isDate ? cutoff : cutoff.getInTimezone(start.timezone);
}

/**
 * Returns the fields used to edit the rule's monthly or yearly pattern.
 *
 * @param {CalendarEventRepeatRule} rule - The current rule.
 * @returns {?string} The pattern option, or null for a daily or weekly rule.
 */
export function getRepeatPattern(rule) {
  if (rule.FREQ == "MONTHLY") {
    return /^-?[1-5][A-Z]{2}$/.test(rule.BYDAY) ? "weekday" : "month-day";
  }

  if (rule.FREQ != "YEARLY") {
    return null;
  }

  if (rule.BYYEARDAY) {
    return "year-day";
  }

  if (/^-?[1-5][A-Z]{2}$/.test(rule.BYDAY)) {
    return "year-weekday";
  }

  return "year-month-day";
}

/**
 * Formats a Calendar day without changing its displayed date.
 *
 * @param {calIDateTime} date - The day to display.
 * @param {Intl.DateTimeFormatOptions} options - Which date parts to display.
 * @returns {string} The date in the application locale.
 */
function formatRepeatDate(date, options) {
  const day = new Date(0);
  day.setUTCFullYear(date.year, date.month, date.day);

  return new Intl.DateTimeFormat(undefined, {
    ...options,
    timeZone: "UTC",
  }).format(day);
}

/**
 * Checks whether the Repeat editor can display all parts of a rule.
 *
 * @param {CalendarEventRepeatRule} rule - The current rule.
 * @returns {boolean} Whether the custom controls can edit the rule.
 */
export function canEditRepeatRule(rule) {
  if (
    !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(rule.FREQ) ||
    Number(rule.INTERVAL) > 32767 ||
    Object.keys(rule).some(
      key =>
        ![
          "FREQ",
          "INTERVAL",
          "BYDAY",
          "BYMONTH",
          "BYMONTHDAY",
          "BYYEARDAY",
          "WKST",
          "COUNT",
          "UNTIL",
          "endDate",
        ].includes(key)
    ) ||
    [rule.BYMONTH, rule.BYMONTHDAY, rule.BYYEARDAY].some(
      value => value && !/^-?\d+$/.test(value)
    )
  ) {
    return false;
  }

  const ordinal = /^(?:-1|[1-5])(SU|MO|TU|WE|TH|FR|SA)$/.test(rule.BYDAY);
  const weekdays =
    !rule.BYDAY || rule.BYDAY.split(",").every(day => WEEKDAYS.includes(day));

  if (rule.FREQ == "MONTHLY") {
    return !rule.BYMONTH && (!rule.BYDAY || (ordinal && !rule.BYMONTHDAY));
  }

  if (rule.FREQ == "YEARLY") {
    if (rule.BYYEARDAY) {
      return !rule.BYDAY && !rule.BYMONTH && !rule.BYMONTHDAY;
    }

    if (rule.BYDAY) {
      return ordinal && !rule.BYMONTHDAY;
    }

    return Number(rule.BYMONTHDAY ?? 1) > 0;
  }

  return weekdays && !rule.BYMONTH && !rule.BYMONTHDAY && !rule.BYYEARDAY;
}

/**
 * Describes the current repeat rule for the row and its editor.
 *
 * @param {?CalendarEventRepeatRule} rule - The current rule.
 * @param {?calIDateTime} start - The event start.
 * @returns {string} The localized summary.
 */
export function formatRepeatSummary(rule, start) {
  const l10n = lazy.l10n;

  if (!start || !rule || !canEditRepeatRule(rule)) {
    return l10n.formatValueSync("calendar-event-repeat-summary-custom");
  }

  const args = {
    interval: Number(rule.INTERVAL ?? 1),
    frequency: rule.FREQ.toLowerCase(),
  };
  let summary = l10n.formatValueSync(
    "calendar-event-repeat-summary-interval",
    args
  );
  const weekdayMatch = /^(-?[1-5])([A-Z]{2})$/.exec(rule.BYDAY ?? "");
  const weekdayNames = cal.dtz.formatter.weekdayNames;
  const pattern = getRepeatPattern(rule);

  if (weekdayMatch) {
    const ordinal = Number(weekdayMatch[1]);
    const weekday = weekdayNames[WEEKDAYS.indexOf(weekdayMatch[2])];

    if (weekday) {
      const positionName = l10n.formatValueSync(
        "calendar-event-repeat-summary-ordinal",
        {
          ordinal,
          weekday,
          weekdayCode: weekdayMatch[2],
        }
      );

      const monthNumber = Number(rule.BYMONTH ?? 0);
      const month =
        rule.BYMONTH && cal.dtz.formatter.monthNames[monthNumber - 1];

      summary = l10n.formatValueSync(
        "calendar-event-repeat-summary-ordinal-pattern",
        {
          name: positionName,
          summary,
          month: month || "",
          monthNumber: month ? monthNumber : 0,
          hasMonth: month ? "yes" : "no",
        }
      );
    }
  } else if (rule.BYDAY && !pattern) {
    const days = rule.BYDAY.split(",")
      .map(weekdayCode =>
        l10n.formatValueSync("calendar-event-repeat-summary-weekday", {
          weekdayCode,
          weekday: weekdayNames[WEEKDAYS.indexOf(weekdayCode)],
        })
      )
      .filter(Boolean);

    if (days.length) {
      const names = new Intl.ListFormat().format(days);

      summary = l10n.formatValueSync("calendar-event-repeat-summary-on-days", {
        summary,
        days: names,
      });
    }
  } else if (pattern == "month-day" || pattern == "year-day") {
    const day = Number(rule.BYMONTHDAY ?? rule.BYYEARDAY ?? start.day);

    if (Number.isInteger(day)) {
      summary = l10n.formatValueSync("calendar-event-repeat-summary-day", {
        summary,
        day: Math.abs(day),
        direction: day < 0 ? "end" : "start",
      });
    }
  } else if (pattern == "year-month-day") {
    const date = start.clone();
    date.day = 1;
    date.year = 2000;
    date.month = Number(rule.BYMONTH ?? start.month + 1) - 1;
    date.day = Number(rule.BYMONTHDAY ?? start.day);

    summary = l10n.formatValueSync("calendar-event-repeat-summary-on-date", {
      summary,
      date: formatRepeatDate(date, { month: "long", day: "numeric" }),
    });
  }

  if (!start.isDate) {
    summary = l10n.formatValueSync("calendar-event-repeat-summary-time", {
      summary,
      time: cal.dtz.formatter.formatTime(start),
    });
  }

  const until = getRepeatEndDate(rule, start);

  if (until) {
    return l10n.formatValueSync("calendar-event-repeat-summary-until", {
      summary,
      date: formatRepeatDate(until, { dateStyle: "medium" }),
    });
  }

  if (rule.COUNT) {
    return l10n.formatValueSync("calendar-event-repeat-summary-count", {
      summary,
      count: Number(rule.COUNT),
    });
  }

  return summary;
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

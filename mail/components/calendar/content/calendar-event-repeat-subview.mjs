/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { CalendarDialogSubview } from "./calendar-dialog-subview.mjs";
import {
  canEditRepeatRule,
  createDefaultWeeklyRule,
  createPresetRule,
  getRepeatEndDate,
  getRepeatPattern,
  getRepeatPreset,
  getRepeatSummaryL10nId,
  WEEKDAYS,
} from "./calendar-event-repeat.mjs";
import { dateTimeFromSnapshot } from "./calendar-event-save-fields.mjs";
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import { selectRecurrenceViewModel } from "./state/calendar-event-create-edit-selectors.mjs";
import { updateSection } from "./state/calendarEventDraftSlice.mjs";

/**
 * Returns the largest day the month can contain, including February 29.
 *
 * @param {number} month - The month number from 1 to 12.
 * @returns {number} The maximum day.
 */
function maxMonthDay(month) {
  return new Date(Date.UTC(2000, month, 0)).getUTCDate();
}

/**
 * Formats a Calendar day for use in a native date field.
 *
 * @param {calIDateTime} date - The date in the event's time zone.
 * @returns {string} The day as YYYY-MM-DD.
 */
function dateFieldValue(date) {
  const day = date.icalString.slice(0, 8);

  return `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
}

/**
 * Displays and changes the event draft's repeat rule in the Repeat subview.
 * The Back button returns to the main view, where Save writes the event.
 *
 * @tagname calendar-event-repeat-subview
 * @slot main - The Repeat heading, controls, and summary.
 */
class CalendarEventRepeatSubview extends calendarEventSessionRow(
  CalendarDialogSubview,
  forSession => ({ recurrence: forSession(selectRecurrenceViewModel) })
) {
  static observedAttributes = ["hidden"];

  /**
   * Keeps Custom selected until the user selects a preset or changes drafts.
   *
   * @type {boolean}
   */
  #showsCustomControls = false;

  connectedCallback() {
    super.connectedCallback();
    this.addEventListener("change", this);
    this.querySelector(".calendar-event-repeat-content").addEventListener(
      "click",
      this
    );
  }

  disconnectedCallback() {
    this.removeEventListener("change", this);
    this.querySelector(".calendar-event-repeat-content").removeEventListener(
      "click",
      this
    );
    super.disconnectedCallback();
  }

  attributeChangedCallback() {
    if (this.hidden && this.isConnected) {
      this.#render(this.selectValue("recurrence"));
    }
  }

  /**
   * Updates the Repeat controls from the current draft.
   *
   * @param {string} _name - The selector name.
   * @param {CalendarEventRecurrenceViewModel|undefined} previous - The old values.
   * @param {CalendarEventRecurrenceViewModel} state - The current values.
   */
  handleStateChange(_name, previous, state) {
    if (previous?.baseline !== state.baseline) {
      this.#showsCustomControls = false;
    }

    this.#render(state);
  }

  /**
   * Sets the displayed preset, summary, and availability.
   *
   * @param {CalendarEventRecurrenceViewModel|undefined} state - The current rule.
   */
  #render(state) {
    if (!state) {
      return;
    }

    const preset = getRepeatPreset(state.rule);
    const select = this.querySelector(".calendar-event-repeat-preset");
    const fields = this.querySelector(".calendar-event-repeat-fields");
    const isCustom = this.#showsCustomControls || preset == "custom";
    const disabled = !state.enabled || state.disabled;
    const canEditPattern = !state.rule || canEditRepeatRule(state.rule);

    select.value = isCustom ? "custom" : preset;

    for (const control of fields.querySelectorAll("button, input, select")) {
      control.disabled = disabled;
    }

    const customFields = this.querySelector(
      ".calendar-event-repeat-custom-fields"
    );
    const ending = this.querySelector(".repeat-ending");

    customFields.hidden = !state.enabled || !isCustom || !canEditPattern;
    ending.hidden = !state.enabled || !state.rule || !canEditPattern;

    if (!state.enabled || !state.start) {
      return;
    }

    const rule = state.rule ?? createDefaultWeeklyRule();
    const start = dateTimeFromSnapshot(state.start);

    document.l10n.setAttributes(
      this.querySelector(".calendar-event-repeat-summary"),
      getRepeatSummaryL10nId(preset)
    );

    if (!ending.hidden) {
      this.#renderEnding(rule, start);
    }

    if (!customFields.hidden) {
      this.#renderCustom(rule, start, disabled);
    }
  }

  /**
   * Displays the interval, weekday choices, and monthly or yearly position.
   *
   * @param {CalendarEventRepeatRule} rule - The displayed rule.
   * @param {calIDateTime} start - The event start.
   * @param {boolean} disabled - Whether the user can edit the rule.
   */
  #renderCustom(rule, start, disabled) {
    this.querySelector(".repeat-interval").value = rule.INTERVAL ?? "1";
    this.querySelector(".repeat-frequency").value = rule.FREQ;
    const isWeekly = rule.FREQ == "WEEKLY";
    const pattern = this.querySelector(".repeat-pattern");
    const position = this.querySelector(".repeat-position");
    const weekdayGroup = this.querySelector(".repeat-weekdays");
    const ordinal = this.querySelector(".repeat-ordinal");
    const weekday = this.querySelector(".repeat-weekday");
    const month = this.querySelector(".repeat-month");
    const day = this.querySelector(".repeat-day");
    const direction = this.querySelector(".repeat-day-direction");
    const patternName = getRepeatPattern(rule);
    const isOrdinal = ["weekday", "year-weekday"].includes(patternName);
    const hasMonth =
      patternName == "year-month-day" ||
      (patternName == "year-weekday" && !!rule.BYMONTH);
    const weekdayMatch = /^(-?[1-5])([A-Z]{2})$/.exec(rule.BYDAY ?? "");

    for (const option of pattern.options) {
      option.hidden =
        option.dataset.frequency != rule.FREQ ||
        (option.value == "year-weekday" && patternName != option.value);
    }

    pattern.hidden = !patternName;
    pattern.value = patternName ?? "";
    position.hidden = pattern.hidden;
    this.querySelector(".repeat-week").hidden = !isWeekly;
    ordinal.hidden = !isOrdinal;
    weekday.hidden = !isOrdinal;
    month.hidden = !hasMonth;
    day.hidden = isOrdinal;
    direction.hidden = hasMonth || isOrdinal;
    this.querySelector('label[for="calendarEventRepeatDay"]').hidden =
      day.hidden;
    this.querySelector(".repeat-day-of-month").hidden =
      patternName != "year-month-day";

    if (!weekday.options.length) {
      this.#addWeekdayChoices(weekdayGroup, weekday);
    }

    if (!month.options.length) {
      const formatter = new Intl.DateTimeFormat(undefined, {
        month: "long",
        timeZone: "UTC",
      });

      for (let index = 0; index < 12; index++) {
        month.add(
          new Option(formatter.format(Date.UTC(2000, index, 1)), index + 1)
        );
      }
    }

    const selectedDays = rule.BYDAY?.split(",") ?? [WEEKDAYS[start.weekday]];

    for (const button of weekdayGroup.querySelectorAll("button")) {
      button.ariaPressed = String(selectedDays.includes(button.value));
      button.disabled = disabled;
    }

    ordinal.value = weekdayMatch?.[1] ?? "1";
    weekday.value = weekdayMatch?.[2] ?? WEEKDAYS[start.weekday];
    month.value = rule.BYMONTH ?? start.month + 1;

    const dayNumber = Number(rule.BYYEARDAY ?? rule.BYMONTHDAY ?? start.day);

    day.max = "31";

    if (patternName == "year-day") {
      day.max = "366";
    } else if (hasMonth) {
      day.max = String(maxMonthDay(Number(month.value)));
    }

    day.value = Math.abs(dayNumber) || start.day;
    direction.value = dayNumber < 0 ? "-1" : "1";
  }

  /**
   * Creates weekday choices in the user's preferred order.
   *
   * @param {HTMLElement} group - The container for the weekday buttons.
   * @param {HTMLSelectElement} select - The single weekday field for a position.
   */
  #addWeekdayChoices(group, select) {
    const formatter = new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      timeZone: "UTC",
    });
    const shortFormatter = new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      timeZone: "UTC",
    });
    const weekStart = Services.prefs.getIntPref("calendar.week.start", 0);

    for (let offset = 0; offset < 7; offset++) {
      const index = (weekStart + offset) % 7;
      const date = Date.UTC(2000, 0, 2 + index);
      const button = document.createElement("button");
      const weekdayName = formatter.format(date);

      button.classList.add("button", "check-button");
      button.type = "button";
      button.value = WEEKDAYS[index];
      button.ariaLabel = weekdayName;
      button.textContent = shortFormatter.format(date);
      group.append(button);
      select.add(new Option(weekdayName, button.value));
    }
  }

  /**
   * Shows the rule's end condition and any date or occurrence count it needs.
   *
   * @param {CalendarEventRepeatRule} rule - The displayed rule.
   * @param {calIDateTime} start - The earliest date the rule can end.
   */
  #renderEnding(rule, start) {
    const endKind = this.querySelector(".repeat-end-kind");
    const endDate = this.querySelector(".repeat-end-date");
    const count = this.querySelector(".repeat-end-count");
    const until = getRepeatEndDate(rule, start);

    if (until) {
      endKind.value = "date";
    } else {
      endKind.value = rule.COUNT ? "count" : "never";
    }
    endDate.hidden = !until;
    const startDay = dateFieldValue(start);
    endDate.value = until ? dateFieldValue(until) : startDay;
    // A saved cutoff can predate the start. Keep it visible while Save checks
    // whether the user changed the dates.
    endDate.min =
      rule.UNTIL && endDate.value < startDay ? endDate.value : startDay;
    count.hidden = !rule.COUNT;
    count.value = rule.COUNT ?? "1";
    // Let the user leave or choose a new ending for an imported count that
    // exceeds the recurrence engine's supported range.
    count.disabled ||= Number(count.value) > Number(count.max);
    this.querySelector(".repeat-count-label").hidden = count.hidden;
  }

  /**
   * Returns to the main view if the visible Repeat fields are valid.
   */
  requestClose() {
    const invalidField = Array.from(this.querySelectorAll("input")).find(
      input =>
        !input.disabled && !input.validity.valid && !input.closest("[hidden]")
    );

    if (invalidField) {
      invalidField.reportValidity();
      return;
    }

    super.requestClose();
  }

  /**
   * Applies one field change in the current Repeat subview.
   *
   * @param {Event} event - A change in a repeat field or a Back button click.
   */
  handleEvent(event) {
    const field = event.target;

    if (event.type == "click" && field.matches(".back-button")) {
      super.handleEvent(event);
      return;
    }

    if (
      field.closest("[hidden]") ||
      !field.closest(".calendar-event-repeat-fields")
    ) {
      return;
    }

    if (event.type == "click" && !field.matches(".repeat-weekdays button")) {
      return;
    }

    const state = this.selectValue("recurrence");

    if (!state.enabled || state.disabled || !state.start) {
      return;
    }

    if (!field.validity.valid) {
      field.reportValidity();
      return;
    }

    if (field.matches(".calendar-event-repeat-preset")) {
      this.#showsCustomControls = field.value == "custom";

      if (this.#showsCustomControls && state.rule) {
        this.#render(state);
        return;
      }
    }

    const rule = this.#changedRule(
      field,
      state.rule,
      dateTimeFromSnapshot(state.start)
    );

    this.dispatchSessionAction(updateSection, {
      section: "recurrence",
      patch: { recurrenceRule: rule, enabledRows: { recurrence: true } },
    });
  }

  /**
   * Returns a complete rule after applying the field and any dependent changes.
   *
   * @param {HTMLButtonElement|HTMLInputElement|HTMLSelectElement} field
   *   - The changed control.
   * @param {?CalendarEventRepeatRule} previous - The prior rule.
   * @param {calIDateTime} start - The start date used for defaults.
   * @returns {CalendarEventRepeatRule} The replacement rule.
   */
  #changedRule(field, previous, start) {
    const value = field.value;
    const rule = { ...(previous ?? createDefaultWeeklyRule()) };

    const ending = Object.fromEntries(
      Object.entries(rule).filter(([key]) =>
        ["COUNT", "UNTIL", "endDate"].includes(key)
      )
    );

    if (field.matches(".calendar-event-repeat-preset")) {
      const preset = createPresetRule(value);

      return preset ? { ...preset, ...ending } : rule;
    }

    if (field.matches(".repeat-frequency")) {
      return {
        ...ending,
        FREQ: value,
        INTERVAL: rule.INTERVAL ?? "1",
        ...(value == "WEEKLY" && { WKST: createDefaultWeeklyRule().WKST }),
      };
    }

    if (field.matches(".repeat-interval")) {
      rule.INTERVAL = value;
    } else if (field.matches(".repeat-weekdays button")) {
      const days = Array.from(
        this.querySelectorAll(".repeat-weekdays button")
      ).filter(button => (button.ariaPressed == "true") != (button == field));
      rule.BYDAY = days.length
        ? days.map(button => button.value).join(",")
        : WEEKDAYS[start.weekday];
    } else if (field.matches(".repeat-pattern")) {
      delete rule.BYMONTHDAY;
      delete rule.BYMONTH;
      delete rule.BYDAY;
      delete rule.BYYEARDAY;
      delete rule.WKST;

      if (value == "weekday") {
        rule.BYDAY = `1${WEEKDAYS[start.weekday]}`;
      } else if (value == "year-day") {
        rule.BYYEARDAY = String(start.yearday);
      } else {
        rule.BYMONTHDAY = String(start.day);

        if (value == "year-month-day") {
          rule.BYMONTH = String(start.month + 1);
        }
      }
    } else if (field.matches(".repeat-day, .repeat-day-direction")) {
      const patternName = getRepeatPattern(rule);
      const key = patternName == "year-day" ? "BYYEARDAY" : "BYMONTHDAY";
      const day = this.querySelector(".repeat-day").value;
      const direction = this.querySelector(".repeat-day-direction");

      rule[key] =
        direction.value == "-1" && !direction.hidden ? `-${day}` : day;

      if (patternName == "year-month-day") {
        // The month field can show the start month before BYMONTH is set.
        rule.BYMONTH = this.querySelector(".repeat-month").value;
      }
    } else if (field.matches(".repeat-ordinal, .repeat-weekday")) {
      const ordinal =
        this.querySelector(".repeat-ordinal").value ||
        /^(-?[1-5])/.exec(rule.BYDAY ?? "")?.[1] ||
        "1";
      const weekday = this.querySelector(".repeat-weekday").value;
      rule.BYDAY = ordinal + weekday;
    } else if (field.matches(".repeat-month")) {
      rule.BYMONTH = value;

      if (getRepeatPattern(rule) == "year-month-day") {
        rule.BYMONTHDAY = String(
          Math.min(rule.BYMONTHDAY ?? start.day, maxMonthDay(Number(value)))
        );
      }
    } else if (field.matches(".repeat-end-kind")) {
      delete rule.COUNT;
      delete rule.UNTIL;
      delete rule.endDate;

      if (value == "date") {
        rule.endDate = dateFieldValue(start);
      } else if (value == "count") {
        rule.COUNT = "1";
      }
    } else if (field.matches(".repeat-end-date")) {
      delete rule.UNTIL;
      rule.endDate = value;
    } else if (field.matches(".repeat-end-count")) {
      rule.COUNT = value;
    }

    return rule;
  }
}

customElements.define(
  "calendar-event-repeat-subview",
  CalendarEventRepeatSubview
);

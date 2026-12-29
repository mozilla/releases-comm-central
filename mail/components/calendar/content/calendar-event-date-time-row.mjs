/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import { CalendarDialogRow } from "./calendar-dialog-row.mjs";
import templateMarkup from "./calendar-event-date-time-row.xhtml" with { type: "text" };
import "./calendar-dialog-navigation-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import {
  getRepeatPreset,
  getRepeatSummaryL10nId,
} from "./calendar-event-repeat.mjs";
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import {
  changeDateTime,
  toggleRepeat,
  validateDateTime,
} from "./state/calendar-event-create-edit-actions.mjs";
import {
  selectDateTimeViewModel,
  selectEndDateTimeViewModel,
  selectRecurrenceViewModel,
  selectStartDateTimeViewModel,
} from "./state/calendar-event-create-edit-selectors.mjs";

const DATE_TIME_INPUTS = 'input[type="date"], [data-time-endpoint]';

/**
 * Builds the formatter and parser for the user's short time format.
 *
 * @returns {{formatter: Intl.DateTimeFormat, parse: function(string): ?string}}
 *   The formatter and a parser that returns HH:MM for a complete time.
 */
function createTimeFormat() {
  const formatter = new Services.intl.DateTimeFormat(undefined, {
    timeStyle: "short",
    timeZone: "UTC",
  });
  const { locale, numberingSystem } = formatter.resolvedOptions();
  const digitFormat = new Intl.NumberFormat(locale, { numberingSystem });
  const digits = new Map(
    Array.from({ length: 10 }, (_, digit) => [
      digitFormat.format(digit),
      String(digit),
    ])
  );
  const normalize = text =>
    text
      .replace(/\p{Bidi_Control}/gu, "")
      .replace(/\p{Decimal_Number}/gu, digit => digits.get(digit) ?? digit)
      .replace(/\s+/gu, " ");

  // Probe each hour so the parser uses the same digits, separators, and AM/PM
  // labels as the field, including formats that display midnight as 12 or 24.
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const parts = formatter.formatToParts(Date.UTC(1970, 0, 1, hour, 1));
    const pattern = parts
      .map(({ type, value }) => {
        const text = normalize(value);

        if (type == "hour") {
          const hourText = String(Number(text));

          return hourText.length == 1 ? "0?" + hourText : hourText;
        }

        if (type == "minute") {
          return text.length == 1 ? "([0-5]?[0-9])" : "([0-5][0-9])";
        }

        return text
          .split(" ")
          .map(part => RegExp.escape(part))
          .join(" *");
      })
      .join("");

    return new RegExp("^" + pattern + "$", "iu");
  });

  return {
    formatter,
    parse(text) {
      const normalized = normalize(text).trim();

      for (const [hour, pattern] of hours.entries()) {
        const match = pattern.exec(normalized);

        if (match?.[1]) {
          return (
            String(hour).padStart(2, "0") + ":" + match[1].padStart(2, "0")
          );
        }
      }

      return null;
    },
  };
}

/**
 * Builds the quarter-hour choices in the same format as the time fields.
 *
 * @param {Document} ownerDocument - The document that owns the list.
 * @param {Intl.DateTimeFormat} formatter - The short time formatter.
 * @returns {DocumentFragment} The choices from 00:00 to 23:45.
 */
function buildTimeOptions(ownerDocument, formatter) {
  const options = ownerDocument.createDocumentFragment();

  for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
    const time = new Date(minutes * 60_000);
    const option = ownerDocument.createElement("option");

    option.value = time.toISOString().slice(11, 16);
    option.textContent = formatter.format(time);
    options.append(option);
  }

  return options;
}

/**
 * Displays and changes dates and times in the current Calendar event draft.
 *
 * @tagname calendar-event-date-time-row
 */
class CalendarEventDateTimeRow extends calendarEventSessionRow(
  CalendarDialogRow,
  forSession => ({
    start: forSession(selectStartDateTimeViewModel),
    end: forSession(selectEndDateTimeViewModel),
    // Set the input values before the layout can hide an input.
    dateTime: forSession(selectDateTimeViewModel),
    recurrence: forSession(selectRecurrenceViewModel),
  })
) {
  /**
   * @type {DocumentFragment}
   */
  static template;
  static {
    getLazyTemplate(this, templateMarkup);
  }

  /**
   * The formatter and parser for the current draft.
   *
   * @type {ReturnType<typeof createTimeFormat>}
   */
  #timeFormat;

  /**
   * Tracks the disabled fallback option in each time zone select.
   *
   * @type {WeakMap<HTMLSelectElement, HTMLOptionElement>}
   */
  #timezoneFallbacks = new WeakMap();

  connectedCallback() {
    if (!this.shadowRoot) {
      const template = this.ownerDocument.importNode(
        CalendarEventDateTimeRow.template,
        true
      );

      this.append(template);
    }

    super.connectedCallback();

    const menu = this.#optionsMenu;

    this.addEventListener("input", this);
    this.addEventListener("change", this);
    this.addEventListener("focusout", this);
    this.addEventListener("click", this);
    this.addEventListener("keydown", this);

    for (const picker of this.querySelectorAll(".calendar-event-time-picker")) {
      picker.addEventListener("beforetoggle", this);
    }

    menu.addEventListener("command", this);
    menu.addEventListener("popupshown", this);
    menu.addEventListener("popuphidden", this);
  }

  disconnectedCallback() {
    const datePicker = this.ownerDocument.getElementById("DateTimePickerPanel");
    const menu = this.#optionsMenu;

    this.removeEventListener("input", this);
    this.removeEventListener("change", this);
    this.removeEventListener("focusout", this);
    this.removeEventListener("click", this);
    this.removeEventListener("keydown", this);

    for (const picker of this.querySelectorAll(".calendar-event-time-picker")) {
      picker.removeEventListener("beforetoggle", this);
    }

    menu.removeEventListener("command", this);
    menu.removeEventListener("popupshown", this);
    menu.removeEventListener("popuphidden", this);
    datePicker?.removeEventListener("popuphidden", this);

    this.#closeOptions();
  }

  /**
   * Renders the current values, control availability, and validation.
   *
   * @param {"start"|"end"|"dateTime"|"recurrence"} selectorName - The selector name.
   * @param {CalendarEventDateTimeViewModel|CalendarEventDateTimeEndpointViewModel|CalendarEventRecurrenceViewModel|undefined} previous
   *   - The prior values.
   * @param {CalendarEventDateTimeViewModel|CalendarEventDateTimeEndpointViewModel|CalendarEventRecurrenceViewModel} state
   *   - The current values.
   */
  handleStateChange(selectorName, previous, state) {
    if (selectorName == "recurrence") {
      this.#renderRecurrence(state);

      return;
    }

    if (selectorName == "dateTime") {
      this.#updateLayout(previous, state);

      return;
    }

    const { baseline, fields } = state;
    const draftChanged = previous?.baseline !== baseline;
    const fieldEntries = Object.entries(fields);

    if (draftChanged && selectorName == "start") {
      this.#timeFormat = createTimeFormat();
    }

    for (const [field, value] of fieldEntries) {
      const input = this.querySelector(`.event-${selectorName}-${field}`);

      // Keep unfinished edits in the field when another value changes.
      if (!draftChanged && previous.fields[field] === value) {
        continue;
      }

      if (field == "date") {
        input.value = value;
      } else if (
        draftChanged ||
        this.#timeFormat.parse(input.value) !== value
      ) {
        // Keep the user's text and caret while the draft reflects the edit.
        input.value = this.#formatTime(value);
      }
    }
  }

  /**
   * Formats a draft time for display.
   *
   * @param {string} value - The time as HH:MM, or an empty string.
   * @returns {string} The time in the user's short format, or an empty string.
   */
  #formatTime(value) {
    return value
      ? this.#timeFormat.formatter.format(new Date(`1970-01-01T${value}:00Z`))
      : "";
  }

  /**
   * Updates the layout and keeps the end date visible during edits.
   *
   * @param {CalendarEventDateTimeViewModel|undefined} previous - The prior view model.
   * @param {CalendarEventDateTimeViewModel} state - The current layout and fields.
   */
  #updateLayout(previous, state) {
    const endDate = this.querySelector(".event-end-date");
    const picker = this.ownerDocument.getElementById("DateTimePickerPanel");
    const draftChanged = previous?.baseline !== state.baseline;
    const optionsChanged =
      draftChanged || previous?.timezoneOptions !== state.timezoneOptions;
    const isAllDay = state.layout == "all-day";
    const timeFields = this.querySelectorAll(".calendar-event-time-field");
    const areTimesDisabled = state.disabled || isAllDay;

    if (draftChanged) {
      this.#closeOptions();
    }

    this.querySelector(".event-start-date").disabled = state.disabled;

    for (const group of timeFields) {
      group.querySelector("input").disabled = areTimesDisabled;
      group.querySelector("button").disabled = areTimesDisabled;
      group.hidden = isAllDay;

      if (areTimesDisabled) {
        group.querySelector(":popover-open")?.hidePopover();
      }
    }

    const canKeepEndDateVisible =
      state.layout == "single-day" && !state.disabled;
    // The date can arrive after the picker panel closes. The input still
    // matches :open until it receives the close notification.
    const isUsingEndDatePicker = picker !== null && endDate.matches(":open");
    const shouldWaitForEndDatePicker =
      canKeepEndDateVisible && isUsingEndDatePicker && picker.state != "closed";

    if (shouldWaitForEndDatePicker) {
      // Keep the end date available so the picker can restore focus to it.
      picker.addEventListener("popuphidden", this, { once: true });
    }

    // Keep the two-date layout while the user types in the end date.
    const shouldKeepEndDateVisible =
      shouldWaitForEndDatePicker ||
      (canKeepEndDateVisible &&
        !isUsingEndDatePicker &&
        endDate.matches(":focus"));
    const layout = shouldKeepEndDateVisible ? "multi-day" : state.layout;

    this.#renderLayout({ ...state, layout }, endDate);
    this.#renderOptions(state);
    this.#renderTimezones(state, optionsChanged);

    // Moving focus during layout can update validation.
    this.#renderValidity(this.selectValue("dateTime").messageId);
  }

  /**
   * Sets the layout, control order, and availability of the end date.
   *
   * @param {CalendarEventDateTimeViewModel} state - The current layout and fields.
   * @param {HTMLInputElement} endDate - The end-date input for this draft.
   */
  #renderLayout({ layout, disabled }, endDate) {
    const controls = this.querySelector(".calendar-event-date-time-controls");
    const startTimezone = controls.querySelector(".event-start-timezone");
    const nextControl =
      layout == "multi-day"
        ? endDate
        : controls.querySelector(".event-end-timezone");
    const hidesEndDate = layout == "single-day";
    const shouldFocusEndTime =
      hidesEndDate && !disabled && this.ownerDocument.activeElement === endDate;

    controls.dataset.layout = layout;
    startTimezone.hidden = layout == "all-day";

    // Move the same select so the tab order follows the grid and focus stays
    // on the time zone if it already has focus.
    if (startTimezone.nextElementSibling !== nextControl) {
      controls.moveBefore(startTimezone, nextControl);
    }

    if (shouldFocusEndTime) {
      controls.querySelector(".event-end-time").focus();
    }

    endDate.disabled = disabled || hidesEndDate;
    endDate.hidden = hidesEndDate;
  }

  /**
   * Fills a time picker before it opens. Leaving a time outside the list
   * unselected preserves the typed time if the user closes the list.
   *
   * @param {HTMLSelectElement} picker - The list for one time field.
   */
  #fillTimePicker(picker) {
    const input = picker.parentElement.querySelector("input");
    const { formatter, parse } = this.#timeFormat;

    picker.replaceChildren(buildTimeOptions(this.ownerDocument, formatter));
    picker.value = parse(input.value) ?? "";
  }

  /**
   * Applies a selected time to the field and draft, then closes the list.
   *
   * @param {HTMLSelectElement} picker - The open list.
   * @param {string} value - The selected time as HH:MM, or an empty string.
   */
  #commitTimeChoice(picker, value) {
    const input = picker.parentElement.querySelector("input");

    picker.hidePopover();

    if (!value) {
      return;
    }

    input.value = this.#formatTime(value);
    this.#applyTimeValue(input, value);
    this.#validateInputs();
  }

  /**
   * Updates the draft when a field has a different hour or minute.
   *
   * @param {HTMLInputElement} input - The edited start or end time field.
   * @param {string} value - The complete time as HH:MM.
   */
  #applyTimeValue(input, value) {
    const endpoint = input.dataset.timeEndpoint;

    if (this.selectValue(endpoint).fields.time !== value) {
      this.dispatchSessionAction(changeDateTime, {
        field: `${endpoint}-time`,
        value,
      });
    }
  }

  /**
   * Dispatches picker, field, and menu edits. Updates the layout or restores
   * focus when a popup closes.
   *
   * @param {Event} event - An event from a picker, field, or the options menu.
   */
  handleEvent(event) {
    const target = event.target;

    switch (event.type) {
      case "popuphidden": {
        if (event.currentTarget !== this.#optionsMenu) {
          this.#renderLayout(
            this.selectValue("dateTime"),
            this.querySelector(".event-end-date")
          );

          this.#renderValidity(this.selectValue("dateTime").messageId);

          return;
        }

        const button = this.#optionsButton;

        // Closing the menu for a new draft clears aria-expanded first.
        if (button.getAttribute("aria-expanded") == "true") {
          button.setAttribute("aria-expanded", "false");
          button.focus();
        }
        break;
      }
      case "beforetoggle":
        if (event.newState == "open") {
          this.#fillTimePicker(target);
        }
        break;
      case "click": {
        if (target === this.#optionsButton) {
          this.#toggleOptions(event);

          return;
        }

        const choice = target.closest("option");
        const picker = choice?.parentElement;

        if (picker?.matches(".calendar-event-time-picker:popover-open")) {
          this.#commitTimeChoice(picker, choice.value);
        }
        break;
      }
      case "keydown":
        if (
          target.matches(".calendar-event-time-picker:popover-open") &&
          (event.key == "Enter" || event.key == " ")
        ) {
          event.preventDefault();
          event.stopPropagation();
          this.#commitTimeChoice(target, target.value);
        }
        break;
      case "input":
        this.#handleInput(target);
        break;
      case "change": {
        if (
          target.disabled ||
          !target.matches(".event-start-timezone, .event-end-timezone")
        ) {
          return;
        }

        const field = target.classList.contains("event-end-timezone")
          ? "end-timezone"
          : "start-timezone";

        this.dispatchSessionAction(changeDateTime, {
          field,
          value: target.value,
        });
        this.#validateInputs();
        break;
      }
      case "focusout":
        this.#handleFocusOut(target, event.relatedTarget);
        break;
      case "command":
        if (target.disabled) {
          break;
        }

        if (target.matches("menuitem[data-date-option]")) {
          this.dispatchSessionAction(changeDateTime, {
            field: target.dataset.dateOption,
          });
          this.#validateInputs();
        } else if (target.matches("menuitem.calendar-event-repeat-action")) {
          this.dispatchSessionAction(toggleRepeat, {});
        }
        break;
      case "popupshown":
        this.#optionsButton.ariaExpanded = "true";

        if (!this.#shouldHighlightFirstOption) {
          break;
        }

        this.#shouldHighlightFirstOption = false;

        // openPopup starts with no active item on keyboard activation.
        this.#optionsMenu.dispatchEvent(
          new KeyboardEvent("keydown", { keyCode: KeyboardEvent.DOM_VK_DOWN })
        );

        break;
    }
  }

  /**
   * Sends a complete date or time to the draft. Incomplete text stays in the
   * field until the user corrects it.
   *
   * @param {Element} target - The element that sent the input event.
   */
  #handleInput(target) {
    if (
      !target.matches(DATE_TIME_INPUTS) ||
      target.disabled ||
      !target.validity.valid
    ) {
      return;
    }

    if (target.dataset.timeEndpoint) {
      const value = this.#timeFormat.parse(target.value);

      if (!value) {
        return;
      }

      this.#applyTimeValue(target, value);
    } else {
      const field = target.matches(".event-start-date")
        ? "start-date"
        : "end-date";

      this.dispatchSessionAction(changeDateTime, {
        field,
        value: target.value,
      });
    }

    if (this.selectValue("dateTime").messageId) {
      this.#validateInputs();
    }
  }

  /**
   * Closes a list when focus leaves its group. Formats and validates a field
   * when the user leaves it.
   *
   * @param {Element} target - The element that lost focus.
   * @param {?EventTarget} relatedTarget - The element gaining focus, if any.
   */
  #handleFocusOut(target, relatedTarget) {
    const group = target.closest(".calendar-event-time-field");
    const picker = group?.querySelector(
      ".calendar-event-time-picker:popover-open"
    );

    // Let the button toggle its own list when focus moves between the two.
    if (picker && !group.contains(relatedTarget)) {
      picker.hidePopover();
    }

    if (!target.matches(DATE_TIME_INPUTS)) {
      return;
    }

    if (target.dataset.timeEndpoint && !target.disabled) {
      const value = this.#timeFormat.parse(target.value);

      if (value) {
        target.value = this.#formatTime(value);
      }
    }

    if (target.matches(".event-end-date")) {
      const state = this.selectValue("dateTime");

      this.#updateLayout(state, state);
    }

    this.#validateInputs();
  }

  /**
   * Reports validity to the draft and updates the error links for each field.
   */
  #validateInputs() {
    this.dispatchSessionAction(validateDateTime, {
      hasInvalidInput: this.hasInvalidDateTimeInput(),
    });

    // A different set of fields can need the same error message.
    this.#renderValidity(this.selectValue("dateTime").messageId);
  }

  /**
   * Returns the button that opens the date and time options.
   *
   * @returns {HTMLButtonElement} The options button.
   */
  get #optionsButton() {
    return this.querySelector(".date-time-options-button");
  }

  /**
   * Returns the existing date and time popup.
   *
   * @returns {XULPopupElement} The options popup.
   */
  get #optionsMenu() {
    return this.querySelector(".calendar-event-date-time-options");
  }

  #shouldHighlightFirstOption = false;

  /**
   * Toggles the options menu on a primary click or keyboard activation.
   *
   * @param {MouseEvent} event - The event from the options button.
   */
  #toggleOptions(event) {
    const button = event.target;

    if (event.button != 0 || button.disabled) {
      return;
    }

    const menu = this.#optionsMenu;

    if (menu.state != "closed") {
      this.#shouldHighlightFirstOption = false;
      menu.hidePopup();

      return;
    }

    this.#shouldHighlightFirstOption =
      event.mozInputSource == MouseEvent.MOZ_SOURCE_KEYBOARD;

    // Let the button receive a second click and close the open popup.
    menu.setAttribute("norolluponanchor", "true");
    menu.setAttribute("consumeoutsideclicks", "never");

    button.focus();
    menu.openPopup(button, { position: "after_end", triggerEvent: event });
  }

  /**
   * Closes the options menu when the row disconnects or changes drafts.
   */
  #closeOptions() {
    this.#shouldHighlightFirstOption = false;
    this.#optionsButton.setAttribute("aria-expanded", "false");
    this.#optionsMenu.hidePopup();
  }

  /**
   * Sets the checkboxes and their availability in the Date and time menu.
   *
   * @param {CalendarEventDateTimeViewModel} state - The current field state.
   */
  #renderOptions({ options, optionsDisabled }) {
    this.#optionsButton.disabled = optionsDisabled;

    for (const [optionName, { checked, disabled }] of Object.entries(options)) {
      const item = this.querySelector(`[data-date-option="${optionName}"]`);

      item.setAttribute("autocheck", "false");
      item.toggleAttribute("checked", checked);
      item.disabled = disabled;
    }
  }

  /**
   * Shows Repeat only when enabled and sets the corresponding menu action.
   *
   * @param {CalendarEventRecurrenceViewModel} state - The repeat field state.
   */
  #renderRecurrence(state) {
    const action = this.querySelector(".calendar-event-repeat-action");
    const row = this.querySelector(".calendar-event-repeat-row");
    const preset = getRepeatPreset(state.rule);

    row.hidden = !state.enabled;
    action.disabled = state.disabled;

    document.l10n.setAttributes(
      row.querySelector('[slot="label"]'),
      getRepeatSummaryL10nId(preset)
    );

    document.l10n.setAttributes(
      action,
      state.enabled
        ? "calendar-event-repeat-remove"
        : "calendar-event-repeat-add"
    );
  }

  /**
   * Shows the current zones and keeps unlisted saved IDs visible.
   *
   * @param {CalendarEventDateTimeViewModel} viewModel - The current zone state.
   * @param {boolean} optionsChanged - Whether to replace the options.
   */
  #renderTimezones({ timezones, timezoneOptions }, optionsChanged) {
    for (const [field, { id, hidden, disabled }] of Object.entries(timezones)) {
      const select = this.querySelector(`.event-${field}`);
      const previousFallback = this.#timezoneFallbacks.get(select);

      select.hidden = hidden;
      select.disabled = disabled;

      if (optionsChanged) {
        select.replaceChildren();
        this.#timezoneFallbacks.delete(select);
      } else if (previousFallback && previousFallback.value !== id) {
        previousFallback.remove();
        this.#timezoneFallbacks.delete(select);
      }

      if (hidden || !id) {
        continue;
      }

      if (!select.options.length) {
        select.replaceChildren(
          ...timezoneOptions.map(choice => new Option(choice.label, choice.id))
        );
      }

      select.value = id;

      if (select.selectedIndex < 0) {
        const fallbackOption = new Option(id, id);

        // The saved zone stays visible even if the calendar excludes it.
        fallbackOption.disabled = true;
        select.add(fallbackOption, 0);
        select.value = id;
        this.#timezoneFallbacks.set(select, fallbackOption);
      }

      const optionLabel = select.selectedOptions[0].textContent;

      select.title = optionLabel;
      select.style.setProperty(
        "--timezone-label-width",
        `${Math.min(optionLabel.length, 18)}ch`
      );
    }
  }

  /**
   * Returns whether an enabled date or time field is invalid.
   *
   * @returns {boolean} Whether a field needs correction.
   */
  hasInvalidDateTimeInput() {
    const inputs = this.querySelectorAll(DATE_TIME_INPUTS);

    return Array.from(inputs).some(
      input => !input.disabled && !this.#isInputValid(input)
    );
  }

  /**
   * Checks a time field against the user's format or reads native date validity.
   *
   * @param {HTMLInputElement} input - A date or time field.
   * @returns {boolean} Whether the field contains a complete date or time.
   */
  #isInputValid(input) {
    return input.dataset.timeEndpoint
      ? this.#timeFormat.parse(input.value) !== null
      : input.validity.valid;
  }

  /**
   * Shows the stored error and links it to the affected controls.
   *
   * @param {string|undefined} messageId - The Fluent ID of the current error.
   */
  #renderValidity(messageId) {
    const message = this.querySelector(".calendar-event-date-time-error");
    const isRangeError =
      messageId == "calendar-event-date-time-range-error" ||
      messageId == "calendar-event-date-range-error";

    message.hidden = !messageId;

    if (messageId && message.dataset.l10nId !== messageId) {
      document.l10n.setAttributes(message, messageId);
    }

    const inputs = this.querySelectorAll(DATE_TIME_INPUTS);

    for (const input of inputs) {
      const showError =
        !input.disabled &&
        messageId &&
        (isRangeError || !this.#isInputValid(input));

      if (showError) {
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", message.id);
      } else {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
      }
    }
  }
}

customElements.define("calendar-event-date-time-row", CalendarEventDateTimeRow);

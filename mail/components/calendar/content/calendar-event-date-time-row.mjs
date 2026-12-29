/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import { CalendarDialogRow } from "./calendar-dialog-row.mjs";
import templateMarkup from "./calendar-event-date-time-row.xhtml" with { type: "text" };
import "./calendar-dialog-navigation-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import { changeDateTime } from "./state/calendar-event-create-edit-actions.mjs";
import {
  selectDateTimeViewModel,
  selectEndDateTimeViewModel,
  selectStartDateTimeViewModel,
} from "./state/calendar-event-create-edit-selectors.mjs";

/**
 * Displays dates and times and handles date edits in the current Calendar event draft.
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
  })
) {
  /** @type {DocumentFragment} */
  static template;
  static {
    getLazyTemplate(this, templateMarkup);
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      const template = this.ownerDocument.importNode(
        CalendarEventDateTimeRow.template,
        true
      );

      this.append(template);
    }

    super.connectedCallback();

    this.addEventListener("input", this);
    this.querySelector(".event-end-date").addEventListener("blur", this);
  }

  disconnectedCallback() {
    const picker = this.ownerDocument.getElementById("DateTimePickerPanel");

    this.removeEventListener("input", this);
    this.querySelector(".event-end-date").removeEventListener("blur", this);
    picker?.removeEventListener("popuphidden", this);
  }

  /**
   * Renders the current values and date layout.
   *
   * @param {"start"|"end"|"dateTime"} endpoint - The selector name.
   * @param {CalendarEventDateTimeViewModel|CalendarEventDateTimeEndpointViewModel|undefined} previous
   *   - The prior values.
   * @param {CalendarEventDateTimeViewModel|CalendarEventDateTimeEndpointViewModel} state
   *   - The current values.
   */
  handleStateChange(endpoint, previous, state) {
    if (endpoint == "dateTime") {
      this.#updateLayout(state);

      return;
    }

    const { baseline, disabled, fields } = state;
    const draftChanged = previous?.baseline !== baseline;
    const fieldEntries = Object.entries(fields);

    for (const [field, value] of fieldEntries) {
      const input = this.querySelector(`.event-${endpoint}-${field}`);

      // The layout also disables the end date when it hides the field.
      if (endpoint != "end" || field != "date") {
        input.disabled = disabled;
      }

      // Reset partial input for a new draft. Otherwise update only changed fields.
      if (draftChanged || previous?.fields[field] !== value) {
        input.value = value;
      }
    }
  }

  /**
   * Updates the layout and keeps the end date visible during edits.
   *
   * @param {CalendarEventDateTimeViewModel} state - The current layout and fields.
   */
  #updateLayout({ usesSplitLayout, fields }) {
    const controls = this.querySelector(".calendar-event-date-time-controls");
    const endDate = controls.querySelector(".event-end-date");
    const startTimezone = controls.querySelector(".event-start-timezone");
    const isEndDateDisabled = fields["end-date"].disabled;
    const picker = this.ownerDocument.getElementById("DateTimePickerPanel");

    // The selected date can arrive after the panel closes. The input still
    // matches :open until it receives the close notification.
    const isUsingEndDatePicker = picker !== null && endDate.matches(":open");
    const shouldWaitForPicker =
      !usesSplitLayout &&
      !isEndDateDisabled &&
      isUsingEndDatePicker &&
      picker.state != "closed";

    if (shouldWaitForPicker) {
      // Keep the end date available so the picker can restore focus to it.
      picker.addEventListener("popuphidden", this, { once: true });
    }

    const shouldShowEndDate =
      usesSplitLayout ||
      shouldWaitForPicker ||
      (!isEndDateDisabled &&
        !isUsingEndDatePicker &&
        endDate.matches(":focus"));
    const nextControl = shouldShowEndDate
      ? endDate
      : controls.querySelector(".event-end-timezone");

    controls.dataset.layout = shouldShowEndDate ? "multi-day" : "single-day";

    // Move the same select so the tab order follows the grid and focus stays
    // on the time zone if it already has focus.
    if (startTimezone.nextElementSibling !== nextControl) {
      controls.moveBefore(startTimezone, nextControl);
    }

    if (
      !shouldShowEndDate &&
      !isEndDateDisabled &&
      this.ownerDocument.activeElement === endDate
    ) {
      controls.querySelector(".event-end-time").focus();
    }

    endDate.disabled = isEndDateDisabled || !shouldShowEndDate;
    endDate.hidden = !shouldShowEndDate;
  }

  /**
   * Sends date edits to the draft.
   * Updates the layout when the end date loses focus or its picker closes.
   *
   * @param {Event} event - An input, blur, or popuphidden event.
   */
  handleEvent(event) {
    if (event.type == "blur" || event.type == "popuphidden") {
      this.#updateLayout(this.selectValue("dateTime"));

      return;
    }

    const input = event.target;

    if (
      !input.matches('input[type="date"]') ||
      input.disabled ||
      !input.validity.valid
    ) {
      return;
    }

    const field = input.classList.contains("event-start-date")
      ? "start-date"
      : "end-date";

    this.dispatchSessionAction(changeDateTime, { field, value: input.value });
  }
}

customElements.define("calendar-event-date-time-row", CalendarEventDateTimeRow);

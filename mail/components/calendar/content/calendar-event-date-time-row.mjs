/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import { CalendarDialogRow } from "./calendar-dialog-row.mjs";
import templateMarkup from "./calendar-event-date-time-row.xhtml" with { type: "text" };
import "./calendar-dialog-navigation-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import {
  selectEndDateTimeViewModel,
  selectStartDateTimeViewModel,
} from "./state/calendar-event-create-edit-selectors.mjs";

/**
 * Displays dates and times in the current Calendar event draft.
 *
 * @tagname calendar-event-date-time-row
 */
class CalendarEventDateTimeRow extends calendarEventSessionRow(
  CalendarDialogRow,
  forSession => ({
    start: forSession(selectStartDateTimeViewModel),
    end: forSession(selectEndDateTimeViewModel),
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
  }

  /**
   * Updates the date and time inputs for one end of the event.
   *
   * @param {"start"|"end"} endpoint - The selector name and input prefix.
   * @param {CalendarEventDateTimeEndpointViewModel|undefined} previous - The prior values.
   * @param {CalendarEventDateTimeEndpointViewModel} state - The current values.
   */
  handleStateChange(endpoint, previous, state) {
    const { baseline, disabled, fields } = state;
    const draftChanged = previous?.baseline !== baseline;
    const fieldEntries = Object.entries(fields);

    for (const [field, value] of fieldEntries) {
      const input = this.querySelector(`.event-${endpoint}-${field}`);

      input.disabled = disabled;

      // Preserve partial input when a different field changes.
      if (draftChanged || previous?.fields[field] !== value) {
        input.value = value;
      }
    }
  }
}

customElements.define("calendar-event-date-time-row", CalendarEventDateTimeRow);

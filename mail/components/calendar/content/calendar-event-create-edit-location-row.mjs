/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { CalendarDialogToggleableRow } from "./calendar-dialog-toggleable-row.mjs";
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import {
  selectLocationControlsDisabled,
  selectLocationEnabled,
  selectLocationText,
} from "./state/calendar-event-create-edit-selectors.mjs";
import { updateSection } from "./state/calendarEventDraftSlice.mjs";

/**
 * Shows the Location toggle and text input. Sets `enabledRows.location` and
 * `location` in the event draft.
 *
 * Template ID: #calendarDialogToggleableRowTemplate (inherited)
 *
 * @tagname calendar-event-create-edit-location-row
 * @slot icon - The row icon.
 * @slot label - The row label.
 * @slot content - The location input.
 */
export class CalendarEventCreateEditLocationRow extends calendarEventSessionRow(
  CalendarDialogToggleableRow,
  forSession => ({
    locationEnabled: forSession(selectLocationEnabled),
    locationText: forSession(selectLocationText),
    locationControlsDisabled: forSession(selectLocationControlsDisabled),
  })
) {
  /**
   * The text input for the location.
   *
   * @type {HTMLInputElement}
   */
  #input;

  connectedCallback() {
    super.connectedCallback();
    this.#input = this.querySelector("input");
    this.#input.addEventListener("input", this);
  }

  handleEvent(event) {
    super.handleEvent(event);

    if (event.type == "input") {
      this.#updateDraft();
    }
  }

  /**
   * Writes the toggle state to the draft. The base row calls this hook after
   * the user changes the toggle.
   */
  onToggle() {
    this.#updateDraft();
  }

  /**
   * Updates the Location draft section with the toggle state and text.
   * Both properties are required for the section's dirty-state calculation.
   */
  #updateDraft() {
    this.dispatchSessionAction(updateSection, {
      section: "location",
      patch: {
        enabledRows: { location: this.hasAttribute("checked") },
        location: this.#input.value,
      },
    });
  }

  /**
   * Sets the toggle, the text input and whether the controls are disabled from
   * the draft and the Save status.
   *
   * @param {string} fieldName - The registered selector name.
   * @param {*} _previous - The old value.
   * @param {*} value - The new value.
   */
  handleStateChange(fieldName, _previous, value) {
    if (fieldName == "locationEnabled") {
      this.toggleAttribute("checked", value);
    } else if (fieldName == "locationControlsDisabled") {
      this.shadowRoot.querySelector(".toggle-checkbox").disabled = value;
      this.#input.disabled = value;
    } else if (this.#input.value != value) {
      this.#input.value = value;
    }
  }
}

customElements.define(
  "calendar-event-create-edit-location-row",
  CalendarEventCreateEditLocationRow
);

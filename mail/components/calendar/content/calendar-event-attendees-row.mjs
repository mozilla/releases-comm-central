/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { CalendarDialogNavigationRow } from "./calendar-dialog-navigation-row.mjs";
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import {
  selectCurrentDraft,
  selectAttendeesViewModel,
} from "./state/calendar-event-create-edit-selectors.mjs";

/**
 * Displays attendee counts and opens the attendees view.
 * Template ID: #calendarDialogNavigationRowTemplate (inherited)
 *
 * @tagname calendar-event-attendees-row
 * @attribute {string} subview-id - The ID of the subview to show.
 * @slot icon - The row icon.
 * @slot label - The row label.
 * @slot action - The action button icon.
 * @slot content - The response summary.
 * @fires CustomEvent - Event "calendar-dialog-open-subview" requests that the
 *   parent shows the subview identified by this row's `subview-id`.
 */
export class CalendarEventAttendeesRow extends calendarEventSessionRow(
  CalendarDialogNavigationRow,
  forSession => ({
    attendees: forSession((state, key) =>
      selectCurrentDraft(state, key)
        ? selectAttendeesViewModel(state, key)
        : null
    ),
  })
) {
  /**
   * ID for the current attendee summary render.
   *
   * @type {number}
   */
  #renderGeneration = 0;

  /**
   * The completion promise for the current attendee summary render.
   *
   * @type {Promise<void>}
   */
  #renderComplete = Promise.resolve();

  connectedCallback() {
    super.connectedCallback();
    const attendeeCounts = this.selectValue("attendees");
    if (attendeeCounts !== undefined) {
      this.#startAttendeeRender(attendeeCounts);
    }
  }

  disconnectedCallback() {
    this.#cancelRender();
    super.disconnectedCallback();
  }

  dispose() {
    this.#cancelRender();
    super.dispose();
  }

  get #summarySlot() {
    return this.querySelector(".calendar-event-attendees-summary");
  }

  /**
   * Returns the completion promise for the current attendee summary rendering.
   *
   * @returns {Promise<void>} The promise for the current attendee summary render.
   */
  get renderComplete() {
    return this.#renderComplete;
  }

  handleStateChange(_fieldName, _previous, attendeeCounts) {
    if (this.isConnected) {
      this.#startAttendeeRender(attendeeCounts);
    }
  }

  /**
   * Invalidates pending renders and resets the current completion promise.
   */
  #cancelRender() {
    this.#renderGeneration++;
    this.#renderComplete = Promise.resolve();
  }

  /**
   * Starts an attendee summary render or clears the summary when counts are absent.
   *
   * @param {?CalendarEventAttendeesViewModel} attendeeCounts - The attendee counts.
   */
  #startAttendeeRender(attendeeCounts) {
    if (!attendeeCounts) {
      this.#cancelRender();

      this.#clearSummary();

      document.l10n.setAttributes(
        this.querySelector(".calendar-event-attendees-label"),
        "calendar-event-add-guests"
      );
      return;
    }

    const generation = ++this.#renderGeneration;
    this.#renderComplete = this.#renderAttendees(attendeeCounts, generation);
  }

  #clearSummary() {
    this.#summarySlot.hidden = true;
    // Remove the slot attribute, so that the label and icon are vertically
    // aligned to the middle when there's no summary content
    this.#summarySlot.removeAttribute("slot");
    this.#summarySlot.textContent = "";
  }

  /**
   * Updates the attendee label and translates the current response counts.
   *
   * @param {CalendarEventAttendeesViewModel} attendeeCounts - The attendee counts.
   * @param {number} generation - The render generation.
   * @returns {Promise<void>} Resolves when the render attempt finishes.
   */
  async #renderAttendees(attendeeCounts, generation) {
    try {
      const labelMessageId = attendeeCounts.invited
        ? "calendar-event-guests-invited"
        : "calendar-event-add-guests";
      const labelMessageArgs = attendeeCounts.invited
        ? { count: attendeeCounts.invited }
        : null;

      document.l10n.setAttributes(
        this.querySelector(".calendar-event-attendees-label"),
        labelMessageId,
        labelMessageArgs
      );

      if (generation != this.#renderGeneration) {
        return;
      }

      if (!attendeeCounts.invited) {
        this.#clearSummary();
        return;
      }

      const messages = [
        {
          id: "calendar-dialog-attendee-summary-going",
          args: { count: attendeeCounts.attending },
        },
        {
          id: "calendar-dialog-attendee-summary-maybe",
          args: { count: attendeeCounts.maybe },
        },
        {
          id: "calendar-dialog-attendee-summary-declined",
          args: { count: attendeeCounts.notAttending },
        },
        {
          id: "calendar-dialog-attendee-summary-pending",
          args: { count: attendeeCounts.pending },
        },
      ];

      const translatedResponses = await document.l10n.formatValues(messages);

      if (generation != this.#renderGeneration) {
        return;
      }

      this.#summarySlot.textContent = new Intl.ListFormat(
        Services.locale.appLocales,
        { style: "narrow" }
      ).format(translatedResponses);

      this.#summarySlot.hidden = false;
      // Slot is missing if row was previously empty, so add it back.
      this.#summarySlot.slot = "content";
    } catch (error) {
      if (generation != this.#renderGeneration) {
        return;
      }

      this.#clearSummary();
      console.error("Failed to render calendar attendee responses", error);
    }
  }
}

customElements.define(
  "calendar-event-attendees-row",
  CalendarEventAttendeesRow
);

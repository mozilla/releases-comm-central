/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { CalendarDialogSubview } from "./calendar-dialog-subview.mjs";
import {
  createPresetRule,
  getRepeatPreset,
  getRepeatSummaryL10nId,
} from "./calendar-event-repeat.mjs";
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import { selectRecurrenceViewModel } from "./state/calendar-event-create-edit-selectors.mjs";
import { updateSection } from "./state/calendarEventDraftSlice.mjs";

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
  connectedCallback() {
    super.connectedCallback();
    this.addEventListener("change", this);
  }

  disconnectedCallback() {
    this.removeEventListener("change", this);
    super.disconnectedCallback();
  }

  /**
   * Updates the preset control and Repeat summary from the draft.
   *
   * @param {string} _name - The selector name.
   * @param {CalendarEventRecurrenceViewModel|undefined} _previous - The old values.
   * @param {CalendarEventRecurrenceViewModel} state - The current values.
   */
  handleStateChange(_name, _previous, state) {
    const select = this.querySelector(".calendar-event-repeat-preset");
    const preset = getRepeatPreset(state.rule);

    select.value = preset;
    select.disabled = !state.enabled || state.disabled;

    document.l10n.setAttributes(
      this.querySelector(".calendar-event-repeat-summary"),
      getRepeatSummaryL10nId(preset)
    );
  }

  /**
   * Sends the selected preset to the draft. Lets the shared Back button close
   * the view.
   *
   * @param {Event} event - A change in the preset field or a Back button click.
   */
  handleEvent(event) {
    if (event.type == "click") {
      super.handleEvent(event);
      return;
    }

    if (this.hidden || !event.target.matches(".calendar-event-repeat-preset")) {
      return;
    }

    const state = this.selectValue("recurrence");
    const rule = createPresetRule(event.target.value);

    if (!state.enabled || state.disabled || !rule) {
      return;
    }

    this.dispatchSessionAction(updateSection, {
      section: "recurrence",
      patch: { recurrenceRule: rule, enabledRows: { recurrence: true } },
    });
  }
}

customElements.define(
  "calendar-event-repeat-subview",
  CalendarEventRepeatSubview
);

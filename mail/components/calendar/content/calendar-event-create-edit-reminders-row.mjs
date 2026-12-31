/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { CalendarDialogRow } from "./calendar-dialog-row.mjs";
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import { selectReminders } from "./state/calendar-event-create-edit-selectors.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CalAlarm: "resource:///modules/CalAlarm.sys.mjs",
  cal: "resource:///modules/calendar/calUtils.sys.mjs",
});

/**
 * Shows reminders for the current event draft.
 *
 * @tagname calendar-event-create-edit-reminders-row
 * @see CalendarDialogRow
 */
export class CalendarEventCreateEditRemindersRow extends calendarEventSessionRow(
  CalendarDialogRow,
  forSession => ({ reminders: forSession(selectReminders) })
) {
  /**
   * Updates the reminder list when the draft changes.
   *
   * @param {string} _fieldName - The registered selector name.
   * @param {CalendarEventReminderSnapshot[]|undefined} _previous - The old list.
   * @param {CalendarEventReminderSnapshot[]} reminders - The new list.
   */
  handleStateChange(_fieldName, _previous, reminders) {
    const { ownerDocument } = this;
    const remindersList = this.querySelector("#reminderList");

    ownerDocument.l10n.setAttributes(
      this.querySelector("#reminderCount"),
      "calendar-dialog-reminder-count",
      { count: reminders.length }
    );

    remindersList.replaceChildren(
      ...reminders.map(({ textLabel, offset }) => {
        const item = ownerDocument.createElement("li");

        if (textLabel) {
          item.textContent = textLabel;

          return item;
        }

        const alarmOffset = lazy.cal.createDuration();
        alarmOffset[offset.unit] = offset.amount;
        alarmOffset.isNegative = offset.relation == "before";

        // Use a temporary alarm so the draft uses the saved reminder wording.
        const alarm = new lazy.CalAlarm();
        alarm.related =
          offset.anchor == "end"
            ? Ci.calIAlarm.ALARM_RELATED_END
            : Ci.calIAlarm.ALARM_RELATED_START;
        alarm.offset = alarmOffset;

        item.textContent = alarm.toString();

        return item;
      })
    );
  }
}

customElements.define(
  "calendar-event-create-edit-reminders-row",
  CalendarEventCreateEditRemindersRow
);

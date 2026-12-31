/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import { CalendarDialogRow } from "./calendar-dialog-row.mjs";
import { REMINDER_UNIT_SECONDS } from "./calendar-event-reminder-data.mjs";
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import {
  selectCanAddReminder,
  selectInputDisabled,
  selectReminders,
  selectUnsupportedReminderIds,
} from "./state/calendar-event-create-edit-selectors.mjs";
import { updateSection } from "./state/calendarEventDraftSlice.mjs";
import itemMarkup from "./calendar-event-create-edit-reminder-item.html" with { type: "text" };

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CalAlarm: "resource:///modules/CalAlarm.sys.mjs",
  cal: "resource:///modules/calendar/calUtils.sys.mjs",
});

// calIDuration.inSeconds uses a signed 32-bit value.
const MAX_REMINDER_SECONDS = 2_147_483_647;
const REMINDER_AMOUNT_PRESETS = [0, 1, 2, 3, 4, 5, 10, 15, 30, 45];

/**
 * Shows and edits reminders for the current event draft.
 *
 * @tagname calendar-event-create-edit-reminders-row
 * @slot icon - The reminder icon.
 * @slot label - The Reminders label.
 * @slot content - The reminder list and Add reminder button.
 * @see CalendarDialogRow
 */
export class CalendarEventCreateEditRemindersRow extends calendarEventSessionRow(
  CalendarDialogRow,
  forSession => ({
    reminders: forSession(selectReminders),
    disabled: forSession(selectInputDisabled),
    canAddReminder: forSession(selectCanAddReminder),
    // The observer must render the reminder items before it marks them.
    unsupportedReminderIds: forSession(selectUnsupportedReminderIds),
  })
) {
  /**
   * The template for a reminder list item.
   *
   * @type {DocumentFragment}
   */
  static template;
  static {
    getLazyTemplate(this, itemMarkup);
  }

  #reminders = [];
  #items = new Map();
  #addButton;
  #list;
  #dialog;

  connectedCallback() {
    super.connectedCallback();

    this.#list = this.querySelector("#reminderList");
    this.#addButton = this.querySelector(".add-reminder-button");
    this.#dialog = this.closest("dialog");

    // Close editors after a click or focus change. A blur alone can move a
    // reminder before the user finishes clicking its Remove button.
    this.#dialog.addEventListener("click", this);
    this.#dialog.addEventListener("focusin", this);
    this.#list.addEventListener("input", this);
    this.#list.addEventListener("change", this);
  }

  disconnectedCallback() {
    this.#dialog.removeEventListener("click", this);
    this.#dialog.removeEventListener("focusin", this);
    this.#list.removeEventListener("input", this);
    this.#list.removeEventListener("change", this);
  }

  handleEvent(event) {
    if (this.#addButton.disabled) {
      return;
    }

    const isAddClick = event.type == "click" && event.target == this.#addButton;

    if (isAddClick && !this.selectValue("canAddReminder")) {
      return;
    }

    if (event.type == "click" || event.type == "focusin") {
      this.#closeEditorsOutside(event.target);
    }

    if (event.type == "focusin") {
      return;
    }

    if (isAddClick) {
      const reminder = {
        id: Services.uuid.generateUUID().toString(),
        offset: {
          amount: 10,
          unit: "minutes",
          relation: "before",
          anchor: "start",
        },
      };

      this.#updateReminders([...this.#reminders, reminder]);

      const item = this.#items.get(reminder.id);

      if (item) {
        this.#openEditor(item);
      }

      return;
    }

    const item = event.target.closest(".calendar-event-reminder");

    if (!item) {
      return;
    }

    const index = this.#reminders.findIndex(
      reminder => reminder.id == item.dataset.id
    );

    if (index == -1) {
      return;
    }

    if (event.type == "click") {
      if (event.target.closest(".calendar-event-remove-reminder")) {
        this.#removeReminder(index);
      } else if (event.target.closest(".calendar-event-reminder-summary")) {
        this.#openEditor(item);
      }

      return;
    }

    const isAmountInput = event.target.name == "amount";

    if (isAmountInput ? event.type != "input" : event.type != "change") {
      return;
    }

    this.#updateReminderFromControls(item, index, event.target);
  }

  #updateReminderFromControls(item, index, control) {
    const amount = item.querySelector('[name="amount"]');

    if (control.name == "amount-preset") {
      if (control.value == "custom") {
        this.#showCustomAmount(item);

        return;
      }

      amount.value = control.value;
    }

    const unit = item.querySelector('[name="unit"]').value;
    this.#setAmountLimit(item, this.#reminders[index].offset);

    if (!amount.validity.valid) {
      if (amount.hidden) {
        this.#showCustomAmount(item);
      }

      return;
    }

    const [relation, anchor] = item
      .querySelector('[name="timing"]')
      .value.split("-");
    const offset = {
      amount: amount.valueAsNumber,
      unit,
      relation,
      anchor,
    };
    const updated = { ...this.#reminders[index], offset };

    this.#updateReminders(this.#reminders.with(index, updated));
  }

  #openEditor(item) {
    const fields = item.querySelector(".calendar-event-reminder-fields");
    const amount = item.querySelector('[name="amount"]');
    const preset = item.querySelector('[name="amount-preset"]');
    const summary = item.querySelector(".calendar-event-reminder-summary");

    this.#setAmountPresets(preset, amount.valueAsNumber);
    amount.hidden = true;
    preset.hidden = false;
    fields.hidden = false;
    preset.focus();
    summary.hidden = true;
  }

  #setAmountPresets(preset, amount) {
    const formatter = new Intl.NumberFormat(undefined, { useGrouping: false });

    // Include an existing amount even when it is outside the preset list.
    const amounts = REMINDER_AMOUNT_PRESETS.includes(amount)
      ? REMINDER_AMOUNT_PRESETS
      : [...REMINDER_AMOUNT_PRESETS, amount].toSorted((a, b) => a - b);
    const customOption = preset.lastElementChild;

    preset.replaceChildren(
      ...amounts.map(value => new Option(formatter.format(value), value)),
      customOption
    );
    preset.value = amount;
  }

  #showCustomAmount(item) {
    const amount = item.querySelector('[name="amount"]');

    amount.hidden = false;
    amount.focus();
    item.querySelector('[name="amount-preset"]').hidden = true;
  }

  #closeEditorsOutside(target) {
    for (const item of this.#items.values()) {
      const fields = item.querySelector(".calendar-event-reminder-fields");

      if (!fields || fields.hidden || item.contains(target)) {
        continue;
      }

      // Keep invalid amounts visible so the user can correct them before Save.
      if (!item.querySelector('[name="amount"]').validity.valid) {
        continue;
      }

      item.querySelector(".calendar-event-reminder-summary").hidden = false;
      fields.hidden = true;
    }
  }

  /**
   * Reports an invalid amount before the dialog starts a Save.
   *
   * @returns {boolean} True when every visible amount is valid.
   */
  reportValidity() {
    return this.#list.querySelector("input:invalid")?.reportValidity() ?? true;
  }

  handleStateChange(fieldName, previous, value) {
    if (fieldName == "disabled") {
      this.#addButton.disabled = value;
      for (const item of this.#items.values()) {
        item.firstElementChild.disabled = value;
      }
      return;
    }

    if (fieldName == "canAddReminder") {
      const shouldMoveFocus =
        !value && this.ownerDocument.activeElement == this.#addButton;

      this.#addButton.hidden = !value;

      if (shouldMoveFocus) {
        this.#focusReminderAction(this.#reminders.at(-1));
      }

      return;
    }

    if (fieldName == "unsupportedReminderIds") {
      for (const [id, item] of this.#items) {
        const isUnsupported = value.includes(id);
        const warning = item.querySelector(
          ".calendar-event-reminder-unsupported"
        );

        warning.hidden = !isUnsupported;
        item.firstElementChild.ariaDescribedByElements = isUnsupported
          ? [warning]
          : [];
      }

      return;
    }

    this.#reminders = value;
    this.#renderReminders(previous ?? []);
  }

  #updateReminders(reminders) {
    this.dispatchSessionAction(updateSection, {
      section: "reminders",
      patch: { reminders },
    });
  }

  #removeReminder(index) {
    const reminders = this.#reminders.toSpliced(index, 1);
    const adjacent = reminders[index] ?? reminders.at(-1);

    this.#updateReminders(reminders);

    this.#focusReminderAction(adjacent);
  }

  #focusReminderAction(reminder) {
    const removeButton =
      reminder &&
      this.#items
        .get(reminder.id)
        ?.querySelector(".calendar-event-remove-reminder");
    const fallback = this.#addButton.hidden ? this.#dialog : this.#addButton;

    (removeButton ?? fallback).focus();
  }

  #renderReminders(previous) {
    const oldReminders = new Map(
      previous.map(reminder => [reminder.id, reminder])
    );
    const currentIds = new Set(this.#reminders.map(reminder => reminder.id));

    for (const [id, item] of this.#items) {
      if (!currentIds.has(id)) {
        item.remove();
        this.#items.delete(id);
      }
    }

    let nextItem = this.#list.firstElementChild;
    for (const reminder of this.#reminders) {
      let item = this.#items.get(reminder.id);
      if (!item) {
        item = this.#createItem(reminder);
        this.#items.set(reminder.id, item);
      }

      // Keep a focused input in place when only its value or another row changes.
      if (item != nextItem) {
        this.#list.insertBefore(item, nextItem);
      }
      nextItem = item.nextElementSibling;

      if (reminder.offset) {
        this.#renderOffset(
          item,
          oldReminders.get(reminder.id)?.offset,
          reminder.offset
        );
      }
    }
  }

  #renderOffset(item, oldOffset, offset) {
    const amount = item.querySelector('[name="amount"]');
    const preset = item.querySelector('[name="amount-preset"]');
    const timing = `${offset.relation}-${offset.anchor}`;

    // Preserve a local edit while another reminder changes in the draft.
    if (oldOffset?.amount != offset.amount) {
      if (amount.valueAsNumber != offset.amount) {
        amount.value = offset.amount;
      }

      if (preset.value && !preset.hidden && preset.value != amount.value) {
        this.#setAmountPresets(preset, offset.amount);
      }
    }

    if (oldOffset?.unit != offset.unit) {
      item.querySelector('[name="unit"]').value = offset.unit;
    }

    if (
      oldOffset?.relation != offset.relation ||
      oldOffset?.anchor != offset.anchor
    ) {
      item.querySelector('[name="timing"]').value = timing;
    }

    this.#setAmountLimit(item, offset);

    if (oldOffset == offset) {
      return;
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

    const summary = item.querySelector(".calendar-event-reminder-summary");
    summary.textContent = alarm.toString();
  }

  /**
   * Updates the amount limit for the currently selected unit.
   *
   * @param {HTMLLIElement} item - The reminder item with the visible controls.
   * @param {CalendarEventReminderOffset} savedOffset - The last valid offset.
   */
  #setAmountLimit(item, savedOffset) {
    const amount = item.querySelector('[name="amount"]');
    const unit = item.querySelector('[name="unit"]').value;
    const storedAmount = savedOffset.unit == unit ? savedOffset.amount : 0;
    const max = Math.floor(MAX_REMINDER_SECONDS / REMINDER_UNIT_SECONDS[unit]);

    // Keep an existing reminder valid even if its offset exceeds the input limit.
    amount.max = Math.max(storedAmount, max);
  }

  #createItem({ id, offset, textLabel }) {
    const item = this.ownerDocument.importNode(
      CalendarEventCreateEditRemindersRow.template,
      true
    ).firstElementChild;

    item.dataset.id = id;
    item.firstElementChild.disabled = this.#addButton.disabled;

    if (!offset) {
      const date = item.querySelector(".calendar-event-reminder-date");

      item.querySelector(".calendar-event-reminder-summary").remove();
      item.querySelector(".calendar-event-reminder-fields").remove();
      date.textContent = textLabel;
      date.hidden = false;
    }

    return item;
  }
}

customElements.define(
  "calendar-event-create-edit-reminders-row",
  CalendarEventCreateEditRemindersRow
);

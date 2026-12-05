/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";

import { CalendarDialogNavigationRow } from "./calendar-dialog-navigation-row.mjs";
import templateMarkup from "./calendar-event-attachments-row.html" with { type: "text" };
import { calendarEventSessionRow } from "./calendar-event-session-row.mjs";
import { selectAttachmentCount } from "./state/calendar-event-create-edit-selectors.mjs";

/**
 * Shows the saved attachment count for the session event.
 *
 * @tagname calendar-event-attachments-row
 * @see CalendarDialogNavigationRow
 */
export class CalendarEventAttachmentsRow extends calendarEventSessionRow(
  CalendarDialogNavigationRow,
  forSession => ({ attachmentCount: forSession(selectAttachmentCount) })
) {
  /** @type {DocumentFragment} */
  static template;
  static {
    getLazyTemplate(this, templateMarkup);
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      const template = this.ownerDocument.importNode(
        CalendarEventAttachmentsRow.template,
        true
      );

      this.append(template);
    }

    super.connectedCallback();
  }

  /**
   * Updates the row label when the attachment count changes.
   *
   * @param {string} _fieldName - The registered selector name.
   * @param {number|undefined} _previous - The previous attachment count.
   * @param {number} attachmentCount - The current attachment count.
   */
  handleStateChange(_fieldName, _previous, attachmentCount) {
    this.#renderAttachments(attachmentCount);
  }

  /**
   * Updates attachment label with the attachment count.
   *
   * @param {number} attachmentCount - Number of event attachments.
   */
  #renderAttachments(attachmentCount) {
    const label = this.querySelector(".attachments-label");
    if (!label) {
      return;
    }

    const labelMessageId = attachmentCount
      ? "calendar-dialog-attachments-summary-label"
      : "calendar-event-add-attachment";
    document.l10n.setAttributes(
      label,
      labelMessageId,
      attachmentCount ? { count: attachmentCount } : null
    );
  }
}

customElements.define(
  "calendar-event-attachments-row",
  CalendarEventAttachmentsRow
);

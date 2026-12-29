/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import { CalendarDialogRow } from "./calendar-dialog-row.mjs";
import templateMarkup from "./calendar-event-date-time-row.xhtml" with { type: "text" };
import "./calendar-dialog-navigation-row.mjs"; // eslint-disable-line import-x/no-unassigned-import

/**
 * Displays the Date and time controls before the draft is loaded.
 *
 * @tagname calendar-event-date-time-row
 */
class CalendarEventDateTimeRow extends CalendarDialogRow {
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
}

customElements.define("calendar-event-date-time-row", CalendarEventDateTimeRow);

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { CalendarDialogSubview } from "./calendar-dialog-subview.mjs";

/**
 * Holds the Repeat view inside the event dialog.
 *
 * @tagname calendar-event-repeat-subview
 * @slot main - The Repeat heading and controls.
 */
class CalendarEventRepeatSubview extends CalendarDialogSubview {}

customElements.define(
  "calendar-event-repeat-subview",
  CalendarEventRepeatSubview
);

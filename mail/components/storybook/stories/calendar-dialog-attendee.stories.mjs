/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { html } from "lit";
import "mail/themes/shared/mail/colors.css";
import "mail/themes/shared/mail/spacings.css";
import "mail/themes/shared/mail/variables.css";
import "mail/themes/shared/mail/icons.css";
import "mail/components/calendar/content/calendar-dialog-attendee.mjs";

export default {
  title: "Widgets/Calendar/Attendee Row",
  component: "calendar-dialog-attendee",
};

const attendees = [
  {
    displayName: "Robin",
    email: "robin@example.com",
    rsvpStatus: "DECLINED",
  },
  {
    displayName: "Camille",
    email: "camille@example.com",
    isOrganizer: true,
  },
  { email: "lee@example.com", isEditable: true },
  {
    displayName: "Jordan",
    email: "jordan@example.com",
    isEditable: true,
    rsvpStatus: "ACCEPTED",
  },
  {
    displayName: "Bobby",
    email: "bobby@example.com",
    isEditable: true,
    role: "optional",
  },
  {
    displayName: "Samira",
    email: "samira@example.com",
    isEditable: true,
    role: "optional",
    rsvpStatus: "TENTATIVE",
  },
  {
    displayName: "Alex Morgan Rivera Chen",
    email: "alex.morgan.rivera.chen@international.events.example.com",
    isEditable: true,
    role: "optional",
    rsvpStatus: "NEEDS-ACTION",
  },
];

/**
 * Builds a list of editable and read-only attendee examples.
 *
 * @param {typeof attendees} attendeeList - The attendee examples to render.
 * @returns {import("lit").TemplateResult} The attendee list.
 */
function renderAttendees(attendeeList) {
  const rows = attendeeList.map(attendee => {
    const row = document.createElement("calendar-dialog-attendee");
    row.setAttendee(attendee);
    return row;
  });

  return html`
    <style>
      .attendee-story-list {
        list-style-type: none;
        margin: 0;
        padding: 0;
        max-inline-size: 300px;
      }
      .attendee-story-list > li {
        min-block-size: 32px;
        align-content: center;
      }
    </style>
    <ul class="attendee-story-list">
      ${rows.map(row => html`<li>${row}</li>`)}
    </ul>
  `;
}

export const Variants = {
  render: () => renderAttendees(attendees),
};

export const Custom = {
  args: {
    displayName: "Jordan",
    email: "jordan@example.com",
    role: "required",
    isOrganizer: false,
    rsvpStatus: "",
    isEditable: true,
  },
  argTypes: {
    displayName: { control: "text" },
    email: { control: "text" },
    role: {
      control: "select",
      options: ["required", "optional"],
    },
    isOrganizer: { control: "boolean" },
    rsvpStatus: {
      control: { type: "select", labels: { "": "None" } },
      options: ["", "ACCEPTED", "DECLINED", "TENTATIVE", "NEEDS-ACTION"],
    },
    isEditable: { control: "boolean" },
  },
  render: attendee => renderAttendees([attendee]),
};

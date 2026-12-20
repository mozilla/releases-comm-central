/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import templateMarkup from "./calendar-dialog-attendee.html" with { type: "text" };

/**
 * @typedef {object} AttendeeRowData
 * @property {string} email - The attendee's email address, or an empty string.
 * @property {string} [displayName] - The attendee's name. When omitted or empty,
 *   the email address is the primary text.
 * @property {"required"|"optional"} [role="required"] - The attendee's role.
 * @property {boolean} [isOrganizer=false] - Whether the attendee is the organizer.
 * @property {string} [rsvpStatus] - The attendee's RSVP status. Only recognized
 *   statuses show an icon.
 * @property {boolean} [isEditable=false] - Whether to show the edit controls.
 */

/**
 * Shows an attendee. Edit mode shows Menu and Remove actions.
 *
 * @tagname calendar-dialog-attendee
 */
class CalendarDialogAttendee extends HTMLElement {
  /** @type {DocumentFragment} */
  static template;
  static {
    getLazyTemplate(this, templateMarkup);
  }

  /** @type {?AttendeeRowData} */
  #pendingAttendee = null;

  /**
   * The primary attendee text element.
   *
   * @type {HTMLSpanElement}
   */
  #primaryIdentityText;

  /**
   * The secondary attendee text element.
   *
   * @type {HTMLSpanElement}
   */
  #secondaryIdentityText;

  /**
   * The attendee label element.
   *
   * @type {HTMLSpanElement}
   */
  #label;

  /**
   * The attendee RSVP icon.
   *
   * @type {HTMLImageElement}
   */
  #rsvpIndicator;

  connectedCallback() {
    if (this.shadowRoot) {
      document.l10n.connectRoot(this.shadowRoot);
      return;
    }
    window.MozXULElement?.insertFTLIfNeeded("messenger/calendarDialog.ftl");

    const shadowRoot = this.attachShadow({ mode: "open" });
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "chrome://messenger/skin/calendar/calendarDialogAttendees.css";

    const template = document.importNode(CalendarDialogAttendee.template, true);

    document.l10n.connectRoot(shadowRoot);
    shadowRoot.append(style, template);

    this.#primaryIdentityText = shadowRoot.querySelector(".attendee-primary");
    this.#secondaryIdentityText = shadowRoot.querySelector(
      ".attendee-secondary"
    );
    this.#label = shadowRoot.querySelector(".attendee-label");
    this.#rsvpIndicator = shadowRoot.querySelector(".attendee-rsvp");

    const attendee = this.#pendingAttendee;
    this.#pendingAttendee = null;
    if (attendee) {
      this.setAttendee(attendee);
    }
  }

  disconnectedCallback() {
    if (this.shadowRoot) {
      document.l10n.disconnectRoot(this.shadowRoot);
    }
  }

  /**
   * Converts a calendar attendee to AttendeeRowData and passes it to
   * setAttendee().
   *
   * @param {calIAttendee} attendee - The attendee to display.
   */
  setCalendarAttendee(attendee) {
    const { commonName, id, isOrganizer, participationStatus, role } = attendee;
    const email = id?.split(":", 2)[1] ?? "";
    this.setAttendee({
      email,
      displayName: commonName && commonName !== email ? commonName : undefined,
      role: role === "OPT-PARTICIPANT" ? "optional" : "required",
      isOrganizer,
      rsvpStatus: participationStatus,
    });
  }

  /**
   * Updates the attendee's identity, role label, RSVP indicator, and controls.
   * Stores the data if the row hasn't connected yet, for rendering on connect.
   *
   * @param {AttendeeRowData} attendeeData - The attendee details and display options.
   */
  setAttendee(attendeeData) {
    if (!this.shadowRoot) {
      this.#pendingAttendee = attendeeData;
      return;
    }

    const {
      email,
      displayName,
      role,
      isOrganizer,
      rsvpStatus,
      isEditable = false,
    } = attendeeData;
    const hasSecondaryIdentity = Boolean(displayName && email);

    const primaryText = displayName || email;
    const secondaryText = hasSecondaryIdentity ? email : "";
    this.#primaryIdentityText.textContent = primaryText;
    this.#primaryIdentityText.title = primaryText;
    this.#secondaryIdentityText.textContent = secondaryText;
    this.#secondaryIdentityText.title = secondaryText;
    this.#secondaryIdentityText.hidden = !hasSecondaryIdentity;

    this.#updateLabel(isOrganizer, role);
    this.#updateRsvp(rsvpStatus);

    // This class will hide or show the Menu and Remove buttons,
    // depending on if the row is editable
    this.classList.toggle("is-editable", isEditable);
  }

  /**
   * Shows Organizer if the attendee is the organizer. Otherwise, shows Optional
   * if the attendee is optional. Hides and clears the label if neither applies.
   *
   * @param {boolean} [isOrganizer] - Whether the attendee is the organizer.
   * @param {"required"|"optional"} [role] - The attendee's role.
   */
  #updateLabel(isOrganizer, role) {
    let labelMessage;

    if (isOrganizer) {
      labelMessage = "calendar-dialog-attendee-organizer";
    } else if (role === "optional") {
      labelMessage = "calendar-dialog-attendee-optional";
    }

    this.#label.hidden = !labelMessage;

    if (labelMessage) {
      this.ownerDocument.l10n.setAttributes(this.#label, labelMessage);
    } else {
      delete this.#label.dataset.l10nId;
      this.#label.textContent = "";
    }
  }

  /**
   * Shows a localized icon for a recognized RSVP status.
   *
   * @param {string} [rsvpStatus] - The attendee's RSVP status.
   */
  #updateRsvp(rsvpStatus) {
    let statusClass;
    let l10nId;

    switch (rsvpStatus) {
      case "ACCEPTED":
        statusClass = "attending";
        l10nId = "calendar-dialog-icon-attending";
        break;
      case "DECLINED":
        statusClass = "declined";
        l10nId = "calendar-dialog-icon-declined";
        break;
      case "TENTATIVE":
      case "NEEDS-ACTION":
        statusClass = "maybe";
        l10nId = "calendar-dialog-icon-maybe";
        break;
    }

    const indicator = this.#rsvpIndicator;

    indicator.classList.remove("attending", "declined", "maybe");
    delete indicator.dataset.l10nId;

    indicator.hidden = !statusClass;

    if (statusClass) {
      indicator.classList.add(statusClass);
      this.ownerDocument.l10n.setAttributes(indicator, l10nId);
    }
  }
}

customElements.define("calendar-dialog-attendee", CalendarDialogAttendee);

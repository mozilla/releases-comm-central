/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import templateMarkup from "../../templates/email-sync-accounts-form.html" with { type: "text" };
import { AccountHubStep } from "./account-hub-step.mjs";

/**
 * Account Hub Email Sync Accounts Template
 */
class EmailSyncAccountsForm extends AccountHubStep {
  /** @type {DocumentFragment} */
  static template;
  static {
    getLazyTemplate(this, templateMarkup);
  }

  /**
   * Select all address books button.
   *
   * @type {HTMLButtonElement}
   */
  #selectAllAddressBooks;

  /**
   * Select all calendars button.
   *
   * @type {HTMLButtonElement}
   */
  #selectAllCalendars;

  /**
   * Text for how many address books are selected.
   *
   * @type {HTMLElement}
   */
  #selectedAddressBooks;

  /**
   * Text for how many calendars are selected.
   *
   * @type {HTMLElement}
   */
  #selectedCalendars;

  /**
   * Contains 2 arrays of the available calendars and address books.
   *
   * @type {SyncAccounts}
   */
  #availableSyncAccounts;

  /**
   * Contains the current counters for addressBooks and calendars.
   *
   * @type {{ addressBooks: integer, calendars: integer }}
   */
  counters;

  /**
   * Updates counters and updates the fluent strings associated with the
   * counters.
   *
   * @type {Proxy}
   */
  counterObserver;

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    super.connectedCallback();

    const template = this.ownerDocument.importNode(
      EmailSyncAccountsForm.template,
      true
    );
    this.appendChild(template);

    this.#selectedAddressBooks = this.querySelector("#selectedAddressBooks");
    this.#selectedCalendars = this.querySelector("#selectedCalendars");
    this.#selectAllAddressBooks = this.querySelector("#selectAllAddressBooks");
    this.#selectAllCalendars = this.querySelector("#selectAllCalendars");
    this.#selectAllAddressBooks.addEventListener("click", this);
    this.#selectAllCalendars.addEventListener("click", this);
    this.querySelector("#syncAccountsForm").addEventListener("change", this);
    this.counters = { addressBooks: 0, calendars: 0 };

    this.counterObserver = new Proxy(this.counters, {
      set: (counters, syncAccount, count) => {
        counters[syncAccount] = count;
        this.observeSyncAccountCounter(syncAccount, count);
        return true;
      },
    });
  }

  handleEvent(event) {
    switch (event.type) {
      case "click":
        this.#toggleSelectAllInputs(
          event.target.id === "selectAllAddressBooks"
            ? "addressBooks"
            : "calendars"
        );
        break;
      case "change":
        this.counterObserver[
          event.target.classList.contains("address-book-input")
            ? "addressBooks"
            : "calendars"
        ] += event.target.checked ? 1 : -1;
        break;
      default:
        break;
    }
  }

  /**
   * @typedef {object} SyncAccounts
   * @property {Array} calendars - The account's calendars.
   * @property {Array} addressBooks - The account's address books.
   */

  /**
   * Sets the list of calendars and address books available in the
   * currentConfig
   *
   * @param {SyncAccounts} syncAccounts - The sync accounts for the user.
   */
  setState(syncAccounts) {
    this.classList.toggle(
      "stacked",
      Services.prefs.getIntPref("mail.uifontsize") >= 18
    );
    this.#availableSyncAccounts = syncAccounts;
    const calendars = syncAccounts.calendars;
    const addressBooks = syncAccounts.addressBooks;

    // If there are no address books or calendars, we show text to let the
    // user know.
    this.#selectAllAddressBooks.hidden = !addressBooks.length;
    this.querySelector("#noAddressBooks").hidden = addressBooks.length;
    for (const addressBook of addressBooks) {
      this.querySelector("#addressBookAccountsContainer").append(
        this.#createInput(addressBook, "address-book-input")
      );
    }
    this.counterObserver.addressBooks = addressBooks.length;

    this.#selectAllCalendars.hidden = !calendars.length;
    this.querySelector("#noCalendars").hidden = calendars.length;
    for (const calendar of calendars) {
      this.querySelector("#calendarAccountsContainer").append(
        this.#createInput(calendar, "calendar-input")
      );
    }
    this.counterObserver.calendars = calendars.length;
  }

  /**
   * Returns the chosen address books and calendars
   *
   * @returns {SyncAccounts} The sync accounts selected.
   */
  captureState() {
    const checkedAddressBookUrls = Array.from(
      this.querySelectorAll("#addressBooks input:checked:enabled"),
      checkedAddressBook => checkedAddressBook.dataset.url
    );
    const checkedCalendarsUrls = Array.from(
      this.querySelectorAll("#calendars input:checked:enabled"),
      checkedCalendar => checkedCalendar.dataset.url
    );

    return {
      calendars: this.#availableSyncAccounts.calendars.filter(calendar =>
        checkedCalendarsUrls.includes(calendar.uri?.spec)
      ),
      addressBooks: this.#availableSyncAccounts.addressBooks.filter(
        addressBook => checkedAddressBookUrls.includes(addressBook.url.href)
      ),
    };
  }

  /**
   * Removes all of the input labels and resets #availableSyncAccounts.
   */
  resetState() {
    this.#availableSyncAccounts = {};
    // Remove existing account labels.
    this.querySelectorAll("label").forEach(label => label.remove());
    this.#selectedAddressBooks.removeAttribute("data-l10n-id");
    this.#selectedCalendars.removeAttribute("data-l10n-id");
    this.#selectAllAddressBooks.removeAttribute("data-l10n-id");
    this.#selectAllCalendars.removeAttribute("data-l10n-id");
    this.#selectAllAddressBooks.hidden = true;
    this.#selectAllCalendars.hidden = true;
  }

  /**
   * Creates the label and checkbox input for a sync account.
   *
   * @param {object} syncAccount - A syncable account.
   * @param {string} inputClass - Class name for input type.
   * @returns {HTMLElement} The account label with the checkbox input.
   */
  #createInput(syncAccount, inputClass) {
    const label = document.createElement("label");
    label.classList.add("toggle-container-with-text", "sync-option");
    const input = document.createElement("input");
    input.classList.add("check-button", inputClass);
    input.id = syncAccount.name
      .toLowerCase()
      .replace(/[^a-zA-Z0-9]+(.)/g, (m, chr) => chr.toUpperCase());
    input.type = "checkbox";
    input.checked = true;
    input.disabled = syncAccount.existing;
    input.dataset.url =
      inputClass === "address-book-input"
        ? syncAccount.url.href
        : syncAccount.uri?.spec;
    const title = document.createElement("span");
    title.textContent = syncAccount.name;
    label.append(input);
    label.append(title);

    return label;
  }

  /**
   * Selects/Deselects all inputs within the type group of checkboxes.
   *
   * @param {string} type - The type of sync account.
   */
  #toggleSelectAllInputs(type) {
    const inputs = [...this.querySelectorAll(`#${type} input`)];
    const allSelected = inputs.every(c => c.checked);
    for (const checkbox of inputs.filter(c => !c.disabled)) {
      checkbox.checked = !allSelected;
    }
    this.counterObserver[type] = inputs.filter(c => c.checked).length;
  }

  /**
   * Update strings associated with the sync account type.
   *
   * @param {string} type - The type of sync account.
   * @param {number} count - The current count of selected sync accounts.
   */
  observeSyncAccountCounter(type, count) {
    const selectedLabel =
      type === "addressBooks"
        ? this.#selectedAddressBooks
        : this.#selectedCalendars;
    document.l10n.setAttributes(
      selectedLabel,
      "account-hub-sync-accounts-selected",
      {
        count,
      }
    );

    const inputs = [...this.querySelectorAll(`#${type} input`)];
    const allSelected = inputs.every(c => c.checked);
    const selectAllButton =
      type === "addressBooks"
        ? this.#selectAllAddressBooks
        : this.#selectAllCalendars;
    document.l10n.setAttributes(
      selectAllButton,
      allSelected ? "account-hub-deselect-all" : "account-hub-select-all"
    );
    selectAllButton.disabled = inputs.every(c => c.disabled);
  }
}

customElements.define("email-sync-accounts-form", EmailSyncAccountsForm);

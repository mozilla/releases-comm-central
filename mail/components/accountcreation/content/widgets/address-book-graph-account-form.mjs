/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import templateMarkup from "../../templates/address-book-graph-account-form.html" with { type: "text" };
import { AccountHubStep } from "./account-hub-step.mjs";
import "./account-hub-select.mjs"; // eslint-disable-line import-x/no-unassigned-import

/**
 * @typedef {object} GraphCredentials
 * @property {string} name - The name of the Graph address book.
 * @property {string} uri - The URI for the Graph address book.
 * @property {string} username - The username for authentication.
 */

/**
 * Account Hub Graph Address Book Account Form Template
 */
class AddressBookGraphAccountForm extends AccountHubStep {
  /** @type {DocumentFragment} */
  static template;
  static {
    getLazyTemplate(this, templateMarkup);
  }

  /**
   * The name of the Graph address book.
   *
   * @type {HTMLInputElement}
   */
  #name;

  /**
   * The uri for the Graph address book.
   *
   * @type {HTMLInputElement}
   */
  #uri;

  /**
   * The username for Graph authentication.
   *
   * @type {HTMLInputElement}
   */
  #username;

  /**
   * @type {GraphCredentials}
   */
  #stateData = {
    name: "",
    uri: "",
    username: "",
  };

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    super.connectedCallback();

    const template = this.ownerDocument.importNode(
      AddressBookGraphAccountForm.template,
      true
    );
    this.appendChild(template);

    this.#name = this.querySelector("#name");
    this.#uri = this.querySelector("#endpointUri");
    this.#username = this.querySelector("#username");

    this.resetState();
    this.#setupEventListeners();
  }

  /**
   * Set up the event listeners for this workflow.
   */
  #setupEventListeners() {
    this.#name.addEventListener("input", this);
    this.#uri.addEventListener("input", this);
    this.#username.addEventListener("input", this);
  }

  handleEvent(event) {
    switch (event.type) {
      case "input":
        this.#formUpdated();
        break;
    }
  }

  /**
   * Sets the state for the Graph form.
   */
  setState() {
    this.resetState();
    this.#name.focus();
  }

  /**
   * Resets the Graph creation form.
   */
  resetState() {
    this.querySelector("#graphAccountForm").reset();

    this.#stateData = {
      name: "",
      uri: "",
      username: "",
    };

    this.dispatchEvent(
      new CustomEvent("config-updated", {
        bubbles: true,
        detail: {
          completed: false,
        },
      })
    );
  }

  /**
   * Returns the state data for the Graph form.
   *
   * @returns {GraphCredentials}
   */
  captureState() {
    this.#stateData.name = this.querySelector("#name").value;
    this.#stateData.uri = this.querySelector("#endpointUri").value;
    this.#stateData.username = this.querySelector("#username").value;

    return { ...this.#stateData };
  }

  #formUpdated() {
    const nameValidity = this.#name.checkValidity();
    const uriValidity = this.#uri.checkValidity();
    const usernameValidity = this.#username.checkValidity();

    this.#name.ariaInvalid = !nameValidity;
    this.#uri.ariaInvalid = !uriValidity;
    this.#username.ariaInvalid = !usernameValidity;

    if (!nameValidity) {
      this.#name.setAttribute("aria-describedby", "nameErrorMessage");
    } else {
      this.#name.removeAttribute("aria-describedby");
      this.#stateData.name = this.#name.value;
    }

    if (!uriValidity) {
      this.#uri.setAttribute("aria-describedby", "hosturiErrorMessage");
    } else {
      this.#uri.removeAttribute("aria-describedby");
      this.#stateData.uri = this.#uri.value;
    }

    if (!usernameValidity) {
      this.#username.setAttribute("aria-describedby", "usernameErrorMessage");
    } else {
      this.#username.removeAttribute("aria-describedby");
      this.#stateData.username = this.#username.value;
    }

    this.dispatchEvent(
      new CustomEvent("config-updated", {
        bubbles: true,
        detail: {
          completed: nameValidity && uriValidity && usernameValidity,
        },
      })
    );
  }
}

customElements.define(
  "address-book-graph-account-form",
  AddressBookGraphAccountForm
);

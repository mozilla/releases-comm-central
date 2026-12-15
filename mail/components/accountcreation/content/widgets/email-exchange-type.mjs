/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getLazyTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import templateMarkup from "../../templates/email-exchange-type.html" with { type: "text" };
import { AccountHubStep } from "./account-hub-step.mjs";
import "chrome://messenger/content/tb-banner.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./account-hub-radio-card-large.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./account-hub-input.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./account-hub-select.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./account-hub-checkbox.mjs"; // eslint-disable-line import-x/no-unassigned-import

const { AccountConfig } = ChromeUtils.importESModule(
  "resource:///modules/accountcreation/AccountConfig.sys.mjs"
);
const { InputSanitizer } = ChromeUtils.importESModule(
  "resource:///modules/accountcreation/InputSanitizer.sys.mjs"
);
const { OAuth2Providers } = ChromeUtils.importESModule(
  "resource:///modules/OAuth2Providers.sys.mjs"
);

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  openLinkExternally: "resource:///modules/LinkHelper.sys.mjs",
});

const GRAPH_URL_ORIGIN = "https://graph.microsoft.com";

const EXCHANGE_TYPE_FROM_CONFIG = {
  exchange: "ews",
  ews: "ews",
  graph: "graph",
};

const UNSELECTED_AUTH_METHOD = "";

const EXCHANGE_AUTH_METHODS = [
  Ci.nsMsgAuthMethod.passwordCleartext,
  Ci.nsMsgAuthMethod.NTLM,
  Ci.nsMsgAuthMethod.OAuth2,
];

/**
 * Account Hub Email Exchange type choice and config form.
 *
 * @tagname email-exchange-type
 */
class EmailExchangeType extends AccountHubStep {
  /** @type {DocumentFragment} */
  static template;
  static {
    getLazyTemplate(this, templateMarkup);
  }

  /**
   * The current account configuration.
   *
   * @type {AccountConfig}
   */
  #currentConfig = new AccountConfig();

  /**
   * The form for the Exchange type step.
   *
   * @type {HTMLFormElement}
   */
  #form;

  /**
   * The username input.
   *
   * @type {AccountHubInput}
   */
  #usernameInput;

  /**
   * The account type radio cards.
   *
   * @type {NodeListOf<HTMLElement>}
   */
  #accountTypeCards;

  /**
   * The Authentication Method select.
   *
   * @type {AccountHubSelect}
   */
  #authenticationSelect;

  /**
   * Warning shown when OAuth is selected for an unsupported Exchange service
   * URL.
   *
   * @type {import("chrome://messenger/content/tb-banner.mjs").Banner}
   */
  #unsupportedOAuthBanner;

  /**
   * The container for default and custom OAuth settings.
   *
   * @type {HTMLElement}
   */
  #oauthOptions;

  /**
   * The checkbox for using default OAuth settings.
   *
   * @type {HTMLInputElement}
   */
  #defaultOauthCheckbox;

  /**
   * The custom OAuth settings.
   *
   * @type {HTMLElement}
   */
  #oauthCustomOptions;

  /**
   * The custom OAuth tenant ID input.
   *
   * @type {AccountHubInput}
   */
  #oauthTenantInput;

  /**
   * The custom OAuth application ID input.
   *
   * @type {AccountHubInput}
   */
  #oauthApplicationInput;

  /**
   * The available authentication options.
   *
   * @type {{ [key: string]: Element }}
   */
  #authenticationOptions;

  /**
   * The selected Exchange account type.
   *
   * @type {string}
   */
  #selectedAccountType = "";

  /**
   * The last authentication method selected for EWS.
   *
   * @type {string}
   */
  #ewsAuthenticationMethod = UNSELECTED_AUTH_METHOD;

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    super.connectedCallback();

    const template = this.ownerDocument.importNode(
      EmailExchangeType.template,
      true
    );
    this.appendChild(template);

    this.#form = this.querySelector("#exchangeTypeForm");
    this.#usernameInput = this.querySelector("#exchangeTypeUsername");
    this.#authenticationSelect = this.querySelector(
      "#exchangeTypeAuthentication"
    );
    this.#unsupportedOAuthBanner = this.querySelector(
      "#exchangeTypeUnsupportedOAuthBanner"
    );
    this.#accountTypeCards = this.querySelectorAll(
      "account-hub-radio-card-large"
    );
    this.#authenticationOptions = {
      selectOption: this.querySelector("#incomingAuthMethodSelectOption"),
      normalPassword: this.querySelector("#incomingAuthMethodCleartext"),
      ntlm: this.querySelector("#incomingAuthMethodNtlm"),
      oauth2: this.querySelector("#incomingAuthMethodOAuth2"),
    };
    this.#oauthOptions = this.querySelector("#exchangeTypeOauthOptions");
    this.#defaultOauthCheckbox = this.querySelector(
      "#exchangeTypeDefaultOauth"
    );
    this.#oauthCustomOptions = this.querySelector("#exchangeTypeOauthCustom");
    this.#oauthTenantInput = this.querySelector("#exchangeTypeOauthTenant");
    this.#oauthApplicationInput = this.querySelector("#exchangeTypeOauthApp");
    this.#authenticationSelect.select.ariaControlsElements = [
      this.#oauthOptions,
    ];
    this.#defaultOauthCheckbox.setAriaControlsElements(
      this.#oauthTenantInput,
      this.#oauthApplicationInput
    );

    this.#form.addEventListener("change", this);
    this.#form.addEventListener("input", this);
    this.querySelector("#advancedConfigurationExchange").addEventListener(
      "click",
      this
    );
    this.#unsupportedOAuthBanner.addEventListener("click", this);

    this.#updateAuthenticationOptions();
    this.#checkFormValidity();
  }

  handleEvent(event) {
    switch (event.type) {
      case "change":
        this.#updateAuthenticationOptions();
        break;
      case "input":
        this.#checkFormValidity();
        break;
      case "click": {
        if (event.currentTarget.id === "advancedConfigurationExchange") {
          this.dispatchEvent(
            new CustomEvent("advanced-config", {
              bubbles: true,
            })
          );
          break;
        }

        const oauthSupportLink = event.target.closest(
          'a[data-l10n-name="oauth-support-link"]'
        );
        if (oauthSupportLink) {
          event.preventDefault();
          lazy.openLinkExternally(oauthSupportLink.href);
        }
        break;
      }
    }
  }

  /**
   * Update the available authentication options based on the account type.
   */
  #updateAuthenticationOptions() {
    const selectedAccountType = this.#getSelectedAccountType();
    const isGraphSelected = selectedAccountType == "graph";

    if (this.#selectedAccountType == "ews") {
      this.#rememberEwsAuthenticationMethod();
    }

    this.#authenticationOptions.selectOption.hidden = isGraphSelected;
    this.#authenticationOptions.normalPassword.hidden = isGraphSelected;
    this.#authenticationOptions.ntlm.hidden = isGraphSelected;

    if (isGraphSelected) {
      this.#authenticationSelect.value = Ci.nsMsgAuthMethod.OAuth2;
    } else if (this.#selectedAccountType != "ews") {
      this.#authenticationSelect.value = this.#ewsAuthenticationMethod;
    }

    this.#selectedAccountType = selectedAccountType;
    this.#updateOauthOptions();
    this.#updateUnsupportedOAuthBanner();
    this.#checkFormValidity();
  }

  /**
   * Remember the selected EWS authentication method while switching away from
   * EWS or changing the authentication method.
   */
  #rememberEwsAuthenticationMethod() {
    this.#ewsAuthenticationMethod = String(
      InputSanitizer.enum(
        this.#authenticationSelect.value,
        EXCHANGE_AUTH_METHODS,
        UNSELECTED_AUTH_METHOD
      )
    );
  }

  /**
   * Update the visibility of the OAuth defaults and custom options.
   */
  #updateOauthOptions() {
    const isOAuth2Selected =
      this.#authenticationSelect.value == Ci.nsMsgAuthMethod.OAuth2;
    const customOptionsHidden =
      !isOAuth2Selected || this.#defaultOauthCheckbox.checked;

    this.#oauthOptions.hidden = !isOAuth2Selected;
    this.#authenticationSelect.select.ariaExpanded = isOAuth2Selected;
    this.#oauthCustomOptions.hidden = customOptionsHidden;
    this.#defaultOauthCheckbox.setAriaExpanded(!customOptionsHidden);

    for (const input of this.#oauthCustomOptions.querySelectorAll("input")) {
      if (input.required || input.dataset.wasRequired) {
        input.required = !customOptionsHidden;
        input.dataset.wasRequired = true;
      }
    }
  }

  /**
   * Look up OAuth provider details for the configured Exchange service URL.
   *
   * @returns {object|undefined} The OAuth provider details, or undefined when the URL
   *   has no known OAuth provider.
   */
  #getOAuthDetails() {
    const hostname = URL.parse(
      this.#currentConfig.incoming.exchangeURL
    )?.hostname;
    return hostname && OAuth2Providers.getHostnameDetails(hostname, "exchange");
  }

  /**
   * Show the OAuth unsupported-service URL warning when appropriate.
   */
  #updateUnsupportedOAuthBanner() {
    this.#unsupportedOAuthBanner.hidden = !(
      this.#authenticationSelect.value == Ci.nsMsgAuthMethod.OAuth2 &&
      !this.#getOAuthDetails()
    );
  }

  /**
   * Dispatches an event whenever the form validity changes.
   */
  #checkFormValidity() {
    const completed =
      Boolean(this.#authenticationSelect.value) && this.#form.checkValidity();
    this.dispatchEvent(
      new CustomEvent("config-updated", {
        bubbles: true,
        detail: { completed },
      })
    );
  }

  /**
   * The selected Exchange account type.
   *
   * @returns {string} The selected account type.
   */
  #getSelectedAccountType() {
    return (
      Array.from(this.#accountTypeCards).find(card => card.checked)?.value ||
      this.#accountTypeCards[0]?.value
    );
  }

  /**
   * Recommend an account type based on the format of a URL
   *
   * @param {string} serviceURL The URL to analyze for recommendation
   * @returns {string} Protocol type recommendation
   */
  #getRecommendedAccountType(serviceURL) {
    const url = URL.parse(serviceURL);

    if (url?.origin === GRAPH_URL_ORIGIN) {
      return EXCHANGE_TYPE_FROM_CONFIG.graph;
    }
    return EXCHANGE_TYPE_FROM_CONFIG.ews;
  }

  /**
   * The Exchange account type recommended by an account configuration.
   *
   * @param {AccountConfig} configData - An account configuration object.
   * @param {string} recommendedType - The recommended account type.
   * @returns {string} The selected account type.
   */
  #getAccountTypeFromConfig(configData, recommendedType) {
    const incomingType = EXCHANGE_TYPE_FROM_CONFIG[configData.incoming.type];
    if (incomingType) {
      return incomingType;
    }
    return recommendedType;
  }

  /**
   * Sets the state of the Exchange type subview.
   *
   * @param {AccountConfig} configData - An account configuration object.
   */
  setState(configData) {
    this.#currentConfig = configData;

    const serviceURL = configData.incoming.exchangeURL;

    const recommendedType = this.#getRecommendedAccountType(serviceURL);

    for (const card of this.#accountTypeCards) {
      const isRecommended = card.value === recommendedType;
      card.classList.toggle("recommended", isRecommended);
      card.querySelector(".recommended-description").hidden = !isRecommended;
    }

    const incomingType = this.#getAccountTypeFromConfig(
      configData,
      recommendedType
    );
    const selectedCard = Array.from(this.#accountTypeCards).find(
      card => card.value == incomingType
    );
    selectedCard.checked = true;

    const authenticationMethod = String(
      InputSanitizer.enum(
        configData.incoming.auth,
        EXCHANGE_AUTH_METHODS,
        UNSELECTED_AUTH_METHOD
      )
    );
    this.#selectedAccountType = "";
    this.#ewsAuthenticationMethod =
      incomingType == "ews" ? authenticationMethod : UNSELECTED_AUTH_METHOD;
    this.#usernameInput.value = configData.incoming.username || "";
    this.#defaultOauthCheckbox.checked =
      !configData.incoming.oauthSettings?.useCustomDetails;
    this.#oauthTenantInput.value =
      configData.incoming.oauthSettings?.tenant || "";
    this.#oauthApplicationInput.value =
      configData.incoming.oauthSettings?.clientId || "";
    this.#authenticationSelect.value =
      incomingType == "graph"
        ? String(Ci.nsMsgAuthMethod.OAuth2)
        : this.#ewsAuthenticationMethod;
    this.#updateAuthenticationOptions();
  }

  /**
   * Get the resulting Exchange account settings.
   *
   * @returns {AccountConfig} The updated account configuration.
   */
  captureState() {
    const config = this.#currentConfig.copy();
    const accountType = this.#getSelectedAccountType();
    const hostname = URL.parse(config.incoming.exchangeURL).hostname;

    config.source = AccountConfig.kSourceUser;
    config.incoming.type = accountType;
    config.incoming.hostname = hostname;
    config.incoming.port = 443;
    config.incoming.socketType = Ci.nsMsgSocketType.SSL;
    config.incoming.auth = this.#authenticationSelect.value
      ? InputSanitizer.integer(this.#authenticationSelect.value)
      : 0;
    config.incoming.username = this.#usernameInput.value;
    config.incoming.oauthSettings = null;

    if (
      config.incoming.auth == Ci.nsMsgAuthMethod.OAuth2 &&
      !this.#defaultOauthCheckbox.checked &&
      this.#oauthTenantInput.value &&
      this.#oauthApplicationInput.value
    ) {
      const tenant = this.#oauthTenantInput.value;
      config.incoming.oauthSettings = {
        useCustomDetails: true,
        tenant,
        clientId: this.#oauthApplicationInput.value,
        authorizationEndpoint: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
        tokenEndpoint: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      };
    }

    return config;
  }
}

customElements.define("email-exchange-type", EmailExchangeType);

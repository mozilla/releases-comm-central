/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Provides OAuth 2.0 authentication.
 *
 * @see RFC 6749
 */
import { CryptoUtils } from "moz-src:///services/crypto/modules/utils.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import { openLinkExternally } from "resource:///modules/LinkHelper.sys.mjs";
import { clearTimeout, setTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  OAuth2PageGenerator:
    "moz-src:///comm/mailnews/base/src/OAuth2PageGenerator.sys.mjs",
  MailStringUtils: "resource:///modules/MailStringUtils.sys.mjs",
});
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "useExternalBrowser",
  "mailnews.oauth.useExternalBrowser"
);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "useSchemeRedirect",
  "mailnews.oauth.useSchemeRedirect"
);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "externalTimeout",
  "mailnews.oauth.externalTimeout"
);
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "signInCooldown",
  "mailnews.oauth.signInCooldown"
);
XPCOMUtils.defineLazyServiceGetter(
  lazy,
  "feedback",
  "@mozilla.org/messenger/feedback-service;1",
  Ci.nsIFeedbackService
);
ChromeUtils.defineLazyGetter(
  lazy,
  "l10n",
  () => new Localization(["messenger/oauth.ftl"], true)
);

const log = console.createInstance({
  logModule: "mailnews.oauth",
  maxLogLevel: "Warn",
  maxLogLevelPref: "mailnews.oauth.loglevel",
});

/**
 * Map to a lock allowing only one connecting internal window per endpoint.
 *
 * @type {Map<string, boolean>}
 */
var gConnecting = new Map();

// Rate limit external browser requests with a per-endpoint cooldown.
const COOLDOWN_MS = 3 * 1000;
/**
 * Maps endpoints to the cooldown time for that endpoint. Currently set to 3
 * seconds after the last external browser launch for that endpoint.
 *
 * @type {Map<string, number>}
 */
var gCooldown = new Map();

/**
 * Maps endpoint and username keys to the time until which no new sign-in is
 * started, after a sign-in timed out in the external browser or the user
 * declined it.
 *
 * @type {Map<string, integer>}
 */
var gPausedSignIns = new Map();

/**
 * OAuth2 objects with a sign-in waiting in the external browser.
 *
 * @type {Set<OAuth2>}
 */
var gExternalSignIns = new Set();

/**
 * @param {string} base64 - Data encoded in base64.
 * @returns {string} - The same encoded data, but with standard substitutions
 *   for URL safety.
 */
function toBase64URL(base64) {
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/**
 * @param {number} byteLength - Length of the token in bytes.
 * @returns {string} - Returns a URL-valid base64 endcoding of the token.
 */
function generateRandomURLToken(byteLength) {
  const bytes = CryptoUtils.generateRandomBytes(byteLength);
  return ChromeUtils.base64URLEncode(bytes, { pad: false });
}

/**
 * Constructor for the OAuth2 object.
 *
 * @class
 * @param {?string} scope - The scope as specified by RFC 6749 Section 3.3.
 *   Will not be included in the requests if falsy.
 * @param {object} issuerDetails
 * @param {string} issuerDetails.authorizationEndpoint - The authorization
 *   endpoint as defined by RFC 6749 Section 3.1.
 * @param {?string} issuerDetails.issuerIdentifier - The expected issuer
 *   identifier, as defined by RFC 9207.
 * @param {string} issuerDetails.clientId - The client_id as specified by RFC
 *   6749 Section 2.3.1.
 * @param {string} issuerDetails.clientSecret - The client_secret as specified
 *   in RFC 6749 section 2.3.1. Will not be included in the requests if null.
 * @param {boolean} issuerDetails.usePKCE - Whether to use PKCE as specified
 *   in RFC 7636 during the oauth registration process
 * @param {boolean} issuerDetails.useExternalBrowser - Whether to use the
 *   external browser OAuth login flow.
 * @param {string} issuerDetails.redirectionEndpoint - The redirect_uri as
 *   specified by RFC 6749 section 3.1.2.
 * @param {?string} issuerDetails.schemeRedirect - A net.thunderbird
 *   redirect_uri to use if we're configured to handle those. If set, it should
 *   normally be: net.thunderbird://oauth2/callback
 * @param {string} issuerDetails.tokenEndpoint - The token endpoint as defined
 *   by RFC 6749 Section 3.2.
 */
export function OAuth2(scope, issuerDetails) {
  this.scope = scope;
  this.authorizationEndpoint = issuerDetails.authorizationEndpoint;
  this.issuerIdentifier = issuerDetails.issuerIdentifier || null;
  this.clientId = issuerDetails.clientId;
  this.consumerSecret = issuerDetails.clientSecret || null;
  this.usePKCE = issuerDetails.usePKCE;
  this.useExternalBrowser = issuerDetails.useExternalBrowser;
  this.redirectionEndpoint =
    issuerDetails.redirectionEndpoint || "http://127.0.0.1";
  this.schemeRedirect = issuerDetails.schemeRedirect;
  this.tokenEndpoint = issuerDetails.tokenEndpoint;

  this.extraAuthParams = [];

  if (issuerDetails.builtIn) {
    this.telemetryData.issuer = issuerDetails.name;
  }
}

OAuth2.prototype = {
  clientId: null,
  consumerSecret: null,
  requestWindowURI: "chrome://messenger/content/browserRequest.xhtml",
  requestWindowFeatures: "chrome,centerscreen,width=980,height=750",
  requestWindowTitle: "",
  scope: null,
  usePKCE: false,
  codeChallenge: null,

  accessToken: null,
  refreshToken: null,
  tokenExpires: 0,
  request: null,

  telemetryData: {},

  _isRetrying: false,
  _authorizationState: null,
  _requestRedirectURI: null,
  // True once a valid authorization code has been received and the token
  // exchange has started. A late cancel (e.g. from a verification teardown)
  // must not clobber the in-flight result once this is set.
  _authorizationReceived: false,
  // Timer for the timeout of a sign-in in the external browser.
  _timeoutTimer: null,
  // The name shown in the status bar while a sign-in in the external browser
  // is in progress, or null.
  _signInName: null,

  /**
   * Obtain an access token for this endpoint. If an access token has already
   * been obtained, it will be reused unless `aRefresh` is true.
   *
   * @param {boolean} aWithUI - If UI can be shown to the user for logging in.
   * @param {boolean} aRefresh - If any existing access token should be
   *   ignored and a new one obtained.
   * @returns {Promise} - Resolves when authorization is complete and an
   *   access token is available.
   */
  connect(aWithUI, aRefresh) {
    if (this.accessToken && !this.tokenExpired && !aRefresh) {
      return this._promise;
    }

    const { promise, resolve, reject } = Promise.withResolvers();
    this._promise = promise;
    this._resolve = resolve;
    this._reject = error => {
      this._endSignInStatus();
      reject(error);
    };

    if (this.refreshToken) {
      this.requestAccessToken(this.refreshToken, true);
    } else if (!aWithUI) {
      log.warn("Attempted OAuth flow with no UI");
      this._reject('{ "error": "auth_noui" }');
    } else if (gConnecting.get(this.authorizationEndpoint)) {
      log.warn("Attempted OAuth flow with a window already active");
      this._reject("Window already open");
    } else if ((gPausedSignIns.get(this._pausedSignInKey) ?? 0) > Date.now()) {
      log.warn(
        `Not starting a sign-in for ${this.username} until the cooldown ends`
      );
      this._reject("Sign-in paused");
    } else if ((gCooldown.get(this.authorizationEndpoint) ?? 0) > Date.now()) {
      log.warn("Attempted OAuth flow with a cooldown still active");
      this._reject("Cooldown still active");
    } else {
      this.telemetryData.reason = aRefresh ? "refresh" : "no refresh token";
      this.requestAuthorization();
    }

    return this._promise;
  },

  /**
   * True if the token has expired, or will expire within the grace time.
   */
  get tokenExpired() {
    // 30 seconds to allow for network inefficiency, clock drift, etc.
    const OAUTH_GRACE_TIME_MS = 30 * 1000;
    return this.tokenExpires - OAUTH_GRACE_TIME_MS < Date.now();
  },

  /**
   * Do the OAuth2 authorization flow. Will use PKCE when available and tries
   * to use an external browser for the flow when allowed.
   *
   * @param {boolean} [isReauthentication=false] - If this isn't the initial
   *  authorization for this provider, this should be true. Will trigger a
   *  prompt before opening the external browser when true.
   */
  requestAuthorization(isReauthentication = false) {
    this._authorizationReceived = false;
    this._endSignInStatus();
    const authEndpointURL = new URL(this.authorizationEndpoint);

    authEndpointURL.searchParams.append("response_type", "code");
    authEndpointURL.searchParams.append("client_id", this.clientId);

    // The scope is optional.
    if (this.scope) {
      authEndpointURL.searchParams.append("scope", this.scope);
    }

    this._authorizationState = generateRandomURLToken(32);
    authEndpointURL.searchParams.append("state", this._authorizationState);

    // See rfc7636
    if (this.usePKCE) {
      authEndpointURL.searchParams.append("code_challenge_method", "S256");

      // rfc7636#section-4.1
      //  code_verifier = high-entropy cryptographic random STRING ... with a minimum
      //  length of 43 characters and a maximum length of 128 characters.
      const code_verifier = generateRandomURLToken(64);
      this.codeVerifier = code_verifier;

      // rfc7636#section-4.2
      //  code_challenge = BASE64URL-ENCODE(SHA256(ASCII(code_verifier)))
      const code_challenge = toBase64URL(
        CryptoUtils.sha256Base64(code_verifier)
      );
      authEndpointURL.searchParams.append("code_challenge", code_challenge);
    }

    for (const [name, value] of this.extraAuthParams) {
      if (value) {
        authEndpointURL.searchParams.append(name, value);
      }
    }

    log.info(
      "Interacting with the resource owner to obtain an authorization grant " +
        "from the authorization endpoint: " +
        authEndpointURL.toString()
    );

    Services.obs.addObserver(this, "quit-application-granted");
    if (lazy.useExternalBrowser && this.useExternalBrowser) {
      if (isReauthentication) {
        const [title, description] = lazy.l10n.formatValuesSync([
          { id: "oauth-reauthorize-title" },
          {
            id: "oauth-reauthorize-description",
            args: {
              hostname: authEndpointURL.hostname,
              username: authEndpointURL.searchParams.get("login_hint"),
            },
          },
        ]);
        if (!Services.prompt.confirm(null, title, description)) {
          this.finishAuthorizationRequest();
          this.onAuthorizationFailed(
            Cr.NS_ERROR_ABORT,
            '{ "error": "user_cancel" }',
            "User canceled reauthentication"
          );
          return;
        }
      }
      this.telemetryData.where = "external-localhost";
      this.request = new ExternalRequest(this);
      if (!this.request.startLoopbackRedirectListener()) {
        this.finishAuthorizationRequest();
        this.onAuthorizationFailed(
          Cr.NS_ERROR_FAILURE,
          '{ "error": "invalid_redirect" }',
          "localhost listener init failed"
        );
        return;
      }
    } else if (
      this.schemeRedirect &&
      lazy.useSchemeRedirect &&
      this.canUseSchemeRedirect()
    ) {
      this.telemetryData.where = "external-net-thunderbird";
      this.request = new URLCallbackRequest(this);
    } else {
      this.telemetryData.where = "internal";
      this.request = new InternalRequest(this);
    }
    this._requestRedirectURI = this.request.redirectURI;
    authEndpointURL.searchParams.append(
      "redirect_uri",
      this.request.redirectURI
    );

    if (!this.request.start(authEndpointURL)) {
      this.finishAuthorizationRequest();
      // Only the ExternalRequest construction is fallible here.
      this.onAuthorizationFailed(
        Cr.NS_ERROR_FAILURE,
        '{ "error": "external_browser_launch_failed" }',
        "external browser launch failure"
      );
    } else if (!(this.request instanceof InternalRequest)) {
      this._startSignInTimeout();
    }
  },

  /**
   * Fail a sign-in in the external browser that isn't completed in time, and
   * show in the status bar that it's waiting until then.
   */
  _startSignInTimeout() {
    clearTimeout(this._timeoutTimer);
    gExternalSignIns.add(this);
    if (lazy.externalTimeout <= 0) {
      return;
    }
    this._signInName =
      this.username || new URL(this.authorizationEndpoint).hostname;
    lazy.feedback.reportStatus(
      lazy.l10n.formatValueSync("oauth-waiting-for-browser", {
        username: this._signInName,
      }),
      "start-meteors"
    );
    this._timeoutTimer = setTimeout(() => {
      log.warn(`Sign-in to ${this._signInName} timed out`);
      this.finishAuthorizationRequest();
      gPausedSignIns.set(
        this._pausedSignInKey,
        Date.now() + lazy.signInCooldown * 1000
      );
      this._endSignInStatus("oauth-sign-in-timed-out");
      this.onAuthorizationFailed(
        Cr.NS_ERROR_NET_TIMEOUT,
        '{ "error": "timed_out" }',
        "timed out"
      );
    }, lazy.externalTimeout * 1000);
  },

  /**
   * End the status bar message for a sign-in in the external browser, if any.
   *
   * @param {string} [l10nId] - The final status to show, if any.
   */
  _endSignInStatus(l10nId) {
    if (!this._signInName) {
      return;
    }
    const status = l10nId
      ? lazy.l10n.formatValueSync(l10nId, { username: this._signInName })
      : "";
    this._signInName = null;
    lazy.feedback.reportStatus(status, "stop-meteors");
  },

  get _pausedSignInKey() {
    return `${this.authorizationEndpoint} ${this.username}`;
  },

  finishAuthorizationRequest() {
    clearTimeout(this._timeoutTimer);
    this._timeoutTimer = null;
    gExternalSignIns.delete(this);
    gConnecting.set(this.authorizationEndpoint, false);
    Services.obs.removeObserver(this, "quit-application-granted");
    if (this.request) {
      this.request.close();
      this.request = null;
    }
  },

  /**
   * Check if the redirect URL result should be handled as successful
   * authorization.
   *
   * @param {URL} url - The parsed URL the flow was redirected to.
   * @returns {boolean} If the URL indicates a successful authorization.
   */
  checkResultURL(url) {
    if (
      this._authorizationState &&
      this._authorizationState !== url.searchParams.get("state")
    ) {
      return false;
    }
    const iss = url.searchParams.get("iss");
    if (this.issuerIdentifier) {
      if (iss !== this.issuerIdentifier) {
        log.warn(
          `Unexpected issuer: requested ${this.issuerIdentifier}, found ${iss}.`
        );
        return false;
      }
    } else if (iss) {
      // An issuer field was present when not required. This means either:
      //   1. An OAuth provider that doesn't advertise RFC 9207 support is
      //      behaving maliciously and trying to trick us into sending it
      //      credentials for another provider who does, or
      //   2. The provider has implemented support for RFC 9207 since
      //      OAuth2Providers.sys.mjs was last updated for them.
      // The spec tells us to assume the first scenario, but that would cause
      // quite a bit of breakage until an update can ship, so we instead do a
      // best effort check that the issuer and authorization endpoint are using
      // the same domain (which is not technically required, but has been true
      // for all providers so far).
      if (new URL(iss).origin != new URL(this.authorizationEndpoint).origin) {
        log.warn(`Unexpected issuer: expected no issuer, found ${iss}.`);
        return false;
      }
    }
    return url.searchParams.has("code");
  },

  /**
   * @param {string} aURL - Redirection URI with additional parameters.
   */
  onAuthorizationReceived(aURL) {
    log.info("OAuth2 authorization response received: url=" + aURL);
    const url = new URL(aURL);
    // Check the state param matches the value we created earlier.
    const expectedState = this._authorizationState;
    this._authorizationState = null;
    if (expectedState && url.searchParams.get("state") !== expectedState) {
      this.onAuthorizationFailed(
        Cr.NS_ERROR_FAILURE,
        '{ "error": "invalid_state" }',
        "state mismatch"
      );
      return;
    }
    if (this.checkResultURL(url)) {
      // @see RFC 6749 section 4.1.2: Authorization Response
      this._authorizationReceived = true;
      this.requestAccessToken(url.searchParams.get("code"), false);
    } else {
      // @see RFC 6749 section 4.1.2.1: Error Response
      let reason = "authorization failed";
      if (url.searchParams.has("error")) {
        const error = url.searchParams.get("error");
        let errorDescription = url.searchParams.get("error_description") || "";
        if (error == "invalid_scope") {
          errorDescription += ` Invalid scope: ${this.scope}.`;
          reason = "invalid scope";
        }
        if (url.searchParams.has("error_uri")) {
          errorDescription += ` See ${url.searchParams.get("error_uri")}.`;
        }
        log.error(`Authorization error [${error}]: ${errorDescription}`);
        // E.g. the user declined, so don't ask again right away.
        gPausedSignIns.set(
          this._pausedSignInKey,
          Date.now() + lazy.signInCooldown * 1000
        );
      }
      this.onAuthorizationFailed(null, aURL, reason);
    }
  },

  onAuthorizationFailed(aError, aData, aTelemetryReason) {
    if (aTelemetryReason == "cancelled" && this._authorizationReceived) {
      // The authorization code was already received and the token exchange is
      // in progress. A teardown-triggered cancel must not clobber the pending
      // result or reject the in-flight token request.
      return;
    }
    this.recordTelemetry(aTelemetryReason);
    this._reject(aData);
  },

  /**
   * Request a new access token, or refresh an existing one.
   *
   * @param {string} aCode - The token issued to the client.
   * @param {boolean} aRefresh - Whether it's a refresh of a token or not.
   */
  requestAccessToken(aCode, aRefresh) {
    // @see RFC 6749 section 4.1.3. Access Token Request
    // @see RFC 6749 section 6. Refreshing an Access Token

    const data = new URLSearchParams();
    data.append("client_id", this.clientId);
    if (this.consumerSecret !== null) {
      // Section 2.3.1. of RFC 6749 states that empty secrets MAY be omitted
      // by the client. This OAuth implementation delegates this decision to
      // the caller: If the secret is null, it will be omitted.
      data.append("client_secret", this.consumerSecret);
    }

    if (aRefresh) {
      log.info(
        `Making a refresh request to the token endpoint: ${this.tokenEndpoint}`
      );
      data.append("grant_type", "refresh_token");
      data.append("refresh_token", aCode);
    } else {
      log.info(
        `Making access token request to the token endpoint: ${this.tokenEndpoint}`
      );
      data.append("grant_type", "authorization_code");
      data.append("code", aCode);
      data.append(
        "redirect_uri",
        this._requestRedirectURI || this.redirectionEndpoint
      );
      if (this.usePKCE) {
        data.append("code_verifier", this.codeVerifier);
      }
    }

    log.debug(`Sending request to the token endpoint with data: ${data}`);

    fetch(this.tokenEndpoint, {
      method: "POST",
      cache: "no-cache",
      body: data,
    })
      .then(response => response.json())
      .then(result => {
        const resultStr = JSON.stringify(result);
        if ("error" in result) {
          // RFC 6749 section 5.2. Error Response
          let err = result.error;
          if ("error_description" in result) {
            err += "; " + result.error_description;
          }
          if ("error_uri" in result) {
            err += "; " + result.error_uri;
          }
          log.warn(`Error response from the authorization server: ${err}`);
          log.info(`Error response details: ${resultStr}`);

          // Typically in production this would be {"error": "invalid_grant"}.
          // That is, the token expired or was revoked (user changed password?).
          this.accessToken = null;
          this.refreshToken = null;
          if (
            result.error == "invalid_grant" &&
            !this._isRetrying &&
            (gPausedSignIns.get(this._pausedSignInKey) ?? 0) <= Date.now()
          ) {
            // Retry the auth flow once, otherwise give up. "invalid_grant"
            // typically (but not always) means the refresh token was bad.
            this.telemetryData.reason = "invalid grant";
            this._isRetrying = true;
            this.requestAuthorization(true);
          } else {
            this.recordTelemetry(
              this._isRetrying ? "failed after retrying" : "failed"
            );
            this._isRetrying = false;
            this._reject(err);
          }
          return;
        }

        this._isRetrying = false;

        // RFC 6749 section 5.1. Successful Response
        log.info(
          `Successful response from the authorization server: ${resultStr}`
        );
        this.accessToken = result.access_token;
        if ("refresh_token" in result) {
          this.refreshToken = result.refresh_token;
        }
        if ("expires_in" in result) {
          this.tokenExpires = new Date().getTime() + result.expires_in * 1000;
        } else {
          this.tokenExpires = Number.MAX_VALUE;
        }
        if ("scope" in result && this.scope != result.scope) {
          const returnedScopes = result.scope.split(" ");

          // If we are dealing with Microsoft, and offline_access is missing, add it to the check
          if (
            this.tokenEndpoint.startsWith(
              "https://login.microsoftonline.com/"
            ) &&
            !returnedScopes.includes("offline_access")
          ) {
            returnedScopes.push("offline_access");
          }
          const deltaScope = this.scope
            .split(" ")
            .some(s => !returnedScopes.includes(s));
          if (deltaScope) {
            log.warn(
              `Scope "${this.scope}" was requested, but "${result.scope}" was granted.`
            );
          }
          this.scope = returnedScopes.join(" ");
        }

        this.recordTelemetry("succeeded");
        this._endSignInStatus("oauth-signed-in");
        this._resolve();
      })
      .catch(err => {
        this.recordTelemetry("connection failed");
        log.info(`Connection to authorization server failed: ${err}`);
        this._reject(err);
      });
  },

  /**
   * Record opening the authentication window in telemetry.
   *
   * @param {string} result - If this authentication succeeded, or why it failed.
   */
  recordTelemetry(result) {
    // If there is no value for the issuer (i.e. it isn't from the data in
    // OAuth2Providers), or no reason given (we didn't open the window),
    // nothing is recorded.
    if (this.telemetryData.issuer && this.telemetryData.reason) {
      Glean.mail.oauth2Authentication.record({ ...this.telemetryData, result });
      delete this.telemetryData.reason;
    }
  },

  /**
   * Check with the OS if we can handle net.thunderbird URLs.
   *
   * This is only a method to make it easier to monkey patch in tests.
   *
   * @returns {boolean} - Whether this Thunderbird instance can handle
   *   net.thunderbird URLs.
   */
  canUseSchemeRedirect() {
    const shellSvc = Cc["@mozilla.org/mail/shell-service;1"].getService(
      Ci.nsIShellService
    );
    return shellSvc.isDefaultClient(false, Ci.nsIShellService.NET_THUNDERBIRD);
  },

  /**
   * Fired on quit-application-granted to tidy up open requests.
   */
  observe() {
    this.finishAuthorizationRequest();
    this.onAuthorizationFailed(
      Cr.NS_ERROR_ABORT,
      '{ "error": "application_closed" }',
      "application closed"
    );
  },
};

/**
 * Let a sign-in start right away for the given endpoint and username: forget
 * a recent timeout, and cancel a sign-in still waiting in the external browser
 * so a new one is opened.
 *
 * @param {string} authorizationEndpoint
 * @param {string} username
 */
OAuth2.resetSignIn = function (authorizationEndpoint, username) {
  gPausedSignIns.delete(`${authorizationEndpoint} ${username}`);
  gCooldown.delete(authorizationEndpoint);
  for (const oauth of gExternalSignIns) {
    if (
      oauth.authorizationEndpoint == authorizationEndpoint &&
      oauth.username == username
    ) {
      oauth.finishAuthorizationRequest();
      oauth.onAuthorizationFailed(
        Cr.NS_ERROR_ABORT,
        '{ "error": "user_cancel" }',
        "cancelled"
      );
    }
  }
};

/**
 * Reset the global state variables.
 */
OAuth2.clearState = function () {
  log.debug("Clearing state");
  gCooldown.clear();
  gPausedSignIns.clear();
  gConnecting.clear();
};

class InternalRequest {
  /**
   * Constructor for internal requests using Thunderbird's browser.
   *
   * @param {OAuth2} oauth
   */
  constructor(oauth) {
    this.oauth = oauth;
    this.url = "";
    this.redirectURI = oauth.redirectionEndpoint;
    this.iconURI = "";
    this._active = true;
    this._listener = null;
  }

  /**
   * @param {URL} authEndpointURL - Authorization endpoint, with params.
   * @returns {boolean}
   */
  start(authEndpointURL) {
    this.url = authEndpointURL.href;
    gConnecting.set(this.oauth.authorizationEndpoint, true);

    const windowPrivacy = Services.prefs.getBoolPref(
      "mailnews.oauth.usePrivateBrowser",
      false
    )
      ? "private"
      : "non-private";
    const windowFeatures = `${this.oauth.requestWindowFeatures},${windowPrivacy}`;

    Services.ww.openWindow(
      null,
      this.oauth.requestWindowURI,
      null,
      windowFeatures,
      { wrappedJSObject: this }
    );
    return true;
  }

  /**
   * The request has completed and can be closed.
   */
  close() {
    this._active = false;
    this._listener?._cleanUp();
  }

  /**
   * The request was cancelled, finish and abort.
   */
  cancelled() {
    if (!this._active) {
      return;
    }

    this.oauth.finishAuthorizationRequest();
    this.oauth.onAuthorizationFailed(
      Cr.NS_ERROR_ABORT,
      '{ "error": "cancelled" }',
      "cancelled"
    );
  }

  /**
   * The auth endpoint URL loaded in the window, start listening for redirects.
   *
   * @param {Window} aWindow
   * @param {nsIWebProgress} aWebProgress
   */
  loaded(aWindow, aWebProgress) {
    if (!this._active) {
      return;
    }

    this._listener = {
      window: aWindow,
      webProgress: aWebProgress,
      _oauth: this.oauth,
      redirectURI: this.redirectURI,

      QueryInterface: ChromeUtils.generateQI([
        "nsIWebProgressListener",
        "nsISupportsWeakReference",
      ]),

      _cleanUp() {
        this.webProgress.removeProgressListener(this);
        this.window.close();
        delete this.window;
      },

      _checkForRedirect(url) {
        if (!url.startsWith(this.redirectURI)) {
          return;
        }

        this._oauth.finishAuthorizationRequest();
        this._oauth.onAuthorizationReceived(url);
      },

      onStateChange(webProgress, aRequest, aStateFlags) {
        if (
          aStateFlags &
          (Ci.nsIWebProgressListener.STATE_START |
            Ci.nsIWebProgressListener.STATE_IS_NETWORK)
        ) {
          const channel = aRequest.QueryInterface(Ci.nsIChannel);
          this._checkForRedirect(channel.URI.spec);
        }
      },
      onLocationChange(webProgress, aRequest, aLocation) {
        this._checkForRedirect(aLocation.spec);
      },
      onProgressChange() {},
      onStatusChange() {},
      onSecurityChange() {},
    };
    aWebProgress.addProgressListener(
      this._listener,
      Ci.nsIWebProgress.NOTIFY_ALL
    );
    aWindow.document.title = this.oauth.requestWindowTitle;
  }
}

class URLCallbackRequest {
  /**
   * All active URLCallbackRequest objects, keyed by the value of the state
   * request parameter.
   *
   * @type {Map<string, URLCallbackRequest>}
   */
  static instances = new Map();

  /**
   * Constructor for URL callback requests using Thunderbird's custom scheme.
   *
   * @param {OAuth2} oauth
   */
  constructor(oauth) {
    this.oauth = oauth;
    this.redirectURI = oauth.schemeRedirect;
    this.state = oauth._authorizationState;
    URLCallbackRequest.instances.set(this.state, this);
  }

  /**
   * @param {URL} authEndpointURL - Authorization endpoint, with params.
   * @returns {boolean}
   */
  start(authEndpointURL) {
    const authURI = Services.io.newURI(authEndpointURL.href);
    openLinkExternally(authURI, { addToHistory: false });
    return true;
  }

  /**
   * The request has completed or was abandoned, so a late redirect to it
   * should be ignored.
   */
  close() {
    URLCallbackRequest.instances.delete(this.state);
  }

  /**
   * The user was redirected to a net.thunderbird:// URL after authentication
   * and the state matches this object's state.
   *
   * @param {string} url
   */
  urlReceived(url) {
    this.oauth.finishAuthorizationRequest();
    this.oauth.onAuthorizationReceived(url);
  }
}

class ExternalRequest {
  /**
   * Reference to the window that initialized this request.
   *
   * @type {WeakRef<Window>}
   */
  #sourceWindow;

  /**
   * Constructor for external requests using the system web browser. The object
   * should not be used until `startLoopbackRedirectListener` is called.
   *
   * @param {OAuth2} oauth
   */
  constructor(oauth) {
    this.oauth = oauth;
    this.redirectURI = oauth.redirectionEndpoint;
    this._loopbackRedirectListener = null;
    this._active = true;
  }

  /**
   * @param {URL} authEndpointURL - Authorization endpoint, with params.
   * @returns {boolean} - True on success, false if the browser fails to launch.
   */
  start(authEndpointURL) {
    // Get the current window of the application, so we can return to it when
    // the flow finishes.
    const recentWindow = Services.wm.getMostRecentWindow(null);
    if (recentWindow) {
      // Avoid holding a hard reference to the window.
      this.#sourceWindow = new WeakRef(recentWindow);
    }
    const authURI = Services.io.newURI(authEndpointURL.href);
    openLinkExternally(authURI, { addToHistory: false });

    // Normally, we'd do the following:
    // gConnecting.set(this.oauth.authorizationEndpoint, true);
    // But because we can't tell if the tab closes with no interaction, doing
    // so could lock out any future OAuth requests.
    const endpoint = this.oauth.authorizationEndpoint;
    gCooldown.set(endpoint, Date.now() + COOLDOWN_MS);

    return true;
  }

  /**
   * The request has completed and can be closed.
   */
  close() {
    this._active = false;
    this.closeLoopbackRedirectListener();
    this.#sourceWindow = null;
  }

  /**
   * Close and clear the current loopback listener, if any.
   */
  closeLoopbackRedirectListener() {
    if (this._loopbackRedirectListener) {
      this._loopbackRedirectListener.close();
      this._loopbackRedirectListener = null;
    }
  }

  /**
   * Start a localhost loopback listener and update this request's redirect URI.
   *
   * @returns {boolean} - True on success, false if the URI is bad or a socket
   *   can't be created.
   */
  startLoopbackRedirectListener() {
    this.closeLoopbackRedirectListener();
    let baseURI;
    try {
      baseURI = new URL(this.oauth.redirectionEndpoint);
    } catch (e) {
      return false;
    }

    let socket;
    try {
      socket = Cc["@mozilla.org/network/server-socket;1"].createInstance(
        Ci.nsIServerSocket
      );
      socket.init(-1, true, -1);
    } catch (e) {
      return false;
    }

    baseURI.port = socket.port;
    const callbackPrefix = baseURI.toString();
    const listener = {
      QueryInterface: ChromeUtils.generateQI(["nsIServerSocketListener"]),
      _oauth: this.oauth,
      _request: this,
      _closed: false,
      _receivedRequest: false,
      _connections: new Set(),
      _outputStream: null,

      close() {
        if (this._closed) {
          return;
        }
        this._closed = true;
        if (socket) {
          socket.close();
          socket = null;
        }
        for (const connection of this._connections) {
          connection.close();
        }
      },

      /**
       * Attempt to claim this connection as being the one handling the
       * response. Closes the socket and all other connections to it.
       *
       * @param {object} connection
       * @returns {boolean} - True on success, false if another connection has
       *   already claimed this listener.
       */
      _claimConnection(connection) {
        if (this._closed || this._receivedRequest) {
          return false;
        }
        this._receivedRequest = true;
        this._closed = true;
        if (socket) {
          socket.close();
          socket = null;
        }
        for (const otherConnection of this._connections) {
          if (otherConnection != connection) {
            otherConnection.close();
          }
        }
        this._outputStream = connection.detachOutputStream();
        return true;
      },

      /**
       * Construct an HTTP response and write it to the output stream, if open.
       *
       * @param {string} statusLine - HTTP status.
       * @param {string} body - HTTP body, presumably HTML.
       */
      _respond(statusLine, body) {
        if (!this._outputStream) {
          return;
        }
        const response = lazy.MailStringUtils.stringToByteString(
          `HTTP/1.1 ${statusLine}\r\n` +
            "Content-Type: text/html; charset=utf-8\r\n" +
            "Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-IREggE8e7pWHduQVJzPyqoCVQ62B/ZgkFu3129qNUkM='\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n" +
            body
        );
        this._outputStream.write(response, response.length);

        // Cleanly close after the first response to ensure it's fully flushed.
        this._outputStream.close();
        this._outputStream = null;
      },

      /**
       * Use the completed response URL to attempt to finish the flow and
       *   respond accordingly.
       *
       * @param {text} url - Full URL text.
       * @param {object} connection
       */
      _completeWithURL(url, connection) {
        if (!this._claimConnection(connection)) {
          return;
        }

        // If this will be treated as an error by onAuthorizationRecevied, show
        // the error page instead of the success page.
        const parsedUrl = new URL(url);
        if (this._oauth.checkResultURL(parsedUrl)) {
          lazy.OAuth2PageGenerator.generateSuccessPage()
            .then(pageSource => {
              this._respond("200 OK", pageSource);
            })
            .catch(error => log.error(error));
        } else {
          lazy.OAuth2PageGenerator.generateErrorPage()
            .then(pageSource => {
              this._respond("200 OK", pageSource);
            })
            .catch(error => log.error(error));
        }
        Services.tm.dispatchToMainThread(() => {
          // The sign-in may have timed out in the meantime.
          if (!this._request._active) {
            return;
          }
          // Focus return needs to happen first, before the window reference is
          // cleaned up.
          this._returnFocus();
          this._oauth.finishAuthorizationRequest();
          this._oauth.onAuthorizationReceived(url);
        });
      },

      /**
       * Respond indicating something was unexpected with the HTTP request.
       *
       * @param {object} connection
       */
      _fail(connection) {
        if (!this._claimConnection(connection)) {
          return;
        }
        lazy.OAuth2PageGenerator.generateErrorPage()
          .then(pageSource => {
            this._respond("400 Bad Request", pageSource);
          })
          .catch(error => log.error(error));
        Services.tm.dispatchToMainThread(() => {
          if (!this._request._active) {
            return;
          }
          this._returnFocus();
          this._oauth.finishAuthorizationRequest();
          this._oauth.onAuthorizationFailed(
            Cr.NS_ERROR_FAILURE,
            '{ "error": "authorization_failed" }',
            "authorization failed"
          );
        });
      },

      onSocketAccepted(_socket, transport) {
        if (this._closed) {
          transport.close(Cr.NS_ERROR_ABORT);
          return;
        }

        const connection = {
          QueryInterface: ChromeUtils.generateQI(["nsIInputStreamCallback"]),
          _listener: this,
          _transport: transport,
          _inputStream: transport
            .openInputStream(0, 0, 0)
            .QueryInterface(Ci.nsIAsyncInputStream),
          _outputStream: transport.openOutputStream(0, 0, 0),
          _buffer: "",

          close() {
            if (!this._transport) {
              return;
            }
            this._inputStream.close();
            this._outputStream.close();
            this._transport.close(Cr.NS_OK);
            this._transport = null;
            this._listener._connections.delete(this);
          },

          detachOutputStream() {
            this._inputStream.close();
            const outputStream = this._outputStream;
            this._outputStream = null;
            this._transport = null;
            this._listener._connections.delete(this);
            return outputStream;
          },

          onInputStreamReady(stream) {
            const MAX_REQUEST_LINE_BYTES = 8192;

            if (this._listener._closed) {
              this.close();
              return;
            }

            let available;
            try {
              available = stream.available();
            } catch (e) {
              // A different connection may still succeed, so just close.
              this.close();
              return;
            }

            if (available <= 0) {
              stream.asyncWait(this, 0, 0, Services.tm.mainThread);
              return;
            }

            const scriptableStream = Cc[
              "@mozilla.org/scriptableinputstream;1"
            ].createInstance(Ci.nsIScriptableInputStream);
            scriptableStream.init(stream);
            this._buffer += scriptableStream.read(available);

            const requestLineEnd = this._buffer.indexOf("\r\n");
            if (requestLineEnd < 0) {
              if (this._buffer.length > MAX_REQUEST_LINE_BYTES) {
                this._listener._fail(this);
                return;
              }
              stream.asyncWait(this, 0, 0, Services.tm.mainThread);
              return;
            }

            const requestLine = this._buffer.substring(0, requestLineEnd);
            const match = /^GET\s+(\S+)(?:\s|$)/.exec(requestLine);
            if (!match) {
              this._listener._fail(this);
              return;
            }

            try {
              const url = new URL(match[1], callbackPrefix).toString();
              this._listener._completeWithURL(url, this);
            } catch (e) {
              this._listener._fail(this);
            }
          },
        };
        this._connections.add(connection);
        connection._inputStream.asyncWait(
          connection,
          0,
          0,
          Services.tm.mainThread
        );
      },

      onStopListening() {},
      _returnFocus: () => this.#returnFocus(),
    };

    socket.asyncListen(listener);
    this._loopbackRedirectListener = listener;

    // URL serialisation adds "/" when there's no path, but OAuth redirect URI
    // matching may be exact. Be sure to match what was configured.
    this.redirectURI = this.oauth.redirectionEndpoint.endsWith("/")
      ? callbackPrefix
      : callbackPrefix.replace(/\/$/, "");

    return true;
  }

  /**
   * Return focus to the window that initialized the external browser OAuth
   * flow.
   * Does nothing if the application already has focus again.
   */
  #returnFocus() {
    // Request focus for the application only if it isn't active already.
    if (Services.focus.activeWindow) {
      return;
    }
    const window =
      this.#sourceWindow?.deref() ?? Services.wm.getMostRecentWindow(null);
    this.#sourceWindow = null;
    if (!window) {
      return;
    }
    // Restore the window, in case it was minimized.
    window.restore();
    window.focus();
  }
}

export class OAuth2URLHandler {
  QueryInterface = ChromeUtils.generateQI(["nsIObserver"]);

  observe(subject, topic, data) {
    if (topic != "net-thunderbird-url") {
      return;
    }

    const url = URL.parse(data);
    if (
      (url.host == "oauth2" && url.pathname != "/callback") ||
      (url.host == "oauth" && url.pathname != "/yahoo")
    ) {
      return;
    }
    const state = url.searchParams.get("state");
    URLCallbackRequest.instances.get(state)?.urlReceived(data);
  }
}

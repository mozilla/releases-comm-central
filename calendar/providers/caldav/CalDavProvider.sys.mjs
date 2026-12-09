/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { cal } from "resource:///modules/calendar/calUtils.sys.mjs";
import { DNS } from "resource:///modules/DNS.sys.mjs";
import { CalDavPropfindRequest } from "resource:///modules/caldav/CalDavRequest.sys.mjs";
import { CalDavDetectionSession } from "resource:///modules/caldav/CalDavSession.sys.mjs";

const lazy = {};
ChromeUtils.defineLazyGetter(lazy, "log", () => {
  return console.createInstance({
    logModule: "calendar",
    maxLogLevel: "Warn",
    maxLogLevelPref: "calendar.loglevel",
  });
});
ChromeUtils.defineLazyGetter(lazy, "l10n", () => new Localization(["calendar/calendar.ftl"], true));
// NOTE: This module should not be loaded directly, it is available when
// including calUtils.sys.mjs under the cal.provider.caldav namespace.

/**
 * @implements {calICalendarProvider}
 */
export var CalDavProvider = {
  QueryInterface: ChromeUtils.generateQI(["calICalendarProvider"]),

  get type() {
    return "caldav";
  },

  get displayName() {
    return lazy.l10n.formatValueSync("cal-dav-name");
  },

  get shortName() {
    return "CalDAV";
  },

  async deleteCalendar() {
    throw Components.Exception("", Cr.NS_ERROR_NOT_IMPLEMENTED);
  },

  /**
   * Detect CalDAV calendars for the given location. Tries, in order, Google's
   * CalDAV API if the domain uses Google, the location itself, DNS SRV
   * records, the .well-known/caldav URL, and the root of the server.
   *
   * @param {string} username - The username for logging in.
   * @param {string} password - The password for logging in. It is only sent
   *   to the site of the location. The user is asked before logging in to a
   *   server on another site that its SRV records point at.
   * @param {?string} location - A URL, or a hostname to probe over https. If
   *   empty, the domain of the username is used.
   * @param {boolean} savePassword - Whether to save the password if it's used.
   * @returns {Promise<calICalendar[]>} The calendars found, or an empty array.
   */
  async detectCalendars(username, password, location = null, savePassword = false) {
    const uri = cal.provider.detection.locationToUri(location, username);
    if (!uri) {
      throw new Error("Could not infer location from username");
    }

    const detector = new CalDavDetector(username, password, savePassword);
    const site = cal.provider.detection.getPasswordSite(uri);
    if (site) {
      detector.session.passwordSites.add(site);
    }

    for (const method of [
      "attemptGoogleOauth",
      "attemptLocation",
      "dnsSRV",
      "wellKnown",
      "attemptRoot",
    ]) {
      try {
        lazy.log.debug(`[CalDavProvider] Trying to detect calendar using ${method} method`);
        const calendars = await detector[method](uri);
        if (calendars) {
          return calendars;
        }
      } catch (e) {
        // e may be an Error object or a response object like CalDavSimpleResponse.
        // It can even be a string, as with the OAuth2 error below.
        const message = `[CalDavProvider] Could not detect calendar using method ${method}`;

        const responseDetails = response => ` - HTTP response status ${response.status}`;

        // A special thing the OAuth2 code throws.
        if (e == '{ "error": "cancelled" }') {
          lazy.log.warn(message + ` - OAuth2 '${e}'`);
          throw new cal.provider.detection.CanceledError("OAuth2 prompt canceled");
        }

        // We want to pass on any autodetect errors that will become results.
        if (e instanceof cal.provider.detection.Error) {
          lazy.log.warn(message, e);
          throw e;
        }

        // Sometimes e is a CalDavResponseBase that is an auth error, so throw it.
        if (e.authError) {
          lazy.log.warn(message + responseDetails(e));
          throw new cal.provider.detection.AuthFailedError();
        }

        // Sometimes e is a CalDavResponseBase that is a certificate error, so throw it.
        if (e.certError) {
          lazy.log.warn(message + responseDetails(e));
          throw new cal.provider.detection.CertError();
        }

        if (e.streamError) {
          lazy.log.warn(message, e.streamError);
        } else if (e instanceof Error || e instanceof Components.Exception) {
          lazy.log.warn(message, e);
        } else if (typeof e.status == "number") {
          lazy.log.warn(message + responseDetails(e));
        } else {
          lazy.log.warn(message);
        }
      }
    }
    return [];
  },
};

/**
 * Used by the CalDavProvider to detect CalDAV calendars for a given username,
 * password, location, etc.
 */
class CalDavDetector {
  /**
   * Create a new caldav detector.
   *
   * @param {string} username - A username.
   * @param {string} password - A password.
   * @param {boolean} savePassword - Whether to save the password or not.
   */
  constructor(username, password, savePassword) {
    this.username = username;
    this.session = new CalDavDetectionSession(username, password, savePassword);
  }

  /**
   * Attempt to detect calendars at the given location.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  attemptLocation(location) {
    if (location.filePath == "/") {
      // The location is the root, don't try to detect the collection, let the
      // other handlers take care of it.
      return Promise.resolve(null);
    }
    return this.detectCollection(location);
  }

  /**
   * Attempt to detect calendars at the given location using DNS lookups.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async dnsSRV(location) {
    if (location.filePath != "/") {
      // If there is already a path specified, then no need to use DNS lookups.
      return null;
    }

    const secure = location.schemeIs("http") ? "" : "s";
    const host = `_caldav${secure}._tcp.${location.host}`;
    const dnsres = await DNS.srv(host);

    if (!dnsres.length) {
      lazy.log.debug(`[CalDavProvider] Found no SRV record for for ${host}`);
      return null;
    }
    dnsres.sort((a, b) => a.prio - b.prio || b.weight - a.weight);

    // SRV records are not authenticated, so a forged one could point anywhere.
    // A target on the entered domain's site (e.g. dav.example.com for
    // example.com) is already in passwordSites and gets the password. For a
    // target on another site (e.g. a hosting provider's server) the user is
    // asked for the password instead, with that server named.
    const site = cal.provider.detection.getPasswordSite(
      Services.io.newURI(`http${secure}://${dnsres[0].host}`)
    );
    this.session.promptSites.add(site);
    /**
     * Detects calendars at the SRV target. If the user declines to give the
     * password for it, there is nothing to find there, and detection
     * continues on the entered domain.
     *
     * @param {nsIURI} uri - The location to attempt.
     * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
     */
    const detectCollection = uri =>
      this.detectCollection(uri).catch(e => {
        if (
          e instanceof cal.provider.detection.AuthFailedError &&
          this.session.declinedSites.has(site)
        ) {
          return null;
        }
        throw e;
      });

    // Determine path from TXT, if available.
    const txtRecords = await DNS.txt(host);
    const pathres = txtRecords
      .map(result => result.strings.find(s => s.startsWith("path=")))
      .filter(Boolean);
    // Get the string after `path=`.
    const path = pathres[0]?.substring(5);

    let calendars;
    if (path) {
      // If the server has SRV and TXT entries, we already have a full context path to test.
      const uri = `http${secure}://${dnsres[0].host}:${dnsres[0].port}${path}`;
      lazy.log.debug(`[CalDavProvider] Trying ${uri} from SRV and TXT response`);
      calendars = await detectCollection(Services.io.newURI(uri));
    }

    if (!calendars) {
      // Either the txt record doesn't point to a path (in which case we need to repeat with
      // well-known), or no calendars could be detected at that location (in which case we
      // need to repeat with well-known).

      const baseloc = Services.io.newURI(
        `http${secure}://${dnsres[0].host}:${dnsres[0].port}/.well-known/caldav`
      );
      lazy.log.debug(`[CalDavProvider] Trying ${baseloc.spec} from SRV response with .well-known`);

      calendars = await detectCollection(baseloc);
    }

    return calendars;
  }

  /**
   * Attempt to detect calendars using a `.well-known` URI.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async wellKnown(location) {
    const wellKnownUri = Services.io.newURI("/.well-known/caldav", null, location);
    lazy.log.debug(`[CalDavProvider] Trying .well-known URI without dns at ${wellKnownUri.spec}`);
    return this.detectCollection(wellKnownUri);
  }

  /**
   * Attempt to detect calendars using a root ("/") URI.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  attemptRoot(location) {
    const rootUri = Services.io.newURI("/", null, location);
    return this.detectCollection(rootUri);
  }

  /**
   * Attempt to detect calendars using Google OAuth.
   *
   * @param {nsIURI} calURI - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async attemptGoogleOauth(calURI) {
    let usesGoogleOAuth = cal.provider.detection.googleOAuthDomains.has(calURI.host);
    if (!usesGoogleOAuth) {
      // Not using Google OAuth that we know of, but we could check the mx entry.
      // If mail is handled by Google then this is likely a Google Apps domain.
      const mxRecords = await DNS.mx(calURI.host);
      usesGoogleOAuth = mxRecords.some(r => /\bgoogle\.com$/.test(r.host));
    }

    if (usesGoogleOAuth) {
      // If we were given a full URL to a calendar, try to use it.
      const spec = this.username
        ? `https://apidata.googleusercontent.com/caldav/v2/${encodeURIComponent(
            this.username
          )}/user`
        : calURI.spec;
      const uri = Services.io.newURI(spec);
      return this.handlePrincipal(uri);
    }
    return null;
  }

  /**
   * Utility function to detect whether a calendar collection exists at a given
   * location and return it if it exists.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async detectCollection(location) {
    const props = [
      "D:resourcetype",
      "D:owner",
      "D:displayname",
      "D:current-user-principal",
      "D:current-user-privilege-set",
      "A:calendar-color",
      "C:calendar-home-set",
    ];

    lazy.log.debug(`[CalDavProvider] Checking collection type at ${location.spec}`);
    const request = new CalDavPropfindRequest(this.session, null, location, props);

    // `request.commit()` can throw; errors should be caught by calling functions.
    const response = await request.commit();
    const target = response.uri;

    if (response.authError) {
      throw new cal.provider.detection.AuthFailedError();
    } else if (!response.ok) {
      lazy.log.debug(`[CalDavProvider] ${target.spec} did not respond properly to PROPFIND`);
      return null;
    }

    const resprops = response.firstProps;
    const resourceType = resprops["D:resourcetype"];

    if (resourceType.has("C:calendar")) {
      lazy.log.debug(`[CalDavProvider] ${target.spec} is a calendar`);
      return [this.handleCalendar(target, resprops)];
    } else if (resprops["C:calendar-home-set"]?.length) {
      lazy.log.debug(`[CalDavProvider] ${target.spec} has a home set, looking at it`);
      const homeSetUrl = Services.io.newURI(resprops["C:calendar-home-set"][0], null, target);
      return this.handleHomeSet(homeSetUrl);
    } else if (resprops["D:current-user-principal"]) {
      lazy.log.debug(
        `[CalDavProvider] ${target.spec} is something else, looking at current-user-principal`
      );
      const principalUrl = Services.io.newURI(resprops["D:current-user-principal"], null, target);
      return this.handlePrincipal(principalUrl);
    } else if (resprops["D:owner"]) {
      lazy.log.debug(
        `[CalDavProvider] ${target.spec} is something else, looking at collection owner`
      );
      const principalUrl = Services.io.newURI(resprops["D:owner"], null, target);
      return this.handlePrincipal(principalUrl);
    }

    return null;
  }

  /**
   * Utility function to make a new attempt to detect calendars after the
   * previous PROPFIND results contained either "D:current-user-principal"
   * or "D:owner" props.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async handlePrincipal(location) {
    const props = ["C:calendar-home-set"];
    const request = new CalDavPropfindRequest(this.session, null, location, props);
    lazy.log.debug(`[CalDavProvider] Checking collection type at ${location.spec}`);

    // `request.commit()` can throw; errors should be caught by calling functions.
    const response = await request.commit();
    const homeSets = response.firstProps ? response.firstProps["C:calendar-home-set"] : null;
    const target = response.uri;

    if (response.authError) {
      throw new cal.provider.detection.AuthFailedError();
    } else if (homeSets) {
      const calendars = [];
      for (const homeSet of homeSets) {
        lazy.log.debug(
          `[CalDavProvider] ${target.spec} has a home set at ${homeSet}, checking that`
        );
        const homeSetUrl = Services.io.newURI(homeSet, null, target);
        const discoveredCalendars = await this.handleHomeSet(homeSetUrl);
        if (discoveredCalendars) {
          calendars.push(...discoveredCalendars);
        }
      }
      return calendars.length ? calendars : null;
    } else {
      lazy.log.debug(`[CalDavProvider] ${target.spec} doesn't have a home set`);
      return null;
    }
  }

  /**
   * Utility function to make a new attempt to detect calendars after the
   * previous PROPFIND results contained a "C:calendar-home-set" prop.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async handleHomeSet(location) {
    const props = [
      "D:resourcetype",
      "D:displayname",
      "D:current-user-privilege-set",
      "A:calendar-color",
    ];
    const request = new CalDavPropfindRequest(this.session, null, location, props, 1);

    // `request.commit()` can throw; errors should be caught by calling functions.
    const response = await request.commit();
    const target = response.uri;

    if (response.authError) {
      throw new cal.provider.detection.AuthFailedError();
    }

    const calendars = [];
    for (const [href, resprops] of Object.entries(response.data)) {
      if (resprops["D:resourcetype"].has("C:calendar")) {
        const hrefUri = Services.io.newURI(href, null, target);
        calendars.push(this.handleCalendar(hrefUri, resprops));
      }
    }
    lazy.log.debug(
      `[CalDavProvider] ${target.spec} is a home set, found ${calendars.length} calendars`
    );

    return calendars.length ? calendars : null;
  }

  /**
   * Set up and return a new caldav calendar object.
   *
   * @param {nsIURI} uri - The location of the calendar.
   * @param {Set} props - The calendar properties parsed from the
   *                                  response.
   * @returns {calICalendar} A new calendar.
   */
  handleCalendar(uri, props) {
    let displayName = props["D:displayname"];
    let color = props["A:calendar-color"];
    if (!displayName) {
      const fileName = decodeURI(uri.spec).split("/").filter(Boolean).pop();
      displayName = fileName || uri.spec;
    }

    // Some servers provide colors as an 8-character hex string. Strip the alpha component.
    color = color?.replace(/^(#[0-9A-Fa-f]{6})[0-9A-Fa-f]{2}$/, "$1");

    const calendar = cal.manager.createCalendar("caldav", uri);
    calendar.setProperty("color", color || cal.view.hashColor(uri.spec));
    calendar.name = displayName;
    calendar.id = cal.getUUID();
    calendar.setProperty("username", this.username);
    calendar.wrappedJSObject.session = this.session.toBaseSession();

    // Attempt to discover if the user is allowed to write to this calendar.
    // Privileges that permit writing, per RFC 3744.
    const privs = props["D:current-user-privilege-set"];
    if (privs && privs instanceof Set) {
      calendar.readOnly = !["D:write", "D:write-content", "D:bind", "D:all"].some(priv =>
        privs.has(priv)
      );
    }
    return calendar;
  }
}

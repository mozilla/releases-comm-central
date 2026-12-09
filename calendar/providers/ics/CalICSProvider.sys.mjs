/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { setTimeout } from "resource://gre/modules/Timer.sys.mjs";
import { cal } from "resource:///modules/calendar/calUtils.sys.mjs";
import {
  CalDavGenericRequest,
  CalDavPropfindRequest,
} from "resource:///modules/caldav/CalDavRequest.sys.mjs";

// NOTE: This module should not be loaded directly, it is available when
// including calUtils.sys.mjs under the cal.provider.ics namespace.
const lazy = {};
ChromeUtils.defineLazyGetter(lazy, "log", () => {
  return console.createInstance({
    logModule: "CalICSProvider",
    maxLogLevel: "Warn",
    maxLogLevelPref: "calendar.loglevel",
  });
});
ChromeUtils.defineLazyGetter(lazy, "l10n", () => new Localization(["calendar/calendar.ftl"], true));
/**
 * @implements {calICalendarProvider}
 */
export var CalICSProvider = {
  QueryInterface: ChromeUtils.generateQI(["calICalendarProvider"]),

  get type() {
    return "ics";
  },

  get displayName() {
    return lazy.l10n.formatValueSync("ics-name-key");
  },

  get shortName() {
    return "ICS";
  },

  async deleteCalendar() {
    throw Components.Exception("", Cr.NS_ERROR_NOT_IMPLEMENTED);
  },

  /**
   * Detect an ICS calendar at the given location. Only the location itself is
   * probed: as an ICS file, a WebDAV calendar or collection of ICS files, a
   * writable resource, or a local file.
   *
   * @param {string} username - The username for logging in.
   * @param {string} password - The password for logging in. It is only sent
   *   to the site of the location.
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

    const detector = new ICSDetector(username, password, savePassword);
    const site = cal.provider.detection.getPasswordSite(uri);
    if (site) {
      detector.session.passwordSites.add(site);
    }

    // To support ics files hosted by simple HTTP server, attempt HEAD/GET
    // before PROPFIND.
    for (const method of [
      "attemptHead",
      "attemptGet",
      "attemptDAVLocation",
      "attemptPut",
      "attemptLocalFile",
    ]) {
      try {
        lazy.log.debug(`Trying to detect calendar using ${method} method`);
        const calendars = await detector[method](uri);
        if (calendars) {
          return calendars;
        }
      } catch (e) {
        // e may be an Error object or a response object like CalDavSimpleResponse.
        const message = `Could not detect calendar using method ${method}`;

        const responseDetails = response => ` - HTTP response status ${response.status}`;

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
 * Used by the CalICSProvider to detect ICS calendars for a given username,
 * password, location, etc.
 *
 * @implements {nsIAuthPrompt2}
 * @implements {nsIAuthPromptProvider}
 * @implements {nsIInterfaceRequestor}
 */
class ICSDetectionSession {
  QueryInterface = ChromeUtils.generateQI([
    Ci.nsIAuthPrompt2,
    Ci.nsIAuthPromptProvider,
    Ci.nsIInterfaceRequestor,
  ]);

  isDetectionSession = true;

  /**
   * The sites the password may be used for, as returned by
   * cal.provider.detection.getPasswordSite.
   *
   * @type {Set<string>}
   */
  passwordSites = new Set();

  /**
   * Create a new ICS detection session.
   *
   * @param {string} aSessionId - The session id, used in the password manager.
   * @param {string} aUserName - The user-readable description of this session.
   * @param {string} aPassword - The password for the session.
   * @param {boolean} aSavePassword - Whether to save the password.
   */
  constructor(aSessionId, aUserName, aPassword, aSavePassword) {
    this.id = aSessionId;
    this.name = aUserName;
    this.password = aPassword;
    this.savePassword = aSavePassword;
  }

  /**
   * Implement nsIInterfaceRequestor.
   *
   * @param {nsIIDRef} aIID - The IID of the interface being requested.
   * @returns {?ICSAutodetectSession} Either this object QI'd to the IID, or null.
   *   Components.returnCode is set accordingly.
   * @see {nsIInterfaceRequestor}
   */
  getInterface(aIID) {
    try {
      // Try to query the this object for the requested interface but don't
      // throw if it fails since that borks the network code.
      return this.QueryInterface(aIID);
    } catch (e) {
      Components.returnCode = e;
    }
    return null;
  }

  /**
   * @see {nsIAuthPromptProvider}
   */
  getAuthPrompt(aReason, aIID) {
    try {
      return this.QueryInterface(aIID);
    } catch (e) {
      throw Components.Exception("", Cr.NS_ERROR_NOT_AVAILABLE);
    }
  }

  /**
   * @see {nsIAuthPrompt2}
   */
  asyncPromptAuth(aChannel, aCallback, aContext, aLevel, aAuthInfo) {
    setTimeout(() => {
      if (this.promptAuth(aChannel, aLevel, aAuthInfo)) {
        aCallback.onAuthAvailable(aContext, aAuthInfo);
      } else {
        aCallback.onAuthCancelled(aContext, true);
      }
    }, 0);
  }

  /**
   * @see {nsIAuthPrompt2}
   */
  promptAuth(aChannel, aLevel, aAuthInfo) {
    // FIXME: Proxies that ask for Basic or Digest credentials can't be used
    // for detection. NTLM and Negotiate proxies are answered by necko with the
    // system credentials and never get here.
    if (
      !this.password ||
      aAuthInfo.flags & Ci.nsIAuthInformation.AUTH_PROXY ||
      !cal.provider.detection.isPasswordSite(this.passwordSites, aChannel.URI)
    ) {
      return false;
    }

    if ((aAuthInfo.flags & aAuthInfo.PREVIOUS_FAILED) == 0) {
      aAuthInfo.username = this.name;
      aAuthInfo.password = this.password;

      if (this.savePassword) {
        cal.auth.passwordManagerSave(
          this.name,
          this.password,
          aChannel.URI.prePath,
          aAuthInfo.realm
        );
      }
      return true;
    }

    aAuthInfo.username = null;
    aAuthInfo.password = null;
    if (this.savePassword) {
      cal.auth.passwordManagerRemove(this.name, aChannel.URI.prePath, aAuthInfo.realm);
    }
    return false;
  }

  /** @see {CalDavSession} */
  async prepareRequest() {}
  async completeRequest() {}
}

/**
 * Used by the CalICSProvider to detect ICS calendars for a given location,
 * username, password, etc. The protocol for detecting ICS calendars is DAV
 * (pure DAV, not CalDAV), but we use some of the CalDAV code here because the
 * code is not currently organized to handle pure DAV and CalDAV separately
 * (e.g. CalDavGenericRequest, CalDavPropfindRequest).
 */
class ICSDetector {
  /**
   * Create a new ICS detector.
   *
   * @param {string} username - A username.
   * @param {string} password - A password.
   * @param {boolean} savePassword - Whether to save the password or not.
   */
  constructor(username, password, savePassword) {
    this.session = new ICSDetectionSession(cal.getUUID(), username, password, savePassword);
  }

  /**
   * Attempt to detect calendars at the given location using CalDAV PROPFIND.
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async attemptDAVLocation(location) {
    const props = ["D:getcontenttype", "D:resourcetype", "D:displayname", "A:calendar-color"];
    const request = new CalDavPropfindRequest(this.session, null, location, props);

    // `request.commit()` can throw; errors should be caught by calling functions.
    const response = await request.commit();
    const target = response.uri;

    if (response.authError) {
      throw new cal.provider.detection.AuthFailedError();
    } else if (!response.ok) {
      lazy.log.debug(`${target.spec} did not respond properly to PROPFIND`);
      return null;
    }

    const resprops = response.firstProps;
    const resourceType = resprops["D:resourcetype"] || new Set();

    if (resourceType.has("C:calendar") || resprops["D:getcontenttype"] == "text/calendar") {
      lazy.log.debug(`${target.spec} is a calendar`);
      return [this.handleCalendar(target, resprops)];
    } else if (resourceType.has("D:collection")) {
      return this.handleDirectory(target);
    }

    return null;
  }

  /**
   * Attempt to detect calendars at the given location using a CalDAV generic
   * request and a method like "HEAD" or "GET".
   *
   * @param {string} method - The request method to use, e.g. "GET" or "HEAD".
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async _attemptMethod(method, location) {
    const request = new CalDavGenericRequest(this.session, null, method, location, {
      Accept: "text/calendar, application/ics, text/plain;q=0.9",
    });

    // `request.commit()` can throw; errors should be caught by calling functions.
    const response = await request.commit();

    // The content type header may include a charset, so use 'string.includes'.
    if (response.ok) {
      const contentType = response.getHeader("Content-Type");
      const contentDisposition = response.getHeader("Content-Disposition");
      if (
        contentType?.includes("text/calendar") ||
        contentType?.includes("application/ics") ||
        /\.ics\b/i.test(contentDisposition) ||
        (response.text && response.text.includes("BEGIN:VCALENDAR"))
      ) {
        let target = response.uri;
        // Set up calendar for original URI for temporal redirects.
        if (response.lastRedirectStatus == 302 || response.lastRedirectStatus == 307) {
          target = response.nsirequest.originalURI;
        }
        lazy.log.debug(`${target.spec} has valid content type (via ${method} request)`);
        return [this.handleCalendar(target)];
      }
    }
    return null;
  }

  get attemptHead() {
    return this._attemptMethod.bind(this, "HEAD");
  }

  get attemptGet() {
    return this._attemptMethod.bind(this, "GET");
  }

  /**
   * Attempt to detect calendars at the given location using a CalDAV generic
   * request and "PUT".
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async attemptPut(location) {
    const request = new CalDavGenericRequest(
      this.session,
      null,
      "PUT",
      location,
      { "If-Match": "nothing" },
      "",
      "text/plain"
    );
    // `request.commit()` can throw; errors should be caught by calling functions.
    const response = await request.commit();
    const target = response.uri;

    if (response.conflict) {
      // The etag didn't match, which means we can generally write here but our crafted etag
      // is stopping us. This means we can assume there is a calendar at the location.
      lazy.log.debug(
        `${target.spec} responded to a dummy ETag request, we can` +
          " assume it is a valid calendar location"
      );
      return [this.handleCalendar(target)];
    }

    return null;
  }

  /**
   * Attempt to detect a calendar for a file URI (`file:///path/to/file.ics`).
   * If a directory in the path does not exist return null. Whether the file
   * exists or not, return a calendar for the location (the file will be
   * created if it does not exist).
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {calICalendar[] | null} An array containing a calendar or null.
   */
  async attemptLocalFile(location) {
    if (location.schemeIs("file")) {
      const fullPath = location.QueryInterface(Ci.nsIFileURL).file.path;
      const pathToDir = PathUtils.parent(fullPath);
      const dirExists = await IOUtils.exists(pathToDir);

      if (dirExists || pathToDir == "") {
        const calendar = this.handleCalendar(location);
        if (calendar) {
          // Check whether we have write permission on the calendar file.
          // Calling stat on a non-existent file is an error so we check for
          // it's existence first.
          const { permissions } = (await IOUtils.exists(fullPath))
            ? await IOUtils.stat(fullPath)
            : await IOUtils.stat(pathToDir);

          calendar.readOnly = (permissions ^ 0o200) == 0;
          return [calendar];
        }
      } else {
        lazy.log.debug(`${location.spec} includes a directory that does not exist`);
      }
    } else {
      lazy.log.debug(`${location.spec} is not a "file" URI`);
    }
    return null;
  }

  /**
   * Utility function to make a new attempt to detect calendars after the
   * previous PROPFIND results contained "D:resourcetype" with "D:collection".
   *
   * @param {nsIURI} location - The location to attempt.
   * @returns {Promise<calICalendar[] | null>} An array of calendars or null.
   */
  async handleDirectory(location) {
    const props = [
      "D:getcontenttype",
      "D:current-user-privilege-set",
      "D:displayname",
      "A:calendar-color",
    ];
    const request = new CalDavPropfindRequest(this.session, null, location, props, 1);

    // `request.commit()` can throw; errors should be caught by calling functions.
    const response = await request.commit();
    const target = response.uri;

    const calendars = [];
    for (const [href, resprops] of Object.entries(response.data)) {
      if (resprops["D:getcontenttype"] != "text/calendar") {
        continue;
      }

      const uri = Services.io.newURI(href, null, target);
      if (uri.scheme != target.scheme || uri.hostPort != target.hostPort) {
        lazy.log.debug(`Ignoring ${uri.spec}, not on the same server as ${target.spec}`);
        continue;
      }
      calendars.push(this.handleCalendar(uri, resprops));
    }

    lazy.log.debug(`${target.spec} is a directory, found ${calendars.length} calendars`);

    return calendars.length ? calendars : null;
  }

  /**
   * Set up and return a new ICS calendar object.
   *
   * @param {nsIURI} uri - The location of the calendar.
   * @param {Set} [props] - For CalDAV calendars, these are the props parsed
   *   from the response.
   * @returns {calICalendar} A new calendar.
   */
  handleCalendar(uri, props = new Set()) {
    let displayName = props["D:displayname"];
    const color = props["A:calendar-color"];
    if (!displayName) {
      const lastPath = decodeURI(uri.filePath).split("/").filter(Boolean).pop() || "";
      const fileName = lastPath.split(".").slice(0, -1).join(".");
      displayName = fileName || lastPath || uri.spec;
    }

    const calendar = cal.manager.createCalendar("ics", uri);
    calendar.setProperty("color", color || cal.view.hashColor(uri.spec));
    calendar.name = displayName;
    calendar.id = cal.getUUID();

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

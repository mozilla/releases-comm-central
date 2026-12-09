/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export const RemoteContentUtils = {
  /**
   * Magic URI base used so the permission manager can store remote content
   * permissions for a given email address or @domain.
   */
  MAIL_URI_BASE: "chrome://messenger/content/email=",

  /**
   * Returns the permission URI for a sender address or @domain entry.
   * Converts the domain to lowercase ASCII/ACE with `normalizeSenderAddress`.
   * Percent-encodes "#" and "?" so that the URL parser keeps the full address
   * in the URI path. Must match
   * `nsMsgContentPolicy::GetRemoteContentPermissionForSender`.
   *
   * @param {string} address - A sender address or @domain entry.
   * @returns {nsIURI} The URI for the sender permission principal.
   */
  senderPermissionURI(address) {
    const escaped = this.normalizeSenderAddress(address)
      .replaceAll("#", "%23")
      .replaceAll("?", "%3F");
    return Services.io.newURI(this.MAIL_URI_BASE + escaped);
  },

  /**
   * Returns the sender address or @domain entry for a sender permission
   * origin. Decodes "%23" and "%3F", which `senderPermissionURI` encodes.
   *
   * @param {string} origin - A permission origin that starts with
   *   `MAIL_URI_BASE`.
   * @returns {string} The sender address or @domain entry for display.
   */
  senderAddressFromOrigin(origin) {
    return origin
      .slice(this.MAIL_URI_BASE.length)
      .replaceAll("%23", "#")
      .replaceAll("%3F", "?");
  },

  /**
   * Normalizes a sender's domain to lowercase ASCII/ACE, preserving the local part.
   * Returns the original address if the domain cannot be converted.
   *
   * @param {string} address - A sender address or @domain entry.
   * @returns {string} The address with a normalized domain, when possible.
   */
  normalizeSenderAddress(address) {
    const atIndex = address.lastIndexOf("@");
    if (atIndex < 0) {
      return address;
    }
    try {
      const domain = Cc["@mozilla.org/network/idn-service;1"]
        .getService(Ci.nsIIDNService)
        .domainToASCII(address.slice(atIndex + 1))
        .toLowerCase();
      return address.slice(0, atIndex + 1) + domain;
    } catch {
      return address;
    }
  },

  /**
   * Returns a lowercase ASCII sender domain.
   *
   * @param {string} domain - A bare domain, without the leading @.
   * @returns {string} The domain with internationalized labels in ACE form.
   * @throws {Error} If the input is invalid or is a public suffix.
   */
  normalizeSenderDomain(domain) {
    const asciiDomain = Cc["@mozilla.org/network/idn-service;1"]
      .getService(Ci.nsIIDNService)
      .domainToASCII(domain)
      .toLowerCase();
    if (
      asciiDomain.length > 253 ||
      !asciiDomain
        .split(".")
        .every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ) {
      throw new Error("Invalid sender domain");
    }

    let publicSuffix;
    try {
      publicSuffix = Services.eTLD.getKnownPublicSuffixFromHost(asciiDomain);
    } catch (error) {
      if (error.result == Cr.NS_ERROR_HOST_IS_IP_ADDRESS) {
        return asciiDomain;
      }
      throw error;
    }
    if (publicSuffix == asciiDomain) {
      throw new Error("A sender domain cannot be a public suffix");
    }
    return asciiDomain;
  },
};

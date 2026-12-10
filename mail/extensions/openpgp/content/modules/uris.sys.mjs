/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

export var EnigmailURIs = {
  /**
   * Determine a string identifying the message a mailnews URL refers to,
   * ignoring parts of the URL that don't affect which message it is (such as
   * the MIME part or display options in the query).
   *
   * @param {?nsIURI} url - The URL of the message.
   * @returns {?string} The message identity, or null if the URL doesn't
   *   identify a message.
   */
  normalizedUrlSpec(url) {
    if (url?.schemeIs("file")) {
      // Standalone .eml files are loaded as mailbox URLs with number=0.
      const spec = url.mutate().setQuery("").setRef("").finalize().spec;
      url = Services.io.newURI(
        `mailbox:${spec.slice("file:".length)}?number=0`
      );
    }

    if (url?.schemeIs("news") || url?.schemeIs("snews")) {
      // News URLs don't implement nsIMsgMessageUrl. With a group,
      // NntpChannel fetches the article by group and key, so those identify
      // it. Without one, it fetches the article by the Message-ID in the path.
      const params = new URLSearchParams(url.query);
      const group = params.get("group");
      if (!group) {
        const path = url.pathQueryRef.replace(/[?#].*/, "");
        try {
          return decodeURIComponent(path).includes("@")
            ? `${url.prePath}${path}`
            : null;
        } catch {
          return null;
        }
      }
      const key = params.get("key");
      if (!/^[0-9]+$/.test(key)) {
        return null;
      }
      return `${url.prePath}/?group=${encodeURIComponent(group)}&key=${key}`;
    }

    return url instanceof Ci.nsIMsgMessageUrl ? url.normalizedSpec : null;
  },
};

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

var { addManifestScripts, createScriptRegistry } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/extensions/ExtensionScripts.sys.mjs"
);

this.messageDisplayScripts = class extends ExtensionAPI {
  onManifestEntry(entryName) {
    addManifestScripts(
      this.extension,
      "messageDisplay",
      this.extension.manifest[entryName]
    );
  }

  getAPI(context) {
    // The public functions are implemented in the child process, which is
    // calling these functions to register and unregister scripts.
    return {
      messageDisplayScripts: createScriptRegistry(context, "messageDisplay"),
    };
  }
};

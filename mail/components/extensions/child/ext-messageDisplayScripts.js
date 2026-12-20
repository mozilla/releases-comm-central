/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

var { createChildScriptsAPI } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/extensions/ExtensionScriptsChild.sys.mjs"
);

this.messageDisplayScripts = class extends ExtensionAPI {
  getAPI(context) {
    return {
      messageDisplayScripts: createChildScriptsAPI(
        context,
        "messageDisplayScripts"
      ),
    };
  }
};

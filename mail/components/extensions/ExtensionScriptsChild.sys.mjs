/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Shared implementation of the composeScripts and messageDisplayScripts APIs
 * in the extension (child) process.
 */

import { ExtensionUtils } from "resource://gre/modules/ExtensionUtils.sys.mjs";

var { ExtensionError } = ExtensionUtils;

/**
 * Represents (in the child extension process) a script registered
 * programmatically (instead of being included in the addon manifest).
 *
 * @param {string} namespace - The name of the API namespace, which registered
 *   the script and implements the parent side.
 * @param {ExtensionPageContextChild} context
 *        The extension context which has registered the script.
 * @param {string} scriptId
 *        An unique id that represents the registered script
 *        (generated and used internally to identify it across the different processes).
 */
class ExtensionScriptChild {
  constructor(namespace, context, scriptId) {
    this.namespace = namespace;
    this.context = context;
    this.scriptId = scriptId;
    this.unregistered = false;
  }

  async unregister() {
    if (this.unregistered) {
      throw new ExtensionError("script already unregistered");
    }

    this.unregistered = true;

    await this.context.childManager.callParentAsyncFunction(
      `${this.namespace}.unregister`,
      [this.scriptId]
    );

    this.context = null;
  }

  api() {
    const { context } = this;

    return {
      unregister: () => {
        return context.wrapPromise(this.unregister());
      },
    };
  }
}

/**
 * Creates the API object of the given namespace for an extension context.
 *
 * @param {ExtensionPageContextChild} context
 * @param {string} namespace - The name of the API namespace, which implements
 *   the internal `register()` and `unregister()` functions in the parent.
 * @returns {{register: Function}}
 */
export function createChildScriptsAPI(context, namespace) {
  return {
    register(options) {
      return context.cloneScope.Promise.resolve().then(async () => {
        const scriptId = await context.childManager.callParentAsyncFunction(
          `${namespace}.register`,
          [options]
        );

        const registeredScript = new ExtensionScriptChild(
          namespace,
          context,
          scriptId
        );

        return Cu.cloneInto(registeredScript.api(), context.cloneScope, {
          cloneFunctions: true,
        });
      });
    },
  };
}

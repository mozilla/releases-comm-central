/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

const { AddonTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/AddonTestUtils.sys.mjs"
);
const { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs"
);

AddonTestUtils.init(this);
AddonTestUtils.overrideCertDB();
AddonTestUtils.appInfo = getAppInfo();

const SYSTEM_ID = "system@mozilla.org";
const PRIVILEGED_ID = "privileged@mozilla.org";
AddonTestUtils.usePrivilegedSignatures = id =>
  id === SYSTEM_ID ? "system" : id === PRIVILEGED_ID;

function createXPI(id) {
  return AddonTestUtils.createTempWebExtensionFile({
    manifest: { browser_specific_settings: { gecko: { id } } },
  });
}

add_setup(async function () {
  await AddonTestUtils.promiseStartupManager();
});

add_task(async function test_system_signed_addon_survives_blocked_wildcard() {
  await AddonTestUtils.promiseInstallFile(createXPI(SYSTEM_ID));
  await AddonTestUtils.promiseInstallFile(createXPI(PRIVILEGED_ID));

  const uninstalled = AddonTestUtils.promiseAddonEvent(
    "onUninstalled",
    addon => addon.id === PRIVILEGED_ID
  );
  await setupPolicyEngineWithJson({
    policies: {
      ExtensionSettings: { "*": { installation_mode: "blocked" } },
    },
  });
  await uninstalled;

  const addon = await AddonManager.getAddonByID(SYSTEM_ID);
  ok(addon?.isActive, "The system-signed add-on is still installed and active");
});

add_task(async function test_system_signed_addon_blocked_by_id() {
  const uninstalled = AddonTestUtils.promiseAddonEvent(
    "onUninstalled",
    addon => addon.id === SYSTEM_ID
  );
  await setupPolicyEngineWithJson({
    policies: {
      ExtensionSettings: {
        "*": { installation_mode: "blocked" },
        [SYSTEM_ID]: { installation_mode: "blocked" },
      },
    },
  });
  await uninstalled;

  await AddonTestUtils.promiseInstallFile(createXPI(SYSTEM_ID));
  const addon = await AddonManager.getAddonByID(SYSTEM_ID);
  ok(
    !addon?.isActive,
    "A per-id block still applies to a system-signed add-on"
  );
});

add_task(async function cleanup() {
  await (await AddonManager.getAddonByID(SYSTEM_ID))?.uninstall();
  await setupPolicyEngineWithJson({});
  await AddonTestUtils.promiseShutdownManager();
});

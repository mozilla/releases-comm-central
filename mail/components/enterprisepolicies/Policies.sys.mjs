/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

const lazy = {};

XPCOMUtils.defineLazyServiceGetters(lazy, {
  gCertDB: ["@mozilla.org/security/x509certdb;1", Ci.nsIX509CertDB],
  gExternalProtocolService: [
    "@mozilla.org/uriloader/external-protocol-service;1",
    Ci.nsIExternalProtocolService,
  ],
  gMIMEService: ["@mozilla.org/mime;1", Ci.nsIMIMEService],
});

ChromeUtils.defineESModuleGetters(lazy, {
  describePreferenceFailure: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  reportFailure: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
  AddonManagerPrivate: "resource://gre/modules/AddonManager.sys.mjs",
  ExtensionPermissions: "resource://gre/modules/ExtensionPermissions.sys.mjs",
  FileUtils: "resource://gre/modules/FileUtils.sys.mjs",
  ProxyPolicies: "resource:///modules/policies/ProxyPolicies.sys.mjs",
  SearchService: "moz-src:///toolkit/components/search/SearchService.sys.mjs",

  PoliciesUtils: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  addAllowDenyPermissions: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  addPolicyPermission: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  applyExtensionGuards: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  blockAboutPage: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  clearBlockedAboutPages: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  clearRunOnceModification: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  discardAMOUpdateURLs: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  installAddonFromURL: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  installAddonFromRepository: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  installAddonFromUpdateURL: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  pemToBase64: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  processMIMEInfo: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  removePolicyPermission: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  replacePathVariables: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  runOncePerModification: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  unblockAboutPage: "resource://gre/modules/PoliciesHelpers.sys.mjs",
  uninstallListedAddons: "resource://gre/modules/PoliciesHelpers.sys.mjs",
});

const PREF_LOGLEVEL = "browser.policies.loglevel";

const isXpcshell = Services.env.exists("XPCSHELL_TEST_PROFILE_DIR");

ChromeUtils.defineLazyGetter(lazy, "log", () => {
  return console.createInstance({
    logModule: "Policies",
    // tip: set maxLogLevel to "debug" and use log.debug() to create detailed
    // messages during development. See LOG_LEVELS in Console.sys.mjs for details.
    maxLogLevel: "Error",
    maxLogLevelPref: PREF_LOGLEVEL,
  });
});

/*
 * ============================
 * = POLICIES IMPLEMENTATIONS =
 * ============================
 *
 * The Policies object below is where the implementation for each policy
 * happens. An object for each policy should be defined, containing
 * callback functions that will be called by the engine.
 *
 * See the _callbacks object in EnterprisePolicies.js for the list of
 * possible callbacks and an explanation of each.
 *
 * Each callback will be called with two parameters:
 * - manager
 *   This is the EnterprisePoliciesManager singleton object from
 *   EnterprisePolicies.js
 *
 * - param
 *   The parameter defined for this policy in policies-schema.json.
 *   It will be different for each policy. It could be a boolean,
 *   a string, an array or a complex object. All parameters have
 *   been validated according to the schema, and no unknown
 *   properties will be present on them.
 *
 * The callbacks will be bound to their parent policy object.
 */

export var Policies = {
  // Used for cleaning up policies.
  // Use the same timing that you used for setting up the policy.
  _cleanup: {
    onBeforeAddons() {
      if (Cu.isInAutomation || isXpcshell) {
        lazy.log.debug("_cleanup from onBeforeAddons");
        lazy.clearBlockedAboutPages();
      }
      Services.obs.notifyObservers(
        null,
        "EnterprisePolicies:Cleanup",
        "onBeforeAddons"
      );
    },
    onProfileAfterChange() {
      if (Cu.isInAutomation || isXpcshell) {
        lazy.log.debug("_cleanup from onProfileAfterChange");
      }
      Services.obs.notifyObservers(
        null,
        "EnterprisePolicies:Cleanup",
        "onProfileAfterChange"
      );
    },
    onBeforeUIStartup() {
      if (Cu.isInAutomation || isXpcshell) {
        lazy.log.debug("_cleanup from onBeforeUIStartup");
      }
      Services.obs.notifyObservers(
        null,
        "EnterprisePolicies:Cleanup",
        "onBeforeUIStartup"
      );
    },
    onAllWindowsRestored() {
      if (Cu.isInAutomation || isXpcshell) {
        lazy.log.debug("_cleanup from onAllWindowsRestored");
      }
      Services.obs.notifyObservers(
        null,
        "EnterprisePolicies:Cleanup",
        "onAllWindowsRestored"
      );
    },
  },

  "3rdparty": {
    onBeforeAddons(manager, param) {
      manager.setExtensionPolicies(param.Extensions);
    },
  },

  AppAutoUpdate: {
    onBeforeUIStartup(manager, param) {
      // Logic feels a bit reversed here, but it's correct. If AppAutoUpdate is
      // true, we disallow turning off auto updating, and visa versa.
      if (param) {
        manager.disallowFeature("app-auto-updates-off");
      } else {
        manager.disallowFeature("app-auto-updates-on");
      }
    },
  },

  AppUpdatePin: {
    validate(param) {
      // This is the version when pinning was introduced. Attempting to set a
      // pin before this will not work, because Balrog's pinning table will
      // never have the necessary entry.
      const earliestPinMajorVersion = 102;
      const earliestPinMinorVersion = 0;

      const pinParts = param.split(".");

      if (pinParts.length < 2) {
        lazy.log.error("AppUpdatePin has too few dots.");
        return false;
      }
      if (pinParts.length > 3) {
        lazy.log.error("AppUpdatePin has too many dots.");
        return false;
      }

      const trailingPinPart = pinParts.pop();
      if (trailingPinPart != "") {
        lazy.log.error("AppUpdatePin does not end with a trailing dot.");
        return false;
      }

      const pinMajorVersionStr = pinParts.shift();
      if (!pinMajorVersionStr.length) {
        lazy.log.error("AppUpdatePin's major version is empty.");
        return false;
      }
      if (!/^\d+$/.test(pinMajorVersionStr)) {
        lazy.log.error(
          "AppUpdatePin's major version contains a non-numeric character."
        );
        return false;
      }
      if (/^0/.test(pinMajorVersionStr)) {
        lazy.log.error("AppUpdatePin's major version contains a leading 0.");
        return false;
      }
      const pinMajorVersionInt = parseInt(pinMajorVersionStr, 10);
      if (isNaN(pinMajorVersionInt)) {
        lazy.log.error(
          "AppUpdatePin's major version could not be parsed to an integer."
        );
        return false;
      }
      if (pinMajorVersionInt < earliestPinMajorVersion) {
        lazy.log.error(
          `AppUpdatePin must not be earlier than '${earliestPinMajorVersion}.${earliestPinMinorVersion}.'.`
        );
        return false;
      }

      if (pinParts.length) {
        const pinMinorVersionStr = pinParts.shift();
        if (!pinMinorVersionStr.length) {
          lazy.log.error("AppUpdatePin's minor version is empty.");
          return false;
        }
        if (!/^\d+$/.test(pinMinorVersionStr)) {
          lazy.log.error(
            "AppUpdatePin's minor version contains a non-numeric character."
          );
          return false;
        }
        if (/^0\d/.test(pinMinorVersionStr)) {
          lazy.log.error("AppUpdatePin's minor version contains a leading 0.");
          return false;
        }
        const pinMinorVersionInt = parseInt(pinMinorVersionStr, 10);
        if (isNaN(pinMinorVersionInt)) {
          lazy.log.error(
            "AppUpdatePin's minor version could not be parsed to an integer."
          );
          return false;
        }
        if (
          pinMajorVersionInt == earliestPinMajorVersion &&
          pinMinorVersionInt < earliestPinMinorVersion
        ) {
          lazy.log.error(
            `AppUpdatePin must not be earlier than '${earliestPinMajorVersion}.${earliestPinMinorVersion}.'.`
          );
          return false;
        }
      }

      return true;
    },
    // No additional implementation needed here. UpdateService.sys.mjs will
    // check for this policy directly when determining the update URL.
  },

  AppUpdateURL: {
    // No implementation needed here. UpdateService.sys.mjs will check for this
    // policy directly when determining the update URL.
  },

  Authentication: {
    onBeforeAddons(manager, param) {
      // When Authentication was originally implemented, it was always
      // locked, so it defaults to locked.
      let locked = true;
      if ("Locked" in param) {
        locked = param.Locked;
      }
      if ("SPNEGO" in param) {
        lazy.PoliciesUtils.setDefaultPref(
          "network.negotiate-auth.trusted-uris",
          param.SPNEGO.join(", "),
          locked
        );
      }
      if ("Delegated" in param) {
        lazy.PoliciesUtils.setDefaultPref(
          "network.negotiate-auth.delegation-uris",
          param.Delegated.join(", "),
          locked
        );
      }
      if ("NTLM" in param) {
        lazy.PoliciesUtils.setDefaultPref(
          "network.automatic-ntlm-auth.trusted-uris",
          param.NTLM.join(", "),
          locked
        );
      }
      if ("AllowNonFQDN" in param) {
        if ("NTLM" in param.AllowNonFQDN) {
          lazy.PoliciesUtils.setDefaultPref(
            "network.automatic-ntlm-auth.allow-non-fqdn",
            param.AllowNonFQDN.NTLM,
            locked
          );
        }
        if ("SPNEGO" in param.AllowNonFQDN) {
          lazy.PoliciesUtils.setDefaultPref(
            "network.negotiate-auth.allow-non-fqdn",
            param.AllowNonFQDN.SPNEGO,
            locked
          );
        }
      }
      if ("AllowProxies" in param) {
        if ("NTLM" in param.AllowProxies) {
          lazy.PoliciesUtils.setDefaultPref(
            "network.automatic-ntlm-auth.allow-proxies",
            param.AllowProxies.NTLM,
            locked
          );
        }
        if ("SPNEGO" in param.AllowProxies) {
          lazy.PoliciesUtils.setDefaultPref(
            "network.negotiate-auth.allow-proxies",
            param.AllowProxies.SPNEGO,
            locked
          );
        }
      }
      if ("PrivateBrowsing" in param) {
        lazy.PoliciesUtils.setDefaultPref(
          "network.auth.private-browsing-sso",
          param.PrivateBrowsing,
          locked
        );
      }
      if ("DisabledSchemes" in param) {
        lazy.PoliciesUtils.setDefaultPref(
          "network.http.auth.disabled-schemes",
          param.DisabledSchemes.join(","),
          locked
        );
      }
    },
  },

  BackgroundAppUpdate: {
    onBeforeAddons(manager, param) {
      if (param) {
        manager.disallowFeature("app-background-update-off");
      } else {
        manager.disallowFeature("app-background-update-on");
      }
    },
  },

  BlockAboutAddons: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.blockAboutPage(manager, "about:addons", true);
      }
    },
  },

  BlockAboutConfig: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.blockAboutPage(manager, "about:config");
        lazy.PoliciesUtils.setAndLockPref("devtools.chrome.enabled", false);
      }
    },
  },

  BlockAboutProfiles: {
    onBeforeAddons(manager, param) {
      if (param) {
        manager.disallowFeature("profileManagement");
      }
    },
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.blockAboutPage(manager, "about:profiles");
      }
    },
  },

  BlockAboutSupport: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.blockAboutPage(manager, "about:support");
        manager.disallowFeature("aboutSupport");
      }
    },
  },

  CaptivePortal: {
    onBeforeAddons(manager, param) {
      lazy.PoliciesUtils.setAndLockPref(
        "network.captive-portal-service.enabled",
        param
      );
    },
  },

  Certificates: {
    onBeforeAddons(manager, param) {
      if ("ImportEnterpriseRoots" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "security.enterprise_roots.enabled",
          param.ImportEnterpriseRoots
        );
      }
      if ("Install" in param) {
        (async () => {
          let dirs = [];
          const platform = AppConstants.platform;
          if (platform == "win") {
            dirs = [
              // Ugly, but there is no official way to get %USERNAME\AppData\Roaming\Mozilla.
              Services.dirsvc.get("XREUSysExt", Ci.nsIFile).parent,
              // Even more ugly, but there is no official way to get %USERNAME\AppData\Local\Mozilla.
              Services.dirsvc.get("DefProfLRt", Ci.nsIFile).parent.parent,
            ];
          } else if (platform == "macosx" || platform == "linux") {
            dirs = [
              // These two keys are named wrong. They return the Mozilla directory.
              Services.dirsvc.get("XREUserNativeManifests", Ci.nsIFile),
              Services.dirsvc.get("XRESysNativeManifests", Ci.nsIFile),
            ];
          }
          dirs.unshift(Services.dirsvc.get("XREAppDist", Ci.nsIFile));
          for (const certfilename of param.Install) {
            let certfile;
            try {
              certfile = Cc["@mozilla.org/file/local;1"].createInstance(
                Ci.nsIFile
              );
              certfile.initWithPath(certfilename);
            } catch (e) {
              for (const dir of dirs) {
                certfile = dir.clone();
                certfile.append(
                  platform == "linux" ? "certificates" : "Certificates"
                );
                certfile.append(certfilename);
                if (certfile.exists()) {
                  break;
                }
              }
            }
            let file;
            try {
              file = await File.createFromNsIFile(certfile);
            } catch (e) {
              lazy.reportFailure(
                "Certificates",
                `Unable to find certificate - ${certfilename}`
              );
              continue;
            }
            const reader = new FileReader();
            reader.onloadend = function () {
              if (reader.readyState != reader.DONE) {
                lazy.reportFailure(
                  "Certificates",
                  `Unable to read certificate - ${certfile.path}`
                );
                return;
              }
              const certFile = reader.result;
              const certFileArray = [];
              for (let i = 0; i < certFile.length; i++) {
                certFileArray.push(certFile.charCodeAt(i));
              }
              let cert;
              try {
                cert = lazy.gCertDB.constructX509(certFileArray);
              } catch (e) {
                lazy.log.debug(
                  `constructX509 failed with error '${e}' - trying constructX509FromBase64.`
                );
                try {
                  // It might be PEM instead of DER.
                  cert = lazy.gCertDB.constructX509FromBase64(
                    lazy.pemToBase64(certFile)
                  );
                } catch (ex) {
                  lazy.reportFailure(
                    "Certificates",
                    `Unable to add certificate - ${certfile.path} - ${ex}`
                  );
                }
              }
              if (cert) {
                if (
                  lazy.gCertDB.isCertTrusted(
                    cert,
                    Ci.nsIX509Cert.CA_CERT,
                    Ci.nsIX509CertDB.TRUSTED_SSL
                  )
                ) {
                  // Certificate is already installed.
                  return;
                }
                try {
                  lazy.gCertDB.addCert(certFile, "CT,CT,");
                } catch (e) {
                  try {
                    // It might be PEM instead of DER.
                    lazy.gCertDB.addCertFromBase64(
                      lazy.pemToBase64(certFile),
                      "CT,CT,"
                    );
                  } catch (ex) {
                    lazy.reportFailure(
                      "Certificates",
                      `Unable to add certificate - ${certfile.path} - ${ex}`
                    );
                  }
                }
              }
            };
            reader.readAsBinaryString(file);
          }
        })().catch(e =>
          lazy.reportFailure(
            "Certificates",
            `Unable to import certificates - ${e}`
          )
        );
      }
    },
  },

  CompressionDictionaryTransportEnabled: {
    onBeforeAddons(manager, param) {
      lazy.PoliciesUtils.setAndLockPref(
        "network.http.dictionaries.enable",
        param
      );
      if (param) {
        lazy.PoliciesUtils.setAndLockPref(
          "network.http.dictionaries.require_built_in_root",
          false
        );
      }
    },
  },

  Cookies: {
    onBeforeUIStartup(manager, param) {
      lazy.addAllowDenyPermissions("cookie", param.Allow, param.Block);

      // Backwards-compat shim (Bug 2051574): before Bug 1767271, Cookies.Allow
      // doubled as the clear-on-shutdown exception list. Sites are now exempted
      // via the dedicated SanitizeOnShutdown.Exceptions key. If an admin hasn't
      // adopted that key yet, treat Cookies.Allow entries as shutdown exceptions
      // too. Remove this shim once admins have had a couple of releases to
      // migrate.
      if (
        param.Allow?.length &&
        !manager.getActivePolicies()?.SanitizeOnShutdown?.Exceptions?.length
      ) {
        lazy.log.warn(
          "Using Cookies.Allow to exempt sites from clear-on-shutdown is " +
            "deprecated and will stop working in a future release. Use the " +
            "SanitizeOnShutdown.Exceptions policy instead."
        );
        lazy.addAllowDenyPermissions("persist-data-on-shutdown", param.Allow);
      }

      if (param.AllowSession) {
        for (const origin of param.AllowSession) {
          try {
            lazy.addPolicyPermission(
              origin,
              "cookie",
              Ci.nsICookiePermission.ACCESS_SESSION
            );
          } catch (ex) {
            lazy.reportFailure(
              "Cookies",
              `Unable to add cookie session permission - ${origin.href}`
            );
          }
        }
      }

      lazy.clearRunOnceModification("clearCookiesForBlockedHosts");
      for (const { hostname } of param.Block ?? []) {
        try {
          for (const cookie of Services.cookies.getCookiesWithOriginAttributes(
            "{}",
            hostname
          )) {
            if (
              cookie.rawHost == hostname ||
              cookie.rawHost.endsWith(`.${hostname}`)
            ) {
              Services.cookies.remove(
                cookie.host,
                cookie.name,
                cookie.path,
                cookie.originAttributes
              );
            }
          }
        } catch (ex) {
          lazy.reportFailure(
            "Cookies",
            `Unable to clear cookies for blocked host - ${hostname}`
          );
        }
      }

      if (param.ExpireAtSessionEnd != undefined) {
        lazy.log.error(
          "'ExpireAtSessionEnd' has been deprecated and it has no effect anymore."
        );
      }

      // New Cookie Behavior option takes precendence
      const defaultPref = Services.prefs.getDefaultBranch("");
      let newCookieBehavior = defaultPref.getIntPref(
        "network.cookie.cookieBehavior"
      );
      let newCookieBehaviorPB = defaultPref.getIntPref(
        "network.cookie.cookieBehavior.pbmode"
      );
      if ("Behavior" in param || "BehaviorPrivateBrowsing" in param) {
        const behaviors = {
          accept: Ci.nsICookieService.BEHAVIOR_ACCEPT,
          "reject-foreign": Ci.nsICookieService.BEHAVIOR_REJECT_FOREIGN,
          reject: Ci.nsICookieService.BEHAVIOR_REJECT,
          "limit-foreign": Ci.nsICookieService.BEHAVIOR_LIMIT_FOREIGN,
          "reject-tracker": Ci.nsICookieService.BEHAVIOR_REJECT_TRACKER,
          "reject-tracker-and-partition-foreign":
            Ci.nsICookieService.BEHAVIOR_PARTITION_FOREIGN,
          "partition-foreign": Ci.nsICookieService.BEHAVIOR_PARTITION_FOREIGN,
        };
        if ("Behavior" in param) {
          newCookieBehavior = behaviors[param.Behavior];
        }
        if ("BehaviorPrivateBrowsing" in param) {
          newCookieBehaviorPB = behaviors[param.BehaviorPrivateBrowsing];
        }
      } else {
        // Default, AcceptThirdParty, and RejectTracker are being
        // deprecated in favor of Behavior. They will continue
        // to be supported, though.
        if (
          param.Default !== undefined ||
          param.AcceptThirdParty !== undefined ||
          param.RejectTracker !== undefined ||
          param.Locked
        ) {
          newCookieBehavior = Ci.nsICookieService.BEHAVIOR_ACCEPT;
          if (param.Default !== undefined && !param.Default) {
            newCookieBehavior = Ci.nsICookieService.BEHAVIOR_REJECT;
          } else if (param.AcceptThirdParty) {
            if (param.AcceptThirdParty == "never") {
              newCookieBehavior = Ci.nsICookieService.BEHAVIOR_REJECT_FOREIGN;
            } else if (param.AcceptThirdParty == "from-visited") {
              newCookieBehavior = Ci.nsICookieService.BEHAVIOR_LIMIT_FOREIGN;
            }
          } else if (param.RejectTracker) {
            newCookieBehavior = Ci.nsICookieService.BEHAVIOR_REJECT_TRACKER;
          }
        }
        // With the old cookie policy, we made private browsing the same.
        newCookieBehaviorPB = newCookieBehavior;
      }
      // We set the values no matter what just in case the policy was only used to lock.
      lazy.PoliciesUtils.setDefaultPref(
        "network.cookie.cookieBehavior",
        newCookieBehavior,
        param.Locked
      );
      lazy.PoliciesUtils.setDefaultPref(
        "network.cookie.cookieBehavior.pbmode",
        newCookieBehaviorPB,
        param.Locked
      );
    },
  },

  DefaultDownloadDirectory: {
    onBeforeAddons(manager, param) {
      lazy.PoliciesUtils.setDefaultPref(
        "browser.download.dir",
        lazy.replacePathVariables(param)
      );
      // Don't lock folderList; that disables the download folder UI.
      lazy.PoliciesUtils.setDefaultPref("browser.download.folderList", 2);
    },
  },

  DisableAppUpdate: {
    onBeforeAddons(manager, param) {
      if (param) {
        manager.disallowFeature("appUpdate");
      }
    },
  },

  DisableBuiltinPDFViewer: {
    onBeforeAddons(manager, param) {
      const policies = Services.policies.getActivePolicies();
      if (
        policies.Handlers?.mimeTypes?.["application/pdf"] ||
        policies.Handlers?.extensions?.pdf
      ) {
        // If there is an existing Handlers policy modifying PDF behavior,
        // don't do anything.
        return;
      }
      if (!param) {
        // Ensure PDF.js is not blocked by the pref (no UI exists for this pref).
        Services.prefs.clearUserPref("pdfjs.disabled");
        // Only set handleInternally once per policy value; don't override the
        // user's handler choice on every subsequent startup.
        lazy.runOncePerModification("disableBuiltinPDFViewer", "false", () => {
          const pdfMIMEInfo = lazy.gMIMEService.getFromTypeAndExtension(
            "application/pdf",
            "pdf"
          );
          lazy.processMIMEInfo(
            { action: "handleInternally" },
            pdfMIMEInfo,
            "DisableBuiltinPDFViewer"
          );
        });
        return;
      }
      const pdfMIMEInfo = lazy.gMIMEService.getFromTypeAndExtension(
        "application/pdf",
        "pdf"
      );
      lazy.processMIMEInfo(
        { action: "useSystemDefault" },
        pdfMIMEInfo,
        "DisableBuiltinPDFViewer"
      );
    },
  },

  DisableChat: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref("mail.chat.enabled", false);
      }
    },
  },

  DisableCommunity: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.community_features.enabled",
          false
        );
        lazy.PoliciesUtils.setAndLockPref("mailnews.start_page.enabled", false);
        lazy.PoliciesUtils.setAndLockPref(
          "mail.accounthub.thundermail.enabled",
          false
        );
      }
    },
  },

  DisableDataCollectionSettings: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.data_collection_settings.enabled",
          false
        );
      }
    },
  },

  DisabledCiphers: {
    onBeforeAddons(manager, param) {
      const cipherPrefs = {
        TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256:
          "security.ssl3.ecdhe_rsa_aes_128_gcm_sha256",
        TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256:
          "security.ssl3.ecdhe_ecdsa_aes_128_gcm_sha256",
        TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256:
          "security.ssl3.ecdhe_ecdsa_chacha20_poly1305_sha256",
        TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256:
          "security.ssl3.ecdhe_rsa_chacha20_poly1305_sha256",
        TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384:
          "security.ssl3.ecdhe_ecdsa_aes_256_gcm_sha384",
        TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384:
          "security.ssl3.ecdhe_rsa_aes_256_gcm_sha384",
        TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA:
          "security.ssl3.ecdhe_rsa_aes_128_sha",
        TLS_ECDHE_ECDSA_WITH_AES_128_CBC_SHA:
          "security.ssl3.ecdhe_ecdsa_aes_128_sha",
        TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA:
          "security.ssl3.ecdhe_rsa_aes_256_sha",
        TLS_ECDHE_ECDSA_WITH_AES_256_CBC_SHA:
          "security.ssl3.ecdhe_ecdsa_aes_256_sha",
        TLS_DHE_RSA_WITH_AES_128_CBC_SHA: "security.ssl3.dhe_rsa_aes_128_sha",
        TLS_DHE_RSA_WITH_AES_256_CBC_SHA: "security.ssl3.dhe_rsa_aes_256_sha",
        TLS_RSA_WITH_AES_128_GCM_SHA256: "security.ssl3.rsa_aes_128_gcm_sha256",
        TLS_RSA_WITH_AES_256_GCM_SHA384: "security.ssl3.rsa_aes_256_gcm_sha384",
        TLS_RSA_WITH_AES_128_CBC_SHA: "security.ssl3.rsa_aes_128_sha",
        TLS_RSA_WITH_AES_256_CBC_SHA: "security.ssl3.rsa_aes_256_sha",
        TLS_RSA_WITH_3DES_EDE_CBC_SHA:
          "security.ssl3.deprecated.rsa_des_ede3_sha",
        TLS_CHACHA20_POLY1305_SHA256: "security.tls13.chacha20_poly1305_sha256",
        TLS_AES_128_GCM_SHA256: "security.tls13.aes_128_gcm_sha256",
        TLS_AES_256_GCM_SHA384: "security.tls13.aes_256_gcm_sha384",
      };

      for (const cipher in param) {
        lazy.PoliciesUtils.setAndLockPref(cipherPrefs[cipher], !param[cipher]);
      }
    },
  },

  DisableDeveloperTools: {
    onBeforeAddons(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref("devtools.policy.disabled", true);
        lazy.PoliciesUtils.setAndLockPref("devtools.chrome.enabled", false);
        // Covers Marionette and the Remote Agent.
        lazy.PoliciesUtils.setAndLockPref("remote.policy.disabled", true);

        manager.disallowFeature("devtools");
        lazy.blockAboutPage(manager, "about:debugging");
        lazy.blockAboutPage(manager, "about:devtools-toolbox");
      }
    },
  },

  DisableExperimentalFeatures: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.experimental_features_settings.enabled",
          false
        );
      }
    },
  },

  DisableFileLink: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref("mail.cloud_files.enabled", false);
      }
    },
  },

  DisableMacOSUserPolicies: {},

  DisableMasterPasswordCreation: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        manager.disallowFeature("createMasterPassword");
      }
    },
  },

  DisableMessageForwardingFilters: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.filters.forward.enabled",
          false
        );
      }
    },
  },

  DisablePasswordReveal: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        manager.disallowFeature("passwordReveal");
        lazy.PoliciesUtils.setAndLockPref(
          "layout.forms.reveal-password-button.enabled",
          false
        );
      }
    },
  },

  DisableQRExport: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref("mail.qrexport.enabled", false);
      }
    },
  },

  DisableSafeMode: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        manager.disallowFeature("safeMode");
      }
    },
  },

  DisableSecurityBypass: {
    onBeforeUIStartup(manager, param) {
      if ("InvalidCertificate" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "security.certerror.hideAddException",
          param.InvalidCertificate
        );
      }

      if ("SafeBrowsing" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "browser.safebrowsing.allowOverride",
          !param.SafeBrowsing
        );
      }
    },
  },

  DisableSystemAddonUpdate: {
    onBeforeAddons(manager, param) {
      if (param) {
        manager.disallowFeature("SysAddonUpdate");
      }
    },
  },

  DisableTelemetry: {
    onBeforeAddons(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref(
          "datareporting.healthreport.uploadEnabled",
          false
        );
        lazy.PoliciesUtils.setAndLockPref(
          "datareporting.policy.dataSubmissionEnabled",
          false
        );
        lazy.PoliciesUtils.setAndLockPref(
          "toolkit.telemetry.archive.enabled",
          false
        );
        lazy.PoliciesUtils.setAndLockPref(
          "datareporting.usage.uploadEnabled",
          false
        );
        lazy.blockAboutPage(manager, "about:telemetry");
      }
    },
  },

  DisableUpdateSettings: {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.update_settings.enabled",
          false
        );
      }
    },
  },

  DNSOverHTTPS: {
    onBeforeAddons(manager, param) {
      const locked = "Locked" in param ? param.Locked : false;
      if ("Enabled" in param) {
        let mode = param.Enabled ? 2 : 5;
        // Fallback only matters if DOH is enabled.
        if (param.Fallback === false) {
          mode = 3;
        }
        lazy.PoliciesUtils.setDefaultPref("network.trr.mode", mode, locked);
      }
      if ("ProviderURL" in param) {
        lazy.PoliciesUtils.setDefaultPref(
          "network.trr.uri",
          param.ProviderURL.href,
          locked
        );
      }
      if ("ExcludedDomains" in param) {
        lazy.PoliciesUtils.setDefaultPref(
          "network.trr.excluded-domains",
          param.ExcludedDomains.join(","),
          locked
        );
      }
    },
  },

  DownloadDirectory: {
    onBeforeAddons(manager, param) {
      lazy.PoliciesUtils.setAndLockPref(
        "browser.download.dir",
        lazy.replacePathVariables(param)
      );
      // If a custom download directory is being used, just lock folder list to 2.
      lazy.PoliciesUtils.setAndLockPref("browser.download.folderList", 2);
      // Per Chrome spec, user can't choose to download every time
      // if this is set.
      lazy.PoliciesUtils.setAndLockPref(
        "browser.download.useDownloadDir",
        true
      );
    },
  },

  // ExtensionInstallAllowlist, ExtensionInstallBlocklist and
  // ExtensionInstallForcelist are merged into ExtensionSettings by
  // EnterprisePoliciesParent.sys.mjs, so they have no implementation of their
  // own. They're listed here so they aren't reported as deprecated.
  ExtensionInstallAllowlist: {},

  ExtensionInstallBlocklist: {},

  ExtensionInstallForcelist: {},

  Extensions: {
    onBeforeUIStartup(manager, param) {
      let uninstallingPromise = Promise.resolve(false);
      let installingPromise = Promise.resolve();
      if ("Uninstall" in param) {
        uninstallingPromise = lazy.uninstallListedAddons(
          param.Uninstall,
          param.Install
        );
      }
      if ("Install" in param) {
        installingPromise = uninstallingPromise.then(uninstallListChanged => {
          if (uninstallListChanged) {
            // Re-run the install even if its list hasn't changed, which is how
            // an add-on listed in both Uninstall and Install gets updated.
            lazy.clearRunOnceModification("extensionsInstall");
          }
          return lazy.runOncePerModification(
            "extensionsInstall",
            JSON.stringify(param.Install),
            () => {
              for (const location of param.Install) {
                let uri;
                try {
                  // We need to try as a file first because
                  // Windows paths are valid URIs.
                  // This is done for legacy support (old API)
                  const xpiFile = new lazy.FileUtils.File(location);
                  uri = Services.io.newFileURI(xpiFile);
                } catch (e) {
                  try {
                    uri = Services.io.newURI(location);
                  } catch (ex) {
                    // Keep going so that one bad location doesn't discard the
                    // add-ons that come after it.
                    lazy.reportFailure(
                      "Extensions",
                      `Invalid add-on location (${location})`
                    );
                    continue;
                  }
                }
                lazy.installAddonFromURL(uri.spec, {}, "Extensions");
              }
            }
          );
        });
      }
      if ("Locked" in param) {
        for (const ID of param.Locked) {
          manager.disallowFeature(`uninstall-extension:${ID}`);
          manager.disallowFeature(`disable-extension:${ID}`);
        }
      }
      // Returned so that the engine can report a failure of the
      // uninstall/install steps against this policy.
      return Promise.all([uninstallingPromise, installingPromise]);
    },
  },

  ExtensionSettings: {
    onBeforeAddons(manager, param) {
      lazy.discardAMOUpdateURLs(param, "ExtensionSettings");
      try {
        manager.setExtensionSettings(param);
      } catch (e) {
        lazy.reportFailure(
          "ExtensionSettings",
          `Some ExtensionSettings could not be applied: ${e.message}`
        );
      }
      try {
        lazy.applyExtensionGuards(param);
      } catch (e) {
        lazy.reportFailure(
          "ExtensionSettings",
          `Invalid runtime_blocked_hosts/runtime_allowed_hosts in ` +
            `ExtensionSettings: ${e.message}`
        );
      }
    },
    async onBeforeUIStartup(manager, param) {
      const extensionSettings = param;
      let blockAllExtensions = false;
      if ("*" in extensionSettings) {
        if (
          "installation_mode" in extensionSettings["*"] &&
          extensionSettings["*"].installation_mode == "blocked"
        ) {
          blockAllExtensions = true;
          // Turn off discovery pane in about:addons
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.getAddons.showPane",
            false
          );
          // Turn off recommendations
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.htmlaboutaddons.recommendations.enabled",
            false
          );
          manager.disallowFeature("installTemporaryAddon");
        }
        if ("restricted_domains" in extensionSettings["*"]) {
          const restrictedDomains = Services.prefs
            .getCharPref("extensions.webextensions.restrictedDomains")
            .split(",");
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.webextensions.restrictedDomains",
            restrictedDomains
              .concat(extensionSettings["*"].restricted_domains)
              .join(",")
          );
        }
      }
      const addons = new Map();
      for (const a of await lazy.AddonManager.getAllAddons()) {
        addons.set(a.id, a);
      }
      const allowedExtensions = [];
      for (const extensionID in extensionSettings) {
        if (extensionID == "*") {
          // Ignore global settings
          continue;
        }
        if ("installation_mode" in extensionSettings[extensionID]) {
          if (
            extensionSettings[extensionID].installation_mode ==
              "force_installed" ||
            extensionSettings[extensionID].installation_mode ==
              "normal_installed"
          ) {
            const existingAddon = addons.get(extensionID);
            if (extensionSettings[extensionID].install_url) {
              lazy.installAddonFromURL(
                extensionSettings[extensionID].install_url,
                {
                  id: extensionID,
                  existingAddon,
                },
                "ExtensionSettings"
              );
            } else if (!existingAddon) {
              // An unusable update_url is an error, not a reason to install a
              // different build of the add-on from AMO.
              if (extensionSettings[extensionID].update_url) {
                lazy.installAddonFromUpdateURL(
                  extensionSettings[extensionID].update_url,
                  extensionID,
                  "ExtensionSettings"
                );
              } else {
                lazy.installAddonFromRepository(
                  extensionID,
                  "ExtensionSettings"
                );
              }
            }
            manager.disallowFeature(`uninstall-extension:${extensionID}`);
            if (
              extensionSettings[extensionID].installation_mode ==
              "force_installed"
            ) {
              manager.disallowFeature(`disable-extension:${extensionID}`);
            }
            allowedExtensions.push(extensionID);
          } else if (
            extensionSettings[extensionID].installation_mode == "allowed"
          ) {
            allowedExtensions.push(extensionID);
          } else if (
            extensionSettings[extensionID].installation_mode == "blocked"
          ) {
            if (addons.has(extensionID)) {
              // Can't use the addon from getActiveAddons since it doesn't have uninstall.
              const addon = await lazy.AddonManager.getAddonByID(extensionID);
              try {
                await addon.uninstall();
                addons.delete(extensionID);
              } catch (e) {
                // This can fail for add-ons that can't be uninstalled.
                lazy.log.debug(
                  `Add-on ID (${addon.id}) couldn't be uninstalled.`
                );
              }
            }
          }
        }
      }
      const allowedTypes = extensionSettings["*"]?.allowed_types;
      if (blockAllExtensions || allowedTypes) {
        for (const addon of addons.values()) {
          if (
            addon.isSystem ||
            addon.isBuiltin ||
            addon.signedState === lazy.AddonManager.SIGNEDSTATE_SYSTEM ||
            !(addon.scope & lazy.AddonManager.SCOPE_PROFILE)
          ) {
            continue;
          }
          // Match Chrome: any per-id ExtensionSettings entry (even empty)
          // shadows the "*" defaults entirely, so an addon with its own
          // entry is exempt from blockAllExtensions.
          if (
            !allowedExtensions.includes(addon.id) &&
            !(blockAllExtensions && addon.id in extensionSettings) &&
            (blockAllExtensions || !allowedTypes.includes(addon.type))
          ) {
            try {
              // Can't use the addon from getActiveAddons since it doesn't have uninstall.
              const addonToUninstall = await lazy.AddonManager.getAddonByID(
                addon.id
              );
              await addonToUninstall.uninstall();
              addons.delete(addon.id);
            } catch (e) {
              // This can fail for add-ons that can't be uninstalled.
              lazy.log.debug(
                `Add-on ID (${addon.id}) couldn't be uninstalled.`
              );
            }
          }
        }
      }

      // Revoke any granted optional permissions that are now blocked. The
      // appDisabled refresh below handles addons whose required permissions
      // are blocked (via mayInstallAddon -> isUsableAddon).
      for (const addon of addons.values()) {
        if (
          addon.isSystem ||
          addon.isBuiltin ||
          !(addon.scope & lazy.AddonManager.SCOPE_PROFILE)
        ) {
          continue;
        }
        const blockedPerms =
          Services.policies.getExtensionSettings(addon.id)
            ?.blocked_permissions ?? [];
        if (!blockedPerms.length) {
          continue;
        }
        try {
          const granted = await lazy.ExtensionPermissions.get(addon.id);
          const toRemove = granted.permissions.filter(perm =>
            blockedPerms.includes(perm)
          );
          if (toRemove.length) {
            const extension = WebExtensionPolicy.getByID(addon.id)?.extension;
            await lazy.ExtensionPermissions.remove(
              addon.id,
              { permissions: toRemove, origins: [], data_collection: [] },
              extension
            );
          }
        } catch (e) {
          lazy.log.debug(
            `Could not revoke blocked optional permissions for ${addon.id}: ${e}`
          );
        }
      }
      // Recompute appDisabled across all addons against the new policy. This
      // catches addons whose required permissions are now blocked (via
      // mayInstallAddon) without persisting userDisabled, so an update that
      // drops the blocked permission re-enables the addon automatically.
      lazy.AddonManagerPrivate.updateAddonAppDisabledStates();
    },
  },

  ExtensionUpdate: {
    onBeforeAddons(manager, param) {
      if (!param) {
        lazy.PoliciesUtils.setAndLockPref("extensions.update.enabled", param);
      }
    },
  },

  Handlers: {
    onBeforeAddons(manager, param) {
      if ("mimeTypes" in param) {
        for (const mimeType in param.mimeTypes) {
          const mimeInfo = param.mimeTypes[mimeType];
          if (!mimeType) {
            lazy.reportFailure("Handlers", "Invalid MIME type (empty)");
            continue;
          }
          try {
            const realMIMEInfo = lazy.gMIMEService.getFromTypeAndExtension(
              mimeType,
              ""
            );
            lazy.processMIMEInfo(mimeInfo, realMIMEInfo, "Handlers");
          } catch (e) {
            lazy.reportFailure(
              "Handlers",
              `Invalid MIME type (${mimeType}): ${e}`
            );
          }
        }
      }
      if ("extensions" in param) {
        for (const extension in param.extensions) {
          const mimeInfo = param.extensions[extension];
          if (!extension) {
            lazy.reportFailure("Handlers", "Invalid file extension (empty)");
            continue;
          }
          try {
            const realMIMEInfo = lazy.gMIMEService.getFromTypeAndExtension(
              "",
              extension
            );
            lazy.processMIMEInfo(mimeInfo, realMIMEInfo, "Handlers");
          } catch (e) {
            lazy.reportFailure(
              "Handlers",
              `Invalid file extension (${extension}): ${e}`
            );
          }
        }
      }
      if ("schemes" in param) {
        for (const scheme in param.schemes) {
          const handlerInfo = param.schemes[scheme];
          if (!scheme) {
            lazy.reportFailure("Handlers", "Invalid scheme (empty)");
            continue;
          }
          try {
            const realHandlerInfo =
              lazy.gExternalProtocolService.getProtocolHandlerInfo(scheme);
            lazy.processMIMEInfo(handlerInfo, realHandlerInfo, "Handlers");
          } catch (e) {
            lazy.reportFailure("Handlers", `Invalid scheme (${scheme}): ${e}`);
          }
        }
      }
    },
  },

  HardwareAcceleration: {
    onBeforeAddons(manager, param) {
      if (!param) {
        lazy.PoliciesUtils.setAndLockPref("layers.acceleration.disabled", true);
      }
    },
  },

  InAppNotification: {
    onBeforeUIStartup(manager, param) {
      if ("DonationEnabled" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.inappnotifications.donation_enabled",
          param.DonationEnabled
        );
      }
      if ("SurveyEnabled" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.inappnotifications.blog_enabled", // This is the type/pref for surveys, currently.
          param.SurveyEnabled
        );
      }
      if ("MessageEnabled" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.inappnotifications.message_enabled",
          param.MessageEnabled
        );
      }
      if ("Disabled" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "mail.inappnotifications.enabled",
          !param.Disabled
        );
      }
    },
  },

  InstallAddonsPermission: {
    onBeforeUIStartup(manager, param) {
      if ("Allow" in param) {
        lazy.addAllowDenyPermissions("install", param.Allow, null);
      }
      if ("Default" in param) {
        lazy.PoliciesUtils.setAndLockPref("xpinstall.enabled", param.Default);
        if (!param.Default) {
          manager.disallowFeature("installTemporaryAddon");
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.getAddons.showPane",
            false
          );
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.htmlaboutaddons.recommendations.enabled",
            false
          );
          manager.disallowFeature("xpinstall");
        }
      }
    },
  },

  ManualAppUpdateOnly: {
    onBeforeAddons(manager, param) {
      if (param) {
        manager.disallowFeature("autoAppUpdateChecking");
      }
    },
  },

  NetworkPrediction: {
    onBeforeAddons(manager, param) {
      lazy.PoliciesUtils.setAndLockPref("network.dns.disablePrefetch", !param);
      lazy.PoliciesUtils.setAndLockPref(
        "network.dns.disablePrefetchFromHTTPS",
        !param
      );
    },
  },

  OfferToSaveLogins: {
    onBeforeUIStartup(manager, param) {
      lazy.PoliciesUtils.setAndLockPref("signon.rememberSignons", param);
      lazy.PoliciesUtils.setAndLockPref(
        "services.passwordSavingEnabled",
        param
      );
    },
  },

  OfferToSaveLoginsDefault: {
    onBeforeUIStartup(manager, param) {
      const policies = Services.policies.getActivePolicies();
      if ("OfferToSaveLogins" in policies) {
        lazy.log.error(
          `OfferToSaveLoginsDefault ignored because OfferToSaveLogins is present.`
        );
      } else {
        lazy.PoliciesUtils.setDefaultPref("signon.rememberSignons", param);
      }
    },
  },

  PasswordManagerEnabled: {
    onBeforeUIStartup(manager, param) {
      if (!param) {
        lazy.blockAboutPage(manager, "about:logins", true);
        lazy.PoliciesUtils.setAndLockPref(
          "pref.privacy.disable_button.view_passwords",
          true
        );
      }
      lazy.PoliciesUtils.setAndLockPref("signon.rememberSignons", param);
    },
  },

  PDFjs: {
    onBeforeAddons(manager, param) {
      if ("Enabled" in param) {
        lazy.PoliciesUtils.setAndLockPref("pdfjs.disabled", !param.Enabled);
      }
      if ("EnablePermissions" in param) {
        lazy.PoliciesUtils.setAndLockPref(
          "pdfjs.enablePermissions",
          param.EnablePermissions
        );
      }
    },
  },

  Preferences: {
    onBeforeAddons(manager, param) {
      const allowedPrefixes = [
        "accessibility.",
        "app.update.",
        "browser.",
        "calendar.",
        "chat.",
        "datareporting.policy.",
        "dom.",
        "extensions.",
        "general.autoScroll",
        "general.smoothScroll",
        "geo.",
        "gfx.",
        "intl.",
        "layers.",
        "layout.",
        "mail.",
        "mailnews.",
        "media.",
        "network.",
        "pdfjs.",
        "places.",
        "print.",
        "signon.",
        "spellchecker.",
        "ui.",
        "widget.",
      ];
      const allowedSecurityPrefs = [
        "security.default_personal_cert",
        "security.insecure_connection_text.enabled",
        "security.insecure_connection_text.pbmode.enabled",
        "security.insecure_field_warning.contextual.enabled",
        "security.mixed_content.block_active_content",
        "security.osclientcerts.autoload",
        "security.ssl.errorReporting.enabled",
        "security.tls.hello_downgrade_check",
        "security.tls.version.enable-deprecated",
        "security.warn_submit_secure_to_insecure",
      ];
      const blockedPrefs = [
        "app.update.channel",
        "app.update.lastUpdateTime",
        "app.update.migrated",
      ];
      for (const preference in param) {
        if (blockedPrefs.includes(preference)) {
          lazy.reportFailure(
            "Preferences",
            `Unable to set preference ${preference}. Preference not allowed for security reasons.`
          );
          continue;
        }
        if (preference.startsWith("security.")) {
          if (!allowedSecurityPrefs.includes(preference)) {
            lazy.reportFailure(
              "Preferences",
              `Unable to set preference ${preference}. Preference not allowed for security reasons.`
            );
            continue;
          }
        } else if (
          !allowedPrefixes.some(prefix => preference.startsWith(prefix))
        ) {
          lazy.reportFailure(
            "Preferences",
            `Unable to set preference ${preference}. Preference not allowed for stability reasons.`
          );
          continue;
        }
        if (typeof param[preference] != "object") {
          // Legacy policy preferences
          try {
            lazy.PoliciesUtils.setAndLockPref(preference, param[preference]);
          } catch (e) {
            // Keep going so that one bad preference doesn't discard the
            // preferences that come after it.
            lazy.reportFailure(
              "Preferences",
              lazy.describePreferenceFailure(preference, param[preference], e)
            );
          }
        } else {
          if (param[preference].Status == "clear") {
            Services.prefs.clearUserPref(preference);
            continue;
          }

          if (param[preference].Status == "user") {
            var prefBranch = Services.prefs;
          } else {
            prefBranch = Services.prefs.getDefaultBranch("");
          }

          try {
            switch (typeof param[preference].Value) {
              case "boolean":
                prefBranch.setBoolPref(preference, param[preference].Value);
                break;

              case "number":
                if (!Number.isInteger(param[preference].Value)) {
                  throw new Error(`Non-integer value for ${preference}`);
                }

                // This is ugly, but necessary. On Windows GPO and macOS
                // configs, booleans are converted to 0/1. In the previous
                // Preferences implementation, the schema took care of
                // automatically converting these values to booleans.
                // Since we allow arbitrary prefs now, we have to do
                // something different. See bug 1666836.
                if (
                  prefBranch.getPrefType(preference) == prefBranch.PREF_INT ||
                  ![0, 1].includes(param[preference].Value)
                ) {
                  prefBranch.setIntPref(preference, param[preference].Value);
                } else {
                  prefBranch.setBoolPref(preference, !!param[preference].Value);
                }
                break;

              case "string":
                prefBranch.setStringPref(preference, param[preference].Value);
                break;
            }
          } catch (e) {
            lazy.reportFailure(
              "Preferences",
              lazy.describePreferenceFailure(
                preference,
                param[preference].Value,
                e
              )
            );
          }

          if (param[preference].Status == "locked") {
            Services.prefs.lockPref(preference);
          }
        }
      }
    },
  },

  PrimaryPassword: {
    onAllWindowsRestored(manager, param) {
      if (param) {
        manager.disallowFeature("removeMasterPassword");
      } else {
        manager.disallowFeature("createMasterPassword");
      }
    },
  },

  PromptForDownloadLocation: {
    onBeforeAddons(manager, param) {
      lazy.PoliciesUtils.setAndLockPref(
        "browser.download.useDownloadDir",
        !param
      );
    },
  },

  Proxy: {
    onBeforeAddons(manager, param) {
      if (param.Locked) {
        manager.disallowFeature("changeProxySettings");
      }
      lazy.ProxyPolicies.configureProxySettings(
        param,
        lazy.PoliciesUtils.setDefaultPref
      );
    },
  },

  RequestedLocales: {
    onBeforeAddons(manager, param) {
      let requestedLocales;
      if (Array.isArray(param)) {
        requestedLocales = param;
      } else if (param) {
        requestedLocales = param.split(",");
      } else {
        requestedLocales = [];
      }
      lazy.runOncePerModification(
        "requestedLocales",
        JSON.stringify(requestedLocales),
        () => {
          Services.locale.requestedLocales = requestedLocales;
        }
      );
    },
  },

  SearchEngines: {
    onBeforeUIStartup(manager, param) {
      if (param.PreventInstalls) {
        manager.disallowFeature("installSearchEngine", true);
      }
    },
    onAllWindowsRestored(manager, param) {
      // Returned so that the engine can report a failure of any of these
      // steps against this policy.
      return lazy.SearchService.init().then(async () => {
        // Adding of engines is handled by the SearchService in the init().
        // Remove can happen after those are added - no engines are allowed
        // to replace the application provided engines, even if they have been
        // removed.
        // RemoveAll itself is applied by the search service as engines are
        // loaded; only the misconfiguration needs reporting here.
        if (param.RemoveAll && !param.Add?.length) {
          lazy.reportFailure(
            "SearchEngines",
            "RemoveAll requires at least one engine in Add - ignoring it"
          );
        }
        if (param.Remove) {
          // Only rerun if the list of engine names has changed.
          await lazy.runOncePerModification(
            "removeSearchEngines",
            JSON.stringify(param.Remove),
            async function () {
              for (const engineName of param.Remove) {
                const engine = lazy.SearchService.getEngineByName(engineName);
                if (engine) {
                  try {
                    await lazy.SearchService.removeEngine(
                      engine,
                      lazy.SearchService.CHANGE_REASON.ENTERPRISE
                    );
                  } catch (ex) {
                    lazy.reportFailure(
                      "SearchEngines",
                      `Unable to remove the search engine ${engineName} - ${ex}`
                    );
                  }
                }
              }
            }
          );
        }
        if (param.Default) {
          await lazy.runOncePerModification(
            "setDefaultSearchEngine",
            param.Default,
            async () => {
              let defaultEngine;
              try {
                defaultEngine = lazy.SearchService.getEngineByName(
                  param.Default
                );
                if (!defaultEngine) {
                  throw new Error("No engine by that name could be found");
                }
              } catch (ex) {
                lazy.reportFailure(
                  "SearchEngines",
                  `Search engine lookup failed when attempting to set ` +
                    `the default engine. Requested engine was ` +
                    `"${param.Default}" - ${ex}`
                );
              }
              if (defaultEngine) {
                try {
                  await lazy.SearchService.setDefault(
                    defaultEngine,
                    lazy.SearchService.CHANGE_REASON.ENTERPRISE
                  );
                } catch (ex) {
                  lazy.reportFailure(
                    "SearchEngines",
                    `Unable to set the default search engine - ${ex}`
                  );
                }
              }
            }
          );
        }
        if (param.DefaultPrivate) {
          await lazy.runOncePerModification(
            "setDefaultPrivateSearchEngine",
            param.DefaultPrivate,
            async () => {
              let defaultPrivateEngine;
              try {
                defaultPrivateEngine = lazy.SearchService.getEngineByName(
                  param.DefaultPrivate
                );
                if (!defaultPrivateEngine) {
                  throw new Error("No engine by that name could be found");
                }
              } catch (ex) {
                lazy.reportFailure(
                  "SearchEngines",
                  `Search engine lookup failed when attempting to set ` +
                    `the default private engine. Requested engine was ` +
                    `"${param.DefaultPrivate}" - ${ex}`
                );
              }
              if (defaultPrivateEngine) {
                try {
                  await lazy.SearchService.setDefaultPrivate(
                    defaultPrivateEngine,
                    lazy.SearchService.CHANGE_REASON.ENTERPRISE
                  );
                } catch (ex) {
                  lazy.reportFailure(
                    "SearchEngines",
                    `Unable to set the default private search engine - ${ex}`
                  );
                }
              }
            }
          );
        }
      });
    },
  },

  SecurityDevices: {
    async _onProfileAfterChangeImpl(manager, param) {
      const pkcs11db = Cc["@mozilla.org/security/pkcs11moduledb;1"].getService(
        Ci.nsIPKCS11ModuleDB
      );
      let securityDevices;
      if (param.Add || param.Delete) {
        // We're using the new syntax.
        securityDevices = param.Add;
        if (param.Delete) {
          for (const deviceName of param.Delete) {
            try {
              await pkcs11db.deleteModule(deviceName);
            } catch (e) {
              // Ignoring errors here since it might stick around in policy
              // after removing. Alternative would be to listModules and
              // make sure it's there before removing, but that seems
              // like unnecessary work.
            }
          }
        }
      } else {
        securityDevices = param;
      }
      if (!securityDevices) {
        return;
      }
      for (const deviceName in securityDevices) {
        let foundModule = false;
        for (const module of await pkcs11db.listModules()) {
          if (module && module.libName === securityDevices[deviceName]) {
            foundModule = true;
            break;
          }
        }
        if (foundModule) {
          continue;
        }
        try {
          await pkcs11db.addModule(
            deviceName,
            securityDevices[deviceName],
            0,
            0
          );
        } catch (ex) {
          lazy.reportFailure(
            "SecurityDevices",
            `Unable to add security device ${deviceName}`
          );
          lazy.log.debug(ex);
        }
      }
    },

    onProfileAfterChange(manager, param) {
      // Returned so that the engine can report a failure of the impl
      // against this policy.
      return this._onProfileAfterChangeImpl(manager, param).then(() => {
        Services.obs.notifyObservers(
          null,
          "test-enterprisepolicies-securitydevices"
        );
      });
    },
  },

  SSLVersionMax: {
    onBeforeAddons(manager, param) {
      let tlsVersion;
      switch (param) {
        case "tls1":
          tlsVersion = 1;
          break;
        case "tls1.1":
          tlsVersion = 2;
          break;
        case "tls1.2":
          tlsVersion = 3;
          break;
        case "tls1.3":
          tlsVersion = 4;
          break;
      }
      lazy.PoliciesUtils.setAndLockPref("security.tls.version.max", tlsVersion);
    },
  },

  SSLVersionMin: {
    onBeforeAddons(manager, param) {
      let tlsVersion;
      switch (param) {
        case "tls1":
          tlsVersion = 1;
          break;
        case "tls1.1":
          tlsVersion = 2;
          break;
        case "tls1.2":
          tlsVersion = 3;
          break;
        case "tls1.3":
          tlsVersion = 4;
          break;
      }
      lazy.PoliciesUtils.setAndLockPref("security.tls.version.min", tlsVersion);
    },
  },
};

if (AppConstants.MOZ_ENTERPRISE) {
  Policies.BlockAboutConfig = {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.blockAboutPage(manager, "about:config");
        lazy.PoliciesUtils.setAndLockPref("devtools.chrome.enabled", false);
      } else {
        // Only unblocking about:config; not-force enabling devtools.chrome.enabled
        lazy.unblockAboutPage(manager, "about:config");
      }
    },
    onRemove(manager, _) {
      lazy.unblockAboutPage(manager, "about:config");
      lazy.PoliciesUtils.unsetAndUnlockPref("devtools.chrome.enabled");
    },
  };

  Policies.BlockAboutSupport = {
    onBeforeUIStartup(manager, param) {
      if (param) {
        lazy.blockAboutPage(manager, "about:support");
        manager.disallowFeature("aboutSupport");
      } else {
        lazy.unblockAboutPage(manager, "about:support");
        manager.allowFeature("aboutSupport");
      }
    },
    onRemove(manager, _oldParams) {
      lazy.unblockAboutPage(manager, "about:support");
      manager.allowFeature("aboutSupport");
    },
  };

  Policies.Cookies = {
    onBeforeUIStartup(manager, param) {
      lazy.addAllowDenyPermissions("cookie", param.Allow, param.Block);

      // Backwards-compat shim (Bug 2051574): before Bug 1767271, Cookies.Allow
      // doubled as the clear-on-shutdown exception list. Sites are now exempted
      // via the dedicated SanitizeOnShutdown.Exceptions key. If an admin hasn't
      // adopted that key yet, treat Cookies.Allow entries as shutdown exceptions
      // too. Remove this shim once admins have had a couple of releases to
      // migrate.
      if (
        param.Allow?.length &&
        !manager.getActivePolicies()?.SanitizeOnShutdown?.Exceptions?.length
      ) {
        lazy.log.warn(
          "Using Cookies.Allow to exempt sites from clear-on-shutdown is " +
            "deprecated and will stop working in a future release. Use the " +
            "SanitizeOnShutdown.Exceptions policy instead."
        );
        lazy.addAllowDenyPermissions("persist-data-on-shutdown", param.Allow);
      }

      if (param.AllowSession) {
        for (const origin of param.AllowSession) {
          try {
            lazy.addPolicyPermission(
              origin,
              "cookie",
              Ci.nsICookiePermission.ACCESS_SESSION
            );
          } catch (ex) {
            lazy.reportFailure(
              "Cookies",
              `Unable to add cookie session permission - ${origin.href}`
            );
          }
        }
      }

      lazy.clearRunOnceModification("clearCookiesForBlockedHosts");
      for (const { hostname } of param.Block ?? []) {
        try {
          for (const cookie of Services.cookies.getCookiesWithOriginAttributes(
            "{}",
            hostname
          )) {
            if (
              cookie.rawHost == hostname ||
              cookie.rawHost.endsWith(`.${hostname}`)
            ) {
              Services.cookies.remove(
                cookie.host,
                cookie.name,
                cookie.path,
                cookie.originAttributes
              );
            }
          }
        } catch (ex) {
          lazy.reportFailure(
            "Cookies",
            `Unable to clear cookies for blocked host - ${hostname}`
          );
        }
      }

      if (param.ExpireAtSessionEnd != undefined) {
        lazy.log.error(
          "'ExpireAtSessionEnd' has been deprecated and it has no effect anymore."
        );
      }

      // New Cookie Behavior option takes precendence
      const defaultPref = Services.prefs.getDefaultBranch("");
      let newCookieBehavior = defaultPref.getIntPref(
        "network.cookie.cookieBehavior"
      );
      let newCookieBehaviorPB = defaultPref.getIntPref(
        "network.cookie.cookieBehavior.pbmode"
      );
      if ("Behavior" in param || "BehaviorPrivateBrowsing" in param) {
        const behaviors = {
          accept: Ci.nsICookieService.BEHAVIOR_ACCEPT,
          "reject-foreign": Ci.nsICookieService.BEHAVIOR_REJECT_FOREIGN,
          reject: Ci.nsICookieService.BEHAVIOR_REJECT,
          "limit-foreign": Ci.nsICookieService.BEHAVIOR_LIMIT_FOREIGN,
          "reject-tracker": Ci.nsICookieService.BEHAVIOR_REJECT_TRACKER,
          "reject-tracker-and-partition-foreign":
            Ci.nsICookieService.BEHAVIOR_PARTITION_FOREIGN,
          "partition-foreign": Ci.nsICookieService.BEHAVIOR_PARTITION_FOREIGN,
        };
        if ("Behavior" in param) {
          newCookieBehavior = behaviors[param.Behavior];
        }
        if ("BehaviorPrivateBrowsing" in param) {
          newCookieBehaviorPB = behaviors[param.BehaviorPrivateBrowsing];
        }
      } else {
        // Default, AcceptThirdParty, and RejectTracker are being
        // deprecated in favor of Behavior. They will continue
        // to be supported, though.
        if (
          param.Default !== undefined ||
          param.AcceptThirdParty !== undefined ||
          param.RejectTracker !== undefined ||
          param.Locked
        ) {
          newCookieBehavior = Ci.nsICookieService.BEHAVIOR_ACCEPT;
          if (param.Default !== undefined && !param.Default) {
            newCookieBehavior = Ci.nsICookieService.BEHAVIOR_REJECT;
          } else if (param.AcceptThirdParty) {
            if (param.AcceptThirdParty == "never") {
              newCookieBehavior = Ci.nsICookieService.BEHAVIOR_REJECT_FOREIGN;
            } else if (param.AcceptThirdParty == "from-visited") {
              newCookieBehavior = Ci.nsICookieService.BEHAVIOR_LIMIT_FOREIGN;
            }
          } else if (param.RejectTracker) {
            newCookieBehavior = Ci.nsICookieService.BEHAVIOR_REJECT_TRACKER;
          }
        }
        // With the old cookie policy, we made private browsing the same.
        newCookieBehaviorPB = newCookieBehavior;
      }
      // We set the values no matter what just in case the policy was only used to lock.
      lazy.PoliciesUtils.setDefaultPref(
        "network.cookie.cookieBehavior",
        newCookieBehavior,
        param.Locked
      );
      lazy.PoliciesUtils.setDefaultPref(
        "network.cookie.cookieBehavior.pbmode",
        newCookieBehaviorPB,
        param.Locked
      );
    },
    onRemove(manager, param) {
      for (const origin of [
        ...(param.Allow ?? []),
        ...(param.Block ?? []),
        ...(param.AllowSession ?? []),
      ]) {
        try {
          lazy.removePolicyPermission(origin, "cookie");
        } catch (ex) {
          lazy.log.error(
            `Unable to remove cookie permission - ${origin.href || origin}`
          );
        }
      }
      // persist-data-on-shutdown entries added by the deprecated Allow shim
      // (see onBeforeUIStartup) are left in place as the shim is being removed
      // in one of the next releases, and SanitizeOnShutdown.Exceptions
      // owns these entries going forward.
      lazy.PoliciesUtils.unsetDefaultPref("network.cookie.cookieBehavior");
      lazy.PoliciesUtils.unsetDefaultPref(
        "network.cookie.cookieBehavior.pbmode"
      );
    },
  };

  Policies.CrashReportsSubmit = {
    onBeforeAddons(_manager, param) {
      if ("Enabled" in param) {
        if (param.Enabled) {
          lazy.PoliciesUtils.setAndLockPref(
            "browser.crashReports.unsubmittedCheck.autoSubmit2",
            true
          );
          lazy.PoliciesUtils.setAndLockPref(
            "browser.crashReports.unsubmittedCheck.enabled",
            true
          );
          lazy.PoliciesUtils.setEnvVar("MOZ_CRASHREPORTER_NO_REPORT", "");
          lazy.PoliciesUtils.setEnvVar(
            "MOZ_CRASHREPORTER_POLICY_AUTO_SUBMIT",
            "1"
          );
        } else {
          lazy.PoliciesUtils.setAndLockPref(
            "browser.crashReports.unsubmittedCheck.autoSubmit2",
            false
          );
          lazy.PoliciesUtils.setAndLockPref(
            "browser.crashReports.unsubmittedCheck.enabled",
            false
          );
          lazy.PoliciesUtils.setEnvVar("MOZ_CRASHREPORTER_NO_REPORT", "1");
          lazy.PoliciesUtils.setEnvVar(
            "MOZ_CRASHREPORTER_POLICY_AUTO_SUBMIT",
            ""
          );
        }
      } else {
        lazy.PoliciesUtils.unsetAndUnlockPref(
          "browser.crashReports.unsubmittedCheck.autoSubmit2"
        );
        lazy.PoliciesUtils.unsetAndUnlockPref(
          "browser.crashReports.unsubmittedCheck.enabled"
        );
        lazy.PoliciesUtils.unsetEnvVar("MOZ_CRASHREPORTER_POLICY_AUTO_SUBMIT");
        lazy.PoliciesUtils.unsetEnvVar("MOZ_CRASHREPORTER_NO_REPORT");
      }
      // The crash callback reads a cached, signal-safe atomic; tell it to
      // re-read the env vars now that we've changed them.
      try {
        Services.appinfo
          .QueryInterface(Ci.nsICrashReporter)
          .updateShouldReport();
      } catch (e) {
        // nsICrashReporter is unavailable in builds without the crash reporter.
      }
    },
    onRemove(_manager, _oldParams) {
      lazy.PoliciesUtils.unsetAndUnlockPref(
        "browser.crashReports.unsubmittedCheck.autoSubmit2"
      );
      lazy.PoliciesUtils.unsetAndUnlockPref(
        "browser.crashReports.unsubmittedCheck.enabled"
      );
      lazy.PoliciesUtils.unsetEnvVar("MOZ_CRASHREPORTER_POLICY_AUTO_SUBMIT");
      lazy.PoliciesUtils.unsetEnvVar("MOZ_CRASHREPORTER_NO_REPORT");
      // The crash callback reads a cached, signal-safe atomic; tell it to
      // re-read the env vars now that we've changed them.
      try {
        Services.appinfo
          .QueryInterface(Ci.nsICrashReporter)
          .updateShouldReport();
      } catch (e) {
        // nsICrashReporter is unavailable in builds without the crash reporter.
      }
    },
  };

  Policies.DisableDeveloperTools = {
    onBeforeAddons(manager, param) {
      if (param) {
        lazy.PoliciesUtils.setAndLockPref("devtools.policy.disabled", true);
        lazy.PoliciesUtils.setAndLockPref("devtools.chrome.enabled", false);
        // Covers Marionette and the Remote Agent.
        lazy.PoliciesUtils.setAndLockPref("remote.policy.disabled", true);

        manager.disallowFeature("devtools");
        lazy.blockAboutPage(manager, "about:debugging");
        lazy.blockAboutPage(manager, "about:devtools-toolbox");
      } else {
        // Only unblocking devtools; not-force enabling devtools.chrome.enabled
        lazy.PoliciesUtils.setAndLockPref("devtools.policy.disabled", false);

        manager.allowFeature("devtools");
        lazy.unblockAboutPage(manager, "about:debugging");
        lazy.unblockAboutPage(manager, "about:devtools-toolbox");
      }
    },
    onRemove(manager, _) {
      lazy.PoliciesUtils.unsetAndUnlockPref("devtools.policy.disabled");
      lazy.PoliciesUtils.unsetAndUnlockPref("devtools.chrome.enabled");
      lazy.PoliciesUtils.unsetAndUnlockPref("remote.policy.disabled");

      manager.allowFeature("devtools");
      lazy.unblockAboutPage(manager, "about:debugging");
      lazy.unblockAboutPage(manager, "about:devtools-toolbox");
    },
  };

  Policies.ExtensionSettings = {
    onBeforeAddons(manager, param) {
      lazy.discardAMOUpdateURLs(param, "ExtensionSettings");
      try {
        manager.setExtensionSettings(param);
      } catch (e) {
        lazy.reportFailure(
          "ExtensionSettings",
          `Some ExtensionSettings could not be applied: ${e.message}`
        );
      }
      try {
        lazy.applyExtensionGuards(param);
      } catch (e) {
        lazy.reportFailure(
          "ExtensionSettings",
          `Invalid runtime_blocked_hosts/runtime_allowed_hosts in ` +
            `ExtensionSettings: ${e.message}`
        );
      }
    },
    async onBeforeUIStartup(manager, param) {
      const extensionSettings = param;
      let blockAllExtensions = false;
      if ("*" in extensionSettings) {
        if (
          "installation_mode" in extensionSettings["*"] &&
          extensionSettings["*"].installation_mode == "blocked"
        ) {
          blockAllExtensions = true;
          // Turn off discovery pane in about:addons
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.getAddons.showPane",
            false
          );
          // Turn off recommendations
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.htmlaboutaddons.recommendations.enabled",
            false
          );
          manager.disallowFeature("installTemporaryAddon");
        }
        if ("restricted_domains" in extensionSettings["*"]) {
          const restrictedDomains = Services.prefs
            .getCharPref("extensions.webextensions.restrictedDomains")
            .split(",");
          lazy.PoliciesUtils.setAndLockPref(
            "extensions.webextensions.restrictedDomains",
            restrictedDomains
              .concat(extensionSettings["*"].restricted_domains)
              .join(",")
          );
        }
      }
      const addons = new Map();
      for (const a of await lazy.AddonManager.getAllAddons()) {
        addons.set(a.id, a);
      }
      const allowedExtensions = [];
      for (const extensionID in extensionSettings) {
        if (extensionID == "*") {
          // Ignore global settings
          continue;
        }
        if ("installation_mode" in extensionSettings[extensionID]) {
          if (
            extensionSettings[extensionID].installation_mode ==
              "force_installed" ||
            extensionSettings[extensionID].installation_mode ==
              "normal_installed"
          ) {
            const existingAddon = addons.get(extensionID);
            if (
              existingAddon &&
              existingAddon.pendingOperations &
                lazy.AddonManager.PENDING_UNINSTALL
            ) {
              try {
                existingAddon.cancelUninstall();
              } catch (e) {
                lazy.reportFailure(
                  "ExtensionSettings",
                  `Could not restore add-on ${extensionID}: ${e.message}`
                );
              }
            }
            if (extensionSettings[extensionID].install_url) {
              lazy.installAddonFromURL(
                extensionSettings[extensionID].install_url,
                {
                  id: extensionID,
                  existingAddon,
                },
                "ExtensionSettings"
              );
            } else if (!existingAddon) {
              // An unusable update_url is an error, not a reason to install a
              // different build of the add-on from AMO.
              if (extensionSettings[extensionID].update_url) {
                lazy.installAddonFromUpdateURL(
                  extensionSettings[extensionID].update_url,
                  extensionID,
                  "ExtensionSettings"
                );
              } else {
                lazy.installAddonFromRepository(
                  extensionID,
                  "ExtensionSettings"
                );
              }
            }
            manager.disallowFeature(`uninstall-extension:${extensionID}`);
            if (
              extensionSettings[extensionID].installation_mode ==
              "force_installed"
            ) {
              manager.disallowFeature(`disable-extension:${extensionID}`);
            }
            allowedExtensions.push(extensionID);
          } else if (
            extensionSettings[extensionID].installation_mode == "allowed"
          ) {
            allowedExtensions.push(extensionID);
          } else if (
            extensionSettings[extensionID].installation_mode == "blocked"
          ) {
            if (addons.has(extensionID)) {
              // Can't use the addon from getActiveAddons since it doesn't have uninstall.
              const addon = await lazy.AddonManager.getAddonByID(extensionID);
              try {
                await addon.uninstall();
                addons.delete(extensionID);
              } catch (e) {
                // This can fail for add-ons that can't be uninstalled.
                lazy.log.debug(
                  `Add-on ID (${addon.id}) couldn't be uninstalled.`
                );
              }
            }
          }
        }
      }
      const allowedTypes = extensionSettings["*"]?.allowed_types;
      if (blockAllExtensions || allowedTypes) {
        for (const addon of addons.values()) {
          if (
            addon.isSystem ||
            addon.isBuiltin ||
            addon.signedState === lazy.AddonManager.SIGNEDSTATE_SYSTEM ||
            !(addon.scope & lazy.AddonManager.SCOPE_PROFILE)
          ) {
            continue;
          }
          // Match Chrome: any per-id ExtensionSettings entry (even empty)
          // shadows the "*" defaults entirely, so an addon with its own
          // entry is exempt from blockAllExtensions.
          if (
            !allowedExtensions.includes(addon.id) &&
            !(blockAllExtensions && addon.id in extensionSettings) &&
            (blockAllExtensions || !allowedTypes.includes(addon.type))
          ) {
            try {
              // Can't use the addon from getActiveAddons since it doesn't have uninstall.
              const addonToUninstall = await lazy.AddonManager.getAddonByID(
                addon.id
              );
              await addonToUninstall.uninstall();
              addons.delete(addon.id);
            } catch (e) {
              // This can fail for add-ons that can't be uninstalled.
              lazy.log.debug(
                `Add-on ID (${addon.id}) couldn't be uninstalled.`
              );
            }
          }
        }
      }

      // Revoke any granted optional permissions that are now blocked. The
      // appDisabled refresh below handles addons whose required permissions
      // are blocked (via mayInstallAddon -> isUsableAddon).
      for (const addon of addons.values()) {
        if (
          addon.isSystem ||
          addon.isBuiltin ||
          !(addon.scope & lazy.AddonManager.SCOPE_PROFILE)
        ) {
          continue;
        }
        const blockedPerms =
          Services.policies.getExtensionSettings(addon.id)
            ?.blocked_permissions ?? [];
        if (!blockedPerms.length) {
          continue;
        }
        try {
          const granted = await lazy.ExtensionPermissions.get(addon.id);
          const toRemove = granted.permissions.filter(perm =>
            blockedPerms.includes(perm)
          );
          if (toRemove.length) {
            const extension = WebExtensionPolicy.getByID(addon.id)?.extension;
            await lazy.ExtensionPermissions.remove(
              addon.id,
              { permissions: toRemove, origins: [], data_collection: [] },
              extension
            );
          }
        } catch (e) {
          lazy.log.debug(
            `Could not revoke blocked optional permissions for ${addon.id}: ${e}`
          );
        }
      }
      // Recompute appDisabled across all addons against the new policy. This
      // catches addons whose required permissions are now blocked (via
      // mayInstallAddon) without persisting userDisabled, so an update that
      // drops the blocked permission re-enables the addon automatically.
      lazy.AddonManagerPrivate.updateAddonAppDisabledStates();
    },
    onRemove(manager, oldParam) {
      // Revert to the no-policy baseline: clear the settings object and host
      // guards, unlock the prefs, and release the feature locks it set.
      // Note: It does not undo the policy's one-way actions. Uninstalled extensions are not
      // reinstalled and permissions revoked under blocked_permissions are not
      // re-granted.
      manager.setExtensionSettings({});
      try {
        lazy.applyExtensionGuards({});
      } catch (e) {
        lazy.log.error(
          `Could not clear ExtensionSettings guards: ${e.message}`
        );
      }

      lazy.PoliciesUtils.unsetDefaultPref("extensions.getAddons.showPane");
      lazy.PoliciesUtils.unsetDefaultPref(
        "extensions.htmlaboutaddons.recommendations.enabled"
      );
      lazy.PoliciesUtils.unsetDefaultPref(
        "extensions.webextensions.restrictedDomains"
      );

      const activePolicies = manager.getActivePolicies();

      // Don't re-allow installTemporaryAddon if it's still
      // disallowed by the InstallAddonsPermission policy.
      if (
        oldParam["*"]?.installation_mode == "blocked" &&
        activePolicies?.InstallAddonsPermission?.Default !== false
      ) {
        manager.allowFeature("installTemporaryAddon");
      }

      // Don't re-allow uninstall-/disable-extension:<id> if it's
      // still disallowed by the Extensions policy.
      const lockedByExtensions = new Set(
        activePolicies?.Extensions?.Locked ?? []
      );
      for (const extensionID in oldParam) {
        if (extensionID == "*" || lockedByExtensions.has(extensionID)) {
          continue;
        }
        const mode = oldParam[extensionID].installation_mode;
        if (mode == "force_installed" || mode == "normal_installed") {
          manager.allowFeature(`uninstall-extension:${extensionID}`);
          if (mode == "force_installed") {
            manager.allowFeature(`disable-extension:${extensionID}`);
          }
        }
      }

      lazy.AddonManagerPrivate.updateAddonAppDisabledStates();
    },
  };

  Policies.Proxy = {
    onBeforeAddons(manager, param) {
      if (param.Locked) {
        manager.disallowFeature("changeProxySettings");
      }
      lazy.ProxyPolicies.configureProxySettings(
        param,
        lazy.PoliciesUtils.setDefaultPref.bind(lazy.PoliciesUtils)
      );
    },
    onRemove(manager, oldParams) {
      if (oldParams.Locked) {
        manager.allowFeature("changeProxySettings");
      }
      lazy.ProxyPolicies.resetProxySettings(
        lazy.PoliciesUtils.unsetDefaultPref.bind(lazy.PoliciesUtils)
      );
    },
  };

  Policies.Preferences = {
    onBeforeAddons(manager, param) {
      const allowedPrefixes = [
        "accessibility.",
        "app.update.",
        "browser.",
        "calendar.",
        "chat.",
        "datareporting.policy.",
        "dom.",
        "extensions.",
        "general.autoScroll",
        "general.smoothScroll",
        "geo.",
        "gfx.",
        "intl.",
        "layers.",
        "layout.",
        "mail.",
        "mailnews.",
        "media.",
        "network.",
        "pdfjs.",
        "places.",
        "print.",
        "signon.",
        "spellchecker.",
        "ui.",
        "widget.",
      ];
      const allowedSecurityPrefs = [
        "security.default_personal_cert",
        "security.insecure_connection_text.enabled",
        "security.insecure_connection_text.pbmode.enabled",
        "security.insecure_field_warning.contextual.enabled",
        "security.mixed_content.block_active_content",
        "security.osclientcerts.autoload",
        "security.ssl.errorReporting.enabled",
        "security.tls.hello_downgrade_check",
        "security.tls.version.enable-deprecated",
        "security.warn_submit_secure_to_insecure",
      ];
      const blockedPrefs = [
        "app.update.channel",
        "app.update.lastUpdateTime",
        "app.update.migrated",
      ];

      for (const preference in param) {
        if (blockedPrefs.includes(preference)) {
          lazy.reportFailure(
            "Preferences",
            `Unable to set preference ${preference}. Preference not allowed for security reasons.`
          );
          continue;
        }
        if (preference.startsWith("security.")) {
          if (!allowedSecurityPrefs.includes(preference)) {
            lazy.reportFailure(
              "Preferences",
              `Unable to set preference ${preference}. Preference not allowed for security reasons.`
            );
            continue;
          }
        } else if (
          !allowedPrefixes.some(prefix => preference.startsWith(prefix))
        ) {
          lazy.reportFailure(
            "Preferences",
            `Unable to set preference ${preference}. Preference not allowed for stability reasons.`
          );
          continue;
        }
        if (typeof param[preference] != "object") {
          // Legacy policy preferences
          try {
            lazy.PoliciesUtils.setAndLockPref(preference, param[preference]);
          } catch (e) {
            // Keep going so that one bad preference doesn't discard the
            // preferences that come after it.
            lazy.reportFailure(
              "Preferences",
              lazy.describePreferenceFailure(preference, param[preference], e)
            );
          }
        } else {
          if (param[preference].Status == "clear") {
            Services.prefs.clearUserPref(preference);
            continue;
          }

          let prefBranch;
          if (param[preference].Status == "user") {
            prefBranch = Services.prefs;
          } else {
            prefBranch = Services.prefs.getDefaultBranch("");
          }

          try {
            switch (typeof param[preference].Value) {
              case "boolean":
                prefBranch.setBoolPref(preference, param[preference].Value);
                break;

              case "number":
                if (!Number.isInteger(param[preference].Value)) {
                  throw new Error(`Non-integer value for ${preference}`);
                }

                // This is ugly, but necessary. On Windows GPO and macOS
                // configs, booleans are converted to 0/1. In the previous
                // Preferences implementation, the schema took care of
                // automatically converting these values to booleans.
                // Since we allow arbitrary prefs now, we have to do
                // something different. See bug 1666836.
                if (
                  param[preference].Type == "number" ||
                  prefBranch.getPrefType(preference) == prefBranch.PREF_INT ||
                  ![0, 1].includes(param[preference].Value)
                ) {
                  prefBranch.setIntPref(preference, param[preference].Value);
                } else {
                  prefBranch.setBoolPref(preference, !!param[preference].Value);
                }
                break;

              case "string":
                prefBranch.setStringPref(preference, param[preference].Value);
                break;
            }
          } catch (e) {
            lazy.reportFailure(
              "Preferences",
              lazy.describePreferenceFailure(
                preference,
                param[preference].Value,
                e
              )
            );
          }

          if (param[preference].Status == "locked") {
            Services.prefs.lockPref(preference);
          }
        }
      }
    },
  };
}

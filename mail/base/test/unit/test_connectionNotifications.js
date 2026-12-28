/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use strict";

const { MockRegistrar } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistrar.sys.mjs"
);

let connectionNotifications;
let shownAlerts = 0;
let closedAlerts = 0;
let failShowing = false;
let failClosing = false;

add_setup(function () {
  const mockCid = MockRegistrar.register("@mozilla.org/alerts-service;1", {
    QueryInterface: ChromeUtils.generateQI(["nsIAlertsService"]),
    showAlert() {
      shownAlerts++;
      if (failShowing) {
        throw Components.Exception(
          "Notification unavailable",
          Cr.NS_ERROR_FAILURE
        );
      }
    },
    closeAlert() {
      closedAlerts++;
      if (failClosing) {
        throw Components.Exception(
          "Notification unavailable",
          Cr.NS_ERROR_FAILURE
        );
      }
    },
  });
  registerCleanupFunction(() => MockRegistrar.unregister(mockCid));

  ({ ConnectionNotifications: connectionNotifications } =
    ChromeUtils.importESModule(
      "resource:///modules/ConnectionNotifications.sys.mjs"
    ));
});

add_task(function test_connectionFailed() {
  shownAlerts = 0;
  failShowing = false;
  connectionNotifications.connectionFailed(
    "calendar",
    Cr.NS_ERROR_CONNECTION_REFUSED,
    "Calendar",
    "example.invalid"
  );
  Assert.equal(shownAlerts, 1, "The connection failure should show an alert");

  failShowing = true;
  connectionNotifications.connectionFailed(
    "calendar",
    Cr.NS_ERROR_CONNECTION_REFUSED,
    "Calendar",
    "example.invalid"
  );
  Assert.equal(
    shownAlerts,
    2,
    "The failed alert should not interrupt the caller"
  );
});

add_task(function test_connectionRestored() {
  closedAlerts = 0;
  failClosing = false;
  connectionNotifications.connectionRestored("calendar");
  Assert.equal(
    closedAlerts,
    1,
    "The restored connection should close the alert"
  );

  failClosing = true;
  connectionNotifications.connectionRestored("calendar");
  Assert.equal(
    closedAlerts,
    2,
    "The failed close should not interrupt the caller"
  );
});

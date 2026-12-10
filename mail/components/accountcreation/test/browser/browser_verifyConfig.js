/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { ServerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/ServerTestUtils.sys.mjs"
);
const { createServers, getCertificate, serverDefs } = ServerTestUtils;

const { IMAPServer } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/IMAPServer.sys.mjs"
);
const { NetworkTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/NetworkTestUtils.sys.mjs"
);
const { POP3Server } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/POP3Server.sys.mjs"
);
const { OAuth2TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/OAuth2TestUtils.sys.mjs"
);

const { OAuth2Module } = ChromeUtils.importESModule(
  "resource:///modules/OAuth2Module.sys.mjs"
);
const { ConfigVerifier } = ChromeUtils.importESModule(
  "resource:///modules/accountcreation/ConfigVerifier.sys.mjs"
);

const certOverrideService = Cc[
  "@mozilla.org/security/certoverride;1"
].getService(Ci.nsICertOverrideService);

const abortController = new AbortController();
const verifier = new ConfigVerifier(true, abortController.signal);

// Change this for more server debugging output. See Maild.sys.mjs for values.
const serverDebugLevel = 0;
let tlsCert, expiredCert;

add_setup(async function () {
  tlsCert = await getCertificate("valid");
  expiredCert = await getCertificate("expired");

  await createServers([
    serverDefs.imap.tls,
    serverDefs.imap.expiredTLS,
    { ...serverDefs.imap.oAuth, aliases: [["external.test", 143]] },
    serverDefs.pop3.tls,
    serverDefs.pop3.expiredTLS,
  ]);
});

registerCleanupFunction(async function () {
  NetworkTestUtils.clearProxy();

  // Some tests that open new windows confuse mochitest, which waits for a
  // focus event on the main window, and the test times out. If we focus a
  // different window (browser-harness.xhtml should be the only other window
  // at this point) then mochitest gets its focus event and the test ends.
  await SimpleTest.promiseFocus([...Services.wm.getEnumerator(null)][1]);
});

async function subtestWrongPassword({ type, port }) {
  const config = {
    incoming: {
      type,
      hostname: "test.test",
      port,
      socketType: Ci.nsMsgSocketType.SSL,
      auth: Ci.nsMsgAuthMethod.passwordCleartext,
      username: "user",
      password: "wrong password",
    },
    outgoing: {},
    identity: {
      emailAddress: "test@test.test",
    },
  };

  await Assert.rejects(
    verifier.verifyConfig(config),
    /Probably wrong configuration, username or password./,
    "verify should fail with the wrong password"
  );
}

async function subtestRightPassword({ type, port }) {
  const config = {
    incoming: {
      type,
      hostname: "test.test",
      port,
      socketType: Ci.nsMsgSocketType.SSL,
      auth: Ci.nsMsgAuthMethod.passwordCleartext,
      username: "user",
      password: "password",
    },
    outgoing: {},
    identity: {
      emailAddress: "test@test.test",
    },
  };

  Assert.ok(await verifier.verifyConfig(config));
}

async function subtestExpiredCertNoException({ type, port }) {
  const config = {
    incoming: {
      type,
      hostname: "expired.test.test",
      port,
      socketType: Ci.nsMsgSocketType.SSL,
      auth: Ci.nsMsgAuthMethod.passwordCleartext,
      username: "user",
      password: "password",
    },
    outgoing: {},
    identity: {
      emailAddress: "test@test.test",
    },
  };
  const dialogPromise = BrowserTestUtils.promiseAlertDialog(
    "cancel",
    "chrome://pippki/content/exceptionDialog.xhtml"
  );
  await Assert.rejects(
    verifier.verifyConfig(config),
    /Probably wrong configuration, username or password./,
    "verify should fail with an expired certificate"
  );
  await dialogPromise;
}

async function subtestExpiredCertException({ type, port }) {
  Services.fog.testResetFOG();

  const config = {
    incoming: {
      type,
      hostname: "expired.test.test",
      port,
      socketType: Ci.nsMsgSocketType.SSL,
      auth: Ci.nsMsgAuthMethod.passwordCleartext,
      username: "user",
      password: "password",
    },
    outgoing: {},
    identity: {
      emailAddress: "test@test.test",
    },
  };

  const dialogPromise = BrowserTestUtils.promiseAlertDialog(
    "extra1",
    "chrome://pippki/content/exceptionDialog.xhtml"
  );
  Assert.ok(await verifier.verifyConfig(config));
  await dialogPromise;

  Assert.ok(
    certOverrideService.hasMatchingOverride(
      "expired.test.test",
      port,
      {},
      expiredCert,
      {}
    ),
    "certificate exception should have been added"
  );

  certOverrideService.clearAllOverrides();

  const telemetryEvents = Glean.mail.certificateExceptionAdded.testGetValue();
  Assert.equal(telemetryEvents.length, 1);
  Assert.deepEqual(telemetryEvents[0].extra, {
    error_category: "SEC_ERROR_EXPIRED_CERTIFICATE",
    protocol: type,
    port,
    ui: "config-verifier",
  });
}

add_task(async function testIMAPWrongPassword() {
  await subtestWrongPassword({ type: "imap", port: 993 });
});

add_task(async function testIMAPRightPassword() {
  await subtestRightPassword({ type: "imap", port: 993 });
});

add_task(async function testIMAPExpiredCertNoException() {
  await subtestExpiredCertNoException({ type: "imap", port: 993 });
});

add_task(async function testIMAPExpiredCertException() {
  await subtestExpiredCertException({ type: "imap", port: 993 });
});

add_task(async function testPOP3WrongPassword() {
  await subtestWrongPassword({ type: "pop3", port: 995 });
});

add_task(async function testPOP3RightPassword() {
  await subtestRightPassword({ type: "pop3", port: 995 });
});

add_task(async function testPOP3ExpiredCertNoException() {
  await subtestExpiredCertNoException({ type: "pop3", port: 995 });
});

add_task(async function testPOP3ExpiredCertException() {
  await subtestExpiredCertException({ type: "pop3", port: 995 });
});

add_task(async function testIMAPCancelOAuth() {
  await OAuth2TestUtils.startServer();
  const abortable = new AbortController();
  const abortedVerifier = new ConfigVerifier(true, abortable.signal);
  const config = {
    incoming: {
      type: "imap",
      hostname: "test.test",
      port: 143,
      socketType: Ci.nsMsgSocketType.STARTTLS,
      auth: Ci.nsMsgAuthMethod.OAuth2,
      username: "user",
      password: "password",
    },
    outgoing: {},
    identity: {
      emailAddress: "test@test.test",
    },
  };
  const testAbort = new Error("Aborting for test");
  const oAuthModule = new OAuth2Module();
  oAuthModule.initFromHostname("test.test", "user", "imap");

  const promptPromise = OAuth2TestUtils.promiseOAuthWindow();
  const verificationPromise = abortedVerifier.verifyConfig(config);
  await promptPromise;
  Assert.ok(
    oAuthModule.hasPendingRequest,
    "Should have a pending prompt from this verification"
  );
  abortable.abort(testAbort);

  await Assert.rejects(
    verificationPromise,
    error => error === testAbort,
    "Should reject with abort reason"
  );

  Assert.ok(
    !oAuthModule.hasPendingRequest,
    "Should not have a pending prompt from this verification"
  );

  OAuth2TestUtils.forgetObjects();
  OAuth2TestUtils.stopServer();
});

/**
 * Tests that account setup starts a new sign-in in the external browser right
 * away, even if one for the same account just timed out.
 */
add_task(async function testIMAPOAuthAfterTimeout() {
  await OAuth2TestUtils.startServer();
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.oauth.externalTimeout", 1]],
  });
  const oAuthModule = new OAuth2Module();
  oAuthModule.initFromHostname("external.test", "user", "imap");
  const timedOutURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const timedOut = Promise.withResolvers();
  oAuthModule.getAccessToken({
    onSuccess: timedOut.resolve,
    onFailure: timedOut.reject,
  });
  await timedOutURL;
  await Assert.rejects(
    timedOut.promise,
    e => e == Cr.NS_ERROR_ABORT,
    "the sign-in should time out"
  );
  await SpecialPowers.popPrefEnv();

  const config = {
    incoming: {
      type: "imap",
      hostname: "external.test",
      port: 143,
      socketType: Ci.nsMsgSocketType.plain,
      auth: Ci.nsMsgAuthMethod.OAuth2,
      username: "user",
      password: "password",
    },
    outgoing: {},
    identity: {
      emailAddress: "user@external.test",
    },
  };
  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const verification = verifier.verifyConfig(config);
  await OAuth2TestUtils.submitOAuthURL(await externalOAuthURL, {
    expectedHint: "user",
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });
  Assert.ok(
    await verification,
    "account setup should not wait for the cooldown after a timeout"
  );

  OAuth2TestUtils.forgetObjects();
  OAuth2TestUtils.stopServer();
  await Services.logins.removeAllLoginsAsync();
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { OAuth2Module } = ChromeUtils.importESModule(
  "resource:///modules/OAuth2Module.sys.mjs"
);
const { OAuth2TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/OAuth2TestUtils.sys.mjs"
);
const { PromptTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PromptTestUtils.sys.mjs"
);
const { MockExternalProtocolService } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MockExternalProtocolService.sys.mjs"
);

let oAuth2Server;

const l10n = new Localization(["messenger/oauth.ftl"]);

/**
 * Collect the status updates sent through the feedback service.
 *
 * @returns {{statuses: object[], stop: Function}}
 */
function recordStatuses() {
  const statuses = [];
  const listener = event => {
    if ("meteors" in event.data) {
      statuses.push({
        statusMessage: event.data.statusMessage,
        meteors: event.data.meteors,
      });
    }
  };
  window.addEventListener("message", listener);
  return {
    statuses,
    stop: () => window.removeEventListener("message", listener),
  };
}

/**
 * Wait until the expected statuses have been reported in this order, ignoring
 * statuses reported by anything else.
 *
 * @param {object[]} statuses - Statuses collected by `recordStatuses`.
 * @param {object[]} expected
 */
async function waitForStatuses(statuses, expected) {
  await TestUtils.waitForCondition(
    () => {
      let found = 0;
      for (const { statusMessage, meteors } of statuses) {
        if (
          statusMessage == expected[found].statusMessage &&
          meteors == expected[found].meteors &&
          ++found == expected.length
        ) {
          return true;
        }
      }
      return false;
    },
    `statuses should include ${JSON.stringify(expected)} in order`
  );
}

add_setup(async () => {
  oAuth2Server = await OAuth2TestUtils.startServer();
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.oauth.useExternalBrowser", true]],
  });

  registerCleanupFunction(async () => {
    OAuth2TestUtils.forgetObjects();
    OAuth2TestUtils.stopServer();
    await Services.logins.removeAllLoginsAsync();
  });
});

add_task(async function test_promptBeforeReauth() {
  const loginInfo = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Ci.nsILoginInfo
  );
  loginInfo.init(
    "oauth://external.test",
    null,
    "test_mail",
    "julia@foo.invalid",
    "invalid_token",
    "",
    ""
  );
  await Services.logins.addLoginAsync(loginInfo);
  oAuth2Server.accessToken = "revoked_access_token_2";
  oAuth2Server.refreshToken = "invalid_token";
  oAuth2Server.rotateTokens = true;
  oAuth2Server.expiry = -3600;
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  OAuth2TestUtils.revokeToken(oAuth2Server.accessToken);
  oAuth2Server.accessToken = "access_token";
  oAuth2Server.refreshToken = "refresh_token";
  const shownPromise = PromptTestUtils.waitForPrompt(window, {
    modalType: Ci.nsIPromptService.MODAL_TYPE_WINDOW,
    promptType: "confirm",
  });
  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const deferred = Promise.withResolvers();

  module.getAccessToken({
    onSuccess: deferred.resolve,
    onFailure: deferred.reject,
  });

  info("Waiting for prompt...");
  const prompt = await shownPromise;

  Assert.stringContains(
    prompt.ui.infoBody.textContent,
    "julia@foo.invalid",
    "Should contain username in description"
  );
  Assert.stringContains(
    prompt.ui.infoBody.textContent,
    "oauth.test.test",
    "Should contain OAuth provider hostname in description"
  );
  Assert.greater(
    prompt.ui.infoTitle.textContent.length,
    0,
    "Title should be a non-empty string"
  );

  await PromptTestUtils.handlePrompt(prompt, { buttonNumClick: 0 });

  const url = await externalOAuthURL;
  await OAuth2TestUtils.submitOAuthURL(url, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });
  info("Submitted OAuth request...");
  const result = await deferred.promise;
  Assert.ok(result, "Should get a token");

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
  oAuth2Server.rotateTokens = false;
  oAuth2Server.expiry = 0;
});

add_task(async function test_promptBeforeReauthRejected() {
  const loginInfo = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Ci.nsILoginInfo
  );
  loginInfo.init(
    "oauth://external.test",
    null,
    "test_mail",
    "julia@foo.invalid",
    "invalid_token",
    "",
    ""
  );
  await Services.logins.addLoginAsync(loginInfo);
  oAuth2Server.accessToken = "revoked_access_token_2";
  oAuth2Server.refreshToken = "invalid_token";
  oAuth2Server.rotateTokens = true;
  oAuth2Server.expiry = -3600;
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  OAuth2TestUtils.revokeToken(oAuth2Server.accessToken);
  oAuth2Server.accessToken = "access_token";
  oAuth2Server.refreshToken = "refresh_token";
  const shownPromise = PromptTestUtils.waitForPrompt(window, {
    modalType: Ci.nsIPromptService.MODAL_TYPE_WINDOW,
    promptType: "confirm",
  });
  const deferred = Promise.withResolvers();

  module.getAccessToken({
    onSuccess: deferred.resolve,
    onFailure: deferred.reject,
  });

  info("Waiting for prompt...");
  const prompt = await shownPromise;

  Assert.stringContains(
    prompt.ui.infoBody.textContent,
    "julia@foo.invalid",
    "Should contain username in description"
  );
  Assert.stringContains(
    prompt.ui.infoBody.textContent,
    "oauth.test.test",
    "Should contain OAuth provider hostname in description"
  );
  Assert.greater(
    prompt.ui.infoTitle.textContent.length,
    0,
    "Title should be a non-empty string"
  );

  const failure = deferred.promise.catch(error => error);
  await PromptTestUtils.handlePrompt(prompt, { buttonNumClick: 1 });
  Assert.equal(await failure, Cr.NS_ERROR_ABORT, "Should reject with an abort");

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
  oAuth2Server.rotateTokens = false;
  oAuth2Server.expiry = 0;
});

add_task(async function test_restoresWindowAndReturnsFocus() {
  await SimpleTest.promiseFocus(window);
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );

  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const deferred = Promise.withResolvers();
  Assert.equal(
    Services.focus.activeWindow,
    window,
    "OAuth request should come from our window"
  );
  module.getAccessToken({
    onSuccess: deferred.resolve,
    onFailure: deferred.reject,
  });

  const url = await externalOAuthURL;
  Assert.notEqual(window.windowState, window.STATE_MINIMIZED);
  window.minimize();
  info("Waiting for minimize...");
  await TestUtils.waitForCondition(
    () => window.document.hidden && Services.focus.activeWindow != window,
    "window should be minimized and lose focus"
  );

  const otherWindows = new Set();
  while (Services.focus.activeWindow) {
    info("Cleaning up focus on another window...");
    const otherWindow = Services.focus.activeWindow;
    otherWindows.add(otherWindow);
    otherWindow.minimize();
    await TestUtils.waitForCondition(
      () =>
        otherWindow.document.hidden &&
        Services.focus.activeWindow != otherWindow,
      "other window should be minimized and lose focus"
    );
  }

  Assert.notEqual(Services.focus.activeWindow, window, "Should lose focus");
  await OAuth2TestUtils.submitOAuthURL(url, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });

  const result = await deferred.promise;
  info("Waiting for focus... " + window.windowState);
  await TestUtils.waitForCondition(
    () => !window.document.hidden,
    "Wait for window to be visible"
  );

  Assert.ok(result, "Should get a token");
  Assert.equal(
    Services.focus.activeWindow,
    window,
    "Should return focus to our window"
  );
  Assert.notEqual(
    window.windowState,
    window.STATE_MINIMIZED,
    "Window should no longer be minimized"
  );

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();

  // Restore all the windows
  for (const otherWindow of otherWindows) {
    const focusReturned = BrowserTestUtils.waitForEvent(otherWindow, "focus");
    otherWindow.restore();
    await focusReturned;
  }
  await SimpleTest.promiseFocus(window);
}).skip(Services.env.get("MOZ_HEADLESS")); // Headless windows can't be minimized.

add_task(async function test_handlesFocusRetained() {
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );

  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const deferred = Promise.withResolvers();
  Assert.equal(
    Services.focus.activeWindow,
    window,
    "OAuth request should come from our window"
  );
  module.getAccessToken({
    onSuccess: deferred.resolve,
    onFailure: deferred.reject,
  });

  const url = await externalOAuthURL;
  Assert.notEqual(window.windowState, window.STATE_MINIMIZED);
  Assert.equal(Services.focus.activeWindow, window, "Should still have focus");
  await OAuth2TestUtils.submitOAuthURL(url, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });

  const result = await deferred.promise;

  Assert.ok(result, "Should get a token");
  Assert.equal(
    Services.focus.activeWindow,
    window,
    "Should retain focus to our window"
  );
  Assert.notEqual(
    window.windowState,
    window.STATE_MINIMIZED,
    "Window should not be minimized"
  );

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
});

add_task(async function test_pendingSignInDoesNotBlockOtherProviders() {
  const loginInfo = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Ci.nsILoginInfo
  );
  loginInfo.init(
    "oauth://test.test",
    null,
    "test_scope",
    "user@test.test",
    "refresh_token",
    "",
    ""
  );
  await Services.logins.addLoginAsync(loginInfo);

  const pendingModule = new OAuth2Module();
  Assert.ok(
    pendingModule.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const pending = Promise.withResolvers();
  pendingModule.getAccessToken({
    onSuccess: pending.resolve,
    onFailure: pending.reject,
  });
  const url = await externalOAuthURL;

  const otherModule = new OAuth2Module();
  Assert.ok(
    otherModule.initFromHostname("mochi.test", "user@test.test", "imap")
  );
  const other = Promise.withResolvers();
  otherModule.getAccessToken({
    onSuccess: other.resolve,
    onFailure: other.reject,
  });
  Assert.equal(
    await other.promise,
    "access_token",
    "another provider should get a token while a sign-in is pending"
  );

  await OAuth2TestUtils.submitOAuthURL(url, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });
  Assert.ok(await pending.promise, "the pending sign-in should still complete");

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
});

add_task(
  async function test_pendingSignInDoesNotBlockValidTokenOfSameProvider() {
    const previousExpiry = oAuth2Server.expiry;
    oAuth2Server.expiry = 3600;
    try {
      const loginInfo = Cc[
        "@mozilla.org/login-manager/loginInfo;1"
      ].createInstance(Ci.nsILoginInfo);
      loginInfo.init(
        "oauth://external.test",
        null,
        "test_mail",
        "bob@foo.invalid",
        "refresh_token",
        "",
        ""
      );
      await Services.logins.addLoginAsync(loginInfo);

      const signedInModule = new OAuth2Module();
      Assert.ok(
        signedInModule.initFromHostname(
          "external.test",
          "bob@foo.invalid",
          "imap"
        )
      );
      const getToken = () =>
        new Promise((resolve, reject) =>
          signedInModule.getAccessToken({
            onSuccess: resolve,
            onFailure: reject,
          })
        );
      Assert.equal(await getToken(), "access_token", "should get a token");

      const pendingModule = new OAuth2Module();
      Assert.ok(
        pendingModule.initFromHostname(
          "external.test",
          "julia@foo.invalid",
          "imap"
        )
      );
      const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
      const pending = Promise.withResolvers();
      pendingModule.getAccessToken({
        onSuccess: pending.resolve,
        onFailure: pending.reject,
      });
      const url = await externalOAuthURL;

      Assert.equal(
        await getToken(),
        "access_token",
        "an account with a valid token should get it while another account of the same provider is signing in"
      );

      await OAuth2TestUtils.submitOAuthURL(url, {
        expectedScope: "test_mail",
        username: "user",
        password: "password",
      });
      Assert.ok(
        await pending.promise,
        "the pending sign-in should still complete"
      );
    } finally {
      oAuth2Server.expiry = previousExpiry;
      OAuth2TestUtils.forgetObjects();
      await Services.logins.removeAllLoginsAsync();
    }
  }
);

add_task(async function test_signInStatus() {
  const { statuses, stop } = recordStatuses();
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const deferred = Promise.withResolvers();
  module.getAccessToken({
    onSuccess: deferred.resolve,
    onFailure: deferred.reject,
  });

  const url = await externalOAuthURL;
  await OAuth2TestUtils.submitOAuthURL(url, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });
  Assert.ok(await deferred.promise, "should get a token");
  await waitForStatuses(statuses, [
    {
      statusMessage: await l10n.formatValue("oauth-waiting-for-browser", {
        username: "julia@foo.invalid",
      }),
      meteors: "start-meteors",
    },
    {
      statusMessage: await l10n.formatValue("oauth-signed-in", {
        username: "julia@foo.invalid",
      }),
      meteors: "stop-meteors",
    },
  ]);
  stop();

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
});

add_task(async function test_signInTimesOut() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.oauth.externalTimeout", 1]],
  });
  const { statuses, stop } = recordStatuses();
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const deferred = Promise.withResolvers();
  module.getAccessToken({
    onSuccess: deferred.resolve,
    onFailure: deferred.reject,
  });
  await externalOAuthURL;

  await Assert.rejects(
    deferred.promise,
    e => e == Cr.NS_ERROR_ABORT,
    "the sign-in should fail when it times out"
  );
  await waitForStatuses(statuses, [
    {
      statusMessage: await l10n.formatValue("oauth-waiting-for-browser", {
        username: "julia@foo.invalid",
      }),
      meteors: "start-meteors",
    },
    {
      statusMessage: await l10n.formatValue("oauth-sign-in-timed-out", {
        username: "julia@foo.invalid",
      }),
      meteors: "stop-meteors",
    },
  ]);
  stop();

  MockExternalProtocolService.init();
  await Assert.rejects(
    module._oauth.connect(true, false),
    /Sign-in paused/,
    "a new sign-in should be refused during the cooldown after a timeout"
  );
  // A rejected refresh token shouldn't start a new sign-in either.
  module._oauth.refreshToken = "invalid_token";
  await Assert.rejects(
    module._oauth.connect(true, false),
    /invalid_grant/,
    "a rejected refresh token should not start a sign-in during the cooldown"
  );
  // Fails if the browser was opened again.
  MockExternalProtocolService.cleanup();

  const server = MailServices.accounts.createIncomingServer(
    "julia@foo.invalid",
    "external.test",
    "imap"
  );
  server.authMethod = Ci.nsMsgAuthMethod.OAuth2;
  OAuth2Module.resetSignIn(server);
  MailServices.accounts.removeIncomingServer(server, false);
  const restartedURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const restarted = Promise.withResolvers();
  module.getAccessToken({
    onSuccess: restarted.resolve,
    onFailure: restarted.reject,
  });
  await OAuth2TestUtils.submitOAuthURL(await restartedURL, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });
  Assert.ok(
    await restarted.promise,
    "a sign-in the user asked for should not wait for the cooldown"
  );

  await SpecialPowers.popPrefEnv();
  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
});

add_task(async function test_resetPendingSignIn() {
  // Replacing a waiting sign-in shouldn't depend on the timeout.
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.oauth.externalTimeout", 0]],
  });
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  const firstURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const first = Promise.withResolvers();
  module.getAccessToken({ onSuccess: first.resolve, onFailure: first.reject });
  await firstURL;

  module.resetSignIn();
  await Assert.rejects(
    first.promise,
    e => e == Cr.NS_ERROR_ABORT,
    "the waiting sign-in should be cancelled"
  );

  const secondURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const second = Promise.withResolvers();
  module.getAccessToken({
    onSuccess: second.resolve,
    onFailure: second.reject,
  });
  await OAuth2TestUtils.submitOAuthURL(await secondURL, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });
  Assert.ok(await second.promise, "the new sign-in should complete");

  await SpecialPowers.popPrefEnv();
  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
});

add_task(async function test_declinedSignInPauses() {
  const module = new OAuth2Module();
  Assert.ok(
    module.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const deferred = Promise.withResolvers();
  module.getAccessToken({
    onSuccess: deferred.resolve,
    onFailure: deferred.reject,
  });

  // Redirect back with an error, like the provider does when the user cancels.
  const authURL = new URL(await externalOAuthURL);
  const redirect = new URL(authURL.searchParams.get("redirect_uri"));
  redirect.searchParams.set("error", "access_denied");
  redirect.searchParams.set("state", authURL.searchParams.get("state"));
  await fetch(redirect);
  await Assert.rejects(
    deferred.promise,
    e => e == Cr.NS_ERROR_ABORT,
    "the declined sign-in should fail"
  );

  MockExternalProtocolService.init();
  await Assert.rejects(
    module._oauth.connect(true, false),
    /Sign-in paused/,
    "no new sign-in should start right after the user declined one"
  );
  // Fails if the browser was opened again.
  MockExternalProtocolService.cleanup();

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
});

add_task(async function test_joinPendingSignIn() {
  const first = new OAuth2Module();
  Assert.ok(
    first.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  const externalOAuthURL = OAuth2TestUtils.promiseExternalOAuthURL();
  const firstToken = Promise.withResolvers();
  first.getAccessToken({
    onSuccess: firstToken.resolve,
    onFailure: firstToken.reject,
  });
  const url = await externalOAuthURL;

  // Like a parallel Exchange Autodiscover request for the same account.
  const second = new OAuth2Module();
  Assert.ok(
    second.initFromHostname("external.test", "julia@foo.invalid", "imap")
  );
  Assert.ok(
    second.hasPendingRequest,
    "the sign-in waiting in the browser should be pending for another module"
  );
  const secondToken = Promise.withResolvers();
  second.getAccessToken({
    onSuccess: secondToken.resolve,
    onFailure: secondToken.reject,
  });

  MockExternalProtocolService.init();
  await OAuth2TestUtils.submitOAuthURL(url, {
    expectedScope: "test_mail",
    username: "user",
    password: "password",
  });
  Assert.ok(await firstToken.promise, "the first request should get a token");
  Assert.ok(
    await secondToken.promise,
    "the second request should get a token from the same sign-in"
  );
  // Fails if the browser was opened again.
  MockExternalProtocolService.cleanup();

  OAuth2TestUtils.forgetObjects();
  await Services.logins.removeAllLoginsAsync();
});

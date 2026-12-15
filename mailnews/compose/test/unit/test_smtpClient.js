/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

const { AlertTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/AlertTestUtils.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
const { SmtpAuthenticator } = ChromeUtils.importESModule(
  "resource:///modules/MailAuthenticator.sys.mjs"
);
const { SMTP_OAUTH2_handler } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/Smtpd.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const l10n = new Localization(["messenger/messageSend.ftl"], true);

const server = setupServerDaemon();
server.start();
registerCleanupFunction(() => {
  server.stop();
});

/**
 * Sends a test message.
 *
 * @param {nsIMsgOutgoingServer} smtpServer - The server to send with.
 * @param {nsIMsgIdentity} identity - The identity of the sender.
 * @returns {Promise<void>} Resolves when the message is sent. If sending fails,
 *   rejects with an `Error` that has the error message, and the status as its
 *   `cause`.
 */
function sendMessage(smtpServer, identity) {
  const { promise, resolve, reject } = Promise.withResolvers();
  smtpServer.sendMailMessage(
    do_get_file("data/message1.eml"),
    MailServices.headerParser.parseEncodedHeaderW("to@example.invalid"),
    [],
    identity,
    identity.email,
    null,
    null,
    false,
    "<message@example.invalid>",
    {
      onSendStart() {},
      onSendStop(serverURI, status, secInfo, errorMessage) {
        if (status == Cr.NS_OK) {
          resolve();
        } else {
          reject(new Error(errorMessage, { cause: status }));
        }
      },
    }
  );
  return promise;
}

/**
 * Test sending is aborted when alwaysSTARTTLS is set, but the server doesn't
 * support STARTTLS.
 */
add_task(async function testAbort() {
  server.resetTest();
  const smtpServer = getBasicSmtpServer(server.port);
  const identity = getSmtpIdentity("identity@foo.invalid", smtpServer);
  // Set to always use STARTTLS.
  smtpServer.socketType = Ci.nsMsgSocketType.alwaysSTARTTLS;

  do_test_pending();

  const listener = {
    onSendStart() {},
    onSendStop(serverUri, status) {
      Assert.equal(status, Cr.NS_ERROR_FAILURE);
      do_test_finished();
    },
  };

  const messageId = Cc["@mozilla.org/messengercompose/computils;1"]
    .createInstance(Ci.nsIMsgCompUtils)
    .msgGenerateMessageId(identity, null);

  // Send a message.
  const testFile = do_get_file("data/message1.eml");
  smtpServer.sendMailMessage(
    testFile,
    MailServices.headerParser.parseEncodedHeaderW("to@foo.invalid"),
    [],
    identity,
    "from@foo.invalid",
    null,
    null,
    false,
    messageId,
    listener
  );
  server.performTest();
});

/**
 * Test that a client uses the current `socketType` of the server for the next
 * message, with an open connection and with a new one.
 */
add_task(async function testSocketTypeChange() {
  for (const { label, messagesPerConnection, connections } of [
    { label: "open connection", messagesPerConnection: 10, connections: 1 },
    { label: "new connection", messagesPerConnection: 1, connections: 2 },
  ]) {
    info(`Testing with ${label}`);
    const plainServer = setupServerDaemon();
    plainServer.start();
    registerCleanupFunction(() => plainServer.stop());

    const smtpServer = getBasicSmtpServer(plainServer.port);
    registerCleanupFunction(() => smtpServer.closeCachedConnections());
    smtpServer.socketType = Ci.nsMsgSocketType.plain;
    Services.prefs.setIntPref(
      `mail.smtpserver.${smtpServer.key}.max_messages_per_connection`,
      messagesPerConnection
    );
    const identity = getSmtpIdentity("identity@foo.invalid", smtpServer);

    const countCommands = name =>
      [plainServer.playTransaction()]
        .flat()
        .flatMap(transaction => transaction.them)
        .filter(command => command.startsWith(name)).length;

    await sendMessage(smtpServer, identity);
    await sendMessage(smtpServer, identity);
    Assert.equal(
      countCommands("EHLO"),
      connections,
      `${label}: the first two messages should use ${connections} connection(s)`
    );

    // The server doesn't support STARTTLS.
    smtpServer.socketType = Ci.nsMsgSocketType.alwaysSTARTTLS;
    await Assert.rejects(
      sendMessage(smtpServer, identity),
      err => err.cause == Cr.NS_ERROR_FAILURE,
      `${label}: sending should fail after the change to alwaysSTARTTLS`
    );
    Assert.equal(
      countCommands("EHLO"),
      connections + 1,
      `${label}: the client should make a new connection after the change`
    );
    Assert.equal(
      countCommands("MAIL"),
      2,
      `${label}: the client should not start to send the third message`
    );
  }
});

/**
 * Test that changing the hostname or port opens a new SMTP connection.
 */
add_task(async function test_serverEndpointChange() {
  const firstServer = setupServerDaemon();
  firstServer.start();
  registerCleanupFunction(() => firstServer.stop());
  const secondServer = setupServerDaemon();
  secondServer.start();
  registerCleanupFunction(() => secondServer.stop());

  const smtpServer = getBasicSmtpServer(firstServer.port);
  registerCleanupFunction(() => smtpServer.closeCachedConnections());
  const identity = getSmtpIdentity("sender@example.invalid", smtpServer);
  const messagesPerConnection = srv =>
    [srv.playTransaction()]
      .flat()
      .map(transaction => transaction.them.filter(cmd => cmd == "DATA").length);

  await sendMessage(smtpServer, identity);
  smtpServer.hostname = "LOCALHOST";
  await sendMessage(smtpServer, identity);
  Assert.deepEqual(
    messagesPerConnection(firstServer),
    [2],
    "Changing only the hostname case should reuse the connection"
  );

  smtpServer.hostname = "127.0.0.1";
  await sendMessage(smtpServer, identity);
  Assert.deepEqual(
    messagesPerConnection(firstServer),
    [2, 1],
    "Changing the hostname should open a new connection to the same port"
  );

  smtpServer.port = secondServer.port;
  await sendMessage(smtpServer, identity);
  Assert.deepEqual(
    messagesPerConnection(firstServer),
    [2, 1],
    "The first server should receive no more messages after the port changes"
  );
  Assert.deepEqual(
    messagesPerConnection(secondServer),
    [1],
    "The server on the new port should receive the next message"
  );
});

/**
 * Test that changing the username or authentication method starts a new
 * SMTP session.
 */
add_task(async function test_authSettingsChange() {
  let credentials = { username: "testuser", password: "testpassword" };
  const authServer = setupServerDaemon(d => {
    const handler = new SMTP_RFC2821_handler(d, credentials);
    handler.kAuthRequired = true;
    handler.kAuthSchemes = ["PLAIN", "CRAM-MD5"];
    handler.resetTest();
    return handler;
  });
  authServer.start();
  registerCleanupFunction(() => authServer.stop());

  const smtpServer = getBasicSmtpServer(authServer.port);
  registerCleanupFunction(() => smtpServer.closeCachedConnections());
  smtpServer.username = credentials.username;
  smtpServer.password = credentials.password;
  smtpServer.authMethod = Ci.nsMsgAuthMethod.passwordCleartext;
  const identity = getSmtpIdentity("identity@foo.invalid", smtpServer);

  const authCommands = () =>
    [authServer.playTransaction()]
      .flat()
      .map(transaction =>
        transaction.them.find(cmd => cmd.startsWith("AUTH "))
      );
  const plainLogin = ({ username, password }) =>
    `AUTH PLAIN ${AuthPLAIN.encodeLine(username, password)}`;

  const firstLogin = plainLogin(credentials);
  await sendMessage(smtpServer, identity);
  await sendMessage(smtpServer, identity);
  Assert.deepEqual(
    authCommands(),
    [firstLogin],
    "Unchanged settings should reuse the authenticated connection"
  );

  credentials = { username: "otheruser", password: "otherpassword" };
  smtpServer.username = credentials.username;
  smtpServer.password = credentials.password;
  const secondLogin = plainLogin(credentials);
  await sendMessage(smtpServer, identity);
  Assert.deepEqual(
    authCommands(),
    [firstLogin, secondLogin],
    "Changing the username should authenticate as the new user on a new connection"
  );

  smtpServer.authMethod = Ci.nsMsgAuthMethod.passwordEncrypted;
  await sendMessage(smtpServer, identity);
  Assert.deepEqual(
    authCommands(),
    [firstLogin, secondLogin, "AUTH CRAM-MD5"],
    "Changing the authentication method should replace the open connection"
  );
});

/**
 * Test that changing to an authentication method that the server doesn't
 * support reports this, instead of asking for a new password.
 */
add_task(async function test_unsupportedAuthMethodAfterChange() {
  const confirmExPS = sinon.stub().returns(1); // Cancel.
  AlertTestUtils.register({ confirmExPS });

  try {
    const credentials = { username: "testuser", password: "testpassword" };
    const authServer = setupServerDaemon(d => {
      const handler = new SMTP_RFC2821_handler(d, credentials);
      handler.kAuthRequired = true;
      handler.kAuthSchemes = ["PLAIN"];
      handler.resetTest();
      return handler;
    });
    authServer.start();
    registerCleanupFunction(() => authServer.stop());

    const smtpServer = getBasicSmtpServer(authServer.port);
    registerCleanupFunction(() => smtpServer.closeCachedConnections());
    smtpServer.username = credentials.username;
    smtpServer.password = credentials.password;
    smtpServer.authMethod = Ci.nsMsgAuthMethod.passwordCleartext;
    const identity = getSmtpIdentity("sender@example.invalid", smtpServer);

    await sendMessage(smtpServer, identity);

    smtpServer.authMethod = Ci.nsMsgAuthMethod.passwordEncrypted;
    const expectedError = l10n.formatValueSync(
      "smtp-auth-hint-encrypt-to-plain-no-ssl",
      { hostname: "localhost" }
    );
    await Assert.rejects(
      sendMessage(smtpServer, identity),
      err => err.message == expectedError,
      "The error should say that the server doesn't support encrypted passwords"
    );
    Assert.equal(
      confirmExPS.callCount,
      0,
      "The user should not be asked what to do about a failed login"
    );
  } finally {
    AlertTestUtils.cleanup();
  }
});

/**
 * Test that the OAuth2 recovery continues without a password prompt when the
 * server closes the new connection before authentication starts.
 */
add_task(async function test_oAuth2RecoveryWithDroppedReconnect() {
  const sandbox = sinon.createSandbox();
  const confirmExPS = sinon.stub().returns(1); // Cancel.
  AlertTestUtils.register({ confirmExPS });
  try {
    sandbox
      .stub(SmtpAuthenticator.prototype, "getOAuthToken")
      .resolves("token");
    const clearAccessToken = sandbox.stub();
    sandbox
      .stub(SmtpAuthenticator.prototype, "getOAuthModule")
      .returns({ clearAccessToken });
    const forgetPassword = sandbox.stub(
      SmtpAuthenticator.prototype,
      "forgetPassword"
    );

    const firstSession = [
      "EHLO test",
      "CLIENTID UUID test",
      "AUTH XOAUTH2 token",
    ];
    for (const [command, laterSession] of [
      ["EHLO", ["EHLO test"]],
      ["CLIENTID", ["EHLO test", "CLIENTID UUID test"]],
    ]) {
      info(`Testing with connections dropped after ${command}`);
      sandbox.resetHistory();
      confirmExPS.resetHistory();

      // Close the first connection in response to AUTH, and later ones in response
      // to `command`.
      let isFirst = true;
      const authServer = setupServerDaemon(d => {
        const handler = new SMTP_OAUTH2_handler(d);
        handler[isFirst ? "AUTH" : command] = () => {
          handler.closing = true;
          // The client ignores this incomplete multiline reply.
          return "421-closing";
        };
        isFirst = false;
        return handler;
      });
      authServer.start();
      registerCleanupFunction(() => authServer.stop());

      const smtpServer = getBasicSmtpServer(authServer.port);
      registerCleanupFunction(() => smtpServer.closeCachedConnections());
      smtpServer.authMethod = Ci.nsMsgAuthMethod.OAuth2;
      Services.prefs.setBoolPref(
        `mail.smtpserver.${smtpServer.key}.clientidEnabled`,
        true
      );
      smtpServer.QueryInterface(Ci.nsISmtpServer).clientid = "test";
      const identity = getSmtpIdentity("sender@example.invalid", smtpServer);

      const expectedError = l10n.formatValueSync(
        "smtp-auth-oauth2-failure-no-response",
        { hostname: "localhost" }
      );
      await Assert.rejects(
        sendMessage(smtpServer, identity),
        err => err.message == expectedError,
        `${command}: the error should say that the OAuth2 login failed`
      );
      Assert.equal(
        confirmExPS.callCount,
        0,
        `${command}: the user should not be asked for a password`
      );
      Assert.equal(
        clearAccessToken.callCount,
        1,
        `${command}: the client should retry with a new access token once`
      );
      Assert.equal(
        forgetPassword.callCount,
        1,
        `${command}: the client should retry with a new login once`
      );
      Assert.deepEqual(
        authServer.playTransaction().map(transaction => transaction.them),
        [firstSession, laterSession, laterSession],
        `${command}: the client should connect once per attempt`
      );
    }
  } finally {
    sandbox.restore();
    AlertTestUtils.cleanup();
  }
});

/**
 * Test client identity extension works.
 */
add_task(async function testClientIdentityExtension() {
  server.resetTest();
  const smtpServer = getBasicSmtpServer(server.port);
  const identity = getSmtpIdentity("identity@foo.invalid", smtpServer);
  // Enable and set clientid to the smtp server.
  Services.prefs.setBoolPref(
    `mail.smtpserver.${smtpServer.key}.clientidEnabled`,
    true
  );
  smtpServer.QueryInterface(Ci.nsISmtpServer).clientid = "uuid-111";

  // Send a message.
  const messageId = Cc["@mozilla.org/messengercompose/computils;1"]
    .createInstance(Ci.nsIMsgCompUtils)
    .msgGenerateMessageId(identity, null);

  const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
  const testFile = do_get_file("data/message1.eml");
  smtpServer.sendMailMessage(
    testFile,
    MailServices.headerParser.parseEncodedHeaderW("to@foo.invalid"),
    [],
    identity,
    "from@foo.invalid",
    null,
    null,
    false,
    messageId,
    listener
  );

  await listener.promise;

  // Check CLIENTID command is sent.
  const transaction = server.playTransaction();
  do_check_transaction(transaction, [
    "EHLO test",
    "CLIENTID UUID uuid-111",
    "MAIL FROM:<from@foo.invalid> BODY=8BITMIME SIZE=159",
    "RCPT TO:<to@foo.invalid>",
    "DATA",
  ]);
});

/**
 * Test that a non-ASCII username and password reach the server UTF-8 encoded.
 */
add_task(async function testNonAsciiAuth() {
  const kUsername = "üser€";
  const kPassword = "päss€";

  for (const scheme of ["PLAIN", "LOGIN", "CRAM-MD5"]) {
    const authServer = setupServerDaemon(d => {
      const handler = new SMTP_RFC2821_handler(d);
      handler.kUsername = kUsername;
      handler.kPassword = kPassword;
      handler.kAuthRequired = true;
      handler.kAuthSchemes = [scheme];
      return handler;
    });
    authServer.start();
    registerCleanupFunction(() => authServer.stop());

    const smtpServer = getBasicSmtpServer(authServer.port);
    registerCleanupFunction(() => smtpServer.closeCachedConnections());
    smtpServer.authMethod =
      scheme == "CRAM-MD5"
        ? Ci.nsMsgAuthMethod.passwordEncrypted
        : Ci.nsMsgAuthMethod.passwordCleartext;
    smtpServer.username = kUsername;
    smtpServer.password = kPassword;
    const identity = getSmtpIdentity("identity@foo.invalid", smtpServer);

    const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
    smtpServer.sendMailMessage(
      do_get_file("data/message1.eml"),
      MailServices.headerParser.parseEncodedHeaderW("to@foo.invalid"),
      [],
      identity,
      "from@foo.invalid",
      null,
      null,
      false,
      `<${scheme}@foo.invalid>`,
      listener
    );

    await listener.promise;

    // Reaching DATA means the server accepted the credentials it decoded.
    do_check_transaction(authServer.playTransaction(), [
      "EHLO test",
      scheme == "PLAIN"
        ? `AUTH PLAIN ${AuthPLAIN.encodeLine(kUsername, kPassword)}`
        : `AUTH ${scheme}`,
      "MAIL FROM:<from@foo.invalid> BODY=8BITMIME SIZE=159",
      "RCPT TO:<to@foo.invalid>",
      "DATA",
    ]);
  }
});

/**
 * Test that when To and Cc/Bcc contain the same address, should send only
 * one RCPT TO per address.
 */
add_task(async function testDeduplicateRecipients() {
  server.resetTest();
  const smtpServer = getBasicSmtpServer(server.port);
  const identity = getSmtpIdentity("identity@foo.invalid", smtpServer);

  // Send a message, notice to1 appears twice in the recipients argument.
  const messageId = Cc["@mozilla.org/messengercompose/computils;1"]
    .createInstance(Ci.nsIMsgCompUtils)
    .msgGenerateMessageId(identity, null);

  const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
  const testFile = do_get_file("data/message1.eml");
  smtpServer.sendMailMessage(
    testFile,
    MailServices.headerParser.parseEncodedHeaderW(
      "to1@foo.invalid,to2@foo.invalid,to1@foo.invalid"
    ),
    [],
    identity,
    "from@foo.invalid",
    null,
    null,
    false,
    messageId,
    listener
  );

  await listener.promise;

  // Check only one RCPT TO is sent for to1.
  const transaction = server.playTransaction();
  do_check_transaction(transaction, [
    "EHLO test",
    "MAIL FROM:<from@foo.invalid> BODY=8BITMIME SIZE=159",
    "RCPT TO:<to1@foo.invalid>",
    "RCPT TO:<to2@foo.invalid>",
    "DATA",
  ]);
});

/**
 * Test that each queued send receives its own terminal status on connection
 * failure.
 */
add_task(async function testQueuedSendErrors() {
  const failedServer = setupServerDaemon();
  failedServer.start();
  registerCleanupFunction(() => failedServer.stop());

  const smtpServer = getBasicSmtpServer(failedServer.port);
  const identity = getSmtpIdentity("sender@example.invalid", smtpServer);

  // One client makes the second send wait. Limiting each connection to a
  // single message makes the client QUIT and release its connection as part
  // of completing the first send, so the later sends deterministically open
  // fresh connections to the stopped server instead of reusing a pooled
  // connection or racing a delayed QUIT timer.
  Services.prefs.setIntPref(
    "mail.smtpserver.default.max_cached_connections",
    1
  );
  Services.prefs.setIntPref(
    "mail.smtpserver.default.max_messages_per_connection",
    1
  );

  const send = label => {
    let resolveSendStop;
    const sendStopPromise = new Promise(resolve => {
      resolveSendStop = resolve;
    });
    const listener = {
      onSendStart() {},
      onSendStop(uri, status) {
        resolveSendStop({ label, status });
      },
    };
    smtpServer.sendMailMessage(
      do_get_file("data/message1.eml"),
      MailServices.headerParser.parseEncodedHeaderW(
        "recipient@example.invalid"
      ),
      [],
      identity,
      "sender@example.invalid",
      null,
      null,
      false,
      `<${label}@example.invalid>`,
      listener
    );
    return sendStopPromise;
  };

  const { status: firstStatus } = await send("first");
  Assert.equal(firstStatus, Cr.NS_OK, "first send should succeed");

  failedServer.stop();

  const results = await Promise.all([send("second"), send("third")]);
  Assert.deepEqual(
    results.map(({ label }) => label).sort(),
    ["second", "third"],
    "each queued send should receive a terminal status"
  );
  for (const { label, status } of results) {
    Assert.equal(
      status,
      Cr.NS_ERROR_CONNECTION_REFUSED,
      `${label} send should fail with a connection error`
    );
  }
});

/**
 * A failed 4xx retry must not disable retry for later messages on the client.
 */
add_task(async function testTransientFailureRetryPerMessage() {
  let mailAttempts = 0;
  const transientServer = setupServerDaemon(d => {
    /**
     *
     */
    class Handler extends SMTP_RFC2821_handler {
      MAIL() {
        mailAttempts++;
        return "451 Requested action aborted: local error in processing";
      }
    }
    return new Handler(d);
  });
  transientServer.start();
  registerCleanupFunction(() => transientServer.stop());

  const smtpServer = getBasicSmtpServer(transientServer.port);
  const identity = getSmtpIdentity("sender@example.invalid", smtpServer);

  const send = () => {
    const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
    smtpServer.sendMailMessage(
      do_get_file("data/message1.eml"),
      MailServices.headerParser.parseEncodedHeaderW(
        "recipient@example.invalid"
      ),
      [],
      identity,
      "sender@example.invalid",
      null,
      null,
      false,
      `<msg-${mailAttempts}@example.invalid>`,
      listener
    );
    return listener.promise.catch(() => {});
  };

  await send();
  const afterFirst = mailAttempts;
  Assert.equal(afterFirst, 2, "first message is tried twice");

  await send();
  Assert.equal(
    mailAttempts - afterFirst,
    2,
    "second message gets its own retry"
  );
});

/**
 * A 4xx retry must keep its client until the message is sent, even if another
 * send is waiting for that client.
 */
add_task(async function testRetryWithQueuedSend() {
  let rcptFailed = false;
  const retryServer = setupServerDaemon(d => {
    /**
     * Answers the first RCPT with a temporary failure.
     */
    class Handler extends SMTP_RFC2821_handler {
      RCPT(args) {
        if (!rcptFailed) {
          rcptFailed = true;
          return "451 4.7.1 Try again later";
        }
        return super.RCPT(args);
      }
    }
    return new Handler(d);
  });
  retryServer.start();
  registerCleanupFunction(() => retryServer.stop());

  const smtpServer = getBasicSmtpServer(retryServer.port);
  const identity = getSmtpIdentity("sender@example.invalid", smtpServer);

  const send = label => {
    const { promise, resolve } = Promise.withResolvers();
    smtpServer.sendMailMessage(
      do_get_file("data/message1.eml"),
      MailServices.headerParser.parseEncodedHeaderW(
        "recipient@example.invalid"
      ),
      [],
      identity,
      "sender@example.invalid",
      null,
      null,
      false,
      `<${label}@example.invalid>`,
      {
        onSendStart() {},
        onSendStop(uri, status) {
          resolve({ label, status });
        },
      }
    );
    return promise;
  };

  const results = await Promise.all([send("first"), send("second")]);
  Assert.deepEqual(
    results,
    [
      { label: "first", status: Cr.NS_OK },
      { label: "second", status: Cr.NS_OK },
    ],
    "both sends should succeed"
  );
  Assert.ok(rcptFailed, "the first send should have been retried");
  Assert.equal(
    [retryServer.playTransaction()]
      .flat()
      .flatMap(transaction => transaction.them)
      .filter(command => command == "DATA").length,
    2,
    "the server should have received both messages"
  );
});

/**
 * Test that AUTH LOGIN completes successfully with arbitrary challenge strings.
 */
add_task(async function testAuthLoginChallenges() {
  const challengePairs = [
    {
      userChallenge: "dXNlcm5hbWU6",
      passChallenge: "cGFzc3dvcmQ6",
      label: "lowercase",
    },
    {
      userChallenge: "DXNLCM5HBWU6",
      passChallenge: "UGFzc3dvcmQ6",
      label: "uppercased-base64",
    },
    {
      userChallenge: btoa("User Name"),
      passChallenge: btoa("Password"),
      label: "draft-standard",
    },
    {
      userChallenge: btoa("Custom challenge"),
      passChallenge: btoa("Custom secret"),
      label: "arbitrary",
    },
    // A bare "334 " without challenge strings.
    {
      userChallenge: "",
      passChallenge: "",
      label: "bare",
    },
  ];

  for (const { userChallenge, passChallenge, label } of challengePairs) {
    const authServer = setupServerDaemon(d => {
      const handler = new SMTP_RFC2821_handler(d);
      handler.kUsername = "testuser";
      handler.kPassword = "testpassword";
      handler.kAuthRequired = true;
      handler.kAuthSchemes = ["LOGIN"];
      handler.kLoginUserChallenge = userChallenge;
      handler.kLoginPassChallenge = passChallenge;
      return handler;
    });
    authServer.start();
    registerCleanupFunction(() => authServer.stop());

    const smtpServer = getBasicSmtpServer(authServer.port);
    registerCleanupFunction(() => smtpServer.closeCachedConnections());
    smtpServer.authMethod = Ci.nsMsgAuthMethod.passwordCleartext;
    smtpServer.username = "testuser";
    smtpServer.password = "testpassword";
    const identity = getSmtpIdentity("identity@example.invalid", smtpServer);

    const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
    smtpServer.sendMailMessage(
      do_get_file("data/message1.eml"),
      MailServices.headerParser.parseEncodedHeaderW(
        "recipient@example.invalid"
      ),
      [],
      identity,
      "sender@example.invalid",
      null,
      null,
      false,
      `<login-${label.replace(/\s+/g, "-")}@example.invalid>`,
      listener
    );

    await listener.promise;

    do_check_transaction(authServer.playTransaction(), [
      "EHLO test",
      "AUTH LOGIN",
      "MAIL FROM:<sender@example.invalid> BODY=8BITMIME SIZE=159",
      "RCPT TO:<recipient@example.invalid>",
      "DATA",
    ]);
  }
});

/**
 * Test that AUTH LOGIN handles a non-334 server error response (e.g. 535).
 */
add_task(async function testAuthLoginFailure() {
  /**
   * SMTP handler that rejects AUTH LOGIN with a 535 error response.
   */
  class FailHandler extends SMTP_RFC2821_handler {
    authLOGINStart() {
      return "535 5.7.8 Authentication credentials invalid";
    }
  }

  const authServer = setupServerDaemon(d => {
    const handler = new FailHandler(d);
    handler.kUsername = "testuser";
    handler.kPassword = "testpassword";
    handler.kAuthRequired = true;
    handler.kAuthSchemes = ["LOGIN"];
    return handler;
  });
  authServer.start();
  registerCleanupFunction(() => authServer.stop());

  const smtpServer = getBasicSmtpServer(authServer.port);
  registerCleanupFunction(() => smtpServer.closeCachedConnections());
  smtpServer.authMethod = Ci.nsMsgAuthMethod.passwordCleartext;
  smtpServer.username = "testuser";
  smtpServer.password = "testpassword";
  const identity = getSmtpIdentity("identity@example.invalid", smtpServer);

  const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
  smtpServer.sendMailMessage(
    null,
    [],
    [],
    identity,
    "sender@example.invalid",
    null,
    null,
    false,
    "<login-fail-535@example.invalid>",
    listener
  );

  await Assert.rejects(
    listener.promise,
    err => err.message == Cr.NS_ERROR_FAILURE,
    "sendMailMessage should reject with NS_ERROR_FAILURE on 535 response"
  );

  do_check_transaction(authServer.playTransaction(), [
    "EHLO test",
    "AUTH LOGIN",
  ]);
});

/**
 * Test that envelope addresses with line breaks can't be used to send
 * arbitrary commands, also when the server supports SMTPUTF8.
 */
add_task(async function testLineBreakInEnvelopeAddress() {
  const utf8Server = setupServerDaemon(d => {
    const handler = new SMTP_RFC2821_handler(d);
    handler.kCapabilities = ["8BITMIME", "SIZE", "SMTPUTF8"];
    return handler;
  });
  utf8Server.start();
  registerCleanupFunction(() => utf8Server.stop());

  const kInjected = '"a\r\nRCPT TO:<attacker@evil.invalid>"@foo.invalid';
  const send = (recipients, from) => {
    const smtpServer = getBasicSmtpServer(utf8Server.port);
    registerCleanupFunction(() => smtpServer.closeCachedConnections());
    const identity = getSmtpIdentity(from, smtpServer);
    const listener = new PromiseTestUtils.PromiseMsgOutgoingListener();
    smtpServer.sendMailMessage(
      do_get_file("data/message1.eml"),
      recipients,
      [],
      identity,
      from,
      null,
      null,
      false,
      "<linebreak@foo.invalid>",
      listener
    );
    return listener.promise;
  };

  // The header parser unfolds addresses, so construct the recipient directly
  // to check SmtpClient refuses it.
  utf8Server.resetTest();
  await Assert.rejects(
    send(
      [MailServices.headerParser.makeMailboxObject("", kInjected)],
      "from@foo.invalid"
    ),
    err => err.message == Cr.NS_ERROR_ILLEGAL_VALUE,
    "sending with a line break in the recipient should fail"
  );
  let commands = [utf8Server.playTransaction()].flat().flatMap(t => t.them);
  Assert.ok(
    !commands.some(c => c.startsWith("MAIL") || c.startsWith("RCPT")),
    "no envelope should be sent for a line break in the recipient"
  );

  // The sender is always parsed, which unfolds it.
  utf8Server.resetTest();
  await send(
    MailServices.headerParser.parseEncodedHeaderW("to@foo.invalid"),
    kInjected
  );
  commands = [utf8Server.playTransaction()].flat().flatMap(t => t.them);
  Assert.deepEqual(
    commands.filter(c => c.startsWith("RCPT")),
    ["RCPT TO:<to@foo.invalid>"],
    "no recipient should be injected through the sender"
  );
});

/**
 * Test that a reply split over several chunks is only handled once complete,
 * and is handled in full.
 */
add_task(async function testSplitReply() {
  const { SmtpClient } = ChromeUtils.importESModule(
    "resource:///modules/SmtpClient.sys.mjs"
  );
  const smtpServer = getBasicSmtpServer(server.port);
  const client = new SmtpClient(smtpServer.wrappedJSObject);
  const responses = [];
  client._onCommand = res => responses.push(res);

  for (const chunk of ["250-first", " line\r", "\n250 la", "st line\r", "\n"]) {
    client._parse(chunk);
  }

  Assert.equal(responses.length, 1, "the reply should be handled once");
  Assert.equal(responses[0].statusCode, 250, "the status code should be kept");
  Assert.equal(
    responses[0].data,
    "first line\nlast line",
    "the reply text should be complete"
  );
  Assert.equal(client._parseRemainder, "", "nothing should be left pending");
});

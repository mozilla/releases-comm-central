/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

const { SmtpClient } = ChromeUtils.importESModule(
  "resource:///modules/SmtpClient.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

/**
 * Send each message through the same pool and wait for the request and socket to finish.
 *
 * @param {Function} Handler - Fake SMTP handler that closes during delivery.
 * @param {...nsresult} expectedStatuses - Expected terminal status for each send.
 * @returns {Promise<string[]>} The error messages reported to the send listener.
 */
async function checkDisconnect(Handler, ...expectedStatuses) {
  const server = setupServerDaemon(daemon => new Handler(daemon));
  server.start();
  const smtp = getBasicSmtpServer(server.port);
  const identity = getSmtpIdentity("sender@example.invalid", smtp);
  const messages = [];
  try {
    for (const expectedStatus of expectedStatuses) {
      const statuses = [];
      smtp.sendMailMessage(
        do_get_file("data/message1.eml"),
        MailServices.headerParser.parseEncodedHeaderW(
          "recipient@example.invalid"
        ),
        [],
        identity,
        identity.email,
        null,
        null,
        false,
        Cc["@mozilla.org/messengercompose/computils;1"]
          .createInstance(Ci.nsIMsgCompUtils)
          .msgGenerateMessageId(identity, null),
        {
          onSendStart() {},
          onSendStop(serverURI, status, secInfo, message) {
            statuses.push(status);
            messages.push(message);
          },
        }
      );

      await TestUtils.waitForCondition(
        () =>
          statuses.length &&
          smtp.wrappedJSObject._freeConnections[0]?.socket?.readyState ==
            "closed",
        "The interrupted request should finish and release its closed connection"
      );
      Assert.deepEqual(
        statuses,
        [expectedStatus],
        "Each send should report exactly one terminal status"
      );
    }
  } finally {
    server.stop();
    MailServices.outgoingServer.deleteServer(smtp);
  }
  return messages;
}

add_task(async function testCloseAtRecipient() {
  /** Close before the sender knows whether the recipient is valid. */
  class DropAtRecipient extends SMTP_RFC2821_handler {
    RCPT() {
      this.closing = true;
      return "";
    }
  }
  await checkDisconnect(DropAtRecipient, Cr.NS_ERROR_NET_INTERRUPT);
});

add_task(async function testCloseAfterRecipientRejected() {
  /** Return a permanent rejection immediately before EOF. */
  class RejectRecipient extends SMTP_RFC2821_handler {
    RCPT() {
      this.closing = true;
      return "550 Unknown recipient";
    }
  }
  await checkDisconnect(RejectRecipient, Cr.NS_ERROR_FAILURE);
});

add_task(async function testCloseAtEndOfData() {
  /** Read the message but close before acknowledging delivery. */
  class DropAtEndOfData extends SMTP_RFC2821_handler {
    onMultiline(line) {
      if (this.expectingData && line == ".") {
        this.closing = true;
        return "";
      }
      return super.onMultiline(line);
    }
  }
  const [message] = await checkDisconnect(
    DropAtEndOfData,
    Cr.NS_ERROR_NET_INTERRUPT
  );
  const strings = new Localization(["messenger/messageSend.ftl"], true);
  Assert.equal(
    message,
    strings.formatValueSync("smtp-delivery-unconfirmed"),
    "The send listener should receive the duplicate-delivery warning"
  );
  Assert.ok(message, "The warning should be localized");

  // Check the compose error path too: it normally substitutes a generic
  // "try again" message for a network interruption.
  const { MessageSend } = ChromeUtils.importESModule(
    "resource:///modules/MessageSend.sys.mjs"
  );
  const send = new MessageSend();
  let displayed;
  send.fail = (status, errorMessage) => {
    displayed = errorMessage;
  };
  await send.sendDeliveryCallback(
    null,
    Cr.NS_ERROR_NET_INTERRUPT,
    null,
    message
  );
  Assert.equal(
    displayed,
    message,
    "Compose should present the delivery warning"
  );
});

add_task(async function testCloseAfterAcceptance() {
  /** Acknowledge delivery in the final bytes before EOF. */
  class CloseAfterAcceptance extends SMTP_RFC2821_handler {
    onMultiline(line) {
      if (this.expectingData && line == ".") {
        this.closing = true;
      }
      return super.onMultiline(line);
    }
  }
  await checkDisconnect(CloseAfterAcceptance, Cr.NS_OK);
});

add_task(async function testNewMessageRetriesAfterInterruptedRetry() {
  let attempts = 0;
  /** Interrupt one retry, then accept the next message on its retry. */
  class InterruptFirstRetry extends SMTP_RFC2821_handler {
    MAIL(args) {
      attempts++;
      switch (attempts) {
        case 1:
        case 3:
          return "451 Try again later";
        case 2:
          this.closing = true;
          return "";
        default:
          return super.MAIL(args);
      }
    }

    onMultiline(line) {
      if (this.expectingData && line == ".") {
        this.closing = true;
      }
      return super.onMultiline(line);
    }
  }
  await checkDisconnect(
    InterruptFirstRetry,
    Cr.NS_ERROR_NET_INTERRUPT,
    Cr.NS_OK
  );
  Assert.equal(attempts, 4, "Each message should get one retry");
});

add_task(async function testDelayedSocketErrorAfterCancellation() {
  for (const pauseAt of ["securityInfo", "errorListener"]) {
    const client = new SmtpClient({ hostname: "localhost" });
    const paused = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const socket = new EventTarget();
    socket.readyState = "closed";
    socket.transport = {
      tlsSocketControl: {
        async asyncGetSecurityInfo() {
          if (pauseAt == "securityInfo") {
            paused.resolve();
            await resume.promise;
          }
          return null;
        },
      },
    };
    client.socket = socket;
    client.onerror = async () => {
      Assert.equal(
        pauseAt,
        "errorListener",
        "Only the current send should receive the error"
      );
      paused.resolve();
      await resume.promise;
    };

    let handling;
    socket.addEventListener("error", event => {
      handling = client._onError(event);
    });
    socket.dispatchEvent(new TCPSocketErrorEvent("error"));
    await paused.promise;

    // Cancellation releases the closed socket. Model the next pool checkout
    // before allowing the old error handler to finish.
    client.close(true);
    client.socket = { readyState: "connecting" };
    client._freed = false;
    client.onerror = () =>
      Assert.ok(false, "An obsolete socket should never report an error");
    client.onFree = () =>
      Assert.ok(
        false,
        "A delayed error should never release the next send’s client"
      );
    resume.resolve();
    await handling;
    Assert.ok(!client._freed, "The new send should retain the client");
  }
});

add_task(async function testCloseDuringUpload() {
  /** Reject the first body line while the client is still uploading. */
  class RejectBody extends SMTP_RFC2821_handler {
    onMultiline(line) {
      if (this.expectingData) {
        this.closing = true;
        return "421 Upload interrupted by server";
      }
      return super.onMultiline(line);
    }
  }
  const server = setupServerDaemon(daemon => new RejectBody(daemon));
  server.start();
  const smtp = getBasicSmtpServer(server.port);
  try {
    for (const cancel of [false, true]) {
      const client = new SmtpClient(smtp.wrappedJSObject);
      client.onidle = () =>
        client.useEnvelope({
          from: "sender@example.invalid",
          to: ["recipient@example.invalid"],
        });
      client.onready = () => {
        if (cancel) {
          client.close(true);
        } else {
          // Leave DATA open so the 421 arrives before the terminating dot.
          client.send("Subject: upload test\r\n");
        }
      };
      const errors = [];
      client.onerror = (status, message) => errors.push({ status, message });
      const finished = Promise.withResolvers();
      client.onFree = finished.resolve;
      client.connect();
      await finished.promise;
      if (cancel) {
        Assert.equal(
          errors.length,
          0,
          "A local close should not report a remote disconnect"
        );
      } else {
        Assert.equal(
          errors.length,
          1,
          "The server rejection should be reported exactly once"
        );
        Assert.equal(
          errors[0].status,
          Cr.NS_ERROR_FAILURE,
          "The SMTP rejection should take precedence over EOF"
        );
        Assert.stringContains(
          errors[0].message,
          "Upload interrupted by server",
          "The error should preserve the server's explanation"
        );
      }
    }
  } finally {
    server.stop();
    MailServices.outgoingServer.deleteServer(smtp);
  }
});

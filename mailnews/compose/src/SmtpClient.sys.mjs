/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Based on https://github.com/emailjs/emailjs-smtp-client
 *
 * Copyright (c) 2013 Andris Reinman
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { MailStringUtils } from "resource:///modules/MailStringUtils.sys.mjs";
import { MsgUtils } from "resource:///modules/MimeMessageUtils.sys.mjs";
import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";
import { SmtpAuthenticator } from "resource:///modules/MailAuthenticator.sys.mjs";

const lazy = {};
ChromeUtils.defineLazyGetter(
  lazy,
  "l10n",
  () => new Localization(["messenger/messageSend.ftl"], true)
);

// How long to wait for the server to close the connection after we send QUIT.
// Per RFC 5321 the server does the closing, but a server we can no longer reach
// never will, so we force close it here to avoid keeping a dead socket around for reuse.
// 5s is above the highest conceivable latency for this on earth, and if this is
// still exceeded, no harm is done.
const QUIT_CLOSE_TIMEOUT_MS = 5000;

export class SmtpClient {
  /**
   * Set true only when doing a retry. (Also used in SmtpServer)
   */
  isRetry = false;

  /**
   * Creates a connection object to a SMTP server and allows to send mail through it.
   * Call `connect` method to initiate the actual connection, the constructor only
   * defines the properties but does not actually connect.
   *
   * @class
   *
   * @param {SmtpServer} server - The associated SmtpServer instance.
   */
  constructor(server) {
    // Connection options, set by _updateServerSettings().
    this.options = {};

    this.socket = null; // Downstream TCP socket to the SMTP server, created with TCPSocket
    this.waitDrain = false; // Keeps track if the downstream socket is currently full and a drain event should be waited for or not

    // Private properties

    this._server = server;
    /**
     * Server settings used to open the current connection.
     *
     * @type {{hostname: string, port: number,
     *   socketType: nsMsgSocketTypeValue, username: string,
     *   authMethod: nsMsgAuthMethodValue}|null}
     */
    this._connectionSettings = null;
    this._authenticator = new SmtpAuthenticator(server);
    this._authenticating = false;
    // A list of auth methods detected from the EHLO response.
    this._supportedAuthMethods = [];
    // A list of auth methods that worth a try.
    this._possibleAuthMethods = [];
    // Auth methods allowed by the user preference, set by
    // _updateServerSettings().
    this._preferredAuthMethods = [];
    // The last auth method tried. Not set if no method was available.
    this._currentAuthMethod = null;
    // The next auth method to try if the current failed.
    this._nextAuthMethod = null;
    // How far the OAuth2 recovery after failed logins has gone, see
    // _onAuthFailed.
    this._oAuthRecoveryStep = 0;

    // A list of capabilities detected from the EHLO response.
    this._capabilities = [];

    this._lastDataBytes = ""; // Keep track of the last bytes to see how the terminating dot should be placed
    this._envelope = null; // Envelope object for tracking who is sending mail to whom
    this._currentAction = null; // Stores the function that should be run after a response has been received from the server

    this._parseBlock = { data: [], statusCode: null };
    this._parseRemainder = ""; // If the complete line is not received yet, contains the beginning of it

    this.logger = MsgUtils.smtpLogger;

    /**
     * The number of RCPT TO commands sent on a connection by this client.
     * This can count-up over multiple messages.
     * Per RFC, the minimum total number of recipients that MUST be buffered
     * is 100 recipients.
     * See https://datatracker.ietf.org/doc/html/rfc5321#section-4.5.3.1.8
     * When 100 or more recipients have been counted on a connection, a new
     * connection will be established to handle any additional messages.
     * Note: This does NOT prevent a single message with 100 or more recipients
     * from being attempted to be sent nor does it split the message into multiple
     * messages with 100 or fewer recipients.
     */
    this._rcptCount = 0;

    this._numMessages = 0; // Count of number of messages sent on a connection.

    this._reuseConnection = true;

    // Event placeholders
    this.onerror = () => {}; // The server or transport reported a failure.
    this.ondrain = () => {}; // More data can be buffered in the socket.
    this.onidle = () => {}; // The connection is established and idle, you can send mail now
    this.onready = () => {}; // Waiting for mail body, lists addresses that were not accepted as recipients
    this.ondone = () => {}; // The mail has been sent. Wait for `onidle` next. Indicates if the message was queued by the server.
    this.onFree = () => {}; // Called when done using this SmtpClient instance for now.

    this.logger.debug(`New ${this.constructor.name} instance created`);
  }

  /**
   * Initiate a connection to the server or reuse the existing connection to
   * send the message. This occurs each time a message is sent.
   */
  connect() {
    // First, clear the QUIT delay timer if it's running.
    if (this._quitTimer) {
      clearTimeout(this._quitTimer);
      this._quitTimer = null;
    }
    // A close still pending from an earlier QUIT must not close the socket we
    // are about to use.
    this._clearQuitCloseTimer();

    const { socketType, username, authMethod } = this._server;
    const hostname = this._server.hostname.toLowerCase();
    const port =
      this._server.port || (socketType == Ci.nsMsgSocketType.SSL ? 465 : 587);
    const settings = { hostname, port, socketType, username, authMethod };
    const previous = this._connectionSettings;
    if (
      this.socket?.readyState == "open" &&
      this._reuseConnection &&
      previous &&
      Object.keys(settings).every(key => settings[key] === previous[key])
    ) {
      this.logger.debug("Reusing a connection");
      this.onidle();
    } else {
      // The old socket may still be open after QUIT or a settings change.
      // Detach its handlers so late close or error events can't reach this
      // client after it opens the new connection.
      this._dropSocket();
      this._connectionSettings = settings;
      this._updateServerSettings();
      this.logger.debug(`Connecting to smtp://${hostname}:${port}`);
      this._secureTransport = this.options.requireTLS;
      this.socket = new TCPSocket(hostname, port, {
        binaryType: "arraybuffer",
        useSecureTransport: this._secureTransport,
      });

      this.socket.onerror = this._onError;
      this.socket.onopen = this._onOpen;

      // Reset these counters when a new connection is opened. When the number
      // of messages sent or the number of recipients for the messages reaches
      // their respective threshold, a new connection will be established.
      this._numMessages = 0;
      this._rcptCount = 0;
      this._parseBlock = { data: [], statusCode: null };
      this._parseRemainder = "";
    }
    this._freed = false;
    this._oAuthRecoveryStep = 0;
  }

  /**
   * Sets the TLS options and preferred authentication methods for the new
   * connection.
   */
  _updateServerSettings() {
    const { socketType, authMethod } = this._connectionSettings;
    this.options.alwaysSTARTTLS =
      socketType == Ci.nsMsgSocketType.alwaysSTARTTLS;
    this.options.requireTLS = socketType == Ci.nsMsgSocketType.SSL;
    this._preferredAuthMethods =
      {
        [Ci.nsMsgAuthMethod.passwordCleartext]: ["PLAIN", "LOGIN"],
        [Ci.nsMsgAuthMethod.passwordEncrypted]: ["CRAM-MD5"],
        [Ci.nsMsgAuthMethod.GSSAPI]: ["GSSAPI"],
        [Ci.nsMsgAuthMethod.NTLM]: ["NTLM"],
        [Ci.nsMsgAuthMethod.OAuth2]: ["XOAUTH2"],
        [Ci.nsMsgAuthMethod.secure]: ["CRAM-MD5", "XOAUTH2"],
      }[authMethod] || [];
  }

  /**
   * Sends QUIT.
   * Ignore the response to QUIT (i.e., "221 <text>") since connection is done.
   * Also, don't do close() which confuses the server since, per RFC, the
   * connection close is be initiated by the server after receiving QUIT.
   * A server we can no longer reach never closes it, so fall back to closing
   * it here instead of leaving a dead socket for the next message to reuse.
   */
  quit() {
    this._authenticating = false;
    this._currentAction = null; // Do no action after response to QUIT.
    this._sendCommand("QUIT");
    this._clearQuitCloseTimer();
    this._quitCloseTimer = setTimeout(() => {
      this._quitCloseTimer = null;
      this.logger.debug(
        `Server did not close after QUIT within ${
          QUIT_CLOSE_TIMEOUT_MS / 1000
        }s, tearing it down ourselves.`
      );
      this.close(true);
    }, QUIT_CLOSE_TIMEOUT_MS);
  }

  /**
   * Closes the connection to the server
   *
   * @param {boolean} [immediately] - Close the socket without waiting for
   *   unsent data.
   */
  close(immediately) {
    // This close is deliberate (e.g. cancellation or an SMTP rejection).
    // The ensuing socket close should only release the connection.
    this._currentAction = null;
    this._authenticating = false;
    if (this.socket && this.socket.readyState === "open") {
      if (immediately) {
        this.logger.debug(
          `Closing connection to ${this._server.hostname} immediately!`
        );
        this.socket.closeImmediately();
      } else {
        this.logger.debug(`Closing connection to ${this._server.hostname}...`);
        this.socket.close();
      }
    } else if (this.socket?.readyState === "connecting") {
      // Stop the connection attempt. The socket doesn't reliably report its
      // close in this state, so drop it and free the client now. A later send
      // then connects anew. Before bug 2097852, the socket could also still
      // switch to "open" afterwards.
      this._dropSocket();
      this._free();
    } else {
      this.logger.debug(`Connection to ${this._server.hostname} closed`);
      this._free();
    }
  }

  /**
   * Removes the event handlers from `this.socket` and sets `this.socket` to
   * `null`, then closes the old socket unless it is already closed. Later
   * events from the old socket can't call `_free()` or `onerror`.
   *
   * @param {object} [options]
   * @param {boolean} [options.graceful=false] - Send unsent data, such as a
   *   just queued QUIT, before closing. Otherwise close immediately.
   */
  _dropSocket({ graceful = false } = {}) {
    const socket = this.socket;
    if (!socket) {
      return;
    }
    this.socket = null;
    socket.onopen = null;
    socket.ondata = null;
    socket.ondrain = null;
    socket.onerror = null;
    socket.onclose = null;
    if (socket.readyState == "closed") {
      return;
    }
    if (graceful) {
      this.logger.debug(`Closing connection to ${this._server.hostname}...`);
      socket.close();
    } else {
      this.logger.debug(
        `Closing connection to ${this._server.hostname} immediately!`
      );
      socket.closeImmediately();
    }
  }

  /**
   * Stop the timer that closes the connection when the server does not close
   * it after QUIT.
   */
  _clearQuitCloseTimer() {
    if (this._quitCloseTimer) {
      clearTimeout(this._quitCloseTimer);
      this._quitCloseTimer = null;
    }
  }

  // Mail related methods

  /**
   * Initiates a new message by submitting envelope data, starting with
   * `MAIL FROM:` command. Use after `onidle` event
   *
   * @param {object} envelope - The envelope object.
   * @param {string} envelope.from - The from address.
   * @param {string[]} envelope.to - The to addresses.
   * @param {number} envelope.size - The file size.
   * @param {boolean} envelope.requestDSN - Whether to request Delivery Status Notifications.
   * @param {boolean} envelope.messageId - The message id.
   */
  useEnvelope(envelope) {
    this._envelope = envelope || {};
    this._envelope.from = [].concat(
      this._envelope.from || "anonymous@" + this._getHelloArgument()
    )[0];

    if (
      [this._envelope.from, ...(this._envelope.to ?? [])].some(address =>
        /[\r\n]/.test(address ?? "")
      )
    ) {
      // Line breaks would let the rest of the address be sent as separate
      // commands.
      this.logger.error("Envelope address cannot contain line breaks");
      this.onerror(Cr.NS_ERROR_ILLEGAL_VALUE);
      this.close();
      return;
    }

    if (!this._capabilities.includes("SMTPUTF8")) {
      // If server doesn't support SMTPUTF8, check if addresses contain invalid
      // characters.

      const recipients = this._envelope.to;
      this._envelope.to = [];

      for (let recipient of recipients) {
        if (!recipient) {
          // This happens when SmtpServer.sendMailMessage() is
          // called with recipients without @, for example in
          // test_sendMailAddressIDN.js.
          continue;
        }
        let lastAt = null;
        let firstInvalid = null;
        for (let i = 0; i < recipient.length; i++) {
          const ch = recipient[i];
          if (ch == "@") {
            lastAt = i;
          } else if ((ch < " " || ch > "~") && ch != "\t") {
            firstInvalid = i;
            break;
          }
        }
        if (firstInvalid != null) {
          if (!lastAt) {
            // Invalid char found in the localpart, throw error until we implement RFC 6532.
            this._onNsError("smtp-error-illegal-local-part", null, recipient);
            return;
          }
          // Invalid char found in the domainpart, convert it to ACE.
          const idnService = Cc[
            "@mozilla.org/network/idn-service;1"
          ].getService(Ci.nsIIDNService);
          const domain = idnService.convertUTF8toACE(
            recipient.slice(lastAt + 1)
          );
          recipient = `${recipient.slice(0, lastAt)}@${domain}`;
        }
        this._envelope.to.push(recipient);
      }
    }

    // clone the recipients array for latter manipulation
    this._envelope.rcptQueue = [...new Set(this._envelope.to)];
    this._envelope.rcptFailed = [];
    this._envelope.responseQueue = [];

    if (!this._envelope.rcptQueue.length) {
      this._onNsError("smtp-error-no-recipients");
      return;
    }

    this._currentAction = this._actionMAIL;
    let cmd = `MAIL FROM:<${this._envelope.from}>`;
    if (
      this._capabilities.includes("8BITMIME") &&
      !Services.prefs.getBoolPref("mail.strictly_mime", false)
    ) {
      cmd += " BODY=8BITMIME";
    }
    if (this._capabilities.includes("SMTPUTF8")) {
      // Should not send SMTPUTF8 if all ascii, see RFC6531.
      // eslint-disable-next-line no-control-regex
      const ascii = /^[\x00-\x7F]+$/;
      if ([envelope.from, ...envelope.to].some(x => !ascii.test(x))) {
        cmd += " SMTPUTF8";
      }
    }
    if (this._capabilities.includes("SIZE")) {
      cmd += ` SIZE=${this._envelope.size}`;
    }
    if (this._capabilities.includes("DSN") && this._envelope.requestDSN) {
      const ret = Services.prefs.getBoolPref("mail.dsn.ret_full_on")
        ? "FULL"
        : "HDRS";
      cmd += ` RET=${ret} ENVID=${envelope.messageId}`;
    }
    this._sendCommand(cmd);
  }

  /**
   * Send ASCII data to the server. Works only in data mode (after `onready` event), ignored
   * otherwise
   *
   * @param {string} chunk ASCII string (quoted-printable, base64 etc.) to be sent to the server
   * @returns {boolean} If true, it is safe to send more data, if false, you *should* wait for the ondrain event before sending more
   */
  send(chunk) {
    // works only in data mode
    if (this._currentAction != this._actionBody) {
      // this line should never be reached but if it does,
      // act like everything's normal.
      return true;
    }

    // TODO: if the chunk is an arraybuffer, use a separate function to send the data
    return this._sendString(chunk);
  }

  /**
   * Indicates that a data stream for the socket is ended. Works only in data
   * mode (after `onready` event), ignored otherwise. Use it when you are done
   * with sending the mail. This method does not close the socket. Once the mail
   * has been queued by the server, `ondone` and `onidle` are emitted.
   *
   * @param {Buffer} [chunk] Chunk of data to be sent to the server
   */
  end(chunk) {
    // works only in data mode
    if (this._currentAction != this._actionBody) {
      // this line should never be reached but if it does,
      // act like everything's normal.
      return true;
    }

    if (chunk && chunk.length) {
      this.send(chunk);
    }

    // redirect output from the server to _actionStream
    this._currentAction = this._actionStream;

    // indicate that the stream has ended by sending a single dot on its own line
    // if the client already closed the data with \r\n no need to do it again
    if (this._lastDataBytes === "\r\n") {
      this.waitDrain = this._send(new Uint8Array([0x2e, 0x0d, 0x0a]).buffer); // .\r\n
    } else if (this._lastDataBytes.substr(-1) === "\r") {
      this.waitDrain = this._send(
        new Uint8Array([0x0a, 0x2e, 0x0d, 0x0a]).buffer
      ); // \n.\r\n
    } else {
      this.waitDrain = this._send(
        new Uint8Array([0x0d, 0x0a, 0x2e, 0x0d, 0x0a]).buffer
      ); // \r\n.\r\n
    }

    return this.waitDrain;
  }

  // PRIVATE METHODS

  /**
   * Queue some data from the server for parsing.
   *
   * @param {string} chunk Chunk of data received from the server
   */
  _parse(chunk) {
    chunk ||= "";
    // _parseRemainder never contains a line break, so only the new chunk needs
    // to be searched.
    if (!chunk.includes("\n")) {
      this._parseRemainder += chunk;
      return;
    }
    // Lines should always end with <CR><LF> but you never know, might be only <LF> as well
    var lines = (this._parseRemainder + chunk).split(/\r?\n/);
    this._parseRemainder = lines.pop(); // not sure if the line has completely arrived yet

    const receivedInPlaintext = !this._secureTransport;
    for (let i = 0, len = lines.length; i < len; i++) {
      if (receivedInPlaintext && this._secureTransport) {
        // Lines received before the STARTTLS upgrade could have been injected.
        this.logger.warn("Discarding data received before the TLS handshake");
        break;
      }
      if (!lines[i].trim()) {
        // nothing to check, empty line
        continue;
      }

      // possible input strings for the regex:
      // 250-MULTILINE REPLY
      // 250 LAST LINE OF REPLY
      // 250 1.2.3 MESSAGE

      const match = lines[i].match(
        /^(\d{3})([- ])(?:(\d+\.\d+\.\d+)(?: ))?(.*)/
      );

      if (match) {
        this._parseBlock.data.push(match[4]);

        if (match[2] === "-") {
          // this is a multiline reply
          this._parseBlock.statusCode =
            this._parseBlock.statusCode || Number(match[1]);
        } else {
          const statusCode = Number(match[1]) || 0;
          const response = {
            statusCode,
            data: this._parseBlock.data.join("\n"),
            // Success means can move to the next step. Though 3xx is not
            // failure, we don't consider it success here.
            success: statusCode >= 200 && statusCode < 300,
          };

          this._onCommand(response);
          this._parseBlock = {
            data: [],
            statusCode: null,
          };
        }
      } else {
        this._onCommand({
          success: false,
          statusCode: this._parseBlock.statusCode || null,
          data: [lines[i]].join("\n"),
        });
        this._parseBlock = {
          data: [],
          statusCode: null,
        };
      }
    }
  }

  // EVENT HANDLERS FOR THE SOCKET

  /**
   * Connection listener that is run when the connection to the server is opened.
   * Sets up different event handlers for the opened socket
   */
  _onOpen = () => {
    this.logger.debug("Connected");

    this.socket.ondata = this._onData;
    this.socket.onclose = this._onClose;
    this.socket.ondrain = this._onDrain;

    this._currentAction = this._actionGreeting;
    this.socket.transport.setTimeout(
      Ci.nsISocketTransport.TIMEOUT_READ_WRITE,
      Services.prefs.getIntPref("mailnews.tcptimeout")
    );
  };

  /**
   * Data listener for chunks of data emitted by the server
   *
   * @param {Event} evt - Event object. See `evt.data` for the chunk received
   */
  _onData = async evt => {
    const receivedInPlaintext = !this._secureTransport;
    const stringPayload = new TextDecoder("UTF-8").decode(
      new Uint8Array(evt.data)
    );
    // "S: " to denote that this is data from the Server.
    this.logger.debug(`S: ${stringPayload}`);

    // During setup, give the transport a turn for TLS and authentication
    // events (e.g. a server closing after rejecting AUTH). Once delivering,
    // process server replies before a close can interrupt the request.
    if (
      ![
        this._actionMAIL,
        this._actionRCPT,
        this._actionDATA,
        this._actionBody,
        this._actionStream,
      ].includes(this._currentAction)
    ) {
      await new Promise(resolve => setTimeout(resolve));
    }
    // The connection may have been replaced while a setup reply was deferred.
    if (evt.target != this.socket) {
      return;
    }
    if (receivedInPlaintext && this._secureTransport) {
      // Data received before the STARTTLS upgrade could have been injected.
      this.logger.warn("Discarding data received before the TLS handshake");
      return;
    }
    this._parse(stringPayload);
  };

  /**
   * More data can be buffered in the socket, `waitDrain` is reset to false
   */
  _onDrain = () => {
    this.waitDrain = false;
    this.ondrain();
  };

  /**
   * Error handler. Emits an nsresult value.
   *
   * @param {Error|TCPSocketErrorEvent} event - An Error or TCPSocketErrorEvent object.
   */
  _onError = async event => {
    this.logger.error(`${event.name}: a ${event.message} error occurred`);
    const ownsSocket = () => event.target == this.socket && !this._freed;
    if (!ownsSocket()) {
      // Ignore socket errors from an obsolete connection.
      return;
    }

    // The error handler reports the specific failure and releases the client.
    // A subsequent close must not complete the same request first.
    this.socket.onclose = null;
    const errorMessage = this._deliveryUnconfirmedMessage;
    let nsError = Cr.NS_ERROR_FAILURE;
    let secInfo = null;
    if (TCPSocketErrorEvent.isInstance(event)) {
      nsError = event.errorCode;
      secInfo =
        await event.target.transport?.tlsSocketControl?.asyncGetSecurityInfo();
      // Cancellation can release this client while security info is pending.
      if (!ownsSocket()) {
        return;
      }
      if (secInfo) {
        this.logger.error(`SecurityError info: ${secInfo.errorCodeString}`);
        if (secInfo.handshakeCertificates.length) {
          const chain = secInfo.handshakeCertificates.map(c => {
            return c.commonName + "; serial# " + c.serialNumber;
          });
          this.logger.error(`SecurityError cert chain: ${chain.join(" <- ")}`);
        }
        this._server.closeCachedConnections();
      }
    }

    // Use nsresult to integrate with other parts of sending process, e.g.
    // MessageSend.sys.mjs will show an error message depending on the nsresult.
    await this.onerror(nsError, errorMessage, secInfo);
    if (ownsSocket()) {
      this._free(true);
    }
  };

  /**
   * Error handler. Emits an nsresult value.
   *
   * @param {string} error - Fluent message ID.
   * @param {?string} [serverResponse] - Response from the SMTP server.
   * @param {?string} [recipient] - Recipient associated with the error.
   * @param {number} [statusCode] - Only needed when checking need to retry.
   */
  _onNsError(error, serverResponse, recipient, statusCode) {
    // First check if handling an error response that might need a retry.
    if ([this._actionMAIL, this._actionRCPT].includes(this._currentAction)) {
      if (statusCode >= 400 && statusCode < 500) {
        // Possibly too many recipients, too many messages, to much data
        // or too much time has elapsed on this connection.
        if (!this.isRetry) {
          // Now seeing error 4xx meaning that the current message can't be
          // accepted. We close the connection and try again to send on a new
          // connection using this same client instance. If the retry also
          // fails on the new connection, we give up and report the error.
          this.logger.debug("Retry send on new connection.");
          this.quit();
          this.isRetry = true; // flag that we will retry on new connection
          // Let the old socket send the QUIT before it closes.
          this._dropSocket({ graceful: true });
          this.connect();
          return; // return without reporting the error yet
        }
      }
    }

    // A failed retry run must not suppress retries for later unrelated messages.
    this.isRetry = false;

    this.onerror(
      Cr.NS_ERROR_FAILURE,
      lazy.l10n.formatValueSync(error, {
        hostname: this._server.hostname,
        recipient: recipient || "",
        serverResponse: serverResponse || "",
      })
    );
    this.close();
  }

  /**
   * @returns {string} A warning if the connection was lost while waiting for
   *   final acceptance. The server may already have queued the message.
   */
  get _deliveryUnconfirmedMessage() {
    return this._currentAction == this._actionStream
      ? lazy.l10n.formatValueSync("smtp-delivery-unconfirmed")
      : "";
  }

  /**
   * Callback from network signaling that the socket is now closed
   */
  _onClose = () => {
    this.logger.debug("Socket closed.");
    this._clearQuitCloseTimer();
    if (!this._freed && !this._authenticating && this._currentAction) {
      // A clean EOF is still a delivery failure while awaiting a reply.
      this.onerror(Cr.NS_ERROR_NET_INTERRUPT, this._deliveryUnconfirmedMessage);
    }
    this._free();
    if (this._authenticating) {
      // In some cases, socket is closed for invalid username/password.
      this._onAuthFailed({ data: "Socket closed." });
    }
  };

  /**
   * This is not a socket data handler but the handler for data emitted by the parser,
   * so this data is safe to use as it is always complete (server might send partial chunks)
   *
   * @param {object} command - Parsed data.
   */
  _onCommand(command) {
    if (command.statusCode < 200 || command.statusCode >= 400) {
      // @see https://datatracker.ietf.org/doc/html/rfc5321#section-3.8
      // 421: SMTP service shutting down and closing transmission channel.
      // When that happens during idle, just close the connection.
      if (
        command.statusCode == 421 &&
        this._currentAction == this._actionIdle
      ) {
        this.close(true);
        return;
      }

      this.logger.error(
        `Command failed: ${command.statusCode} ${command.data}; currentAction=${this._currentAction?.name}`
      );
    }
    if (typeof this._currentAction === "function") {
      this._currentAction(command);
    }
  }

  /**
   * When we have finished sending a message or if message can't be sent due to
   * an error, this is called to free this client instance to make it available
   * for reuse (unless already freed).
   *
   * @param {boolean} [sendQuit = false] - When true, send smtp QUIT before
   *   freeing. This occurs only when a new connection is to be used for the
   *   next message to be sent (connection not reused).
   */
  _free(sendQuit = false) {
    if (!this._freed) {
      this._freed = true;
      if (sendQuit) {
        this.quit();
      }
      this.onFree();
    }
  }

  /**
   * Sends a string to the socket.
   *
   * @param {string} chunk ASCII string (quoted-printable, base64 etc.) to be sent to the server
   * @returns {boolean} If true, it is safe to send more data, if false, you *should* wait for the ondrain event before sending more
   */
  _sendString(chunk) {
    // escape dots
    if (!this.options.disableEscaping) {
      chunk = chunk.replace(/\n\./g, "\n..");
      if (
        (this._lastDataBytes.substr(-1) === "\n" || !this._lastDataBytes) &&
        chunk.charAt(0) === "."
      ) {
        chunk = "." + chunk;
      }
    }

    // Keeping eye on the last bytes sent, to see if there is a <CR><LF> sequence
    // at the end which is needed to end the data stream
    if (chunk.length > 2) {
      this._lastDataBytes = chunk.substr(-2);
    } else if (chunk.length === 1) {
      this._lastDataBytes = this._lastDataBytes.substr(-1) + chunk;
    }

    this.logger.debug("Sending " + chunk.length + " bytes of payload");

    // pass the chunk to the socket
    this.waitDrain = this._send(
      MailStringUtils.byteStringToUint8Array(chunk).buffer
    );
    return this.waitDrain;
  }

  /**
   * Send a string command to the server, also append CRLF.
   *
   * @param {string} str - String to be sent to the server.
   * @param {boolean} [suppressLogging=false] - If true and not in dev mode,
   *   do not log the str. For non-release builds output won't be suppressed,
   *   so that debugging auth problems is easier.
   */
  _sendCommand(str, suppressLogging = false) {
    if (this.socket?.readyState !== "open") {
      if (str != "QUIT") {
        this.logger.warn(
          `Failed to send "${str}" because socket state is ${this.socket?.readyState}`
        );
      }
      return;
    }
    if (/[\r\n]/.test(str)) {
      // Line breaks would let the rest of str be sent as separate commands.
      this.logger.error("Command cannot contain line breaks");
      this.onerror(Cr.NS_ERROR_ILLEGAL_VALUE);
      this.close();
      return;
    }
    if (this._refuseBeforeTLS(str)) {
      return;
    }

    // "C: " is used to denote that this is data from the Client.
    if (suppressLogging && AppConstants.MOZ_UPDATE_CHANNEL != "default") {
      this.logger.debug(
        "C: Logging suppressed (it probably contained auth information)"
      );
    } else {
      this.logger.debug(`C: ${str}`);
    }
    this.waitDrain = this._send(
      new TextEncoder().encode(str + "\r\n").buffer,
      str
    );
  }

  /**
   * If STARTTLS is required, only the commands to negotiate it, and QUIT, may
   * be sent before the connection is secure. Anything else closes the
   * connection, reporting an error the first time.
   *
   * @param {string} [command] - The command to send, if it is one.
   * @returns {boolean} If true, the data must not be sent.
   */
  _refuseBeforeTLS(command) {
    const verb = command?.split(" ")[0];
    if (
      !this.options.alwaysSTARTTLS ||
      this.socket.ssl ||
      ["EHLO", "LHLO", "STARTTLS", "QUIT"].includes(verb)
    ) {
      return false;
    }
    if (this.socket.readyState == "open") {
      this.logger.error("Refusing to send data before the TLS upgrade");
      this.onerror(Cr.NS_ERROR_FAILURE);
      this.close(true);
    }
    return true;
  }

  /**
   * Sends data to the socket, unless refused by `_refuseBeforeTLS`.
   *
   * @param {ArrayBuffer} buffer - The data to send.
   * @param {string} [command] - The command in `buffer`, if it is one.
   * @returns {boolean} If true, it is safe to send more data.
   */
  _send(buffer, command) {
    if (this._refuseBeforeTLS(command)) {
      return false;
    }
    return this.socket.send(buffer);
  }

  /**
   * Initiate authentication sequence if needed
   *
   * @param {boolean} _forceNewPassword - Discard cached password.
   */
  async _authenticateUser(_forceNewPassword) {
    if (
      this._preferredAuthMethods.length == 0 ||
      this._supportedAuthMethods.length == 0
    ) {
      // no need to authenticate, at least no data given
      this._currentAction = this._actionIdle;
      this.onidle(); // ready to take orders
      return;
    }

    this._currentAuthMethod = this._nextAuthMethod;
    if (!this._currentAuthMethod) {
      this._onAuthFailed({ data: "No available auth method." });
      return;
    }

    this._authenticating = true;
    this._nextAuthMethod =
      this._possibleAuthMethods[
        this._possibleAuthMethods.indexOf(this._currentAuthMethod) + 1
      ];
    this.logger.debug(`Current auth method: ${this._currentAuthMethod}`);

    switch (this._currentAuthMethod) {
      case "LOGIN": {
        // LOGIN is a 3 step authentication process
        // C: AUTH LOGIN
        // C: BASE64(USER)
        // C: BASE64(PASS)
        this.logger.debug("Authentication via AUTH LOGIN");
        const password = this._getPassword();
        if (password == null) {
          return;
        }
        this._currentAction = this._actionAUTH_LOGIN_USER.bind(this, password);
        this._sendCommand("AUTH LOGIN");
        return;
      }
      case "PLAIN": {
        // AUTH PLAIN is a 1 step authentication process
        // C: AUTH PLAIN BASE64(\0 USER \0 PASS)
        this.logger.debug("Authentication via AUTH PLAIN");
        const password = this._getPassword();
        if (password == null) {
          return;
        }
        this._currentAction = this._actionAUTHComplete;
        this._sendCommand(
          "AUTH PLAIN " + this._authenticator.getPlainToken(password),
          true
        );
        return;
      }
      case "CRAM-MD5": {
        this.logger.debug("Authentication via AUTH CRAM-MD5");
        const password = this._getPassword();
        if (password == null) {
          return;
        }
        this._currentAction = this._actionAUTH_CRAM.bind(this, password);
        this._sendCommand("AUTH CRAM-MD5");
        return;
      }
      case "XOAUTH2": {
        // See https://developers.google.com/gmail/xoauth2_protocol#smtp_protocol_exchange
        this.logger.debug("Authentication via AUTH XOAUTH2");
        // The connection can be closed or replaced while the token is fetched.
        // A new connection may not have done STARTTLS yet.
        const socket = this.socket;
        const isStale = () => this.socket != socket || this._freed;
        let oauthToken;
        try {
          oauthToken = await this._authenticator.getOAuthToken();
        } catch (e) {
          this.logger.error("Getting OAuth2 token FAILED!", e);
          if (isStale()) {
            return;
          }
          this._authenticating = false;
          this._oAuthRecoveryStep = 0;
          this._onNsError("smtp-auth-oauth2-failure-no-response");
          return;
        }
        if (isStale()) {
          this.logger.debug("Connection lost while getting the OAuth2 token");
          return;
        }
        const authCommand = "AUTH XOAUTH2 " + oauthToken;
        // We keep the initial response inline if possible to save a round-trip.
        // An initial response is subject to the 512-byte AUTH command-line limit
        // including the mandatory CRLF, while client responses following a
        // server challenge are independent of that limit.
        if (authCommand.length + 2 <= 512) {
          this._currentAction = this._actionAUTH_XOAUTH2;
          this._sendCommand(authCommand, true);
          return;
        }
        this._currentAction = command => {
          if (command.statusCode != 334) {
            this._actionAUTHComplete(command);
            return;
          }
          this._currentAction = this._actionAUTH_XOAUTH2;
          this._sendCommand(oauthToken, true);
        };
        this._sendCommand("AUTH XOAUTH2");
        return;
      }
      case "GSSAPI": {
        this.logger.debug("Authentication via AUTH GSSAPI");
        this._currentAction = command => this._actionAUTH_GSSAPI(command, true);
        try {
          this._authenticator.initGssapiAuth("smtp");
        } catch (e) {
          this.logger.error("Init GSSAPI FAILED!", e);
          this._actionAUTHComplete({ success: false, data: "AUTH GSSAPI" });
          return;
        }
        // Don't send first token until we get a 334 challenge response.
        // This avoids sending a line that is possibly rejected as too long.
        this._sendCommand("AUTH GSSAPI", true);
        return;
      }
      case "NTLM": {
        this.logger.debug("Authentication via AUTH NTLM");
        const password = this._getPassword();
        if (password == null) {
          return;
        }
        this._currentAction = this._actionAUTH_NTLM;
        let token;
        try {
          this._authenticator.initNtlmAuth(password);
          token = this._authenticator.getNextNtlmToken("");
        } catch (e) {
          this.logger.error("Getting NTLM token FAILED!", e);
          this._actionAUTHComplete({ success: false, data: "AUTH NTLM" });
          return;
        }
        this._sendCommand(`AUTH NTLM ${token}`, true);
        return;
      }
    }

    this._onAuthFailed({
      data: `Unknown authentication method ${this._currentAuthMethod}`,
    });
  }

  _onAuthFailed(command) {
    this.logger.error(`Authentication failed: ${command.data}`);
    if (!this._freed) {
      if (this._nextAuthMethod) {
        // Try the next auth method.
        this._authenticateUser();
        return;
      } else if (!this._currentAuthMethod) {
        // No auth method was even tried.
        let err;
        if (
          this._server.authMethod == Ci.nsMsgAuthMethod.passwordEncrypted &&
          (this._supportedAuthMethods.includes("PLAIN") ||
            this._supportedAuthMethods.includes("LOGIN"))
        ) {
          // Pref has encrypted password, server claims to support plaintext
          // password.
          err = [
            Ci.nsMsgSocketType.alwaysSTARTTLS,
            Ci.nsMsgSocketType.SSL,
          ].includes(this._server.socketType)
            ? "smtp-auth-hint-encrypt-to-plain-ssl"
            : "smtp-auth-hint-encrypt-to-plain-no-ssl";
        } else if (
          this._server.authMethod == Ci.nsMsgAuthMethod.passwordCleartext &&
          this._supportedAuthMethods.includes("CRAM-MD5")
        ) {
          // Pref has plaintext password, server claims to support encrypted
          // password.
          err = "smtp-auth-hint-plain-to-encrypt";
        } else {
          err = "smtp-auth-mechanism-not-supported";
        }
        this._onNsError(err);
        return;
      }
    }

    let action;
    if (this._currentAuthMethod == "XOAUTH2") {
      // A new password can't help with OAuth2. Retry with a new access token,
      // then with a new login, then report what the server said, e.g. that
      // SMTP AUTH is disabled for the account.
      if (this._oAuthRecoveryStep == 0) {
        this._authenticator.getOAuthModule()?.clearAccessToken();
      } else if (this._oAuthRecoveryStep == 1) {
        this._authenticator.forgetPassword();
      } else {
        this._oAuthRecoveryStep = 0;
        if (command.statusCode) {
          this._onNsError("smtp-auth-oauth2-failure", command.data);
        } else {
          this._onNsError("smtp-auth-oauth2-failure-no-response");
        }
        return;
      }
      this._oAuthRecoveryStep++;
      action = 0;
    } else {
      // Ask user what to do.
      action = this._authenticator.promptAuthFailed();
    }
    if (action == 1) {
      // Cancel button pressed.
      this.logger.error(`Authentication failed: ${command.data}`);
      this._onNsError("smtp-auth-failure");
      return;
    } else if (action == 2) {
      // 'New password' button pressed. Forget cached password, new password
      // will be asked.
      this._authenticator.forgetPassword();
    }

    if (this._freed) {
      // If connection is lost, reconnect.
      const oAuthRecoveryStep = this._oAuthRecoveryStep;
      this.connect();
      this._oAuthRecoveryStep = oAuthRecoveryStep;
      return;
    }

    // Reset _nextAuthMethod to start again.
    this._nextAuthMethod = this._possibleAuthMethods[0];
    if (action == 2 || action == 0) {
      // action = 0 means retry button pressed.
      this._authenticateUser();
    }
  }

  _getHelloArgument() {
    const helloArgument = this._server.helloArgument;
    if (helloArgument) {
      return helloArgument;
    }

    try {
      // The address format follows rfc5321#section-4.1.3.
      const netAddr = this.socket?.transport.getScriptableSelfAddr();
      const address = netAddr.address;
      if (netAddr.family === Ci.nsINetAddr.FAMILY_INET6) {
        return `[IPV6:${address}]`;
      }
      return `[${address}]`;
    } catch (e) {}

    return "[127.0.0.1]";
  }

  // ACTIONS FOR RESPONSES FROM THE SMTP SERVER

  /**
   * Initial response from the server, must have a status 220
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionGreeting(command) {
    if (command.statusCode !== 220) {
      this._onNsError("smtp-server-error", command.data);
      return;
    }

    if (this.options.lmtp) {
      this._currentAction = this._actionLHLO;
      this._sendCommand("LHLO " + this._getHelloArgument());
    } else {
      this._currentAction = this._actionEHLO;
      this._sendCommand("EHLO " + this._getHelloArgument());
    }
  }

  /**
   * Response to LHLO
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionLHLO(command) {
    if (!command.success) {
      this._onNsError("smtp-server-error", command.data);
      return;
    }

    // Process as EHLO response
    this._actionEHLO(command);
  }

  /**
   * Response to EHLO. If the response is an error, try HELO instead
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionEHLO(command) {
    if ([500, 502].includes(command.statusCode)) {
      // EHLO is not implemented by the server.
      if (this.options.alwaysSTARTTLS) {
        // If alwaysSTARTTLS is set by the user, EHLO is required to advertise it.
        this._onNsError("smtp-starttls-failed");
        return;
      }

      // Try HELO instead
      this.logger.warn(
        "EHLO not successful, trying HELO " + this._getHelloArgument()
      );
      this._supportedAuthMethods = [];
      this._capabilities = [];
      this._currentAction = this._actionHELO;
      this._sendCommand("HELO " + this._getHelloArgument());
      return;
    } else if (!command.success) {
      // 501 Syntax error or some other error.
      this._onNsError("smtp-server-error", command.data);
      return;
    }

    // Capabilities (and AUTH mechs) are most likely the same across the same
    // configured endpoint, but there is no reason to cache them when we
    // automatically receive a fresh copy with EHLO anyway.
    this._supportedAuthMethods = [];
    this._capabilities = [];

    const lines = command.data.toUpperCase().split("\n");
    // Skip the first greeting line.
    for (const line of lines.slice(1)) {
      if (line.startsWith("AUTH ")) {
        this._supportedAuthMethods = line.slice(5).split(" ");
      } else {
        this._capabilities.push(line.split(" ")[0]);
      }
    }

    if (!this._secureTransport && this.options.alwaysSTARTTLS) {
      // STARTTLS is required by the user. Detect if the server supports it.
      if (this._capabilities.includes("STARTTLS")) {
        this._currentAction = this._actionSTARTTLS;
        this._sendCommand("STARTTLS");
        return;
      }
      // STARTTLS is required but not advertised.
      this._onNsError("smtp-starttls-failed");
      return;
    }

    // If a preferred method is not supported by the server, no need to try it.
    this._possibleAuthMethods = this._preferredAuthMethods.filter(x =>
      this._supportedAuthMethods.includes(x)
    );
    this.logger.debug(`Possible auth methods: ${this._possibleAuthMethods}`);
    this._nextAuthMethod = this._possibleAuthMethods[0];

    if (
      this._capabilities.includes("CLIENTID") &&
      (this._secureTransport ||
        // For test purpose.
        ["localhost", "127.0.0.1", "::1"].includes(this._server.hostname)) &&
      this._server.clientidEnabled &&
      this._server.clientid
    ) {
      // Client identity extension, still a draft.
      this._currentAction = this._actionCLIENTID;
      this._sendCommand("CLIENTID UUID " + this._server.clientid, true);
    } else {
      this._authenticateUser();
    }
  }

  /**
   * Handles server response for STARTTLS command. If there's an error
   * try HELO instead, otherwise initiate TLS upgrade. If the upgrade
   * succeeds restart the EHLO
   *
   * @param {string} command - Message from the server.
   */
  _actionSTARTTLS(command) {
    if (!command.success) {
      this._onNsError("smtp-server-error", command.data);
      return;
    }

    this._parseRemainder = "";
    this.socket.upgradeToSecure();
    this._secureTransport = true;

    // restart protocol flow
    this._currentAction = this._actionEHLO;
    this._sendCommand("EHLO " + this._getHelloArgument());
  }

  /**
   * Response to HELO
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionHELO(command) {
    if (!command.success) {
      this._onNsError("smtp-server-error", command.data);
      return;
    }
    this._authenticateUser();
  }

  /**
   * Handles server response for CLIENTID command. If successful then will
   * initiate the authenticateUser process.
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionCLIENTID(command) {
    if (!command.success) {
      this._onNsError("smtp-server-error", command.data);
      return;
    }
    this._authenticateUser();
  }

  /**
   * Returns the saved/cached server password, or show a password dialog. If the
   * user cancels the dialog, abort sending.
   *
   * @returns {?string} The server password, or null if the user cancelled or
   *   the connection was lost.
   */
  _getPassword() {
    // Getting the password can spin the event loop. The connection can be
    // closed or replaced meanwhile, and a new connection may not have done
    // STARTTLS yet.
    const socket = this.socket;
    let password;
    try {
      password = this._authenticator.getPassword();
    } catch (e) {
      if (e.result == Cr.NS_ERROR_ABORT) {
        this.quit();
        this.onerror(e.result);
        return null;
      }
      throw e;
    }
    if (this.socket != socket || this._freed) {
      this.logger.debug("Connection lost while getting the password");
      return null;
    }
    return password;
  }

  /**
   * Response to AUTH LOGIN, if successful expects base64 encoded username
   *
   * @param {string} password - The server password.
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionAUTH_LOGIN_USER(password, command) {
    if (command.statusCode !== 334) {
      this._onNsError("smtp-auth-failure", command.data);
      return;
    }
    this.logger.debug("AUTH LOGIN USER");
    this._currentAction = this._actionAUTH_LOGIN_PASS.bind(this, password);
    this._sendCommand(this._authenticator.getLoginUsernameToken(), true);
  }

  /**
   * Process the response to AUTH LOGIN with a username. If successful, expects
   * a base64-encoded password.
   *
   * @param {string} password - The server password.
   * @param {{statusCode: number, data: string}} command - Parsed command from
   *   the server.
   */
  _actionAUTH_LOGIN_PASS(password, command) {
    if (command.statusCode !== 334) {
      this._onNsError("smtp-auth-failure", command.data);
      return;
    }
    this.logger.debug("AUTH LOGIN PASS");
    this._currentAction = this._actionAUTHComplete;
    this._sendCommand(
      this._authenticator.getLoginPasswordToken(password),
      true
    );
  }

  /**
   * Response to AUTH CRAM, if successful expects base64 encoded challenge.
   *
   * @param {string} password - The server password.
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionAUTH_CRAM(password, command) {
    if (command.statusCode !== 334) {
      this._onNsError("smtp-auth-failure", command.data);
      return;
    }
    let token;
    try {
      token = this._authenticator.getCramMd5Token(password, command.data);
    } catch (e) {
      // A "*" line cancels the exchange, see rfc4954#section-4. The server
      // rejects it, which fails the login the usual way.
      this.logger.error(
        `Invalid CRAM-MD5 challenge "${command.data}", cancelling`,
        e
      );
      token = "*";
    }
    this._currentAction = this._actionAUTHComplete;
    this._sendCommand(token, true);
  }

  /**
   * Response to AUTH XOAUTH2 token, if error occurs send empty response
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionAUTH_XOAUTH2(command) {
    if (command.statusCode == 334) {
      this.logger.warn("Error during AUTH XOAUTH2, sending empty response");
      this._currentAction = this._actionAUTHComplete;
      this._sendCommand("");
    } else {
      this._actionAUTHComplete(command);
    }
  }

  /**
   * Response to AUTH GSSAPI, if successful expects a base64 encoded challenge.
   *
   * @param {object} command - Parsed command from the server {data, statusCode,
   *   success}
   * @param {boolean} [isFirstChallenge=false] - True when handling the 334
   *   response to the AUTH GSSAPI command itself.
   */
  _actionAUTH_GSSAPI(command, isFirstChallenge = false) {
    // GSSAPI auth can be multiple steps. We exchange tokens with the server
    // until success or failure.
    if (command.success) {
      this._actionAUTHComplete(command);
      return;
    }
    if (command.statusCode !== 334) {
      this._onNsError("smtp-auth-gssapi", command.data);
      return;
    }
    let token;
    try {
      // In GSSAPI the client speaks first, so the first challenge never
      // carries a token. Ignore whatever the server appended to "334 ":
      // Exchange sends "334 GSSAPI Supported" in response to "AUTH GSSAPI",
      // which is not valid base64 and would fail the login if not ignored.
      token = this._authenticator.getNextGssapiToken(
        isFirstChallenge ? "" : command.data
      );
    } catch (e) {
      this.logger.error(e);
      this._actionAUTHComplete({ success: false, data: "AUTH GSSAPI" });
      return;
    }
    this._currentAction = this._actionAUTH_GSSAPI;
    this._sendCommand(token, true);
  }

  /**
   * Response to AUTH NTLM, if successful expects a base64 encoded challenge.
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionAUTH_NTLM(command) {
    // NTLM auth can be multiple steps. We exchange tokens with the server
    // until success or failure.
    if (command.success) {
      this._actionAUTHComplete(command);
      return;
    }
    if (command.statusCode !== 334) {
      this._onNsError("smtp-auth-failure", command.data);
      return;
    }
    let token;
    try {
      token = this._authenticator.getNextNtlmToken(command.data);
    } catch (e) {
      this.logger.error(e);
      this._actionAUTHComplete({ success: false, data: "AUTH NTLM" });
      return;
    }
    this._currentAction = this._actionAUTH_NTLM;
    this._sendCommand(token, true);
  }

  /**
   * Checks if authentication succeeded or not. If successfully authenticated
   * emit `idle` to indicate that an e-mail can be sent using this connection
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionAUTHComplete(command) {
    this._authenticating = false;
    if (!command.success) {
      this._onAuthFailed(command);
      return;
    }

    this.logger.debug("Authentication successful.");
    this._oAuthRecoveryStep = 0;

    this._currentAction = this._actionIdle;
    this.onidle(); // ready to take orders
  }

  /**
   * Used when the connection is idle, not expecting anything from the server.
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionIdle(command) {
    this._onNsError("smtp-server-error", command.data);
  }

  /**
   * Response to MAIL FROM command. Proceed to defining RCPT TO list if successful
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionMAIL(command) {
    if (!command.success) {
      let error = "smtp-error-sending-from-command"; // default error message
      if (command.statusCode == 552) {
        // Too much mail data indicated by "size" parameter of MAIL FROM.
        // @see https://datatracker.ietf.org/doc/html/rfc5321#section-4.5.3.1.9
        error = "smtp-permanent-size-exceeded";
      }
      if (command.statusCode == 452 || command.statusCode == 451) {
        // @see https://datatracker.ietf.org/doc/html/rfc5321#section-4.5.3.1.10
        error = "smtp-too-many-recipients";
      }
      this._onNsError(error, command.data, null, command.statusCode);
      return;
    }
    this.logger.debug(
      "MAIL FROM successful, proceeding with " +
        this._envelope.rcptQueue.length +
        " recipients"
    );
    this.logger.debug("Adding recipient...");
    this._envelope.curRecipient = this._envelope.rcptQueue.shift();
    this._currentAction = this._actionRCPT;
    this._sendCommand(
      `RCPT TO:<${this._envelope.curRecipient}>${this._getRCPTParameters()}`
    );
  }

  /**
   * Prepare the RCPT params, currently only DSN params. If the server supports
   * DSN and sender requested DSN, append DSN params to each RCPT TO command.
   */
  _getRCPTParameters() {
    if (this._capabilities.includes("DSN") && this._envelope.requestDSN) {
      const notify = [];
      if (Services.prefs.getBoolPref("mail.dsn.request_never_on")) {
        notify.push("NEVER");
      } else {
        if (Services.prefs.getBoolPref("mail.dsn.request_on_success_on")) {
          notify.push("SUCCESS");
        }
        if (Services.prefs.getBoolPref("mail.dsn.request_on_failure_on")) {
          notify.push("FAILURE");
        }
        if (Services.prefs.getBoolPref("mail.dsn.request_on_delay_on")) {
          notify.push("DELAY");
        }
      }
      if (notify.length > 0) {
        return ` NOTIFY=${notify.join(",")}`;
      }
    }
    return "";
  }

  /**
   * Response to a RCPT TO command. If the command is unsuccessful, emit an
   * error to abort the sending.
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionRCPT(command) {
    if (!command.success) {
      this._onNsError(
        "smtp-error-sending-recipient-command",
        command.data,
        this._envelope.curRecipient,
        command.statusCode
      );
      return;
    }
    this._rcptCount++;
    this._envelope.responseQueue.push(this._envelope.curRecipient);

    if (this._envelope.rcptQueue.length) {
      // Send the next recipient.
      this._envelope.curRecipient = this._envelope.rcptQueue.shift();
      this._currentAction = this._actionRCPT;
      this._sendCommand(
        `RCPT TO:<${this._envelope.curRecipient}>${this._getRCPTParameters()}`
      );
    } else {
      this.logger.debug(
        `Total RCPTs during this connection: ${this._rcptCount}`
      );
      this.logger.debug("RCPT TO done. Proceeding with payload.");
      this._currentAction = this._actionDATA;
      this._sendCommand("DATA");
    }
  }

  /**
   * Response to the DATA command. Server is now waiting for a message, so emit `onready`
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionDATA(command) {
    // response should be 354 but according to this issue https://github.com/eleith/emailjs/issues/24
    // some servers might use 250 instead
    if (![250, 354].includes(command.statusCode)) {
      this._onNsError("smtp-error-sending-data-command", command.data);
      return;
    }

    this._currentAction = this._actionBody;
    this.onready(this._envelope.rcptFailed);
  }

  /**
   * Any reply before the end of the upload interrupts DATA. Preserve the
   * server's explanation, including a 421 followed immediately by EOF.
   *
   * @param {object} command - Parsed SMTP reply.
   */
  _actionBody(command) {
    this._onNsError("smtp-error-sending-message", command.data);
  }

  /**
   * Response from the server, once the message stream has ended with <CR><LF>.<CR><LF>
   * Emits `ondone`.
   *
   * @param {object} command Parsed command from the server {statusCode, data}
   */
  _actionStream(command) {
    this._reuseConnection = true; // Stays true for LMTP, may go false for SMTP.

    if (this.options.lmtp) {
      // LMTP returns a response code for *every* successfully set recipient
      // For every recipient the message might succeed or fail individually

      const rcpt = this._envelope.responseQueue.shift();
      if (!command.success) {
        this.logger.error("Local delivery to " + rcpt + " failed.");
        this._envelope.rcptFailed.push(rcpt);
      } else {
        this.logger.error("Local delivery to " + rcpt + " succeeded.");
      }

      if (this._envelope.responseQueue.length) {
        this._currentAction = this._actionStream;
        return;
      }

      this._currentAction = this._actionIdle;
      this.ondone();
    } else {
      // For SMTP the message either fails or succeeds, there is no information
      // about individual recipients

      if (!command.success) {
        this.logger.error("Message sending failed.");
      } else {
        this.logger.debug("Message sent successfully.");
        this.isRetry = false;
      }
      this._numMessages++; // Number of messages sent on current connection.

      // Obtain the messages per connection pref. If 0 or less, there is no
      // limit imposed.
      const msgsPerConn = this._server._getIntPrefWithDefault(
        "max_messages_per_connection",
        10
      );
      const messagesPerConnection = msgsPerConn > 0 ? msgsPerConn : 0;

      // If recipient count has exceeded 99 or message count per connection, if
      // enabled, has reached its limit, set reuseConnection flag false to cause
      // QUIT to be sent by _free() below. The next messages will be sent on the
      // next available SmtpClient instance with a new connection.
      if (
        this._rcptCount >= 100 ||
        (messagesPerConnection > 0 &&
          this._numMessages >= messagesPerConnection)
      ) {
        this._reuseConnection = false;
      }

      // If reuseConnection is set false above, don't start the QUIT timer
      // below since the connection will be closed and a new connection
      // established for the next message sent.
      // If reuseConnection is true, the timer will be started if the command
      // was successful (no retry needed). If timer is started, on timeout it
      // will attempt to send QUIT. If another message is sent before the
      // timeout, the timer will be cleared so delayed QUIT is not sent. This is
      // handled in connect().
      if (this._reuseConnection && command.success) {
        let delayInMs = this._server._getIntPrefWithDefault(
          "quit_delay_ms",
          5000
        );
        delayInMs = delayInMs > 0 ? delayInMs : 0;
        this._quitTimer = setTimeout(() => {
          this._quitTimer = null;
          this._reuseConnection = false; // Make new connection in connect()
          this.quit();
        }, delayInMs);
      }

      this._currentAction = this._actionIdle;
      if (command.success) {
        this.ondone();
      } else {
        this._onNsError("smtp-error-sending-message", command.data);
      }
    }

    this._free(!this._reuseConnection); // Send quit only if NOT reusing connection.
  }
}

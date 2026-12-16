/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

const LIMIT = 32 * 1024;
let mailbox;
let inbox;

add_setup(function () {
  Services.prefs.setBoolPref("mail.server.default.fetch_by_chunks", false);
  Services.prefs.setIntPref("mailnews.max_response_line_length", LIMIT);
  const daemon = new ImapDaemon();
  const server = makeServer(daemon, "", {
    postCommand(reader) {
      IMAP_RFC3501_handler.prototype.postCommand.call(this, reader);
      // Preserve bare LFs in BODY[] and the advertised literal length.
      reader.preventLFMunge();
    },
    _dispatchCommand(command, args) {
      // The fake server uses NUL to separate responses. Insert the actual
      // NUL only after framing, without changing the literal length.
      return IMAP_RFC3501_handler.prototype._dispatchCommand
        .call(this, command, args)
        .replaceAll("embedded!NUL", "embedded\0NUL");
    },
  });
  const incoming = createLocalIMAPServer(server.port);
  incoming.maximumConnectionsNumber = 1;
  const account = MailServices.accounts.createAccount();
  account.incomingServer = incoming;
  account.addIdentity(MailServices.accounts.createIdentity());
  registerCleanupFunction(() => {
    incoming.closeCachedConnections();
    server.stop();
    MailServices.accounts.removeAccount(account);
  });
  mailbox = daemon.getMailbox("INBOX");
  inbox = incoming.rootFolder
    .getChildNamed("INBOX")
    .QueryInterface(Ci.nsIMsgImapMailFolder);
});

async function addMessage(input) {
  const data = "data:message/rfc822;base64," + btoa(input);
  mailbox.addMessage(new ImapMessage(data, mailbox.uidnext++, []));
  const update = new PromiseTestUtils.PromiseUrlListener();
  inbox.updateFolderWithListener(false, update);
  await update.promise;
}

// Alternate bulk reads with lines that require the line parser. Number the
// lines so that skipping or duplicating a buffer is visible in the result.
add_task(async function testMixedLiteral() {
  const headers =
    "From: sender@example.invalid\r\n" +
    "To: recipient@example.invalid\r\n" +
    "Subject: Mixed literal\r\n" +
    "Message-ID: <mixed-literal@example.invalid>\r\n\r\n";
  let input = headers;
  const eol = AppConstants.platform == "win" ? "\r\n" : "\n";
  let expected =
    "X-Mozilla-Status: 0001" +
    eol +
    "X-Mozilla-Status2: 00000000" +
    eol +
    headers;
  for (let i = 0; i < 4; i++) {
    // Each run exceeds both the 8 KiB input buffer and the 16000-byte cache.
    for (let j = 0; j < 512; j++) {
      const line = i + "/" + j + " 0123456789abcdef0123456789abcdef\r\n";
      input += line;
      expected += line;
    }
    input += "bare LF\nextra CR\r\r\nembedded!NUL\r\n";
    expected += "bare LF\r\nextra CR\r\nembedded NUL\r\n";
  }
  // Longer than either buffer, but still legal at the response line limit.
  const trailer = "x".repeat(LIMIT) + "\r\nback to bulk\r\n\r\nlast line\r\n";
  input += trailer;
  expected += trailer;

  await addMessage(input);
  const download = new PromiseTestUtils.PromiseUrlListener();
  inbox.downloadAllForOffline(download, false);
  await download.promise;
  const [msg] = [...inbox.messages];
  Assert.ok(
    msg.flags & Ci.nsMsgMessageFlags.Offline,
    "The message should be stored offline"
  );
  const stream = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(
    Ci.nsIScriptableInputStream
  );
  stream.init(inbox.getMsgInputStream(msg));
  let actual = "";
  while (stream.available()) {
    actual += stream.readBytes(stream.available());
  }
  stream.close();
  Assert.equal(
    actual.length,
    expected.length,
    "The downloaded message length should match"
  );
  Assert.strictEqual(actual, expected, "The stored bytes should be normalised");
});

add_task(async function testOverLimitLiteral() {
  const messageId = "over-limit-literal@example.invalid";
  await addMessage(
    `Subject: Over limit\r\nMessage-ID: <${messageId}>\r\n\r\n` +
      "clean line\r\n".repeat(100) +
      "x".repeat(LIMIT + 1) +
      "\r\nlast line\r\n"
  );
  const msg = inbox.msgDatabase.getMsgHdrForMessageID(messageId);
  const download = new PromiseTestUtils.PromiseUrlListener();
  inbox.downloadAllForOffline(download, false);
  await Assert.rejects(
    download.promise,
    /./,
    "An overlong line should fail the URL"
  );
  Assert.ok(
    !(msg.flags & Ci.nsMsgMessageFlags.Offline),
    "No partial copy should be stored"
  );
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Tests server side searches that send the search value as a literal, and that
 * nothing more is sent once the server rejects a literal.
 */

var server, incomingServer, inbox;
var rejectLiterals = false;
var searchArgs = null;

add_setup(async function () {
  const daemon = new ImapDaemon();
  server = makeServer(daemon, "", {
    onError(tag, realLine) {
      if (rejectLiterals && /\{\d+\}$/.test(realLine)) {
        this._tag = tag;
        return `${tag} BAD no literals here`;
      }
      return IMAP_RFC3501_handler.prototype.onError.call(this, tag, realLine);
    },
    SEARCH(args) {
      searchArgs = args;
      return "* SEARCH\0OK SEARCH completed";
    },
  });

  const account = MailServices.accounts.createAccount();
  incomingServer = account.incomingServer =
    MailServices.accounts.createIncomingServer("user", "localhost", "imap");
  incomingServer.password = "password";
  incomingServer.port = server.port;
  incomingServer.QueryInterface(
    Ci.nsIImapIncomingServer
  ).maximumConnectionsNumber = 1;

  await discoverFolders();
  inbox = incomingServer.rootFolder.getChildNamed("INBOX");

  registerCleanupFunction(() => {
    incomingServer.closeCachedConnections();
    MailServices.accounts.removeAccount(account, false);
    server.stop();
  });
});

async function discoverFolders() {
  const listener = new PromiseTestUtils.PromiseUrlListener();
  MailServices.imap.discoverAllFolders(
    incomingServer.rootFolder,
    listener,
    null
  );
  await listener.promise;
}

/**
 * Runs a server side search for messages with the given text in a field.
 *
 * @param {string} text - The text to search for.
 * @param {nsMsgSearchAttribValue} [attrib] - The field to search in.
 */
async function searchText(text, attrib = Ci.nsMsgSearchAttrib.Subject) {
  const searchSession = Cc[
    "@mozilla.org/messenger/searchSession;1"
  ].createInstance(Ci.nsIMsgSearchSession);
  const term = searchSession.createTerm();
  term.attrib = attrib;
  term.op = Ci.nsMsgSearchOp.Contains;
  const value = term.value;
  value.attrib = attrib;
  value.str = text;
  term.value = value;
  searchSession.appendTerm(term);
  searchSession.addScopeTerm(Ci.nsMsgSearchScope.onlineMail, inbox);

  searchArgs = null;
  const listener = new PromiseTestUtils.PromiseSearchNotify(searchSession);
  searchSession.search(null);
  await listener.promise;
}

add_task(async function test_nonAsciiSearch() {
  await searchText("\u00e4");
  Assert.ok(searchArgs, "the server should have received the search");
  Assert.equal(
    searchArgs.at(-1),
    "\u00c3\u00a4",
    "the literal should have been received as the search value"
  );
  await discoverFolders();
});

add_task(async function test_nonAsciiSearchWithSpecials() {
  await searchText('"a>\\\u00e4');
  Assert.ok(searchArgs, "the server should have received the search");
  Assert.equal(
    searchArgs.at(-1),
    '"a>\\\u00c3\u00a4',
    "the literal should have been received unescaped as the search value"
  );
  await discoverFolders();
});

add_task(async function test_nonAsciiSearchWithTrailingSpace() {
  await searchText("\u00e4 ");
  Assert.ok(searchArgs, "the server should have received the search");
  Assert.equal(
    searchArgs.at(-1),
    "\u00c3\u00a4 ",
    "the literal should have been received with the trailing space"
  );
  await discoverFolders();
});

add_task(async function test_nonAsciiToOrCCSearch() {
  await searchText("\u00e4\u00e4", Ci.nsMsgSearchAttrib.ToOrCC);
  Assert.ok(searchArgs, "the server should have received the search");
  const expected = "\u00c3\u00a4\u00c3\u00a4";
  Assert.deepEqual(
    searchArgs.slice(-6),
    ["OR", "TO", expected, "HEADER", "CC", expected],
    "both literals should have been received"
  );
  await discoverFolders();
});

add_task(async function test_asciiSearchWithSpecials() {
  await searchText('"a>\\');
  Assert.ok(searchArgs, "the server should have received the search");
  Assert.equal(
    searchArgs.at(-1),
    '"a>\\',
    "the quoted string should have been received as the search value"
  );
  await discoverFolders();
});

add_task(async function test_rejectedLiteral() {
  rejectLiterals = true;
  searchArgs = null;
  const searchSession = Cc[
    "@mozilla.org/messenger/searchSession;1"
  ].createInstance(Ci.nsIMsgSearchSession);

  const sentBefore = server.playTransaction().them.length;
  const listener = new PromiseTestUtils.PromiseSearchNotify(searchSession);
  MailServices.imap
    .QueryInterface(Ci.nsIMsgMessageService)
    .Search(searchSession, false, inbox, "SEARCH SUBJECT {11}\r\nz002 LOGOUT");
  await Assert.rejects(listener.promise, /./, "the search should fail");
  rejectLiterals = false;

  const lines = server.playTransaction().them.slice(sentBefore);
  Assert.ok(
    lines.some(line => line.endsWith("SEARCH SUBJECT {11}")),
    "the literal size should have been sent"
  );
  Assert.ok(
    !lines.some(line => line.includes("z002")),
    "nothing should be sent after the server rejected the literal"
  );
  Assert.equal(searchArgs, null, "no search should have run");
  await discoverFolders();
});

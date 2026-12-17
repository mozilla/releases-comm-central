/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests how the addresses in Disposition-Notification-To decide whether a
 * receipt is sent automatically: every address has to match the Return-Path
 * address, and every address has to be inside the identity's domain for the
 * message to count as inside the domain.
 */

const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);
const { nsMailServer } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/Maild.sys.mjs"
);
const { SmtpDaemon, SMTP_RFC2821_handler } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/Smtpd.sys.mjs"
);

let server;

/**
 * @returns {string[]} The commands the fake SMTP server has received.
 */
function commands() {
  return [server.playTransaction()].flat().flatMap(t => t.them);
}

add_setup(function () {
  server = new nsMailServer(
    daemon => new SMTP_RFC2821_handler(daemon),
    new SmtpDaemon()
  );
  server.start();
  registerCleanupFunction(() => server.stop());

  localAccountUtils.loadLocalMailAccount();
  const localAccount = MailServices.accounts.findAccountForServer(
    localAccountUtils.incomingServer
  );
  const smtpServer = localAccountUtils.create_outgoing_server(
    "smtp",
    "user",
    "password",
    { port: server.port }
  );
  const identity = MailServices.accounts.createIdentity();
  identity.email = "bob@t2.example.net";
  identity.smtpServerKey = smtpServer.key;
  localAccount.addIdentity(identity);
  localAccount.defaultIdentity = identity;

  Services.prefs.setBoolPref("mail.mdn.report.enabled", true);
  Services.prefs.setIntPref("mail.mdn.report.not_in_to_cc", 1);
  Services.prefs.setIntPref("mail.mdn.report.outside_domain", 1);
  Services.prefs.setIntPref("mail.mdn.report.other", 1);
  localAccountUtils.inboxFolder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .addMessage(
      "From: alice@t1.example.com\r\n" +
        "To: bob@t2.example.net\r\n" +
        "\r\nhello\r\n"
    );
});

/**
 * @param {string} returnPath
 * @param {string} dnt - The Disposition-Notification-To header value.
 * @returns {boolean} Whether the user would be asked to send the receipt.
 */
function process(returnPath, dnt) {
  const mimeHdr = Cc["@mozilla.org/messenger/mimeheaders;1"].createInstance(
    Ci.nsIMimeHeaders
  );
  mimeHdr.initialize(
    "From: alice@t1.example.com\r\n" +
      "To: bob@t2.example.net\r\n" +
      `Return-Path: ${returnPath}\r\n` +
      `Disposition-Notification-To: ${dnt}\r\n`
  );
  const msgHdr = mailTestUtils.firstMsgHdr(localAccountUtils.inboxFolder);
  const mdnGenerator = Cc[
    "@mozilla.org/messenger-mdn/generator;1"
  ].createInstance(Ci.nsIMsgMdnGenerator);
  return mdnGenerator.process(
    Ci.nsIMsgMdnGenerator.eDisplayed,
    localAccountUtils.inboxFolder,
    msgHdr.messageKey,
    mimeHdr,
    false
  );
}

add_task(function test_mismatchAsks() {
  for (const [returnPath, dnt] of [
    ["<alice@t1.example.com>", "<alice@t1.example.com>, eve@t1.example.com"],
    ["<alice@t1.example.com>", "eve@t1.example.com, <alice@t1.example.com>"],
    [
      "<alice@t1.example.com>",
      "Alice <alice@t1.example.com>, Eve <eve@t1.example.com>",
    ],
    ["<alice@t1.example.com>", '"alice@t1.example.com" <eve@t1.example.com>'],
    ["<alice@t1.example.com>", "eve@t1.example.com"],
    ["<>", "alice@t1.example.com"],
    ["", "alice@t1.example.com"],
  ]) {
    Assert.ok(
      process(returnPath, dnt),
      `MDN should need confirmation for Return-Path ${returnPath} and DNT ${dnt}`
    );
  }
});

add_task(async function test_matchSendsAutomatically() {
  // Requested by the identity itself, so not sent; the transaction check below
  // fails if it is.
  Assert.ok(
    !process("<BOB@T2.Example.net>", "Bob <BOB@T2.Example.net>"),
    "MDN should not need confirmation when requested by the identity itself"
  );
  Assert.ok(
    !process("<alice@t1.example.com>", "Alice <alice@t1.example.com>"),
    "MDN should be sent automatically when DNT matches Return-Path"
  );
  Assert.ok(
    !process(
      "<alice@t1.example.com>",
      "alice@t1.example.com, <alice@t1.example.com>"
    ),
    "MDN should be sent automatically when DNT repeats the Return-Path address"
  );
  Assert.ok(
    !process("<alice@t1.example.com>", "ALICE@T1.Example.com"),
    "MDN should be sent automatically when DNT matches Return-Path in another case"
  );

  await TestUtils.waitForCondition(
    () => commands().filter(c => c == "DATA").length >= 3,
    "all receipts should be sent"
  );
  Assert.deepEqual(
    commands().filter(c => c.startsWith("RCPT TO:")),
    [
      "RCPT TO:<alice@t1.example.com>",
      "RCPT TO:<alice@t1.example.com>",
      "RCPT TO:<ALICE@T1.Example.com>",
    ],
    "each receipt should only be sent to the Return-Path address"
  );
});

add_task(async function test_outsideDomain() {
  Services.prefs.setIntPref("mail.mdn.report.outside_domain", 2);
  try {
    for (const [returnPath, dnt] of [
      [
        "<alice@t1.example.com>",
        '"carol@t2.example.net" <alice@t1.example.com>',
      ],
      [
        "<alice@t2.example.net.t1.example.com>",
        "alice@t2.example.net.t1.example.com",
      ],
      ["<alice@sub.t2.example.net>", "alice@sub.t2.example.net"],
    ]) {
      Assert.ok(
        process(returnPath, dnt),
        `MDN should need confirmation for DNT outside the domain: ${dnt}`
      );
    }

    Assert.ok(
      !process("<carol@t2.example.net>", "Carol <carol@T2.Example.NET>"),
      "MDN should be sent automatically for DNT inside the domain"
    );
    await TestUtils.waitForCondition(
      () => commands().filter(c => c == "DATA").length >= 4,
      "the receipt inside the domain should be sent"
    );
    Assert.equal(
      commands().findLast(c => c.startsWith("RCPT TO:")),
      "RCPT TO:<carol@T2.Example.NET>",
      "the receipt should be sent to the address inside the domain"
    );
  } finally {
    Services.prefs.setIntPref("mail.mdn.report.outside_domain", 1);
  }
});

add_task(function test_mixedDomains() {
  // Neither setting sends automatically, so the result only depends on whether
  // the message counts as inside the domain.
  Services.prefs.setIntPref("mail.mdn.report.other", 2);
  Services.prefs.setIntPref("mail.mdn.report.outside_domain", 0);
  try {
    Assert.ok(
      process("<carol@t2.example.net>", "carol@t2.example.net"),
      "MDN should need confirmation for DNT inside the domain"
    );
    for (const dnt of [
      "alice@t1.example.com, carol@t2.example.net",
      "carol@t2.example.net, alice@t1.example.com",
    ]) {
      Assert.ok(
        !process("<alice@t1.example.com>", dnt),
        `MDN should not be sent when any DNT address is outside the domain: ${dnt}`
      );
    }
  } finally {
    Services.prefs.setIntPref("mail.mdn.report.other", 1);
    Services.prefs.setIntPref("mail.mdn.report.outside_domain", 1);
  }
});

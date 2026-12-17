/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that the not-in-To/Cc MDN policy matches the identity against the
 * recipient mailboxes only, not against display names or substrings.
 */

localAccountUtils.loadLocalMailAccount();

const localAccount = MailServices.accounts.findAccountForServer(
  localAccountUtils.incomingServer
);
const identity = MailServices.accounts.createIdentity();
identity.email = "bob@t2.example.net";
localAccount.addIdentity(identity);
localAccount.defaultIdentity = identity;

add_setup(function () {
  Services.prefs.setBoolPref("mail.mdn.report.enabled", true);
  // The requester is always outside the identity's domain. If the identity is
  // in To/Cc, only the outside-domain policy (never send) applies. If not, the
  // not-in-To/Cc policy (ask) applies too, and as the two disagree, the user
  // is asked. So needing confirmation means the identity wasn't in To/Cc.
  Services.prefs.setIntPref("mail.mdn.report.not_in_to_cc", 2);
  Services.prefs.setIntPref("mail.mdn.report.outside_domain", 0);
  localAccountUtils.inboxFolder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .addMessage(
      "From: alice@t1.example.com\r\n" +
        "To: bob@t2.example.net\r\n" +
        "\r\nhello\r\n"
    );
});

function process(recipientHeaders) {
  const headers =
    "From: alice@t1.example.com\r\n" +
    recipientHeaders +
    "Return-Path: alice@t1.example.com\r\n" +
    "Disposition-Notification-To: alice@t1.example.com\r\n";
  const mimeHdr = Cc["@mozilla.org/messenger/mimeheaders;1"].createInstance(
    Ci.nsIMimeHeaders
  );
  mimeHdr.initialize(headers);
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

add_task(function test_notInToCc() {
  for (const headers of [
    "To: Decoy <decoy@t1.example.com>\r\n",
    'To: "bob@t2.example.net" <decoy@t1.example.com>\r\n',
    "To: =?UTF-8?B?Ym9iQHQyLmV4YW1wbGUubmV0?= <decoy@t1.example.com>\r\n",
    "To: decoy@t1.example.com\r\n" +
      'Cc: "bob@t2.example.net" <decoy2@t1.example.com>\r\n',
    "To: xbob@t2.example.net\r\n",
    "To: bob@t2.example.net.example.com\r\n",
  ]) {
    Assert.ok(
      process(headers),
      `MDN should need confirmation when not in To/Cc: ${headers}`
    );
  }
});

add_task(function test_inToCc() {
  for (const headers of [
    "To: bob@t2.example.net\r\n",
    "To: Bob <BOB@t2.example.net>\r\n",
    "To: decoy@t1.example.com, Bob <bob@t2.example.net>\r\n",
    "To: decoy@t1.example.com\r\nCc: bob@t2.example.net\r\n",
    "To: Friends: decoy@t1.example.com, bob@t2.example.net;\r\n",
  ]) {
    Assert.ok(
      !process(headers),
      `MDN should not need confirmation when in To/Cc: ${headers}`
    );
  }
});

add_task(function test_replyToInToCc() {
  identity.replyTo = "Bob <bob@reply.example.net>";
  Assert.ok(
    !process("To: bob@reply.example.net\r\n"),
    "MDN should not need confirmation when the reply-to address is in To"
  );
  Assert.ok(
    process('To: "bob@reply.example.net" <decoy@t1.example.com>\r\n'),
    "MDN should need confirmation when the reply-to address is only a display name"
  );
  identity.replyTo = "";
});

add_task(function test_identityChoice() {
  // Bob is the first identity, so a display name or substring match on his
  // address would choose him over Carol, who the message was sent to.
  const carol = MailServices.accounts.createIdentity();
  carol.email = "carol@t2.example.net";
  localAccount.addIdentity(carol);
  for (const headers of [
    'To: "bob@t2.example.net" <carol@t2.example.net>\r\n',
    "To: xbob@t2.example.net, carol@t2.example.net\r\n",
    'To: "bob@t2.example.net" <decoy@t1.example.com>\r\n' +
      "Cc: carol@t2.example.net\r\n",
  ]) {
    Assert.ok(
      !process(headers),
      `MDN should not need confirmation for the identity in To/Cc: ${headers}`
    );
  }
  localAccount.removeIdentity(carol);
});

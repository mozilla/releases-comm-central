/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Tests which folders get the Sent and Queue flags when a message is copied
 * after sending or queueing. The copy itself doesn't set any flags; the
 * identity designates its Sent folder and the send code its Outbox.
 */

let gServer, gIdentity, gSent;

add_setup(function () {
  localAccountUtils.loadLocalMailAccount();
  gServer = setupServerDaemon();
  gServer.start();
  registerCleanupFunction(() => gServer.stop());

  gSent = localAccountUtils.rootFolder.createLocalSubfolder("My Sent");
  gIdentity = getSmtpIdentity(
    "from@tinderbox.invalid",
    getBasicSmtpServer(gServer.port)
  );
  gIdentity.doFcc = true;
  gIdentity.fccFolderPickerMode = "1";
  gIdentity.fccFolderURI = gSent.URI;
  const account = MailServices.accounts.createAccount();
  account.addIdentity(gIdentity);
  registerCleanupFunction(() =>
    MailServices.accounts.removeAccount(account, false)
  );
});

async function sendMessage(subject, deliverMode, fcc = "") {
  gServer.resetTest();
  const fields = Cc[
    "@mozilla.org/messengercompose/composefields;1"
  ].createInstance(Ci.nsIMsgCompFields);
  fields.to = "Nobody <nobody@tinderbox.invalid>";
  fields.subject = subject;
  fields.fcc = fcc;
  await richCreateMessage(fields, [], gIdentity, null, deliverMode);
}

function subjectsIn(folder) {
  return [...folder.msgDatabase.enumerateMessages()].map(hdr => hdr.subject);
}

add_task(async function test_configuredSentFolder() {
  gSent.clearFlag(Ci.nsMsgFolderFlags.SentMail);

  await sendMessage("To Sent", Ci.nsIMsgSend.nsMsgDeliverNow);
  Assert.deepEqual(subjectsIn(gSent), ["To Sent"], "should copy to Sent");
  Assert.ok(
    gSent.getFlag(Ci.nsMsgFolderFlags.SentMail),
    "the identity should designate its Sent folder"
  );
});

add_task(async function test_explicitFccToSentFolder() {
  // Only the identity designates its Sent folder, when it resolves the default
  // Fcc. An explicit Fcc, even to that same folder, doesn't.
  gSent.clearFlag(Ci.nsMsgFolderFlags.SentMail);

  await sendMessage("Explicit Sent", Ci.nsIMsgSend.nsMsgDeliverNow, gSent.URI);
  Assert.ok(
    subjectsIn(gSent).includes("Explicit Sent"),
    "should copy to the Fcc folder"
  );
  Assert.ok(
    !gSent.getFlag(Ci.nsMsgFolderFlags.SentMail),
    "an explicit Fcc should not designate the Sent folder"
  );
  gSent.setFlag(Ci.nsMsgFolderFlags.SentMail);
});

add_task(async function test_fccToOrdinaryFolder() {
  const folder =
    localAccountUtils.rootFolder.createLocalSubfolder("Ordinary Fcc");

  await sendMessage("To ordinary", Ci.nsIMsgSend.nsMsgDeliverNow, folder.URI);
  Assert.deepEqual(
    subjectsIn(folder),
    ["To ordinary"],
    "should copy to the Fcc folder"
  );
  Assert.ok(
    !folder.getFlag(Ci.nsMsgFolderFlags.SentMail),
    "an Fcc folder should not become a Sent folder"
  );
});

add_task(async function test_existingCustomOutbox() {
  const outbox =
    localAccountUtils.rootFolder.createLocalSubfolder("Existing Outbox");
  Assert.ok(!outbox.getFlag(Ci.nsMsgFolderFlags.Queue));
  Services.prefs.setCharPref("mail.default_sendlater_uri", outbox.URI);
  registerCleanupFunction(() =>
    Services.prefs.clearUserPref("mail.default_sendlater_uri")
  );

  await sendMessage("Queued", Ci.nsIMsgSend.nsMsgQueueForLater);
  Assert.deepEqual(subjectsIn(outbox), ["Queued"], "should queue the message");
  Assert.ok(
    outbox.getFlag(Ci.nsMsgFolderFlags.Queue),
    "the configured Outbox should get the Queue flag"
  );
});

add_task(async function test_unescapedOutboxPref() {
  const outbox =
    localAccountUtils.rootFolder.createLocalSubfolder("Spaced Outbox");
  const unescaped = outbox.URI.replaceAll("%20", " ");
  Assert.notEqual(unescaped, outbox.URI, "the URI should contain spaces");
  Services.prefs.setCharPref("mail.default_sendlater_uri", unescaped);
  registerCleanupFunction(() =>
    Services.prefs.clearUserPref("mail.default_sendlater_uri")
  );

  await sendMessage("Queued unescaped", Ci.nsIMsgSend.nsMsgQueueForLater);
  Assert.deepEqual(
    subjectsIn(outbox),
    ["Queued unescaped"],
    "should queue the message in the configured Outbox"
  );
  Assert.equal(
    Services.prefs.getCharPref("mail.default_sendlater_uri"),
    outbox.URI,
    "the pref should be stored escaped"
  );
});

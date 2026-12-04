/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Tests that send later falls back to the default Outbox when
 * mail.default_sendlater_uri is empty. This needs its own process because
 * nsMsgSendLater caches the Outbox it found.
 */

add_task(function test_emptyOutboxPref() {
  localAccountUtils.loadLocalMailAccount();
  const defaultUri = Services.prefs
    .getDefaultBranch("")
    .getCharPref("mail.default_sendlater_uri");
  const outbox = localAccountUtils.rootFolder.getChildNamed("Unsent Messages");
  Assert.equal(
    outbox.URI,
    defaultUri,
    "the local account should have the default Outbox"
  );

  Services.prefs.setCharPref("mail.default_sendlater_uri", "");
  registerCleanupFunction(() =>
    Services.prefs.clearUserPref("mail.default_sendlater_uri")
  );

  const sendLater = Cc["@mozilla.org/messengercompose/sendlater;1"].getService(
    Ci.nsIMsgSendLater
  );
  Assert.equal(
    sendLater.getUnsentMessagesFolder(null),
    outbox,
    "Send later should use the default Outbox"
  );
});

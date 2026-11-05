/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that the X-Mozilla-Status and X-Mozilla-Keys headers of messages on an
 * IMAP server are ignored, since they are controlled by the sender.
 */

var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

function addMessage(from, extraHeaders) {
  const message = [
    `From: ${from}`,
    "To: recipient@example.invalid",
    `Subject: Message from ${from}`,
    "Date: Mon, 01 Jan 2024 00:00:00 +0000",
    `Message-ID: <${IMAPPump.mailbox.uidnext}@example.invalid>`,
    extraHeaders,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    "Body",
    "",
  ].join("\r\n");
  IMAPPump.mailbox.addMessage(
    new ImapMessage(
      "data:text/plain;base64," + btoa(message),
      IMAPPump.mailbox.uidnext++,
      []
    )
  );
}

add_setup(async function () {
  // These headers aren't fetched from the server unless asked for.
  Services.prefs.setCharPref(
    "mailnews.customDBHeaders",
    "X-Mozilla-Status X-Mozilla-Keys"
  );
  setupIMAPPump();

  addMessage(
    "feed@example.invalid",
    "X-Mozilla-Status: 0040\r\nX-Mozilla-Keys: $label1"
  );
  addMessage("expunged@example.invalid", "X-Mozilla-Status: 0008");

  const listener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(false, listener);
  await listener.promise;
});

add_task(function test_mozillaHeadersIgnored() {
  const messages = [...IMAPPump.inbox.msgDatabase.enumerateMessages()];
  for (const from of ["feed@example.invalid", "expunged@example.invalid"]) {
    const message = messages.find(m => m.author == from);
    Assert.ok(message, `the message from ${from} should be listed`);
    if (!message) {
      continue;
    }
    Assert.ok(
      !(message.flags & Ci.nsMsgMessageFlags.FeedMsg),
      `the message from ${from} should not be a feed message`
    );
    Assert.ok(
      !message.getStringProperty("keywords").includes("$label1"),
      `the message from ${from} should not have a tag`
    );
  }
});

add_task(function endTest() {
  Services.prefs.clearUserPref("mailnews.customDBHeaders");
  teardownIMAPPump();
});

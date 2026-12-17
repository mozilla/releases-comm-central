/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that moving an IMAP message to a local folder stores a single set of
 * X-Mozilla-* headers, whether the message comes from the server or from the
 * offline store, and even when the message on the server has its own. The tags
 * of the message should be in the stored headers, so they survive a summary
 * rebuild.
 */

const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);
const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);

const makeMessage = id =>
  "X-Mozilla-Status: 0001\r\n" +
  "X-Mozilla-Status2: 00000000\r\n" +
  "X-Mozilla-Keys: $label1\r\n" +
  "\t$label2\r\n" +
  "From: alice@t1.example.com\r\n" +
  "To: bob@t2.example.net\r\n" +
  "Subject: X-Mozilla headers\r\n" +
  `Message-ID: <${id}@t1.example.com>\r\n` +
  "\r\n" +
  "X-Mozilla-Status: 0001 is not a header here\r\n";

add_setup(async function () {
  Services.prefs.setBoolPref(
    "mail.server.default.autosync_offline_stores",
    false
  );
  setupIMAPPump();
  registerCleanupFunction(teardownIMAPPump);
  for (const id of ["online", "offline"]) {
    IMAPPump.mailbox.addMessage(
      new ImapMessage(
        "data:text/plain;base64," + btoa(makeMessage(id)),
        IMAPPump.mailbox.uidnext++,
        ["$label3"]
      )
    );
  }
  const listener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(null, listener);
  await listener.promise;

  IMAPPump.inbox.downloadMessagesForOffline([getImapHdr("offline")], false);
  await TestUtils.waitForCondition(
    () => getImapHdr("offline").flags & Ci.nsMsgMessageFlags.Offline,
    "waiting for the message to be downloaded for offline use"
  );
});

function getImapHdr(id) {
  return IMAPPump.inbox.msgDatabase.getMsgHdrForMessageID(
    `${id}@t1.example.com`
  );
}

async function rebuildSummary(folder) {
  folder.msgDatabase.forceClosed();
  folder.msgDatabase = null;
  await IOUtils.remove(folder.summaryFile.path);
  const listener = new PromiseTestUtils.PromiseUrlListener();
  folder.parseFolder(listener);
  await listener.promise;
}

async function moveToLocal(imapHdr) {
  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyMessages(
    IMAPPump.inbox,
    [imapHdr],
    localAccountUtils.inboxFolder,
    true,
    copyListener,
    null,
    false
  );
  await copyListener.promise;
  return mailTestUtils.firstMsgHdr(localAccountUtils.inboxFolder);
}

function getStoredMessage(hdr) {
  const stream = hdr.folder.getMsgInputStream(hdr);
  const content = NetUtil.readInputStreamToString(stream, stream.available());
  stream.close();
  return content;
}

async function checkMovedMessage(imapHdr, description) {
  let hdr = await moveToLocal(imapHdr);
  const [headers, body] = getStoredMessage(hdr).split(/\r?\n\r?\n/);
  for (const name of [
    "X-Mozilla-Status",
    "X-Mozilla-Status2",
    "X-Mozilla-Keys",
  ]) {
    Assert.equal(
      headers.match(new RegExp(`^${name}:`, "gim"))?.length,
      1,
      `the message ${description} should have one ${name} header`
    );
  }
  Assert.stringMatches(
    headers,
    /^X-Mozilla-Keys: \$label3 *$/m,
    `the X-Mozilla-Keys header of the message ${description} should have its tags`
  );
  Assert.stringContains(
    body,
    "X-Mozilla-Status: 0001 is not a header here",
    `the body of the message ${description} should be kept`
  );
  Assert.equal(
    hdr.getStringProperty("keywords"),
    "$label3",
    `the message ${description} should have its tags`
  );
  Assert.ok(
    !(hdr.flags & Ci.nsMsgMessageFlags.Read),
    `the message ${description} should be unread`
  );

  const inbox = localAccountUtils.inboxFolder;
  await rebuildSummary(inbox);
  hdr = mailTestUtils.firstMsgHdr(inbox);
  Assert.equal(
    hdr.getStringProperty("keywords"),
    "$label3",
    `the message ${description} should have its tags after a rebuild`
  );
  Assert.ok(
    !(hdr.flags & Ci.nsMsgMessageFlags.Read),
    `the message ${description} should be unread after a rebuild`
  );

  const listener = new PromiseTestUtils.PromiseCopyListener();
  inbox.deleteMessages([hdr], null, true, false, listener, false);
  await listener.promise;
}

add_task(async function test_moveFromServer() {
  const imapHdr = getImapHdr("online");
  Assert.ok(
    !(imapHdr.flags & Ci.nsMsgMessageFlags.Offline),
    "the IMAP message should not be offline"
  );
  await checkMovedMessage(imapHdr, "from the server");
});

add_task(async function test_moveFromOfflineStore() {
  const imapHdr = getImapHdr("offline");
  Assert.ok(
    imapHdr.flags & Ci.nsMsgMessageFlags.Offline,
    "the IMAP message should be offline"
  );
  await checkMovedMessage(imapHdr, "from the offline store");
});

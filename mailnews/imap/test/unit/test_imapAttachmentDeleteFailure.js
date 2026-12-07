/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that a failure to append the modified message when deleting
 * attachments from an IMAP message is reported to the user, and that the
 * original message is kept.
 */

var { AlertTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/AlertTestUtils.sys.mjs"
);
var { AttachmentInfo } = ChromeUtils.importESModule(
  "resource:///modules/AttachmentInfo.sys.mjs"
);
var { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
var { MsgHdrToMimeMessage } = ChromeUtils.importESModule(
  "resource:///modules/gloda/MimeMessage.sys.mjs"
);
var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

const ATTACHMENT_NAME = "quota.txt";

let tempDir;

add_setup(async function () {
  setupIMAPPump();
  AlertTestUtils.register({
    confirmPS: () => true,
  });
  registerCleanupFunction(() => {
    AlertTestUtils.cleanup();
    teardownIMAPPump();
  });

  // Use a temporary directory of our own, so that leftover files of other
  // tests running in parallel can't interfere.
  tempDir = do_get_profile();
  tempDir.append("attachment-temp");
  tempDir.create(Ci.nsIFile.DIRECTORY_TYPE, 0o700);
  const originalTempDir = Services.dirsvc.get("TmpD", Ci.nsIFile);
  Services.dirsvc.undefine("TmpD");
  Services.dirsvc.set("TmpD", tempDir);
  registerCleanupFunction(() => {
    Services.dirsvc.undefine("TmpD");
    Services.dirsvc.set("TmpD", originalTempDir);
  });
  Assert.equal(
    PathUtils.tempDir,
    tempDir.path,
    "PathUtils.tempDir should use the test's temporary directory"
  );

  const message = new MessageGenerator().makeMessage({
    attachments: [{ filename: ATTACHMENT_NAME, body: "Over quota!" }],
  });
  const dataUri = Services.io.newURI(
    "data:text/plain;base64," + btoa(message.toMessageString())
  );
  IMAPPump.mailbox.addMessage(
    new ImapMessage(dataUri.spec, IMAPPump.mailbox.uidnext++, [])
  );
  const listener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(false, listener);
  await listener.promise;
});

/**
 * Get the attachments of the only message in the Inbox.
 *
 * @returns {Promise<{msgHdr: nsIMsgDBHdr, attachments: AttachmentInfo[]}>}
 */
async function getAttachments() {
  Assert.equal(
    IMAPPump.inbox.getTotalMessages(false),
    1,
    "the Inbox should have one message"
  );
  const msgHdr = mailTestUtils.firstMsgHdr(IMAPPump.inbox);
  const { promise, resolve } = Promise.withResolvers();
  MsgHdrToMimeMessage(
    msgHdr,
    null,
    (_msgHdr, mimeMessage) => resolve(mimeMessage.allAttachments),
    true // allowDownload
  );
  const attachments = (await promise).map(a => new AttachmentInfo(a));
  return { msgHdr, attachments };
}

/**
 * Wait for the next alert reported to the mail session.
 *
 * @returns {Promise<{message: string, silent: boolean}>}
 */
function waitForAlert() {
  return new Promise(resolve => {
    const listener = {
      QueryInterface: ChromeUtils.generateQI(["nsIMsgUserFeedbackListener"]),
      onAlert(message, serverKey, silent) {
        MailServices.mailSession.removeUserFeedbackListener(listener);
        resolve({ message, silent });
        return true;
      },
      onCertError() {},
    };
    MailServices.mailSession.addUserFeedbackListener(listener);
  });
}

/**
 * Get the temporary files AttachmentInfo writes the modified message to.
 *
 * @returns {Promise<string[]>} The paths of the files.
 */
async function getTempMessageFiles() {
  const children = await IOUtils.getChildren(tempDir.path);
  return children.filter(path =>
    /^tmp-msg.*\.eml$/.test(PathUtils.filename(path))
  );
}

/**
 * Check that the original message and its attachment are still there.
 */
async function checkOriginalKept() {
  Assert.equal(
    IMAPPump.mailbox._messages.filter(m => !m.flags.includes("\\Deleted"))
      .length,
    1,
    "the server should still have the original message"
  );
  const { attachments } = await getAttachments();
  Assert.equal(
    attachments[0].contentType,
    "text/plain",
    "the attachment should not be deleted"
  );
  Assert.deepEqual(
    await getTempMessageFiles(),
    [],
    "the temporary message file should be removed"
  );
}

add_task(async function test_appendFailureAlerts() {
  const { msgHdr, attachments } = await getAttachments();
  Assert.equal(
    attachments[0].name,
    ATTACHMENT_NAME,
    "the message should have the attachment"
  );

  IMAPPump.daemon.commandToFail = "APPEND";
  const alerted = waitForAlert();
  await Assert.rejects(
    AttachmentInfo.deleteAttachments(msgHdr, attachments, true),
    /Copy FAILED/,
    "deleting should fail when the server refuses the APPEND"
  );
  IMAPPump.daemon.commandToFail = "";
  const { message, silent } = await alerted;
  Assert.ok(!silent, "the alert should be shown to the user");
  Assert.stringContains(
    message,
    "APPEND failed",
    "the alert should show the server's error"
  );
  await checkOriginalKept();
});

add_task(async function test_appendFailureNoInteractionIsSilent() {
  const { msgHdr, attachments } = await getAttachments();

  IMAPPump.daemon.commandToFail = "APPEND";
  const alerted = waitForAlert();
  await Assert.rejects(
    AttachmentInfo.deleteAttachments(msgHdr, attachments),
    /Copy FAILED/,
    "deleting should fail when the server refuses the APPEND"
  );
  IMAPPump.daemon.commandToFail = "";
  const { silent } = await alerted;
  Assert.ok(silent, "the alert should not be shown to the user");
  await checkOriginalKept();
});

add_task(async function test_deleteSucceeds() {
  const { msgHdr, attachments } = await getAttachments();

  await AttachmentInfo.deleteAttachments(msgHdr, attachments, true);

  const { attachments: attachmentsAfter } = await getAttachments();
  Assert.equal(
    attachmentsAfter[0].contentType,
    "text/x-moz-deleted",
    "the attachment should be deleted"
  );
  Assert.deepEqual(
    await getTempMessageFiles(),
    [],
    "the temporary message file should be removed"
  );
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Invokes MessageSaver.saveToFile to check if the saved file as .eml .html or
 * .txt contains certain strings (header, body, ...).
 *
 * See `checkedContent` for the compared strings.
 */

var { MessageSaver } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/modules/MessageSaver.sys.mjs"
);
var { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
var { mailTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MailTestUtils.sys.mjs"
);
var { ImapMessage } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/Imapd.sys.mjs"
);
var { IMAPPump, setupIMAPPump, teardownIMAPPump } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/IMAPpump.sys.mjs"
);

var { FileTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/FileTestUtils.sys.mjs"
);

setupIMAPPump();

registerCleanupFunction(function () {
  teardownIMAPPump();
});

/**
 * Creates a SyntheticMessage and prepares it for loading it
 * into a fake IMAP inbox.
 *
 * @returns {object[]}
 *   [0] is an {ImapMessage}
 *   [1] is an {SyntheticMessage}
 */
async function createMessage() {
  const gMessageGenerator = new MessageGenerator();
  const synthMessage = gMessageGenerator.makeMessage();

  const msgURI = Services.io.newURI(
    "data:text/plain;base64," + btoa(synthMessage.toMessageString())
  );
  const imapInbox = IMAPPump.daemon.getMailbox("INBOX");
  const ImapMessageFromSynthMsg = new ImapMessage(
    msgURI.spec,
    imapInbox.uidnext++,
    []
  );
  return [ImapMessageFromSynthMsg, synthMessage];
}

/**
 * Adds a fake msg to a fake IMAP.
 *
 * @param {ImapMessage} fooMessage
 */
async function addImapMessage(fooMessage) {
  IMAPPump.mailbox.addMessage(fooMessage);
  const promiseUrlListener = new PromiseTestUtils.PromiseUrlListener();
  IMAPPump.inbox.updateFolderWithListener(false, promiseUrlListener);
  await promiseUrlListener.promise;
}

/**
 * Saves the file and waits until its able to load.
 * nsMessenger doesn't have an event for the loaded File.
 *
 * @param {string} fileEnding
 * @param {nsIMsgDBHdr} [hdr] - The message to save. Defaults to the first
 *   message in the IMAP inbox.
 * @returns {string}
 */
async function saveAndLoad(
  fileEnding,
  hdr = mailTestUtils.firstMsgHdr(IMAPPump.inbox)
) {
  // getTempFile guarantees that the file doesn't exist.
  const tmpFile = FileTestUtils.getTempFile(`someprefix${fileEnding}`);
  Assert.ok(
    tmpFile.path.endsWith(fileEnding),
    "Sanity check if the file ending is intact"
  );

  const uri = hdr.folder.getUriForMsg(hdr);

  await MessageSaver.saveToFile(uri, tmpFile.path);
  info(`File saved at ${tmpFile.path}`);

  const fileContent = await IOUtils.readUTF8(tmpFile.path);
  return fileContent;
}

/**
 * All of these strings must appear in the saved file.
 *
 * @param {SyntheticMessage} synthMessage
 *        This message is the original message.
 * @returns {object}
 */
function checkedContent(synthMessage) {
  return {
    // Skip dateCheck because of Formatting and Timezone.
    // date: synthMessage.date.toString(),
    fromName: synthMessage.from[0],
    fromEmail: synthMessage.from[1],
    subject: synthMessage.subject,
    toName: synthMessage.toName,
    toAddress: synthMessage.toAddress,
    body: synthMessage.bodyPart.body,
  };
}

async function emlTest(synthMessage) {
  const loadedFileContent = await saveAndLoad(".eml");
  const messageParts = checkedContent(synthMessage);
  for (const msgPart in messageParts) {
    Assert.stringContains(
      loadedFileContent,
      messageParts[msgPart],
      `nsMessenger::saveAs with .eml should contain ${msgPart}`
    );
  }
}

async function htmlTest(synthMessage) {
  const loadedFileContent = await saveAndLoad(".html");
  const messageParts = checkedContent(synthMessage);
  for (const msgPart in messageParts) {
    // Ignore CRs in case of platform EOL differences.
    Assert.stringContains(
      loadedFileContent.replaceAll(/\r/g, ""),
      messageParts[msgPart].replaceAll(/\r/g, ""),
      `nsMessenger::saveAs with .html should contain ${msgPart}`
    );
  }
}

async function txtTest(synthMessage) {
  const loadedFileContent = await saveAndLoad(".txt");
  const messageParts = checkedContent(synthMessage);
  for (const msgPart in messageParts) {
    // Ignore CRs in case of platform EOL differences.
    Assert.stringContains(
      loadedFileContent.replaceAll(/\r/g, ""),
      messageParts[msgPart].replaceAll(/\r/g, ""),
      `nsMessenger::saveAs with .txt should contain ${msgPart}`
    );
  }
}

add_task(async function test_saveAs() {
  const [fakedImapMessage, synthMessage] = await createMessage();
  await addImapMessage(fakedImapMessage);
  await emlTest(synthMessage);
  await txtTest(synthMessage);
  await htmlTest(synthMessage);
});

/**
 * Test that headers and bodies are converted to UTF-8 when saving as .txt or .html,
 * whatever charset they were sent in.
 */
add_task(async function test_saveAsConvertsCharset() {
  const japanese = "日本語";
  const german = "Grüße";
  const japaneseISO2022JP = "\x1b$BF|K\\8l\x1b(B";
  const japaneseShiftJIS = "\x93\xfa\x96\x7b\x8c\xea";
  const japaneseUTF8 = "\xe6\x97\xa5\xe6\x9c\xac\xe8\xaa\x9e";
  const germanLatin1 = "Gr\xfc\xdfe";

  const testCases = [
    {
      name: "plain text in ISO-2022-JP",
      contentType: "text/plain; charset=iso-2022-jp",
      body: japaneseISO2022JP,
      expected: [japanese],
    },
    {
      name: "flowed plain text in ISO-2022-JP",
      contentType: "text/plain; charset=iso-2022-jp; format=flowed",
      body: japaneseISO2022JP,
      expected: [japanese],
    },
    {
      name: "HTML in ISO-2022-JP",
      contentType: "text/html; charset=iso-2022-jp",
      body: `<html><body><p>${japaneseISO2022JP}</p></body></html>`,
      expected: [japanese],
    },
    {
      name: "HTML in ISO-2022-JP with a meta charset",
      contentType: "text/html; charset=iso-2022-jp",
      body:
        `<html><head><meta http-equiv="Content-Type" ` +
        `content="text/html; charset=iso-2022-jp"></head>` +
        `<body><p>${japaneseISO2022JP}</p></body></html>`,
      expected: [japanese],
    },
    {
      name: "plain text in Shift_JIS",
      contentType: "text/plain; charset=shift_jis",
      body: japaneseShiftJIS,
      expected: [japanese],
    },
    {
      name: "flowed plain text in ISO-8859-1",
      contentType: "text/plain; charset=iso-8859-1; format=flowed",
      body: germanLatin1,
      expected: [german],
    },
    {
      name: "HTML in windows-1252",
      contentType: "text/html; charset=windows-1252",
      body: `<html><body><p>${germanLatin1}</p></body></html>`,
      expected: [german],
    },
    {
      name: "plain text in UTF-8",
      contentType: "text/plain; charset=utf-8",
      body: japaneseUTF8,
      expected: [japanese],
    },
    {
      name: "parts in different charsets",
      contentType: "multipart/mixed; boundary=XXX",
      body: [
        "--XXX",
        "Content-Type: text/plain; charset=iso-2022-jp",
        "",
        japaneseISO2022JP,
        "--XXX",
        "Content-Type: text/plain; charset=windows-1252",
        "Content-Transfer-Encoding: 8bit",
        "",
        germanLatin1,
        "--XXX--",
      ].join("\r\n"),
      expected: [japanese, german],
    },
  ];

  // Neither ISO-2022-JP nor windows-1252 can represent all of the subject.
  const subject = `${german} ${japanese}`;
  const inbox = localAccountUtils.inboxFolder.QueryInterface(
    Ci.nsIMsgLocalMailFolder
  );
  for (const { name, contentType, body, expected } of testCases) {
    const hdr = inbox.addMessage(
      [
        "From - Sun Dec 13 00:00:00 2026",
        "From: from@example.com",
        "To: to@example.com",
        "Subject: =?UTF-8?B?R3LDvMOfZSDml6XmnKzoqp4=?=",
        "Date: Sun, 13 Dec 2026 00:00:00 +0000",
        "MIME-Version: 1.0",
        `Content-Type: ${contentType}`,
        "Content-Transfer-Encoding: 8bit",
        "",
        body,
        "",
      ].join("\r\n")
    );
    for (const fileEnding of [".txt", ".html"]) {
      // This throws if the file isn't valid UTF-8.
      const content = await saveAndLoad(fileEnding, hdr);
      for (const text of [subject, ...expected]) {
        Assert.stringContains(
          content,
          text,
          `${name} saved as ${fileEnding} should contain the text in UTF-8`
        );
      }
      Assert.ok(
        !content.includes("\x1b") && !content.includes("\ufffd"),
        `${name} saved as ${fileEnding} should not have unconverted or lost characters`
      );
    }
  }
});

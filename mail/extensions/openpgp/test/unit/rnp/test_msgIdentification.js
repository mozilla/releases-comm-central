/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that message identities used by the OpenPGP decryption cache
 * distinguish messages from different servers.
 */

"use strict";

const { EnigmailURIs } = ChromeUtils.importESModule(
  "chrome://openpgp/content/modules/uris.sys.mjs"
);
const { EnigmailSingletons } = ChromeUtils.importESModule(
  "chrome://openpgp/content/modules/singletons.sys.mjs"
);

function getNormalizedSpec(spec) {
  return EnigmailURIs.normalizedUrlSpec(Services.io.newURI(spec));
}

function sameMessage(spec1, spec2) {
  const normalized1 = getNormalizedSpec(spec1);
  const normalized2 = getNormalizedSpec(spec2);
  Assert.ok(normalized1, `${spec1} should be identified`);
  Assert.ok(normalized2, `${spec2} should be identified`);
  return normalized1 == normalized2;
}

add_task(function testImap() {
  const a = "imap://userA@127.0.0.1:1143/fetch%3EUID%3E/INBOX%3E41";

  Assert.ok(
    sameMessage(a, `${a}?header=filter&emitter=js&examineEncryptedParts=true`),
    "the same IMAP message with a query should have the same identity"
  );
  Assert.ok(
    !sameMessage(a, "imap://userB@127.0.0.1:1143/fetch%3EUID%3E/INBOX%3E41"),
    "IMAP messages of different users should have different identities"
  );
  Assert.ok(
    !sameMessage(a, "imap://userA@127.0.0.1:2143/fetch%3EUID%3E/INBOX%3E41"),
    "IMAP messages on different ports should have different identities"
  );
  Assert.ok(
    !sameMessage(a, "imap://userA@127.0.0.2:1143/fetch%3EUID%3E/INBOX%3E41"),
    "IMAP messages on different hosts should have different identities"
  );
  Assert.ok(
    !sameMessage(a, "imap://userA@127.0.0.1:1143/fetch%3EUID%3E/INBOX%3E42"),
    "IMAP messages with different UIDs should have different identities"
  );
  Assert.ok(
    !sameMessage(a, "imap://userA@127.0.0.1:1143/fetch%3EUID%3E/Archive%3E41"),
    "IMAP messages in different folders should have different identities"
  );
});

add_task(function testMailbox() {
  const mailDir = PathUtils.toFileURI(
    PathUtils.join(PathUtils.tempDir, "Mail")
  ).replace(/^file:/, "mailbox:");
  const a = `${mailDir}/Local%20Folders/Inbox?number=41`;
  const b = `${mailDir}/pop.example.com/Inbox?number=41`;

  Assert.ok(
    sameMessage(a, `${a}&part=1.1&filename=test.eml`),
    "the same local message with a query should have the same identity"
  );
  Assert.ok(
    !sameMessage(a, b),
    "local messages in different folders should have different identities"
  );
  Assert.ok(
    !sameMessage(a, `${mailDir}/Local%20Folders/Inbox?number=42`),
    "local messages with different keys should have different identities"
  );
});

add_task(function testFile() {
  const fileURI = PathUtils.toFileURI(
    PathUtils.join(PathUtils.tempDir, "test.eml")
  );
  const mailboxURI = fileURI.replace(/^file:/, "mailbox:");

  Assert.ok(
    sameMessage(
      `${fileURI}?type=application/x-message-display`,
      `${mailboxURI}?type=application/x-message-display&number=0`
    ),
    "a file and its mailbox URL should have the same identity"
  );
  Assert.ok(
    !sameMessage(fileURI, fileURI.replace(/test\.eml$/, "other.eml")),
    "different files should have different identities"
  );
});

add_task(function testExchange() {
  for (const scheme of ["x-moz-ews", "x-moz-graph"]) {
    const a = `${scheme}://userA@outlook.example.com/Inbox/41`;

    Assert.ok(
      sameMessage(a, `${a}?part=1.2&filename=test/42.eml`),
      `the same ${scheme} message with a query should have the same identity`
    );
    Assert.ok(
      !sameMessage(a, `${scheme}://userB@outlook.example.com/Inbox/41`),
      `${scheme} messages of different users should have different identities`
    );
    Assert.ok(
      !sameMessage(a, `${scheme}://userA@outlook.example.org/Inbox/41`),
      `${scheme} messages on different hosts should have different identities`
    );
    Assert.ok(
      !sameMessage(a, `${scheme}://userA@outlook.example.com/Inbox/42`),
      `${scheme} messages with different keys should have different identities`
    );
    Assert.ok(
      !sameMessage(a, `${scheme}://userA@outlook.example.com/Archive/41`),
      `${scheme} messages in different folders should have different identities`
    );
  }
  Assert.ok(
    !sameMessage(
      "x-moz-ews://userA@outlook.example.com/Inbox/41",
      "x-moz-graph://userA@outlook.example.com/Inbox/41"
    ),
    "EWS and Graph messages should have different identities"
  );
});

add_task(function testNews() {
  for (const scheme of ["news", "snews"]) {
    const a = `${scheme}://news.example.org:119/abc%40example.com?group=test.group&key=41`;

    Assert.ok(
      sameMessage(a, `${a}&part=1.2&filename=test.eml`),
      `the same ${scheme} message with a query should have the same identity`
    );
    Assert.ok(
      sameMessage(
        a,
        `${scheme}://news.example.org:119/other%40example.com?group=test.group&key=41`
      ),
      `${scheme} messages should be identified by group and key, not Message-ID`
    );
    Assert.ok(
      !sameMessage(
        a,
        `${scheme}://news.example.org:119/abc%40example.com?group=test.group&key=42`
      ),
      `${scheme} messages with different keys should have different identities`
    );
    Assert.ok(
      !sameMessage(
        a,
        `${scheme}://news.example.org:119/abc%40example.com?group=other.group&key=41`
      ),
      `${scheme} messages in different groups should have different identities`
    );
    Assert.ok(
      !sameMessage(
        a,
        `${scheme}://news.example.com:119/abc%40example.com?group=test.group&key=41`
      ),
      `${scheme} messages on different servers should have different identities`
    );
    Assert.ok(
      !sameMessage(
        a,
        `${scheme}://news.example.org:563/abc%40example.com?group=test.group&key=41`
      ),
      `${scheme} messages on different ports should have different identities`
    );
  }
  Assert.ok(
    !sameMessage(
      "news://news.example.org:119/abc%40example.com?group=test.group&key=41",
      "snews://news.example.org:119/abc%40example.com?group=test.group&key=41"
    ),
    "news and snews messages should have different identities"
  );

  const byId = "news://news.example.org:119/abc%40example.com";
  Assert.ok(
    sameMessage(byId, `${byId}?part=1.2&filename=test.eml`),
    "the same news message by Message-ID with a query should have the same identity"
  );
  Assert.ok(
    !sameMessage(byId, "news://news.example.org:119/other%40example.com"),
    "news messages with different Message-IDs should have different identities"
  );
  Assert.ok(
    !sameMessage(byId, "news://news.example.com:119/abc%40example.com"),
    "news messages by Message-ID on different servers should have different identities"
  );
  Assert.ok(
    !sameMessage(
      byId,
      "news://news.example.org:119/abc%40example.com?group=test.group&key=41"
    ),
    "news messages by Message-ID and by group and key should have different identities"
  );
});

add_task(function testUnidentifiable() {
  for (const spec of [
    "news://news.example.org/test.group",
    "news://news.example.org/abc%40example.com?group=test.group",
    "news://news.example.org/test.group?key=41",
    "news://news.example.org/%E0%A4%A%40example.com",
    "news://news.example.org/abc%40example.com?group=test.group&key=4x",
    "data:text/plain,test",
    "https://example.com/",
  ]) {
    Assert.equal(
      getNormalizedSpec(spec),
      null,
      `${spec} should not be identified`
    );
  }

  EnigmailSingletons.clearLastDecryptedMessage();
  EnigmailSingletons.lastDecryptedMessage.lastMessageSpec = getNormalizedSpec(
    "x-moz-ews://userA@outlook.example.com/Inbox/41"
  );
  EnigmailSingletons.lastDecryptedMessage.mimePartNumber = "1";
  Assert.ok(
    !EnigmailSingletons.isLastDecryptedMessagePart(
      getNormalizedSpec("news://news.example.org/test.group"),
      "1"
    ),
    "an unidentifiable message should not be recognized as the last one"
  );
  EnigmailSingletons.clearLastDecryptedMessage();
});

add_task(function testLastDecryptedMessagePart() {
  EnigmailSingletons.clearLastDecryptedMessage();
  EnigmailSingletons.lastDecryptedMessage.lastMessageSpec = getNormalizedSpec(
    "imap://userA@127.0.0.1:1143/fetch%3EUID%3E/INBOX%3E41"
  );
  EnigmailSingletons.lastDecryptedMessage.mimePartNumber = "1";

  const specA = getNormalizedSpec(
    "imap://userA@127.0.0.1:1143/fetch%3EUID%3E/INBOX%3E41"
  );
  const specB = getNormalizedSpec(
    "imap://userB@127.0.0.1:2143/fetch%3EUID%3E/INBOX%3E41"
  );
  Assert.ok(
    EnigmailSingletons.isLastDecryptedMessagePart(specA, "1"),
    "the decrypted message should be recognized as the last one"
  );
  Assert.ok(
    !EnigmailSingletons.isLastDecryptedMessagePart(specB, "1"),
    "a message from another account should not be recognized as the last one"
  );
  EnigmailSingletons.clearLastDecryptedMessage();
});

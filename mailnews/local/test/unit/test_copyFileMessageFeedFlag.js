/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that copyFileMessage() doesn't take the FeedMsg flag from an
 * X-Mozilla-Status header in the file, but still honours it when the caller
 * asks for it. Also tests that the flag stays that way after the folder
 * summary is rebuilt from the message store, including for files with
 * crafted X-Mozilla-Status headers, and that tags set or removed after the
 * copy survive a rebuild too.
 */

const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

const MESSAGE =
  "X-Mozilla-Status: 0040\r\n" +
  "X-Mozilla-Status2: 00000000\r\n" +
  "From: sender@invalid\r\n" +
  "To: recipient@invalid\r\n" +
  "Subject: Not a feed\r\n" +
  "Date: Wed, 28 Oct 2026 12:00:00 +0000\r\n" +
  "Message-ID: <not-a-feed@invalid>\r\n" +
  "Content-Type: text/plain; charset=UTF-8\r\n" +
  "\r\n" +
  "Hello\r\n";

// Messages trying to get FeedMsg past the store update, by putting the header
// where it is easy to miss.
const CRAFTED_STATUS_HEADERS = [
  // Lowercase name, and X-Mozilla-Keys so no X-Mozilla-* headers get added.
  "X-Mozilla-Keys: \r\nx-mozilla-status: 0040\r\n",
  // The first of duplicate headers is the one a summary rebuild uses.
  "X-Mozilla-Status: 0040\r\nX-Mozilla-Status: 0001\r\n" +
    "X-Mozilla-Status2: 00000000\r\n",
  // Past the start of the header block.
  `X-Mozilla-Keys: ${" ".repeat(600)}\r\nX-Mozilla-Status: 0040\r\n`,
];

let msgFile;

add_setup(async function () {
  localAccountUtils.loadLocalMailAccount();
  msgFile = await writeMessageFile("feedflag.eml", MESSAGE);
});

async function writeMessageFile(name, content) {
  const path = PathUtils.join(PathUtils.tempDir, name);
  await IOUtils.writeUTF8(path, content);
  registerCleanupFunction(() => IOUtils.remove(path));
  return IOUtils.getFile(path);
}

async function rebuildSummary(folder) {
  folder.msgDatabase.forceClosed();
  folder.msgDatabase = null;
  await IOUtils.remove(folder.summaryFile.path);
  const listener = new PromiseTestUtils.PromiseUrlListener();
  folder.parseFolder(listener);
  await listener.promise;
}

function getStoredMessage(hdr) {
  const stream = hdr.folder.getMsgInputStream(hdr);
  const content = NetUtil.readInputStreamToString(stream, stream.available());
  stream.close();
  return content;
}

// Message keys can change in a rebuild, store tokens don't.
function getMsgHdrByToken(folder, token) {
  return [...folder.messages].find(m => m.storeToken == token);
}

async function copyFile(flags, file = msgFile) {
  const copyListener = new PromiseTestUtils.PromiseCopyListener();
  MailServices.copy.copyFileMessage(
    file,
    localAccountUtils.inboxFolder,
    null,
    false,
    flags,
    "",
    copyListener,
    false
  );
  const { messageKeys } = await copyListener.promise;
  return localAccountUtils.inboxFolder.getMsgHdr(messageKeys[0]);
}

// The file says FeedMsg (X-Mozilla-Status: 0040) but the caller doesn't, so
// the message should not be treated as a feed.
add_task(async function test_feedFlagFromFileIgnored() {
  const hdr = await copyFile(Ci.nsMsgMessageFlags.Read);
  Assert.ok(
    !(hdr.flags & Ci.nsMsgMessageFlags.FeedMsg),
    "FeedMsg flag from the file should not be set"
  );
  Assert.ok(
    hdr.flags & Ci.nsMsgMessageFlags.Read,
    "Read flag passed by the caller should be set"
  );
});

// Same file, but this time the caller explicitly asks for FeedMsg.
add_task(async function test_feedFlagFromCallerKept() {
  const hdr = await copyFile(Ci.nsMsgMessageFlags.FeedMsg);
  Assert.ok(
    hdr.flags & Ci.nsMsgMessageFlags.FeedMsg,
    "FeedMsg flag passed by the caller should be set"
  );
});

// The flags in the message store should match the database, so a summary
// rebuild doesn't bring back FeedMsg from the file.
add_task(async function test_feedFlagNotRestoredByRebuild() {
  const inbox = localAccountUtils.inboxFolder;
  const notFeedToken = (await copyFile(Ci.nsMsgMessageFlags.Read)).storeToken;
  const feedToken = (await copyFile(Ci.nsMsgMessageFlags.FeedMsg)).storeToken;

  await rebuildSummary(inbox);

  const notFeedHdr = getMsgHdrByToken(inbox, notFeedToken);
  Assert.ok(
    !(notFeedHdr.flags & Ci.nsMsgMessageFlags.FeedMsg),
    "FeedMsg flag from the file should not be set after a rebuild"
  );
  Assert.ok(
    notFeedHdr.flags & Ci.nsMsgMessageFlags.Read,
    "Read flag passed by the caller should be set after a rebuild"
  );
  Assert.ok(
    getMsgHdrByToken(inbox, feedToken).flags & Ci.nsMsgMessageFlags.FeedMsg,
    "FeedMsg flag passed by the caller should be set after a rebuild"
  );
});

// Crafted X-Mozilla-Status headers should not bring FeedMsg back either.
add_task(async function test_craftedFeedFlagNotRestoredByRebuild() {
  const inbox = localAccountUtils.inboxFolder;
  const tokens = [];
  for (const [i, headers] of CRAFTED_STATUS_HEADERS.entries()) {
    const file = await writeMessageFile(
      `crafted${i}.eml`,
      headers + MESSAGE.replace(/^(X-Mozilla-Status2?: .*\r\n)+/, "")
    );
    const hdr = await copyFile(Ci.nsMsgMessageFlags.Read, file);
    tokens.push(hdr.storeToken);
  }

  await rebuildSummary(inbox);

  for (const [i, token] of tokens.entries()) {
    const hdr = getMsgHdrByToken(inbox, token);
    Assert.ok(
      !(hdr.flags & Ci.nsMsgMessageFlags.FeedMsg),
      `FeedMsg flag from crafted file ${i} should not be set after a rebuild`
    );
    Assert.equal(
      hdr.subject,
      "Not a feed",
      `Crafted message ${i} should still be in the folder after a rebuild`
    );
  }
});

// The final flags should be in the message store right after the copy.
add_task(async function test_finalFlagsInStore() {
  let stored = getStoredMessage(await copyFile(Ci.nsMsgMessageFlags.Read));
  Assert.deepEqual(
    stored.match(/^X-Mozilla-Status:.*$/gim),
    ["X-Mozilla-Status: 0001"],
    "The file's X-Mozilla-Status header should have the final flags"
  );

  const file = await writeMessageFile(
    "lowercase.eml",
    MESSAGE.replace("X-Mozilla-Status:", "x-mozilla-status:")
  );
  stored = getStoredMessage(await copyFile(Ci.nsMsgMessageFlags.Read, file));
  Assert.stringMatches(
    stored,
    /^X-Mozilla-Status: 0001\r?\n/,
    "An added X-Mozilla-Status header should come first, with the final flags"
  );
  Assert.deepEqual(
    stored.match(/^X-Mozilla-Status:.*$/gim),
    ["X-Mozilla-Status: 0001"],
    "The file's own X-Mozilla-Status header should be dropped"
  );
});

// Tags set after the copy should survive a rebuild, even when the file has an
// X-Mozilla-Keys header the message store can't update.
add_task(async function test_tagsSurviveRebuild() {
  const inbox = localAccountUtils.inboxFolder;
  const file = await writeMessageFile(
    "keys.eml",
    "x-mozilla-keys: $label1\r\n" + MESSAGE
  );
  const hdr = await copyFile(Ci.nsMsgMessageFlags.Read, file);
  const token = hdr.storeToken;
  inbox.addKeywordsToMessages([hdr], "$label2");

  await rebuildSummary(inbox);

  Assert.deepEqual(
    getMsgHdrByToken(inbox, token).getStringProperty("keywords").split(" "),
    ["$label1", "$label2"],
    "Tags from the file and tags set later should be kept after a rebuild"
  );
});

// Only the first X-Mozilla-Keys header counts, even when it is blank, and tags
// removed after the copy should stay removed after a rebuild.
add_task(async function test_firstKeywordsHeaderUsed() {
  const inbox = localAccountUtils.inboxFolder;
  const blankFirst = await copyFile(
    Ci.nsMsgMessageFlags.Read,
    await writeMessageFile(
      "blankkeys.eml",
      "X-Mozilla-Keys: \r\nX-Mozilla-Keys: $label1\r\n" + MESSAGE
    )
  );
  const removed = await copyFile(
    Ci.nsMsgMessageFlags.Read,
    await writeMessageFile(
      "removedkeys.eml",
      "x-mozilla-keys: $label1\r\n" + MESSAGE
    )
  );
  inbox.removeKeywordsFromMessages([removed], "$label1");
  const tokens = [blankFirst.storeToken, removed.storeToken];
  Assert.equal(
    blankFirst.getStringProperty("keywords"),
    "",
    "A later X-Mozilla-Keys header should not set tags"
  );

  await rebuildSummary(inbox);

  for (const token of tokens) {
    Assert.equal(
      getMsgHdrByToken(inbox, token).getStringProperty("keywords"),
      "",
      "No tags should be set after a rebuild"
    );
  }
});

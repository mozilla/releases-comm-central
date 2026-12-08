/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that the read set of a newsgroup, as written to the newsrc file, is
 * kept in sync with the read flags of the messages in the database.
 */

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

let folder;

add_setup(async function () {
  const daemon = setupNNTPDaemon();
  const server = makeServer(NNTP_RFC2980_handler, daemon);
  server.start();
  registerCleanupFunction(() => server.stop());

  const localserver = setupLocalServer(server.port);
  folder = localserver.rootFolder.getChildNamed("test.filter");
  const urlListener = new PromiseTestUtils.PromiseUrlListener();
  folder.getNewMessages(false, urlListener);
  await urlListener.promise;
  Assert.equal(folder.getTotalMessages(false), 8, "All messages should load");
});

/**
 * Get the read set from the newsrc line of the folder.
 *
 * @returns {string}
 */
function newsrcReadSet() {
  const newsFolder = folder.QueryInterface(Ci.nsIMsgNewsFolder);
  const [name, readSet] = newsFolder.newsrcLine.split(":");
  Assert.equal(name, "test.filter", "newsrc line should be for the folder");
  return readSet.trim();
}

/**
 * Get the keys of all messages marked read in the database.
 *
 * @returns {string}
 */
function readMessageKeys() {
  return [...folder.messages]
    .filter(hdr => hdr.isRead)
    .map(hdr => hdr.messageKey)
    .join(",");
}

add_task(function testSetReadSetFromStr() {
  folder.QueryInterface(Ci.nsIMsgNewsFolder).setReadSetFromStr("1-3,6");
  Assert.equal(newsrcReadSet(), "1-3,6", "newsrc line should be updated");
  Assert.equal(
    readMessageKeys(),
    "1,2,3,6",
    "Database read flags should follow the read set"
  );
  Assert.equal(folder.getNumUnread(false), 4, "Unread count should be updated");

  const readSet = folder.msgDatabase.QueryInterface(Ci.nsINewsDatabase).readSet;
  Assert.ok(readSet.has(6), "Database read set should have 6");
  Assert.ok(!readSet.has(7), "Database read set should not have 7");
});

add_task(function testMarkReadAndUnread() {
  folder.QueryInterface(Ci.nsIMsgNewsFolder).setReadSetFromStr("");
  Assert.equal(newsrcReadSet(), "", "newsrc line should be empty");
  Assert.equal(readMessageKeys(), "", "No message should be read");

  const hdrs = [...folder.messages];
  folder.markMessagesRead(hdrs.slice(0, 4), true);
  Assert.equal(newsrcReadSet(), "1-4", "Marking read should add to the set");

  folder.markMessagesRead([hdrs[1]], false);
  Assert.equal(
    newsrcReadSet(),
    "1,3-4",
    "Marking unread should remove from the set"
  );

  folder.markAllMessagesRead(null);
  Assert.equal(newsrcReadSet(), "1-8", "Marking all read should fill the set");
  Assert.equal(folder.getNumUnread(false), 0, "No message should be unread");
});

/**
 * Test that an empty group reported as "211 0 0 0" doesn't count article 0 as
 * unread, which would make the unread count negative.
 */
add_task(function testEmptyGroupSummary() {
  folder.QueryInterface(Ci.nsIMsgNewsFolder).setReadSetFromStr("1-8");
  Assert.equal(folder.getNumUnread(false), 0, "No message should be unread");

  folder.QueryInterface(Ci.nsIMsgNewsFolder).updateSummaryFromNNTPInfo(0, 0, 0);
  Assert.equal(folder.getNumUnread(false), 0, "Unread count should stay 0");
  Assert.equal(newsrcReadSet(), "1-8", "Read set should be unchanged");
});

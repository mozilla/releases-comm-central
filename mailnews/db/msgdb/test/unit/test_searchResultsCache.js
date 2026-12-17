/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Tests the search hits a message database caches for saved searches.
 */

const SEARCH_URI = "mailbox://nobody@Local%20Folders/search";
const OTHER_SEARCH_URI = "mailbox://nobody@Local%20Folders/other";

add_setup(function () {
  localAccountUtils.loadLocalMailAccount();
  registerCleanupFunction(() => localAccountUtils.clearAll());
});

/**
 * Create a local folder without messages.
 *
 * @param {string} name - The name of the folder.
 * @returns {nsIMsgFolder} The folder.
 */
function createFolder(name) {
  return localAccountUtils.rootFolder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .createLocalSubfolder(name);
}

/**
 * Add a header that starts a new thread to a database.
 *
 * @param {nsIMsgDatabase} db - The database.
 * @param {nsMsgKey} key - The message key.
 * @returns {nsIMsgDBHdr} The header.
 */
function addHeader(db, key) {
  const header = db.createNewHdrWithSpecificMsgKey(key);
  header.messageId = `${key}@example.invalid`;
  header.subject = `Subject ${key}`;
  db.addNewHdrToDB(header, true);
  return header;
}

/**
 * Get the keys of the messages cached for a saved search.
 *
 * @param {nsIMsgDatabase} db - The database.
 * @param {string} uri - The URI of the saved search.
 * @returns {nsMsgKey[]} The message keys.
 */
function getCachedKeys(db, uri) {
  return Array.from(db.getCachedHits(uri) ?? [], header => header.messageKey);
}

/**
 * New messages must not affect the hits that are already cached. The keys are
 * consecutive, as they usually are for messages on an IMAP server.
 */
add_task(function test_newThreadsKeepCachedHits() {
  const db = createFolder("newThreads").msgDatabase;
  const headers = [5000, 5001, 5002].map(key => addHeader(db, key));

  db.refreshCache(SEARCH_URI, [5000, 5001, 5002]);
  db.refreshCache(OTHER_SEARCH_URI, [5001]);
  Assert.ok(
    db.hdrIsInCache(SEARCH_URI, headers[0]),
    "the first message should be cached"
  );

  // Not a hit of any saved search.
  addHeader(db, 5003);
  headers.push(addHeader(db, 5004));
  db.updateHdrInCache(SEARCH_URI, headers.at(-1), true);
  headers.push(addHeader(db, 5005));
  db.updateHdrInCache(SEARCH_URI, headers.at(-1), true);

  Assert.deepEqual(
    getCachedKeys(db, SEARCH_URI),
    [5000, 5001, 5002, 5004, 5005],
    "old and new hits should be cached"
  );
  Assert.deepEqual(
    getCachedKeys(db, OTHER_SEARCH_URI),
    [5001],
    "the hits of the other saved search should not change"
  );
  for (const header of headers) {
    Assert.ok(
      db.hdrIsInCache(SEARCH_URI, header),
      `message ${header.messageKey} should be found in the cache`
    );
  }
  Assert.ok(
    !db.hdrIsInCache(SEARCH_URI, db.getMsgHdrForKey(5003)),
    "the message that isn't a hit should not be found in the cache"
  );

  for (const key of [5000, 5001, 5002, 5003, 5004, 5005]) {
    const thread = db.getThreadContainingMsgHdr(db.getMsgHdrForKey(key));
    Assert.equal(
      thread.numChildren,
      1,
      `the thread of message ${key} should only have that message`
    );
  }
});

/**
 * The cached hits have to survive closing the database.
 */
add_task(function test_cachedHitsArePersisted() {
  const folder = createFolder("persisted");
  let db = folder.msgDatabase;
  for (const key of [5000, 5001, 5002]) {
    addHeader(db, key);
  }
  db.refreshCache(SEARCH_URI, [5000, 5002]);
  db.summaryValid = true;
  db.commit(Ci.nsMsgDBCommitType.kCompressCommit);
  db.forceClosed();
  db = null;
  folder.msgDatabase = null;

  db = folder.msgDatabase;
  Assert.deepEqual(
    getCachedKeys(db, SEARCH_URI),
    [5000, 5002],
    "the hits should still be cached after opening the database again"
  );

  addHeader(db, 5003);
  Assert.deepEqual(
    getCachedKeys(db, SEARCH_URI),
    [5000, 5002],
    "a new message should not change the hits after opening the database again"
  );
  Assert.deepEqual(
    db.refreshCache(SEARCH_URI, [5000, 5003]),
    [5002],
    "only the hit that no longer matches should be stale"
  );
  Assert.deepEqual(
    getCachedKeys(db, SEARCH_URI),
    [5000, 5003],
    "the hits should be up to date after refreshing the cache"
  );
});

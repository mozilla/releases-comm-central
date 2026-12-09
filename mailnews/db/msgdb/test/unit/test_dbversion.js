/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Test database versioning.
 */

const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);

/* Test that we can't open a database with a future version number. */
add_task(async function test_db_future_version() {
  if (Services.prefs.getBoolPref("mail.panorama.enabled", false)) {
    // Panorama doesn't use per-folder DB version number.
    return;
  }
  localAccountUtils.loadLocalMailAccount();
  const dbService = Cc["@mozilla.org/msgDatabase/msgDBService;1"].getService(
    Ci.nsIMsgDBService
  );
  try {
    const root = localAccountUtils.incomingServer.rootFolder;
    const testFolder = await root.createSubfolderAsync("dbTest");

    // Force a bogus db version number.
    const db = testFolder.msgDatabase;
    db.dBFolderInfo.version = 999;
    db.close(true);
    testFolder.msgDatabase = null;
    dbService.removeFromCache(db);

    // We shouldn't be able to re-open the database because of the version number.
    Assert.throws(
      () => testFolder.msgDatabase,
      /NS_MSG_ERROR_FOLDER_SUMMARY_OUT_OF_DATE/
    );
  } finally {
    localAccountUtils.clearAll();
  }
});

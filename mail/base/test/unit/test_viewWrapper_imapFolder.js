/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test DBViewWrapper against IMAP folders, and virtual folders that search
 *  them.  Try and test all the features we can without having a fake newsgroup.
 *  (Some features are newsgroup specific.)
 */

var { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

/* import-globals-from resources/viewWrapperTestUtils.js */
load("resources/viewWrapperTestUtils.js");
initViewWrapperTestUtils({ mode: "imap", offline: false });

/**
 * Create an empty folder, inject messages into it without triggering an
 *  updateFolder, sanity check that we believe there are no messages in the
 *  folder, then enter, making sure we immediately enter and that the view
 *  properly updates to reflect there being the right set of messages.
 * (It will fail to update if the db change listener ended up detaching itself
 *  and not reattaching correctly when the updateFolder completes.)
 */
add_task(
  async function test_enter_imap_folder_requiring_update_folder_immediately() {
    // - create the folder and wait for the IMAP op to complete
    const folderHandle = await messageInjection.makeEmptyFolder();
    const msgFolder = messageInjection.getRealInjectionFolder(folderHandle);

    // - add the messages
    const [msgSet] = await messageInjection.makeNewSetsInFolders(
      [folderHandle],
      [{ count: 1 }],
      true
    );

    const viewWrapper = make_view_wrapper();

    // - make sure we don't know about the message!
    Assert.equal(msgFolder.getTotalMessages(false), 0);

    // - sync open the folder, verify we claim we entered, and make sure it has
    //  nothing in it!
    viewWrapper.listener.pendingLoad = true;
    viewWrapper.open(msgFolder);
    Assert.ok(viewWrapper._enteredFolder);
    verify_empty_view(viewWrapper);

    // Wait for all the messages to load.
    await gMockViewWrapperListener.promise;
    gMockViewWrapperListener.resetPromise();

    // - make sure the view sees the message though...
    verify_messages_in_view(msgSet, viewWrapper);
  }
);

/**
 * Check that a virtual folder over two IMAP folders lists each message once
 * when it's opened after new messages arrived on the server.
 *
 * @param {boolean} onlineSearch - Whether the virtual folder should search on
 *   the server, like unified folders do. The search then downloads the headers
 *   of the new messages. Otherwise, they are downloaded before the virtual
 *   folder is opened.
 */
async function subtest_new_messages_listed_once(onlineSearch) {
  const folderHandles = [
    await messageInjection.makeEmptyFolder(),
    await messageInjection.makeEmptyFolder(),
  ];
  const folders = folderHandles.map(handle =>
    messageInjection.getRealInjectionFolder(handle)
  );
  await messageInjection.makeNewSetsInFolders(folderHandles, [{ count: 6 }]);

  const virtFolder = messageInjection.makeVirtualFolder(folders, {});
  VirtualFolderHelper.wrapVirtualFolder(virtFolder).onlineSearch = onlineSearch;

  const viewWrapper = make_view_wrapper();
  const checkMessages = async (expectedCount, when) => {
    viewWrapper.open(virtFolder);
    await TestUtils.waitForCondition(
      () => !viewWrapper.searching,
      `the search should be complete ${when}`
    );
    const { dbView } = viewWrapper;
    const { rowCount } = dbView.QueryInterface(Ci.nsITreeView);
    const uris = Array.from({ length: rowCount }, (_, index) =>
      dbView.getURIForViewIndex(index)
    );
    Assert.equal(
      new Set(uris).size,
      expectedCount,
      `all messages should be listed ${when}`
    );
    Assert.equal(
      uris.length,
      expectedCount,
      `each message should be listed once ${when}`
    );
    viewWrapper.close();
  };

  // Make sure that duplicates would have their own rows.
  viewWrapper.open(virtFolder);
  await TestUtils.waitForCondition(
    () => !viewWrapper.searching,
    "the first search should be complete"
  );
  viewWrapper.showUnthreaded = true;
  await TestUtils.waitForCondition(
    () => !viewWrapper.searching,
    "the search should be complete after changing the view"
  );
  viewWrapper.close();

  await checkMessages(6, "at first");
  for (const expectedCount of [10, 14]) {
    await messageInjection.makeNewSetsInFolders(
      folderHandles,
      [{ count: 4 }],
      onlineSearch
    );
    await checkMessages(expectedCount, "after new messages arrived");
    await checkMessages(expectedCount, "after opening the folder again");
  }
}

add_task(async function test_newMessagesListedOnceWithOnlineSearch() {
  await subtest_new_messages_listed_once(true);
});

add_task(async function test_newMessagesListedOnceWithOfflineSearch() {
  await subtest_new_messages_listed_once(false);
});

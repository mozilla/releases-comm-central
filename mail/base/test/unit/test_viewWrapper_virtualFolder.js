/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test DBViewWrapper against virtual folders.
 *
 * Things we do not test and our rationalizations:
 * - threading stuff.  This is not the view wrapper's problem.  That is the db
 *   view's problem!  (We test it in the real folder to make sure we are telling
 *   it to do things correctly.)
 * - view flags.  Again, it's a db view issue once we're sure we set the bits.
 * - special view with threads.  same deal.
 *
 * We could test all these things, but my patch is way behind schedule...
 */

/* import-globals-from resources/viewWrapperTestUtils.js */
load("resources/viewWrapperTestUtils.js");
initViewWrapperTestUtils({ mode: "local" });

var { MessageGenerator, SyntheticMessageSet } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
var { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

// -- single-folder backed virtual folder

/**
 * Make sure we open a virtual folder backed by a single underlying folder
 *  correctly; no constraints.
 */
add_task(async function test_virtual_folder_single_load_no_pred() {
  const viewWrapper = make_view_wrapper();

  const [[folderOne], setOne] = await messageInjection.makeFoldersWithSets(1, [
    {},
  ]);

  const virtFolder = messageInjection.makeVirtualFolder([folderOne], {});
  await view_open(viewWrapper, virtFolder);

  Assert.ok(viewWrapper.isVirtual);

  assert_equals(
    gMockViewWrapperListener.allMessagesLoadedEventCount,
    1,
    "Should only have received a single all messages loaded notification!"
  );

  verify_messages_in_view(setOne, viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Make sure we open a virtual folder backed by a single underlying folder
 *  correctly; one constraint.
 */
add_task(async function test_virtual_folder_single_load_simple_pred() {
  const viewWrapper = make_view_wrapper();

  const [[folderOne], oneSubjFoo] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, {}]
  );

  const virtFolder = messageInjection.makeVirtualFolder([folderOne], {
    subject: "foo",
  });
  await view_open(viewWrapper, virtFolder);

  verify_messages_in_view(oneSubjFoo, viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Make sure we open a virtual folder backed by a single underlying folder
 *  correctly; two constraints ANDed together.
 */
add_task(async function test_virtual_folder_single_load_complex_pred() {
  const viewWrapper = make_view_wrapper();

  const whoBar = make_person_with_word_in_name("bar");

  const [[folderOne], , , oneBoth] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, { from: whoBar }, { subject: "foo", from: whoBar }, {}]
  );

  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne],
    { subject: "foo", from: "bar" },
    /* and? */ true
  );
  await view_open(viewWrapper, virtFolder);

  verify_messages_in_view(oneBoth, viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Open a single-backed virtual folder, verify, open another single-backed
 *  virtual folder, verify.  We are testing our ability to change folders
 *  without exploding.
 */
add_task(async function test_virtual_folder_single_load_after_load() {
  const viewWrapper = make_view_wrapper();

  const [[folderOne], oneSubjFoo] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, {}]
  );
  const virtOne = messageInjection.makeVirtualFolder([folderOne], {
    subject: "foo",
  });
  await view_open(viewWrapper, virtOne);
  verify_messages_in_view([oneSubjFoo], viewWrapper);

  // use "bar" instead of "foo" to make sure constraints are properly changing
  const [[folderTwo], twoSubjBar] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "bar" }, {}]
  );
  const virtTwo = messageInjection.makeVirtualFolder([folderTwo], {
    subject: "bar",
  });
  await view_open(viewWrapper, virtTwo);
  verify_messages_in_view([twoSubjBar], viewWrapper);
  virtOne.parent.propagateDelete(virtOne, true);
  virtTwo.parent.propagateDelete(virtTwo, true);
});

// -- multi-folder backed virtual folder

/**
 * Make sure we open a virtual folder backed by multiple underlying folders
 *  correctly; no constraints.
 */
add_task(async function test_virtual_folder_multi_load_no_pred() {
  const viewWrapper = make_view_wrapper();

  const [[folderOne], setOne] = await messageInjection.makeFoldersWithSets(1, [
    {},
  ]);
  const [[folderTwo], setTwo] = await messageInjection.makeFoldersWithSets(1, [
    {},
  ]);

  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {}
  );
  await view_open(viewWrapper, virtFolder);

  verify_messages_in_view([setOne, setTwo], viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Make sure the sort order of a virtual folder backed by multiple underlying
 * folders is persistent.
 */
add_task(async function test_virtual_folder_multi_sortorder_persistence() {
  const viewWrapper = make_view_wrapper();

  const [[folderOne], setOne] = await messageInjection.makeFoldersWithSets(1, [
    {},
  ]);
  const [[folderTwo], setTwo] = await messageInjection.makeFoldersWithSets(1, [
    {},
  ]);

  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {}
  );
  await view_open(viewWrapper, virtFolder);

  verify_messages_in_view([setOne, setTwo], viewWrapper);
  viewWrapper.showThreaded = true;
  viewWrapper.sort("subjectCol", Ci.nsMsgViewSortOrder.ascending);

  viewWrapper.close();
  await view_open(viewWrapper, virtFolder);
  assert_equals(
    viewWrapper.primarySortType,
    Ci.nsMsgViewSortType.bySubject,
    "should have remembered sort type."
  );
  assert_equals(
    viewWrapper.primarySortOrder,
    Ci.nsMsgViewSortOrder.ascending,
    "should have remembered sort order."
  );
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Verify that we handle implicit secondary sorts correctly for virtual folders.
 *
 * When we sort first by Y, then by X, we should implicitly use Y as the
 * secondary sort so long as that is valid.
 */
add_task(async function test_sort_secondary_implicit() {
  const viewWrapper = make_view_wrapper();

  const [folders, setOne] = await messageInjection.makeFoldersWithSets(2, [
    { count: 10 },
  ]);
  const virtFolder = messageInjection.makeVirtualFolder(folders, {});
  await view_open(viewWrapper, virtFolder);

  verify_messages_in_view([setOne], viewWrapper);
  viewWrapper.showThreaded = true;

  viewWrapper.sort("subjectCol", Ci.nsMsgViewSortOrder.descending);
  viewWrapper.sort("senderCol", Ci.nsMsgViewSortOrder.ascending);

  const checkSorts = () => {
    assert_equals(
      viewWrapper.dbView.sortType,
      Ci.nsMsgViewSortType.byAuthor,
      "sort should be by author"
    );
    assert_equals(
      viewWrapper.dbView.sortOrder,
      Ci.nsMsgViewSortOrder.ascending,
      "sort order should be ascending"
    );
    assert_equals(
      viewWrapper.dbView.secondarySortType,
      Ci.nsMsgViewSortType.bySubject,
      "secondary sort should be by subject"
    );
    assert_equals(
      viewWrapper.dbView.secondarySortOrder,
      Ci.nsMsgViewSortOrder.descending,
      "secondary sort order should be descending"
    );
  };

  // Verify that the correct columns are used for primary and secondary sort.
  // We verify again after refreshing the view to ensure that the setting is
  // persistent.
  checkSorts();
  await view_refresh(viewWrapper);
  checkSorts();
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Make sure the sort order of a virtual folder backed by multiple underlying
 * folders is set correctly even when no messages are present.
 */
add_task(async function test_virtual_folder_multi_sortorder_when_empty() {
  const viewWrapper = make_view_wrapper();

  const folderOne = await messageInjection.makeEmptyFolder();
  const folderTwo = await messageInjection.makeEmptyFolder();

  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {}
  );
  await view_open(viewWrapper, virtFolder);

  verify_empty_view(viewWrapper);
  viewWrapper.showThreaded = true;
  viewWrapper.sort("subjectCol", Ci.nsMsgViewSortOrder.ascending);

  viewWrapper.close();
  await view_open(viewWrapper, virtFolder);
  assert_equals(
    viewWrapper.primarySortType,
    Ci.nsMsgViewSortType.bySubject,
    "should have remembered sort type."
  );
  assert_equals(
    viewWrapper.primarySortOrder,
    Ci.nsMsgViewSortOrder.ascending,
    "should have remembered sort order."
  );
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Make sure we open a virtual folder backed by multiple underlying folders
 *  correctly; one constraint.
 */
add_task(async function test_virtual_folder_multi_load_simple_pred() {
  const viewWrapper = make_view_wrapper();

  const [[folderOne], oneSubjFoo] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, {}]
  );
  const [[folderTwo], twoSubjFoo] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, {}]
  );

  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {
      subject: "foo",
    }
  );
  await view_open(viewWrapper, virtFolder);

  verify_messages_in_view([oneSubjFoo, twoSubjFoo], viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Make sure we open a virtual folder backed by multiple underlying folders
 *  correctly; two constraints ANDed together.
 */
add_task(async function test_virtual_folder_multi_load_complex_pred() {
  const viewWrapper = make_view_wrapper();

  const whoBar = make_person_with_word_in_name("bar");

  const [[folderOne], , , oneBoth] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, { from: whoBar }, { subject: "foo", from: whoBar }, {}]
  );
  const [[folderTwo], , , twoBoth] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, { from: whoBar }, { subject: "foo", from: whoBar }, {}]
  );

  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    { subject: "foo", from: "bar" },
    /* and? */ true
  );
  await view_open(viewWrapper, virtFolder);

  verify_messages_in_view([oneBoth, twoBoth], viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

add_task(
  async function test_virtual_folder_multi_load_alotta_folders_no_pred() {
    const viewWrapper = make_view_wrapper();

    const folderCount = 4;
    const messageCount = 64;

    const [folders, setOne] = await messageInjection.makeFoldersWithSets(
      folderCount,
      [{ count: messageCount }]
    );

    const virtFolder = messageInjection.makeVirtualFolder(folders, {});
    await view_open(viewWrapper, virtFolder);

    verify_messages_in_view([setOne], viewWrapper);
    virtFolder.parent.propagateDelete(virtFolder, true);
  }
);

add_task(
  async function test_virtual_folder_multi_load_alotta_folders_simple_pred() {
    const viewWrapper = make_view_wrapper();

    const folderCount = 16;
    const messageCount = 256;

    const [folders, setOne] = await messageInjection.makeFoldersWithSets(
      folderCount,
      [{ subject: "foo", count: messageCount }]
    );

    const virtFolder = messageInjection.makeVirtualFolder(folders, {
      subject: "foo",
    });
    await view_open(viewWrapper, virtFolder);

    verify_messages_in_view([setOne], viewWrapper);
    virtFolder.parent.propagateDelete(virtFolder, true);
  }
);

/**
 * Make sure that opening a virtual folder backed by multiple real folders, then
 *  opening another virtual folder of the same variety works without explosions.
 */
add_task(async function test_virtual_folder_multi_load_after_load() {
  const viewWrapper = make_view_wrapper();

  const [foldersOne, oneSubjFoo] = await messageInjection.makeFoldersWithSets(
    2,
    [{ subject: "foo" }, {}]
  );
  const virtOne = messageInjection.makeVirtualFolder(foldersOne, {
    subject: "foo",
  });
  await view_open(viewWrapper, virtOne);
  verify_messages_in_view([oneSubjFoo], viewWrapper);

  // use "bar" instead of "foo" to make sure constraints are properly changing
  const [foldersTwo, twoSubjBar] = await messageInjection.makeFoldersWithSets(
    3,
    [{ subject: "bar" }, {}]
  );
  const virtTwo = messageInjection.makeVirtualFolder(foldersTwo, {
    subject: "bar",
  });
  await view_open(viewWrapper, virtTwo);
  verify_messages_in_view([twoSubjBar], viewWrapper);

  await view_open(viewWrapper, virtOne);
  verify_messages_in_view([oneSubjFoo], viewWrapper);
  virtOne.parent.propagateDelete(virtOne, true);
  virtTwo.parent.propagateDelete(virtTwo, true);
});

// -- mixture of single-backed and multi-backed

/**
 * Make sure that opening a virtual folder backed by a single real folder, then
 *  a multi-backed one, then the single-backed one again doesn't explode.
 *
 * This is just test_virtual_folder_multi_load_after_load with foldersOne told
 *  to create just a single folder.
 */
add_task(async function test_virtual_folder_combo_load_after_load() {
  const viewWrapper = make_view_wrapper();

  const [foldersOne, oneSubjFoo] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, {}]
  );
  const virtOne = messageInjection.makeVirtualFolder(foldersOne, {
    subject: "foo",
  });
  await view_open(viewWrapper, virtOne);
  verify_messages_in_view([oneSubjFoo], viewWrapper);

  // use "bar" instead of "foo" to make sure constraints are properly changing
  const [foldersTwo, twoSubjBar] = await messageInjection.makeFoldersWithSets(
    3,
    [{ subject: "bar" }, {}]
  );
  const virtTwo = messageInjection.makeVirtualFolder(foldersTwo, {
    subject: "bar",
  });
  await view_open(viewWrapper, virtTwo);
  verify_messages_in_view([twoSubjBar], viewWrapper);

  await view_open(viewWrapper, virtOne);
  verify_messages_in_view([oneSubjFoo], viewWrapper);
  virtOne.parent.propagateDelete(virtOne, true);
  virtTwo.parent.propagateDelete(virtTwo, true);
});

// -- ignore things we should ignore

/**
 * Make sure that if a server is listed in a virtual folder's search Uris that
 *  it does not get into our list of _underlyingFolders.
 */
add_task(async function test_virtual_folder_filters_out_servers() {
  const viewWrapper = make_view_wrapper();

  const [folders] = await messageInjection.makeFoldersWithSets(2, []);
  folders.push(folders[0].rootFolder);
  const virtFolder = messageInjection.makeVirtualFolder(folders, {});
  await view_open(viewWrapper, virtFolder);

  assert_equals(
    viewWrapper._underlyingFolders.length,
    2,
    "Server folder should have been filtered out."
  );
  virtFolder.parent.propagateDelete(virtFolder, true);
});

// -- rare/edge cases!

/**
 * Verify that if one of the folders backing our virtual folder is deleted that
 *  we do not explode.  Then verify that if we remove the rest of them that the
 *  view wrapper closes itself.
 */
add_task(async function test_virtual_folder_underlying_folder_deleted() {
  const viewWrapper = make_view_wrapper();

  const [[folderOne]] = await messageInjection.makeFoldersWithSets(1, [
    { subject: "foo" },
    {},
  ]);
  const [[folderTwo], twoSubjFoo] = await messageInjection.makeFoldersWithSets(
    1,
    [{ subject: "foo" }, {}]
  );

  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {
      subject: "foo",
    }
  );
  await view_open(viewWrapper, virtFolder);

  // this triggers the search (under the view's hood), so it's async
  await delete_folder(folderOne, viewWrapper);

  // only messages from the surviving folder should be present
  verify_messages_in_view([twoSubjFoo], viewWrapper);

  // this one is not async though, because we are expecting to close the wrapper
  //  and ignore the view entirely, no resolving action.
  delete_folder(folderTwo);

  // now the view wrapper should have closed itself.
  Assert.equal(null, viewWrapper.displayedFolder);
  // This fails because virtFolder.parent is null, not sure why
  // virtFolder.parent.propagateDelete(virtFolder, true);
});

/* ===== Virtual Folder, Mail Views ===== */

/*
 * We do not need to test all of the mail view permutations, realFolder
 *  already did that.  We just need to make sure it works at all.
 */

add_task(
  async function test_virtual_folder_mail_views_unread_with_one_folder() {
    const viewWrapper = make_view_wrapper();

    const [folders, fooOne, fooTwo] =
      await messageInjection.makeFoldersWithSets(1, [
        { subject: "foo 1" },
        { subject: "foo 2" },
        {},
        {},
      ]);
    const virtFolder = messageInjection.makeVirtualFolder(folders, {
      subject: "foo",
    });

    // everything is unread to start with!
    await view_open(viewWrapper, virtFolder);
    await view_set_mail_view(viewWrapper, MailViewConstants.kViewItemUnread);
    await wait_for_search_done(viewWrapper);
    verify_messages_in_view([fooOne, fooTwo], viewWrapper);

    // add some more things (unread!), make sure they appear.
    const [fooThree] = await messageInjection.makeNewSetsInFolders(folders, [
      { subject: "foo 3" },
      {},
    ]);
    verify_messages_in_view([fooOne, fooTwo, fooThree], viewWrapper);

    // make some things read, make sure they disappear. (after a refresh)
    fooTwo.setRead(true);
    await view_refresh(viewWrapper);
    verify_messages_in_view([fooOne, fooThree], viewWrapper);

    // make those things un-read again.
    fooTwo.setRead(false);
    // I thought this was a quick search limitation, but XFVF needs it to, at
    //  least for the unread case.
    await view_refresh(viewWrapper);
    verify_messages_in_view([fooOne, fooTwo, fooThree], viewWrapper);
    virtFolder.parent.propagateDelete(virtFolder, true);
  }
);

// -- mail views

add_task(
  async function test_virtual_folder_mail_views_unread_with_four_folders() {
    const viewWrapper = make_view_wrapper();

    const [folders, fooOne, fooTwo] =
      await messageInjection.makeFoldersWithSets(4, [
        { subject: "foo 1" },
        { subject: "foo 2" },
        {},
        {},
      ]);
    const virtFolder = messageInjection.makeVirtualFolder(folders, {
      subject: "foo",
    });

    // everything is unread to start with!
    await view_open(viewWrapper, virtFolder);
    await view_set_mail_view(viewWrapper, MailViewConstants.kViewItemUnread);
    await wait_for_search_done(viewWrapper);
    verify_messages_in_view([fooOne, fooTwo], viewWrapper);

    // add some more things (unread!), make sure they appear.
    const [fooThree] = await messageInjection.makeNewSetsInFolders(folders, [
      { subject: "foo 3" },
      {},
    ]);
    verify_messages_in_view([fooOne, fooTwo, fooThree], viewWrapper);

    // make some things read, make sure they disappear. (after a refresh)
    fooTwo.setRead(true);
    await view_refresh(viewWrapper);
    verify_messages_in_view([fooOne, fooThree], viewWrapper);

    // make those things un-read again.
    fooTwo.setRead(false);
    // I thought this was a quick search limitation, but XFVF needs it to, at
    //  least for the unread case.
    await view_refresh(viewWrapper);
    verify_messages_in_view([fooOne, fooTwo, fooThree], viewWrapper);
    virtFolder.parent.propagateDelete(virtFolder, true);
  }
);

// This tests that clearing the new messages in a folder also clears the
// new flag on saved search folders based on the real folder. This could be a
// core view test, or a mozmill test, but I think the view wrapper stuff
// is involved in some of the issues here, so this is a compromise.
add_task(async function test_virtual_folder_mail_new_handling() {
  const viewWrapper = make_view_wrapper();

  const [folders] = await messageInjection.makeFoldersWithSets(1, [
    { subject: "foo 1" },
    { subject: "foo 2" },
  ]);
  const folder = folders[0];
  const virtFolder = messageInjection.makeVirtualFolder(folders, {
    subject: "foo",
  });

  await view_open(viewWrapper, folder);

  await messageInjection.makeNewSetsInFolders(folders, [
    { subject: "foo 3" },
    {},
  ]);

  if (!virtFolder.hasNewMessages) {
    do_throw("saved search should have new messages!");
  }

  if (!folder.hasNewMessages) {
    do_throw("folder should have new messages!");
  }

  viewWrapper.close();
  folder.msgDatabase = null;
  folder.clearNewMessages();
  if (virtFolder.hasNewMessages) {
    do_throw("saved search should not have new messages!");
  }
  virtFolder.parent.propagateDelete(virtFolder, true);
});

/* ===== Virtual Folder, Threading Modes ==== */
/*
 * The first three tests that verify setting the threading flags has the
 *  expected outcome do this by creating the view from scratch with the view
 *  flags applied.  The view threading persistence test handles making sure
 *  that changes in threading on-the-fly work from the perspective of the
 *  bits and what not.  None of these are tests of the view implementation's
 *  threading/grouping logic, just sanity checking that we are doing the right
 *  thing.
 */

add_task(async function test_virtual_folder_threading_unthreaded() {
  const viewWrapper = make_view_wrapper();
  // Create two maximally nested threads and spread them across the underlying
  // folders.
  const count = 10;
  const setThreadOne = new SyntheticMessageSet(
    gMessageScenarioFactory.directReply(count)
  );
  const setThreadTwo = new SyntheticMessageSet(
    gMessageScenarioFactory.directReply(count)
  );
  const folderOne = await messageInjection.makeEmptyFolder();
  const folderTwo = await messageInjection.makeEmptyFolder();
  await messageInjection.addSetsToFolders(
    [folderOne, folderTwo],
    [setThreadOne, setThreadTwo]
  );
  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {}
  );
  await view_open(viewWrapper, virtFolder);

  // verify that we are not threaded (or grouped)
  viewWrapper.beginViewUpdate();
  viewWrapper.showUnthreaded = true;
  // whitebox test view flags (we've gotten them wrong before...)
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should not be set."
  );
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should not be set."
  );
  viewWrapper.endViewUpdate();
  verify_messages_in_view([setThreadOne, setThreadTwo], viewWrapper);
  verify_view_level_histogram({ 0: count * 2 }, viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

add_task(async function test_virtual_folder_threading_threaded() {
  const viewWrapper = make_view_wrapper();
  // Create two maximally nested threads and spread them across the underlying
  // folders.
  const count = 10;
  const setThreadOne = new SyntheticMessageSet(
    gMessageScenarioFactory.directReply(count)
  );
  const setThreadTwo = new SyntheticMessageSet(
    gMessageScenarioFactory.directReply(count)
  );
  const folderOne = await messageInjection.makeEmptyFolder();
  const folderTwo = await messageInjection.makeEmptyFolder();
  await messageInjection.addSetsToFolders(
    [folderOne, folderTwo],
    [setThreadOne, setThreadTwo]
  );
  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {}
  );
  await view_open(viewWrapper, virtFolder);

  // verify that we are threaded (in such a way that we can't be grouped)
  viewWrapper.beginViewUpdate();
  viewWrapper.showThreaded = true;
  // whitebox test view flags (we've gotten them wrong before...)
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should be set."
  );
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should not be set."
  );
  // expand everything so our logic below works.
  view_expand_all(viewWrapper);
  viewWrapper.endViewUpdate();
  verify_messages_in_view([setThreadOne, setThreadTwo], viewWrapper);
  // blackbox test view flags: make sure IsContainer is true for the root
  verify_view_row_at_index_is_container(viewWrapper, 0);
  verify_view_row_at_index_is_container(viewWrapper, 10);
  // do the histogram test to verify threading...
  const expectedHisto = {};
  for (let i = 0; i < count; i++) {
    expectedHisto[i] = 2;
  }
  verify_view_level_histogram(expectedHisto, viewWrapper);
  virtFolder.parent.propagateDelete(virtFolder, true);
});

add_task(async function test_virtual_folder_threading_grouped_by_sort() {
  const viewWrapper = make_view_wrapper();
  // Create messages that belong to the 'Last 7 Days' as well as the
  // 'Older' bucket when sorting by date and grouping by date.
  const count = 10;
  const setOne = new SyntheticMessageSet(
    new MessageGenerator().makeMessages({
      count,
      age: { days: 2 },
      age_incr: { mins: 1 },
    })
  );
  const setTwo = new SyntheticMessageSet(
    new MessageGenerator().makeMessages({
      count,
      age: { days: 30 },
      age_incr: { mins: 1 },
    })
  );
  const folderOne = await messageInjection.makeEmptyFolder();
  const folderTwo = await messageInjection.makeEmptyFolder();
  await messageInjection.addSetsToFolders(
    [folderOne, folderTwo],
    [setOne, setTwo]
  );
  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {}
  );
  await view_open(viewWrapper, virtFolder);

  // Grouped by sort sorted by date.
  viewWrapper.beginViewUpdate();
  viewWrapper.showGroupedBySort = true;
  // whitebox test view flags (we've gotten them wrong before...)
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should be set."
  );
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should be set."
  );
  viewWrapper.sort("dateCol", Ci.nsMsgViewSortOrder.ascending);
  viewWrapper.endViewUpdate();

  // Make sure the level depths are correct ...
  verify_view_level_histogram({ 0: 2 }, viewWrapper);
  // ... and make sure the both rows are dummies.
  verify_view_row_at_index_is_dummy(viewWrapper, 0);
  verify_view_row_at_index_is_dummy(viewWrapper, 1);
});

/**
 * Verify that we the threading modes are persisted.  We are only checking
 *  flags here; we trust the previous tests to have done their job.
 */
add_task(async function test_virtual_folder_threading_persistence() {
  const viewWrapper = make_view_wrapper();
  // Create two maximally nested threads and spread them across the underlying
  // folders.
  const count = 10;
  const setThreadOne = new SyntheticMessageSet(
    gMessageScenarioFactory.directReply(count)
  );
  const setThreadTwo = new SyntheticMessageSet(
    gMessageScenarioFactory.directReply(count)
  );
  const folderOne = await messageInjection.makeEmptyFolder();
  const folderTwo = await messageInjection.makeEmptyFolder();
  await messageInjection.addSetsToFolders(
    [folderOne, folderTwo],
    [setThreadOne, setThreadTwo]
  );
  const virtFolder = messageInjection.makeVirtualFolder(
    [folderOne, folderTwo],
    {}
  );

  // open the folder, set threaded mode, close it
  await view_open(viewWrapper, virtFolder);
  viewWrapper.showThreaded = true; // should be instantaneous
  verify_view_row_at_index_is_container(viewWrapper, 0);
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should be set."
  );
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should not be set."
  );
  viewWrapper.close();

  // open it again, make sure we're threaded, go unthreaded, close
  viewWrapper.open(virtFolder);
  assert_true(viewWrapper.showThreaded, "view should be threaded");
  assert_false(viewWrapper.showUnthreaded, "view is lying about threading");
  assert_false(viewWrapper.showGroupedBySort, "view is lying about threading");
  verify_view_row_at_index_is_container(viewWrapper, 0);
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should be set."
  );
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should not be set."
  );

  viewWrapper.showUnthreaded = true;
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should not be set."
  );
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should not be set."
  );
  viewWrapper.close();

  // open it again, make sure we're unthreaded, go grouped, close
  viewWrapper.open(virtFolder);
  assert_true(viewWrapper.showUnthreaded, "view should be unthreaded");
  assert_false(viewWrapper.showThreaded, "view is lying about threading");
  assert_false(viewWrapper.showGroupedBySort, "view is lying about threading");
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should not be set."
  );
  assert_bit_not_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should not be set."
  );

  viewWrapper.showGroupedBySort = true;
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should be set."
  );
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should be set."
  );
  viewWrapper.close();

  // open it again, make sure we're grouped.
  viewWrapper.open(virtFolder);
  assert_true(viewWrapper.showGroupedBySort, "view should be grouped");
  assert_false(viewWrapper.showThreaded, "view is lying about threading");
  assert_false(viewWrapper.showUnthreaded, "view is lying about threading");
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kThreadedDisplay,
    "View threaded bit should be set."
  );
  assert_bit_set(
    viewWrapper._viewFlags,
    Ci.nsMsgViewFlagsType.kGroupBySort,
    "View group-by-sort bit should be set."
  );
});

// -- narrowing a virtual folder with quick filter or mail view terms

/**
 * Wait for the search of a view wrapper to complete. The wrapper may report
 * all messages as loaded before its db view has processed the end of the
 * search, which is when the db view updates the virtual folder.
 *
 * @param {DBViewWrapper} viewWrapper - The view wrapper.
 */
async function wait_for_search_done(viewWrapper) {
  await TestUtils.waitForCondition(
    () => !viewWrapper.searching,
    "search should complete"
  );
}

/**
 * Set the quick filter terms of a view wrapper and wait for the resulting
 * search to complete.
 *
 * @param {DBViewWrapper} viewWrapper - The view wrapper.
 * @param {?nsIMsgSearchTerm[]} terms - The terms, or null to clear them.
 */
async function view_set_user_terms(viewWrapper, terms) {
  viewWrapper.listener.pendingLoad = true;
  viewWrapper.search.userTerms = terms;
  await gMockViewWrapperListener.promise;
  gMockViewWrapperListener.resetPromise();
  await wait_for_search_done(viewWrapper);
}

/**
 * Create a search term matching messages with a word in their subject.
 *
 * @param {string} word - The word.
 * @returns {nsIMsgSearchTerm} A term that matches a subject containing `word`.
 */
function make_subject_term(word) {
  const term = Cc["@mozilla.org/messenger/searchSession;1"]
    .createInstance(Ci.nsIMsgSearchSession)
    .createTerm();
  const value = term.value;
  value.str = word;
  term.value = value;
  term.attrib = Ci.nsMsgSearchAttrib.Subject;
  term.op = Ci.nsMsgSearchOp.Contains;
  term.booleanAnd = true;
  return term;
}

/**
 * Check that narrowing down a virtual folder with quick filter or mail view
 * terms neither changes the message counts of the virtual folder nor the hits
 * cached for it, while real changes still update the counts.
 *
 * @param {integer} folderCount - The number of folders the virtual folder
 *   searches.
 */
async function subtest_narrowing_keeps_virtual_folder_state(folderCount) {
  const viewWrapper = make_view_wrapper();

  const folders = [];
  const fooBarSets = [];
  const fooSets = [];
  for (let i = 0; i < folderCount; i++) {
    const [[folder], fooBarSet, fooSet] =
      await messageInjection.makeFoldersWithSets(1, [
        { subject: "foo bar" },
        { subject: "foo" },
        {},
      ]);
    folders.push(folder);
    fooBarSets.push(fooBarSet);
    fooSets.push(fooSet);
  }
  const allSets = [...fooBarSets, ...fooSets];
  const total = allSets.reduce((sum, set) => sum + set.synMessages.length, 0);

  const virtFolder = messageInjection.makeVirtualFolder(folders, {
    subject: "foo",
  });
  await view_open(viewWrapper, virtFolder);
  await wait_for_search_done(viewWrapper);
  verify_messages_in_view(allSets, viewWrapper);

  const checkFolderState = (expectedUnread, when) => {
    Assert.equal(
      virtFolder.getTotalMessages(false),
      total,
      `total count should match the saved search ${when}`
    );
    Assert.equal(
      virtFolder.getNumUnread(false),
      expectedUnread,
      `unread count should match the saved search ${when}`
    );
    for (const [i, folder] of folders.entries()) {
      const cachedHits = [...folder.msgDatabase.getCachedHits(virtFolder.URI)];
      Assert.equal(
        cachedHits.length,
        fooBarSets[i].synMessages.length + fooSets[i].synMessages.length,
        `hits cached for folder ${i} should match the saved search ${when}`
      );
    }
  };
  checkFolderState(total, "after opening");

  await view_set_user_terms(viewWrapper, [make_subject_term("bar")]);
  verify_messages_in_view(fooBarSets, viewWrapper);
  checkFolderState(total, "with a quick filter applied");

  fooBarSets[0].setRead(true, fooBarSets[0].getMsgHdr(0));
  // The virtual folder's totals are refreshed asynchronously.
  await TestUtils.waitForTick();
  checkFolderState(total - 1, "after marking a filtered message as read");

  await view_set_user_terms(viewWrapper, null);
  verify_messages_in_view(allSets, viewWrapper);
  checkFolderState(total - 1, "after clearing the quick filter");

  await view_set_mail_view(viewWrapper, MailViewConstants.kViewItemUnread);
  await wait_for_search_done(viewWrapper);
  Assert.equal(
    viewWrapper.dbView.numMsgsInView,
    total - 1,
    "unread mail view should hide the read message"
  );
  checkFolderState(total - 1, "with the unread mail view applied");

  await view_set_mail_view(viewWrapper, MailViewConstants.kViewItemAll);
  await wait_for_search_done(viewWrapper);
  verify_messages_in_view(allSets, viewWrapper);
  checkFolderState(total - 1, "after resetting the mail view");

  // The search session searches the first folder before refresh() returns, and
  // completes the search later. Applying a quick filter interrupts the search.
  viewWrapper.refresh();
  Assert.ok(
    viewWrapper.searching,
    "the unfiltered search should not be complete yet"
  );
  await view_set_user_terms(viewWrapper, [make_subject_term("bar")]);
  verify_messages_in_view(fooBarSets, viewWrapper);
  checkFolderState(
    total - 1,
    "after a quick filter interrupted the unfiltered search"
  );

  virtFolder.parent.propagateDelete(virtFolder, true);
}

add_task(async function test_virtual_folder_single_narrowing_keeps_state() {
  await subtest_narrowing_keeps_virtual_folder_state(1);
});

add_task(async function test_virtual_folder_multi_narrowing_keeps_state() {
  await subtest_narrowing_keeps_virtual_folder_state(2);
});

// -- messages arriving while a virtual folder is being searched

/**
 * Add a new message to a local folder.
 *
 * @param {nsIMsgFolder} folder - The folder.
 * @param {string} subject - The subject of the message.
 * @returns {nsIMsgDBHdr} The header of the new message.
 */
function add_message(folder, subject) {
  return folder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .addMessage(gMessageGenerator.makeMessage({ subject }).toMessageString());
}

/**
 * Get the subjects of the messages listed in a view wrapper.
 *
 * @param {DBViewWrapper} viewWrapper - The view wrapper.
 * @returns {string[]} The sorted subjects of all rows.
 */
function get_listed_subjects(viewWrapper) {
  const { dbView } = viewWrapper;
  const { rowCount } = dbView.QueryInterface(Ci.nsITreeView);
  return Array.from(
    { length: rowCount },
    (_, index) => dbView.getMsgHdrAt(index).mime2DecodedSubject
  ).sort();
}

/**
 * A message arriving in one folder during the search must not affect the hits
 * cached for another folder, even if that one has a message with the same key.
 */
add_task(async function test_messageArrivingDuringSearchKeepsOtherCache() {
  const viewWrapper = make_view_wrapper();

  // Virtual folders search their folders in the order of the URIs.
  const searchedFolder = await messageInjection.makeEmptyFolder("cacheA");
  const pendingFolder = await messageInjection.makeEmptyFolder("cacheB");
  add_message(searchedFolder, "cachetest one");
  const otherHdr = add_message(searchedFolder, "unrelated");
  add_message(pendingFolder, "cachetest two");

  const virtFolder = messageInjection.makeVirtualFolder(
    [searchedFolder, pendingFolder],
    { subject: "cachetest" }
  );
  await view_open(viewWrapper, virtFolder);
  await wait_for_search_done(viewWrapper);
  viewWrapper.showUnthreaded = true;

  // The search session searches the first folder before refresh() returns, and
  // the second folder later.
  viewWrapper.refresh();
  Assert.ok(viewWrapper.searching, "the search should not be complete yet");
  const newHdr = add_message(pendingFolder, "cachetest three");
  Assert.equal(
    newHdr.messageKey,
    otherHdr.messageKey,
    "the new message should have the key of the message that doesn't match"
  );
  await wait_for_search_done(viewWrapper);

  const getCachedSubjects = folder =>
    Array.from(
      folder.msgDatabase.getCachedHits(virtFolder.URI),
      msgHdr => msgHdr.mime2DecodedSubject
    ).sort();
  Assert.deepEqual(
    getCachedSubjects(searchedFolder),
    ["cachetest one"],
    "only the matching message should be cached for the first folder"
  );
  Assert.deepEqual(
    getCachedSubjects(pendingFolder),
    ["cachetest three", "cachetest two"],
    "both messages should be cached for the second folder"
  );

  // The cached hits are listed right away.
  viewWrapper.refresh();
  Assert.ok(viewWrapper.searching, "the new search should not be complete yet");
  Assert.deepEqual(
    get_listed_subjects(viewWrapper),
    ["cachetest one", "cachetest three", "cachetest two"],
    "only matching messages should be listed from the cache"
  );
  await wait_for_search_done(viewWrapper);

  virtFolder.parent.propagateDelete(virtFolder, true);
});

/**
 * Create a virtual folder that searches all folders of all accounts, like the
 * ones for tags in the unified folders.
 *
 * @param {nsIMsgFolder} parent - The parent of the new folder.
 * @param {string} subject - The word to search for in subjects.
 * @returns {nsIMsgFolder} The virtual folder.
 */
function make_virtual_folder_of_all_folders(parent, subject) {
  const virtFolder = parent
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .createLocalSubfolder(`all ${subject}`);
  virtFolder.setFlag(Ci.nsMsgFolderFlags.Virtual);

  const { msgDatabase } = virtFolder;
  const folderInfo = msgDatabase.dBFolderInfo;
  folderInfo.setCharProperty("searchStr", `AND (subject,contains,${subject})`);
  folderInfo.setCharProperty("searchFolderUri", "*");
  folderInfo.setBooleanProperty("searchOnline", false);
  msgDatabase.summaryValid = true;
  msgDatabase.close(true);

  parent.notifyFolderAdded(virtFolder);
  VWTU_testHelper.onVirtualFolderCreated(virtFolder);
  return virtFolder;
}

/**
 * Check that a message arriving while a virtual folder is being searched, in a
 * folder the search hasn't reached yet, is listed and counted only once. Both
 * the new header notification and the search tell the db view about it.
 *
 * @param {DBViewWrapper} viewWrapper - The view wrapper, with the virtual folder
 *   open and its search complete.
 * @param {nsIMsgFolder} pendingFolder - The folder to add the message to. The
 *   virtual folder must search another folder before this one.
 * @param {string} newSubject - The subject of the message to add.
 * @param {integer} initialTotal - The number of messages in the virtual folder.
 */
async function subtest_message_arriving_during_search(
  viewWrapper,
  pendingFolder,
  newSubject,
  initialTotal
) {
  const virtFolder = viewWrapper.displayedFolder;
  viewWrapper.showUnthreaded = true;
  const initialSubjects = get_listed_subjects(viewWrapper);
  const expectedSubjects = [...initialSubjects, newSubject].sort();
  Assert.equal(
    virtFolder.getTotalMessages(false),
    initialTotal,
    "total count should be correct before the message arrives"
  );

  // The search session searches the first folder before refresh() returns, and
  // the other folders later.
  viewWrapper.refresh();
  Assert.ok(viewWrapper.searching, "the search should not be complete yet");
  add_message(pendingFolder, newSubject);
  Assert.ok(
    viewWrapper.searching,
    "the message should have arrived during the search"
  );
  Assert.equal(
    get_listed_subjects(viewWrapper).filter(s => s == newSubject).length,
    1,
    "the new message should be listed when it arrives"
  );

  await wait_for_search_done(viewWrapper);
  Assert.deepEqual(
    get_listed_subjects(viewWrapper),
    expectedSubjects,
    "each message should be listed once after the search"
  );
  // The virtual folder's totals are refreshed asynchronously.
  await TestUtils.waitForTick();
  Assert.equal(
    virtFolder.getTotalMessages(false),
    initialTotal + 1,
    "the new message should be counted once after the search"
  );

  // The next search has to find the message again.
  viewWrapper.refresh();
  await wait_for_search_done(viewWrapper);
  Assert.deepEqual(
    get_listed_subjects(viewWrapper),
    expectedSubjects,
    "each message should be listed once after searching again"
  );

  virtFolder.parent.propagateDelete(virtFolder, true);
}

add_task(async function test_messageArrivingDuringSearch() {
  const viewWrapper = make_view_wrapper();
  const [folders, set] = await messageInjection.makeFoldersWithSets(2, [
    { subject: "listedscope" },
  ]);
  const virtFolder = messageInjection.makeVirtualFolder(folders, {
    subject: "listedscope",
  });
  await view_open(viewWrapper, virtFolder);
  await wait_for_search_done(viewWrapper);
  verify_messages_in_view(set, viewWrapper);

  await subtest_message_arriving_during_search(
    viewWrapper,
    folders[1],
    "listedscope arriving",
    set.synMessages.length
  );
});

add_task(async function test_messageArrivingDuringSearchOfAllFolders() {
  const viewWrapper = make_view_wrapper();
  const [folders, set] = await messageInjection.makeFoldersWithSets(2, [
    { subject: "allscope" },
  ]);
  const virtFolder = make_virtual_folder_of_all_folders(
    folders[0].parent,
    "allscope"
  );
  await view_open(viewWrapper, virtFolder);
  await wait_for_search_done(viewWrapper);
  verify_messages_in_view(set, viewWrapper);

  await subtest_message_arriving_during_search(
    viewWrapper,
    folders[1],
    "allscope arriving",
    set.synMessages.length
  );
});

add_task(async function test_messageArrivingDuringSearchWithQuickFilter() {
  const viewWrapper = make_view_wrapper();
  const [folders, fooBarSet, fooSet] =
    await messageInjection.makeFoldersWithSets(2, [
      { subject: "filteredscope bar" },
      { subject: "filteredscope" },
    ]);
  const virtFolder = messageInjection.makeVirtualFolder(folders, {
    subject: "filteredscope",
  });
  await view_open(viewWrapper, virtFolder);
  await wait_for_search_done(viewWrapper);
  await view_set_user_terms(viewWrapper, [make_subject_term("bar")]);
  verify_messages_in_view(fooBarSet, viewWrapper);

  await subtest_message_arriving_during_search(
    viewWrapper,
    folders[1],
    "filteredscope bar arriving",
    fooBarSet.synMessages.length + fooSet.synMessages.length
  );
});

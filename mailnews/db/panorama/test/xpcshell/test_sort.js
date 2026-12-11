/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that folders are read from the database and inserted as children of
 * their parents in the right order. Folders with an ordinal are sorted ahead
 * of folders without an ordinal. Otherwise, folders are sorted by name, in a
 * case-insensitive and locale-aware manner.
 */

add_setup(function () {
  // These id values are deliberately out-of-order. It shouldn't matter.
  installDB(`
    INSERT INTO folders (id, parent, ordinal, name, flags) VALUES
      (7, NULL, NULL, 'parent1', 0),
      (10, 7, NULL, 'ëcho', 0),
      (9, 7, NULL, 'Foxtrot', 0),
      (15, 7, NULL, 'golf', 0),
      (3, 7, NULL, 'Hotel', 0),

      (12, NULL, NULL, 'parent2', 0),
      (6, 12, 3, 'kilo', 0),
      (2, 12, 1, 'Lima', 0),
      (14, 12, 4, 'November', 0),
      (8, 12, 2, 'Quebec', 0),

      (11, NULL, NULL, 'parent3', 0),
      (4, 11, 3, 'sierra', 0),
      (13, 11, NULL, 'Tango', 0),
      (1, 11, NULL, 'Uniform', 0),
      (5, 11, 2, 'whisky', 0),

      (16, NULL, NULL, 'parent4', 0),
      (21, 16, NULL, 'X-Ray', 0),
      (23, 16, NULL, 'Yankee', 0),
      (25, 16, NULL, 'Zulu', 0),
      (24, 16, NULL, 'Sent', ${Ci.nsMsgFolderFlags.SentMail}),
      (26, 16, NULL, 'Drafts', ${Ci.nsMsgFolderFlags.Drafts}),
      (18, 16, NULL, 'Trash', ${Ci.nsMsgFolderFlags.Trash}),
      (17, 16, NULL, 'Archives', ${Ci.nsMsgFolderFlags.Archive}),
      (20, 16, NULL, 'Inbox', ${Ci.nsMsgFolderFlags.Inbox}),
      (27, 16, NULL, 'Templates', ${Ci.nsMsgFolderFlags.Templates}),
      (28, 16, NULL, 'Virtual', ${Ci.nsMsgFolderFlags.Virtual}),
      (19, 16, NULL, 'Unsent Messages', ${Ci.nsMsgFolderFlags.Queue}),
      (22, 16, NULL, 'Junk', ${Ci.nsMsgFolderFlags.Junk});
  `);
});

/**
 * Tests folders that all have an ordinal value.
 */
add_task(function testNullOrdinals() {
  const parent = 7;
  const echo = 10; // Lowercase E with diaeresis.
  const foxtrot = 9; // Uppercase F.
  const golf = 15;
  const hotel = 3; // Uppercase H.

  Assert.deepEqual(folderDB.getFolderChildren(parent), [
    echo,
    foxtrot,
    golf,
    hotel,
  ]);
});

/**
 * Tests folders that all have no ordinal value.
 */
add_task(function testNonNullOrdinals() {
  const parent = 12;
  const kilo = 6;
  const lima = 2; // Uppercase L.
  const november = 14; // Uppercase N.
  const quebec = 8; // Uppercase Q.

  Assert.deepEqual(folderDB.getFolderChildren(parent), [
    lima,
    quebec,
    kilo,
    november,
  ]);
});

/**
 * Tests a mix of folders that have an ordinal value and folders that do not.
 */
add_task(function testMixedOrdinals() {
  const parent = 11;
  const sierra = 4;
  const tango = 13; // Uppercase T.
  const uniform = 1; // Uppercase U.
  const whisky = 5;

  Assert.deepEqual(folderDB.getFolderChildren(parent), [
    whisky,
    sierra,
    tango,
    uniform,
  ]);
});

/**
 * Tests that folders with special flags are ordered in the natural order.
 */
add_task(function testSpecialFolders() {
  const parent = 16;
  const xray = 21;
  const yankee = 23;
  const zulu = 25;
  const archives = 17;
  const drafts = 26;
  const inbox = 20;
  const junk = 22;
  const sent = 24;
  const templates = 27;
  const trash = 18;
  const unsent = 19;
  const virtual = 28;

  Assert.deepEqual(folderDB.getFolderChildren(parent), [
    inbox,
    drafts,
    templates,
    sent,
    archives,
    junk,
    trash,
    virtual,
    unsent,
    xray,
    yankee,
    zulu,
  ]);

  // Reorder the folders to check that still works with special folders involved.

  folderDB.moveFolderWithin(parent, xray, inbox);
  folderDB.moveFolderWithin(parent, zulu, xray);

  Assert.deepEqual(folderDB.getFolderChildren(parent), [
    zulu,
    xray,
    inbox,
    drafts,
    templates,
    sent,
    archives,
    junk,
    trash,
    virtual,
    unsent,
    yankee,
  ]);

  folderDB.moveFolderWithin(parent, archives, templates);
  folderDB.moveFolderWithin(parent, junk, xray);

  Assert.deepEqual(folderDB.getFolderChildren(parent), [
    zulu,
    junk,
    xray,
    inbox,
    drafts,
    archives,
    templates,
    sent,
    trash,
    virtual,
    unsent,
    yankee,
  ]);

  // Reset the order to check it goes back correctly.

  folderDB.resetChildOrder(parent);

  Assert.deepEqual(folderDB.getFolderChildren(parent), [
    inbox,
    drafts,
    templates,
    sent,
    archives,
    junk,
    trash,
    virtual,
    unsent,
    xray,
    yankee,
    zulu,
  ]);
});

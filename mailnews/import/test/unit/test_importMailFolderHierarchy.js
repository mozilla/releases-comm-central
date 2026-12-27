/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that the generic mail import recreates the mailbox hierarchy. When a
 * folder can't be created, the import should report it, skip the mailboxes
 * below it, and continue with the next mailbox that isn't below it.
 */

var { localAccountUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/LocalAccountUtils.sys.mjs"
);

const importService = Cc["@mozilla.org/import/import-service;1"].getService(
  Ci.nsIImportService
);

/**
 * Imports mailboxes into a new subfolder of Local Folders.
 *
 * @param {string} destName - The name of the destination folder.
 * @param {Array<[string, number]>} mailboxes - The name and depth of each
 *   mailbox, in import order.
 * @param {function(string, nsIMsgFolder): void} [onImportMailbox] - Called
 *   with the name and the destination folder of each mailbox the importer is
 *   asked to import.
 * @returns {{dest: nsIMsgFolder, imported: string[], errors: string}} The
 *   destination folder, the names of the mailboxes the importer was asked to
 *   import in call order, and the error log, which is empty if nothing failed.
 */
function importMailboxes(destName, mailboxes, onImportMailbox) {
  const boxes = mailboxes.map(([name, depth], index) => {
    const box = importService.createNewMailboxDescriptor();
    box.identifier = index;
    box.SetDisplayName(name);
    box.depth = depth;
    box.size = 1;
    box.import = true;
    return box;
  });
  const dest = localAccountUtils.rootFolder.createLocalSubfolder(destName);
  const imported = [];
  const mailImport = {
    QueryInterface: ChromeUtils.generateQI(["nsIImportMail"]),
    getDefaultLocation() {
      return do_get_profile();
    },
    findMailboxes() {
      return boxes;
    },
    ImportMailbox(box, folder) {
      const name = box.GetDisplayName();
      imported.push(name);
      onImportMailbox?.(name, folder);
    },
    GetImportProgress() {
      return 0;
    },
    translateFolderName(name) {
      return name;
    },
  };

  const generic = importService.createNewGenericMail();
  generic.SetData("mailInterface", mailImport);
  generic.SetData("mailLocation", do_get_profile());
  generic.SetData("mailDestination", dest);
  Assert.ok(generic.WantsProgress(), "there should be mailboxes to import");

  const successLog = Cc["@mozilla.org/supports-string;1"].createInstance(
    Ci.nsISupportsString
  );
  const errorLog = Cc["@mozilla.org/supports-string;1"].createInstance(
    Ci.nsISupportsString
  );
  Assert.ok(
    generic.BeginImport(successLog, errorLog),
    "the import should start"
  );
  return { dest, imported, errors: errorLog.data };
}

add_setup(function () {
  localAccountUtils.loadLocalMailAccount();
});

add_task(function test_hierarchy() {
  const { dest, imported, errors } = importMailboxes("Hierarchy", [
    ["A", 1],
    ["B", 2],
    ["C", 3],
    ["E", 2],
    ["D", 1],
  ]);
  Assert.deepEqual(
    imported,
    ["A", "B", "C", "E", "D"],
    "all mailboxes should be imported"
  );
  Assert.equal(errors, "", "there should be no errors");
  const a = dest.getChildNamed("A");
  Assert.ok(a.getChildNamed("B").getChildNamed("C"), "A/B/C should exist");
  Assert.ok(a.getChildNamed("E"), "A/E should exist");
  Assert.ok(dest.getChildNamed("D"), "D should exist");
});

/**
 * Tests that the import reports Blocked, skips its child C, and continues with
 * its sibling E and E's child F.
 */
add_task(function test_folderCreationFails() {
  const { dest, imported, errors } = importMailboxes(
    "Failure",
    [
      ["A", 1],
      ["Blocked", 2],
      ["C", 3],
      ["E", 2],
      ["F", 3],
      ["D", 1],
    ],
    (name, folder) => {
      if (name != "A") {
        return;
      }
      // Make creating A/Blocked fail: with A's subfolders already known, a file
      // that isn't a known folder takes the place of its mbox file.
      Assert.equal(folder.subFolders.length, 0, "A should have no subfolders");
      const file = folder.filePath;
      file.leafName += ".sbd";
      file.append("Blocked");
      file.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o644);
    }
  );
  Assert.deepEqual(
    imported,
    ["A", "E", "F", "D"],
    "only the mailboxes outside of Blocked should be imported"
  );
  Assert.stringContains(
    errors,
    "Blocked",
    "the failure for Blocked should be reported"
  );
  const a = dest.getChildNamed("A");
  Assert.ok(!a.getChildNamed("Blocked"), "A/Blocked should not exist");
  Assert.ok(a.getChildNamed("E").getChildNamed("F"), "A/E/F should exist");
  Assert.ok(dest.getChildNamed("D"), "D should exist");
});

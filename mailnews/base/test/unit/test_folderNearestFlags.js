/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests nsIMsgFolder.getNearestFlags().
 */

"use strict";

var { localAccountUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/LocalAccountUtils.sys.mjs"
);

const { Drafts, Templates, Archive } = Ci.nsMsgFolderFlags;

add_task(function testNearestFlags() {
  localAccountUtils.loadLocalMailAccount();
  const root = localAccountUtils.rootFolder;
  const create = (parent, name) =>
    parent.QueryInterface(Ci.nsIMsgLocalMailFolder).createLocalSubfolder(name);

  // root
  // └ drafts (Drafts)
  //   └ plain
  //     └ templates (Templates)
  //       └ both (Drafts | Templates)
  //         └ leaf
  const drafts = create(root, "drafts");
  const plain = create(drafts, "plain");
  const templates = create(plain, "templates");
  const both = create(templates, "both");
  const leaf = create(both, "leaf");
  drafts.setFlag(Drafts);
  templates.setFlag(Templates);
  both.setFlag(Drafts | Templates);

  const roles = Drafts | Templates;
  Assert.equal(
    root.getNearestFlags(roles),
    0,
    "should find no folder with the flags"
  );
  Assert.equal(
    drafts.getNearestFlags(roles),
    Drafts,
    "should include the folder itself"
  );
  Assert.equal(
    plain.getNearestFlags(roles),
    Drafts,
    "should inherit the flags from the parent"
  );
  Assert.equal(
    templates.getNearestFlags(roles),
    Templates,
    "should prefer the nearest folder over further ancestors"
  );
  Assert.equal(
    leaf.getNearestFlags(roles),
    Drafts | Templates,
    "should return all requested flags of the nearest folder"
  );
  Assert.equal(
    leaf.getNearestFlags(Drafts),
    Drafts,
    "should return only the requested flags"
  );
  Assert.equal(
    plain.getNearestFlags(Templates),
    0,
    "should search only ancestors, not descendants"
  );
  Assert.equal(
    templates.getNearestFlags(Drafts),
    Drafts,
    "should skip folders without the requested flags"
  );
  Assert.equal(
    leaf.getNearestFlags(Archive),
    0,
    "should find no folder with unrelated flags"
  );
  Assert.equal(
    leaf.flags & roles,
    0,
    "should not change the folder's own flags"
  );
});

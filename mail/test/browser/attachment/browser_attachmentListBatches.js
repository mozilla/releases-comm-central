/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Checks that the attachment list of a message with many attachments is built
 * in batches, and only once the list is expanded.
 */

"use strict";

var { create_body_part, create_detached_attachment } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/AttachmentHelpers.sys.mjs"
  );
var { be_in_folder, create_folder, get_about_message, select_click_row } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
  );
var { add_message_to_folder, create_message } = ChromeUtils.importESModule(
  "resource://testing-common/mail/MessageInjectionHelpers.sys.mjs"
);

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["mailnews.attachments.display.batch_size", 2],
      ["mailnews.attachments.display.start_expanded", true],
    ],
  });

  const folder = await create_folder("AttachmentBatches");
  await add_message_to_folder(
    [folder],
    create_message({
      attachments: Array.from({ length: 5 }, (_, i) => ({
        body: `Attachment ${i}`,
        filename: `attachment${i}.txt`,
        format: "",
      })),
    })
  );
  await be_in_folder(folder);
});

add_task(async function test_attachment_list_batches() {
  await select_click_row(0, AccessibilityUtils);

  const aboutMessage = get_about_message();
  const attachmentList = aboutMessage.document.getElementById("attachmentList");
  const showMore = aboutMessage.document.getElementById("attachmentShowMore");

  await TestUtils.waitForCondition(
    () => attachmentList.itemCount > 0,
    "attachment list should be built"
  );
  Assert.equal(
    aboutMessage.currentAttachments.length,
    5,
    "all attachments should be parsed"
  );

  const getNames = () =>
    [...attachmentList.itemChildren].map(item => item.attachment.name);

  for (const expected of [2, 4]) {
    Assert.deepEqual(
      getNames(),
      Array.from({ length: expected }, (_, i) => `attachment${i}.txt`),
      `${expected} attachments should be shown`
    );
    Assert.ok(
      BrowserTestUtils.isVisible(showMore),
      "show more should be visible"
    );
    Assert.deepEqual(
      aboutMessage.document.l10n.getAttributes(showMore),
      {
        id: "attachment-view-show-more",
        args: { count: Math.min(2, 5 - expected) },
      },
      "show more should announce the next batch"
    );
    showMore.focus();
    EventUtils.synthesizeKey("KEY_Enter", {}, aboutMessage);
    await TestUtils.waitForCondition(
      () => attachmentList.itemCount > expected,
      "more attachments should be shown"
    );
  }

  Assert.equal(attachmentList.itemCount, 5, "all attachments should be shown");
  Assert.ok(BrowserTestUtils.isHidden(showMore), "show more should be hidden");
  Assert.equal(
    aboutMessage.document.activeElement,
    attachmentList,
    "the attachment list should get the focus when show more is hidden"
  );
  Assert.equal(
    attachmentList.currentItem?.attachment.name,
    "attachment4.txt",
    "the first attachment of the last batch should be the current item"
  );
});

add_task(async function test_unshown_external_attachment() {
  const file = await IOUtils.getFile(getTestFilePath("data/attachment.txt"));
  const folder = await create_folder("AttachmentBatchesDetached");
  await add_message_to_folder(
    [folder],
    create_message({
      bodyPart: create_body_part(
        "Here are some files",
        Array.from({ length: 5 }, () =>
          create_detached_attachment(file, "text/plain")
        )
      ),
    })
  );
  await be_in_folder(folder);
  await select_click_row(0, AccessibilityUtils);

  const aboutMessage = get_about_message();
  const attachmentList = aboutMessage.document.getElementById("attachmentList");
  await TestUtils.waitForCondition(
    () => attachmentList.itemCount == 2,
    "the first batch of attachments should be shown"
  );

  // Saving all attachments checks each attachment, including those that
  // aren't shown yet.
  const unshown = aboutMessage.currentAttachments[4];
  Assert.ok(
    !(await unshown.isEmpty()),
    "an attachment that isn't shown yet should be checked"
  );
  Assert.equal(
    unshown.size,
    file.fileSize,
    "the size of an attachment that isn't shown yet should be resolved"
  );
  Assert.equal(
    aboutMessage.document.getElementById("attachmentSize").value,
    aboutMessage.getAttachmentsTotalSizeStr(),
    "the total size should include an attachment that isn't shown yet"
  );
});

add_task(async function test_external_attachment_collapsed() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.attachments.display.start_expanded", false]],
  });
  const file = await IOUtils.getFile(getTestFilePath("data/attachment.txt"));
  const folder = await create_folder("AttachmentBatchesDetachedCollapsed");
  await add_message_to_folder(
    [folder],
    create_message({
      bodyPart: create_body_part(
        "Here are some files",
        Array.from({ length: 3 }, () =>
          create_detached_attachment(file, "text/plain")
        )
      ),
    })
  );
  await be_in_folder(folder);
  await select_click_row(0, AccessibilityUtils);

  const aboutMessage = get_about_message();
  const attachmentList = aboutMessage.document.getElementById("attachmentList");
  const attachmentSize = aboutMessage.document.getElementById("attachmentSize");
  await TestUtils.waitForCondition(
    () =>
      aboutMessage.currentAttachments[1]?.sizeResolved &&
      attachmentSize.value == aboutMessage.getAttachmentsTotalSizeStr(),
    "the first batch of attachments should be checked and displayed"
  );
  Assert.equal(
    attachmentList.itemCount,
    0,
    "no attachment items should be built while the list is collapsed"
  );

  await aboutMessage.currentAttachments[2].isEmpty();
  Assert.equal(
    attachmentSize.value,
    aboutMessage.getAttachmentsTotalSizeStr(),
    "the total size should be updated while the list is collapsed"
  );

  await SpecialPowers.popPrefEnv();
});

add_task(async function test_items_built_on_expand() {
  await SpecialPowers.pushPrefEnv({
    set: [["mailnews.attachments.display.start_expanded", false]],
  });
  const folder = await create_folder("AttachmentBatchesCollapsed");
  await add_message_to_folder(
    [folder],
    create_message({
      attachments: Array.from({ length: 5 }, (_, i) => ({
        body: `Attachment ${i}`,
        filename: `attachment${i}.txt`,
        format: "",
      })),
    })
  );
  await be_in_folder(folder);
  await select_click_row(0, AccessibilityUtils);

  const aboutMessage = get_about_message();
  const attachmentList = aboutMessage.document.getElementById("attachmentList");
  const attachmentToggle =
    aboutMessage.document.getElementById("attachmentToggle");
  const attachmentCount =
    aboutMessage.document.getElementById("attachmentCount");
  await TestUtils.waitForCondition(
    () =>
      aboutMessage.document.l10n.getAttributes(attachmentCount).args?.count ==
      5,
    "the attachments should be displayed"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(attachmentToggle),
    "the attachment bar should be shown"
  );
  Assert.equal(
    attachmentList.itemCount,
    0,
    "no attachment items should be built while the list is collapsed"
  );

  EventUtils.synthesizeMouseAtCenter(attachmentToggle, {}, aboutMessage);
  Assert.equal(
    attachmentList.itemCount,
    2,
    "the first batch of attachment items should be built on expand"
  );

  EventUtils.synthesizeMouseAtCenter(attachmentToggle, {}, aboutMessage);
  EventUtils.synthesizeMouseAtCenter(attachmentToggle, {}, aboutMessage);
  Assert.equal(
    attachmentList.itemCount,
    2,
    "the attachment items should not be rebuilt when expanding again"
  );

  await SpecialPowers.popPrefEnv();
});

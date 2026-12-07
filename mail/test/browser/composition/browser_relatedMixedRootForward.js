/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

var { close_compose_window, get_compose_body, open_compose_with_forward } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/ComposeHelpers.sys.mjs"
  );
var {
  assert_selected_and_displayed,
  be_in_folder,
  create_folder,
  get_about_message,
  make_display_unthreaded,
  select_click_row,
} = ChromeUtils.importESModule(
  "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
);

const IMAGE_SHA256 =
  "a1682fbd0bbd25c4a399b4c4fb1788df959884271392f892666351c4f161a3cb";
const FIRST_PDF_SHA256 =
  "6a6d6890d5b483d6e3f89e7ed41a0d4815ff23e61b1e95a6cf32263fc6cd6737";
const SECOND_PDF_SHA256 =
  "d0bd37ce6c66b45f23046a7f54d9de8ebe7205ae898bdde7f1cf512bd879dca9";

const MIXED_ATTACHMENTS = [
  ["first.pdf", FIRST_PDF_SHA256],
  ["second.pdf", SECOND_PDF_SHA256],
  ["orphan.png", IMAGE_SHA256],
];

const FIXTURES = [
  {
    file: "data/related-mixed-root.eml",
    subject: "Related message with mixed root",
    expectedAttachments: MIXED_ATTACHMENTS,
  },
  {
    file: "data/related-mixed-alternative-root.eml",
    subject: "Related message with mixed alternative root",
    expectedAttachments: MIXED_ATTACHMENTS,
  },
  {
    file: "data/related-alternative-mixed-root.eml",
    subject: "Related message with alternative mixed root",
    expectedAttachments: MIXED_ATTACHMENTS,
  },
  {
    file: "data/related-alternative-root.eml",
    subject: "Related message with alternative root",
    expectedAttachments: [["orphan.png", IMAGE_SHA256]],
  },
];

let folder;

add_setup(async function () {
  folder = await create_folder("Related mixed root");
  for (const { file } of FIXTURES) {
    const source = await IOUtils.readUTF8(getTestFilePath(file));
    folder.QueryInterface(Ci.nsIMsgLocalMailFolder).addMessage(source);
  }
  registerCleanupFunction(() => folder.deleteSelf(false));
});

async function checkCompose(cwc, subject, expectedAttachments) {
  const body = get_compose_body(cwc);
  Assert.equal(
    body.querySelector("#greeting")?.textContent,
    "Grüße",
    `${subject}: Forward should keep the decoded HTML body`
  );

  const image = body.querySelector("img");
  Assert.ok(
    image,
    `${subject}: Forward should keep the inline image in the body`
  );
  await TestUtils.waitForCondition(
    () => image.complete && image.naturalWidth,
    `${subject}: Forward should load the inline image`
  );
  Assert.equal(
    image.naturalWidth,
    6,
    `${subject}: Forward should load the image`
  );

  const attachments = [
    ...cwc.document.getElementById("attachmentBucket").itemChildren,
  ].map(item => item.attachment);
  Assert.deepEqual(
    attachments.map(attachment => attachment.name),
    expectedAttachments.map(([name]) => name),
    `${subject}: Forward should keep exactly the displayed attachments`
  );
  const digests = await Promise.all(
    attachments.map(async attachment => {
      const bytes = await IOUtils.read(
        Services.io.newURI(attachment.url).QueryInterface(Ci.nsIFileURL).file
          .path
      );
      return new Uint8Array(
        await crypto.subtle.digest("SHA-256", bytes)
      ).toHex();
    })
  );
  Assert.deepEqual(
    digests,
    expectedAttachments.map(([, sha256]) => sha256),
    `${subject}: Forward should keep the attachment contents`
  );
}

// Multipart roots inside multipart/related should preserve the decoded HTML
// body, inline CID image, and sibling or unreferenced attachments when
// forwarded.
add_task(async function test_forward_related_multipart_roots() {
  await be_in_folder(folder);
  await make_display_unthreaded();
  const about3Pane = document.getElementById("tabmail").currentAbout3Pane;

  for (const { subject, expectedAttachments } of FIXTURES) {
    const hdr = [...folder.messages].find(h => h.subject == subject);
    const msg = await select_click_row(
      about3Pane.gDBView.findIndexOfMsgHdr(hdr, false),
      AccessibilityUtils
    );
    await assert_selected_and_displayed(window, msg);
    Assert.deepEqual(
      get_about_message().currentAttachments.map(a => a.name),
      expectedAttachments.map(([name]) => name),
      `${subject}: the reader should show the attachments`
    );

    const cwc = await open_compose_with_forward();
    try {
      await checkCompose(cwc, subject, expectedAttachments);
    } finally {
      await close_compose_window(cwc);
    }
  }
});

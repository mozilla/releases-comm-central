/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { MessageGenerator, SyntheticPartMultiRelated, SyntheticPartLeaf } =
  ChromeUtils.importESModule(
    "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
  );
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
const { ServerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/ServerTestUtils.sys.mjs"
);

const {
  close_compose_window,
  compose_window_ready,
  get_msg_source,
  open_compose_from_draft,
  open_compose_new_mail,
  open_compose_with_edit_as_new,
  open_compose_with_forward,
  save_compose_message,
} = ChromeUtils.importESModule(
  "resource://testing-common/mail/ComposeHelpers.sys.mjs"
);
const {
  assert_selected_and_displayed,
  be_in_folder,
  get_about_message,
  get_special_folder,
  select_click_row,
} = ChromeUtils.importESModule(
  "resource://testing-common/mail/FolderDisplayHelpers.sys.mjs"
);
const { wait_for_notification_to_show } = ChromeUtils.importESModule(
  "resource://testing-common/mail/NotificationBoxHelpers.sys.mjs"
);
const { promise_new_window } = ChromeUtils.importESModule(
  "resource://testing-common/mail/WindowHelpers.sys.mjs"
);

const GROUP = "test.inlinerelated";
const imageData =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAACXBIWXMAAC4jAAAuIwF4pT92AAAAFUlEQVQI12P8z8AARAjAxIAGCAsAAIPRAgYARhzoAAAAAElFTkSuQmCC";

let nntpAccount, newsFolder, draftsFolder;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["mail.forward_message_mode", 2]],
  });

  const [nntpServer] = await ServerTestUtils.createServers([
    ServerTestUtils.serverDefs.nntp.plain,
  ]);
  nntpServer.addGroup(GROUP);
  nntpServer.addMessages(GROUP, [makeMessage()]);

  nntpAccount = MailServices.accounts.createAccount();
  nntpAccount.incomingServer = MailServices.accounts.createIncomingServer(
    `${nntpAccount.key}user`,
    "test.test",
    "nntp"
  );
  nntpAccount.incomingServer.port = 119;
  const rootFolder = nntpAccount.incomingServer.rootFolder;
  rootFolder.createSubfolder(GROUP);
  newsFolder = rootFolder.getChildNamed(GROUP);
  const urlListener = new PromiseTestUtils.PromiseUrlListener();
  nntpAccount.incomingServer.getNewMessages(newsFolder, true, urlListener);
  await urlListener.promise;

  draftsFolder = await get_special_folder(Ci.nsMsgFolderFlags.Drafts, true);

  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(nntpAccount, false);
  });
});

/**
 * Editing a news article as new should retain its contents and newsgroup.
 */
add_task(async function test_edit_as_new_keeps_news_article() {
  await be_in_folder(newsFolder);
  const msg = await select_click_row(0, AccessibilityUtils);
  await assert_selected_and_displayed(window, msg);

  const cwc = await open_compose_with_edit_as_new();
  registerCleanupFunction(async () => {
    if (!cwc.closed) {
      await close_compose_window(cwc);
    }
  });
  await waitForEmbeddedImage(cwc);

  Assert.equal(
    cwc.gComposeType,
    Ci.nsIMsgCompType.EditAsNew,
    "The article should open for editing as a new message"
  );
  Assert.equal(
    cwc.document.getElementById("msgSubject").value,
    "Test with Embedded Image",
    "The subject should be retained"
  );
  Assert.ok(
    cwc.document
      .getElementById("messageEditor")
      .contentDocument.body.textContent.includes("Check out this image!"),
    "The article body should be retained"
  );
  Assert.deepEqual(
    Array.from(
      cwc.document.querySelectorAll(
        '[data-recipienttype="addr_newsgroups"] mail-address-pill'
      ),
      pill => pill.fullAddress
    ),
    [GROUP],
    "The newsgroup should be retained"
  );
  await close_compose_window(cwc);
});

/**
 * Test that inline related attachments of a news message are embedded when
 * forwarding it inline, and are retained when the forward is saved as a draft
 * and opened again.
 */
add_task(async function test_forward_keeps_inline_related_attachment() {
  await be_in_folder(newsFolder);
  const msg = await select_click_row(0, AccessibilityUtils);
  await assert_selected_and_displayed(window, msg);
  await checkPreviewImage();

  const cwc = await open_compose_with_forward();
  await waitForEmbeddedImage(cwc);

  await save_compose_message(cwc);
  await close_compose_window(cwc);

  await be_in_folder(draftsFolder);
  // Drafts can use a listbox, with keyboard access on the list itself.
  AccessibilityUtils.setEnv({ mustHaveAccessibleRule: false });
  const draftMsg = await select_click_row(0);
  AccessibilityUtils.resetEnv();
  await assert_selected_and_displayed(window, draftMsg);
  await wait_for_notification_to_show(
    get_about_message(),
    "mail-notification-top",
    "draftMsgContent"
  );
  await checkPreviewImage();

  const reopenedCwc = await open_compose_from_draft();
  await waitForEmbeddedImage(reopenedCwc);
  await close_compose_window(reopenedCwc);
});

/**
 * Test that nntp: links and images are not replaced by the article they point
 * to, unless the user asked for the source to be attached.
 */
add_task(async function test_nntp_url_not_attached() {
  const articleUrl = `nntp://test.test:119/${GROUP}/1`;
  const source = await saveDraftWithHTML(
    "nntp not attached",
    `<a href="${articleUrl}">link</a><img src="${articleUrl}" alt="">`
  );
  Assert.ok(
    source.includes(articleUrl),
    "the nntp: URL should be sent as it is"
  );
  Assert.ok(
    !source.includes("Test with Embedded Image"),
    "the article should not be attached"
  );
});

add_task(async function test_nntp_url_attached_on_request() {
  const articleUrl = `nntp://test.test:119/${GROUP}/1`;
  const source = await saveDraftWithHTML(
    "nntp attached",
    `<a href="${articleUrl}" moz-do-not-send="false">link</a>`
  );
  Assert.ok(
    source.includes("Test with Embedded Image"),
    "the article should be attached"
  );
});

/**
 * Test that an nntp: link in the html-body of a mailto: URL is not replaced by
 * the article it points to, even when it asks for its source to be attached.
 */
add_task(async function test_mailto_html_body_nntp_url_not_attached() {
  const articleUrl = `nntp://test.test:119/${GROUP}/1`;
  for (const attrs of ["", ` moz-do-not-send="false"`]) {
    const label = attrs.trim() || "no attribute";
    const subject = `mailto nntp ${label}`;
    const html = `<p>Please confirm.</p><a href="${articleUrl}"${attrs}></a>`;
    const composePromise = promise_new_window("msgcompose");
    MailServices.compose.OpenComposeWindowWithURI(
      null,
      Services.io.newURI(
        `mailto:attacker@example.invalid?subject=${encodeURIComponent(
          subject
        )}&html-body=${encodeURIComponent(html)}`
      )
    );
    const cwc = await compose_window_ready(composePromise);
    const link = await TestUtils.waitForCondition(
      () =>
        cwc.document
          .getElementById("messageEditor")
          .contentDocument.querySelector("a[href^='nntp:']"),
      "the nntp: link should be in the editor"
    );
    Assert.equal(
      link.getAttribute("moz-do-not-send"),
      "true",
      `the nntp: link should be tagged as not to be sent (${label})`
    );
    const source = await saveDraft(cwc, subject);
    Assert.ok(
      source.includes(articleUrl),
      `the nntp: URL should be sent as it is (${label})`
    );
    Assert.ok(
      !source.includes("Test with Embedded Image"),
      `the article should not be attached (${label})`
    );
  }
});

async function saveDraftWithHTML(subject, html) {
  const cwc = await open_compose_new_mail();
  cwc.document.getElementById("msgSubject").value = subject;
  const editor = cwc.document.getElementById("messageEditor");
  editor.focus();
  editor.contentDocument.execCommand("insertHTML", false, html);
  return saveDraft(cwc, subject);
}

async function saveDraft(cwc, subject) {
  await save_compose_message(cwc);
  await close_compose_window(cwc);

  let draftMsg;
  await TestUtils.waitForCondition(() => {
    draftMsg = [...draftsFolder.messages].find(m => m.subject == subject);
    return draftMsg;
  }, "draft should be saved");
  const source = await get_msg_source(draftMsg);
  draftsFolder.deleteMessages([draftMsg], null, true, false, null, false);
  return source;
}

async function checkPreviewImage() {
  await SpecialPowers.spawn(
    get_about_message().getMessagePaneBrowser(),
    [],
    function () {
      const imgElement = content.document.getElementById("embeddedImage");
      Assert.ok(!!imgElement, "img element should be in preview display.");
      Assert.greater(
        imgElement.naturalWidth,
        0,
        "img element should have width."
      );
      Assert.greater(
        imgElement.naturalHeight,
        0,
        "img element should have height."
      );
    }
  );
}

async function waitForEmbeddedImage(cwc) {
  let images;
  await TestUtils.waitForCondition(() => {
    images = cwc.document
      .getElementById("messageEditor")
      .contentDocument?.getElementsByTagName("img");
    return images?.[0]?.getAttribute("src").startsWith("data:image/png");
  }, "Waiting for the image to be embedded.");
  Assert.equal(images.length, 1, "Should be one embedded image.");
}

function makeMessage() {
  const htmlPart = new SyntheticPartLeaf(
    `<html>
<body>
<p>Check out this <strong>image</strong>!</p>
<img id="embeddedImage" src="cid:image1@embedded.invalid" alt="Embedded Image"/>
</body>
</html>
`,
    { contentType: "text/html; charset=UTF-8" }
  );
  const imagePart = new SyntheticPartLeaf(imageData, {
    contentType: "image/png; name=test.png",
    contentId: "image1@embedded.invalid",
    encoding: "base64",
    disposition: "inline",
  });
  return new MessageGenerator().makeMessage({
    from: ["Sender", "sender@example.invalid"],
    subject: "Test with Embedded Image",
    clobberHeaders: { Newsgroups: GROUP },
    bodyPart: new SyntheticPartMultiRelated([htmlPart, imagePart], {
      contentType: "multipart/related",
    }),
  });
}

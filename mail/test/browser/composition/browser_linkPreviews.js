/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test link previews.
 */

var { close_compose_window, open_compose_new_mail } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/ComposeHelpers.sys.mjs"
  );

var url =
  "http://mochi.test:8888/browser/comm/mail/test/browser/composition/html/linkpreview.html";

add_task(async function previewEnabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["mail.compose.add_link_preview", true]],
  });
  const win = await open_compose_new_mail();
  await navigator.clipboard.writeText(url);

  const messageEditor = win.document.getElementById("messageEditor");
  messageEditor.focus();

  // Ctrl+V = Paste
  EventUtils.synthesizeKey("v", { shiftKey: false, accelKey: true }, win);

  await TestUtils.waitForCondition(
    () => messageEditor.contentDocument.body.querySelector(".moz-card"),
    "link preview should have appeared"
  );

  await close_compose_window(win);
});

add_task(async function previewPasteIsText() {
  await SpecialPowers.pushPrefEnv({
    set: [["mail.compose.add_link_preview", true]],
  });
  const win = await open_compose_new_mail();
  const pasted = `${url}<a/href=nntp://127.0.0.1:1144/secret/42>sample</a>`;
  await navigator.clipboard.writeText(pasted);

  const messageEditor = win.document.getElementById("messageEditor");
  messageEditor.focus();

  EventUtils.synthesizeKey("v", { shiftKey: false, accelKey: true }, win);

  const body = messageEditor.contentDocument.body;
  await TestUtils.waitForCondition(
    () => body.querySelector(".moz-card"),
    "link preview should have appeared"
  );
  Assert.ok(
    body.textContent.includes(pasted),
    "pasted text should appear in the editor"
  );
  Assert.ok(
    !body.querySelector("a[href^='nntp:']"),
    "pasted markup should not be turned into a link"
  );

  await close_compose_window(win);
});

add_task(async function previewIgnoresNonHttpImage() {
  await SpecialPowers.pushPrefEnv({
    set: [["mail.compose.add_link_preview", true]],
  });
  const win = await open_compose_new_mail();
  await navigator.clipboard.writeText(
    "http://mochi.test:8888/browser/comm/mail/test/browser/composition/html/linkpreview-nntp.html"
  );

  const messageEditor = win.document.getElementById("messageEditor");
  messageEditor.focus();

  EventUtils.synthesizeKey("v", { shiftKey: false, accelKey: true }, win);

  const body = messageEditor.contentDocument.body;
  const card = await TestUtils.waitForCondition(
    () => body.querySelector(".moz-card"),
    "link preview should have appeared"
  );
  Assert.ok(
    !card.querySelector("img"),
    "card should not have an image for a non-http og:image"
  );

  await close_compose_window(win);
});

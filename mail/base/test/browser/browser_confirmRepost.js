/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that reloading the result of a form submission in a content tab asks
 * for confirmation before sending the form data again.
 */

const { PromptTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PromptTestUtils.sys.mjs"
);

const tabmail = document.getElementById("tabmail");

const FORM_URL =
  "http://mochi.test:8888/document-builder.sjs?html=" +
  encodeURIComponent(
    `<form method="post" action="/document-builder.sjs?html=posted">
       <input name="key" value="value">
     </form>`
  );

add_task(async function test_confirmRepost_prompt() {
  const tab = tabmail.openTab("contentTab", { url: FORM_URL });
  registerCleanupFunction(() => tabmail.closeTab(tab));
  const browser = tab.browser;
  await BrowserTestUtils.browserLoaded(browser, false, FORM_URL);

  const loaded = BrowserTestUtils.browserLoaded(browser);
  await SpecialPowers.spawn(browser, [], () => {
    content.document.forms[0].submit();
  });
  await loaded;

  const promptPromise = PromptTestUtils.waitForPrompt(window, {
    modalType: Services.prompt.MODAL_TYPE_CONTENT,
    promptType: "confirmEx",
  });
  browser.reload();
  const prompt = await promptPromise;

  Assert.stringContains(
    prompt.ui.infoBody.textContent,
    "must send information that will repeat any action",
    "The prompt should explain that the form data will be sent again"
  );
  Assert.equal(
    prompt.ui.button0.label,
    "Resend",
    "The accept button should be labelled Resend"
  );

  await PromptTestUtils.handlePrompt(prompt, { buttonNumClick: 1 });
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that showing a message in a feed folder as a web page only loads an
 * http(s) Content-Base url, since the message may come from anyone, for
 * instance when an email has been moved to the folder.
 */

"use strict";

const { FeedUtils } = ChromeUtils.importESModule(
  "resource:///modules/FeedUtils.sys.mjs"
);

const about3Pane = document.getElementById("tabmail").currentAbout3Pane;
const WEB_PAGE_URL =
  "https://example.org/browser/comm/mail/base/test/browser/files/sampleContent.html";
const DATA_URL = "data:text/html,<p>Content-Base</p>";
const SCRIPT_TITLE = "Content-Base script";
const SCRIPT_URL = `javascript:void(document.title="${SCRIPT_TITLE}")`;

let feedFolder;

add_setup(async () => {
  await SpecialPowers.pushPrefEnv({
    // Always show feed messages as web pages.
    set: [["rss.show.summary", 0]],
  });

  const feedAccount = FeedUtils.createRssAccount("feedWebPageContentBase");
  feedFolder = feedAccount.incomingServer.rootFolder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .createLocalSubfolder("contentBase")
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  for (const [subject, contentBase] of [
    ["Web page", WEB_PAGE_URL],
    ["Data", DATA_URL],
    ["Script", SCRIPT_URL],
  ]) {
    feedFolder.addMessage(
      [
        "From: sender@example.invalid",
        "To: recipient@example.invalid",
        `Subject: ${subject}`,
        "Date: Mon, 01 Jan 2024 00:00:00 +0000",
        `Message-ID: <${subject.replace(" ", "")}@example.invalid>`,
        "MIME-Version: 1.0",
        `Content-Base: ${contentBase}`,
        "Content-Type: text/html; charset=UTF-8",
        "",
        "<html><body><p>Summary</p></body></html>",
        "",
      ].join("\r\n")
    );
  }

  about3Pane.restoreState({
    folderURI: feedFolder.URI,
    messagePaneVisible: true,
  });

  registerCleanupFunction(() => {
    about3Pane.threadTree.selectedIndex = -1;
    MailServices.accounts.removeAccount(feedAccount, false);
  });
});

/**
 * Selects the message with the given subject in the thread pane.
 *
 * @param {string} subject
 */
function selectMessage(subject) {
  const { gDBView, threadTree } = about3Pane;
  for (let i = 0; i < gDBView.rowCount; i++) {
    if (gDBView.getMsgHdrAt(i).subject == subject) {
      threadTree.selectedIndex = i;
      return;
    }
  }
  throw new Error(`No message with subject ${subject}`);
}

add_task(async function test_httpContentBase() {
  selectMessage("Web page");
  const browser =
    about3Pane.messageBrowser.contentWindow.getMessagePaneBrowser();
  if (
    browser.contentDocument?.readyState != "complete" ||
    browser.currentURI?.spec != WEB_PAGE_URL
  ) {
    await BrowserTestUtils.browserLoaded(browser, false, WEB_PAGE_URL);
  }
  Assert.equal(
    browser.currentURI.spec,
    WEB_PAGE_URL,
    "the http Content-Base url should be loaded"
  );
});

add_task(async function test_nonHttpContentBase() {
  const getBrowser = () =>
    about3Pane.messageBrowser.contentWindow.getMessagePaneBrowser();
  const originalInfo = FeedUtils.log.info;
  let refused = false;
  FeedUtils.log.info = function (message, ...args) {
    if (String(message).includes("not loading non-http Content-Base")) {
      refused = true;
    }
    return originalInfo.call(this, message, ...args);
  };

  try {
    for (const [subject, wasLoaded, description] of [
      [
        "Data",
        browser => browser.currentURI?.spec == DATA_URL,
        "the data: Content-Base url should not be loaded",
      ],
      [
        "Script",
        // A javascript: url runs in the current document, so check its effect.
        browser => browser.contentTitle == SCRIPT_TITLE,
        "the javascript: Content-Base url should not run",
      ],
    ]) {
      refused = false;
      selectMessage(subject);
      await TestUtils.waitForCondition(
        () => refused || wasLoaded(getBrowser()),
        `waiting for the Content-Base url of "${subject}" to be handled`
      );
      Assert.ok(!wasLoaded(getBrowser()), description);
    }
  } finally {
    FeedUtils.log.info = originalInfo;
  }
});

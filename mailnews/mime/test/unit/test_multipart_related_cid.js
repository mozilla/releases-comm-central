/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that cid: URLs in the HTML of a multipart/related message are only
 * replaced by the URL of the related part when they are a whole attribute
 * value, so that the part URL doesn't end up in e.g. the query of a URL to
 * elsewhere.
 */

var {
  MessageGenerator,
  SyntheticMessageSet,
  SyntheticPartLeaf,
  SyntheticPartMultiRelated,
} = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);
var { MessageInjection } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageInjection.sys.mjs"
);
var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

var messageGenerator = new MessageGenerator();
var messageInjection = new MessageInjection({ mode: "local" });
var inbox = messageInjection.getInboxFolder();

add_task(async function test_cidSubstitution() {
  const contentId = "part@example.invalid";
  const htmlPart = new SyntheticPartLeaf(
    [
      `<img id="whole" src="cid:${contentId}">`,
      `<img id="padded" src=" cid:${contentId} ">`,
      `<a id="tab" href="https://example.com/?u=\tcid:${contentId}">Tab</a>`,
      `<a id="space" href="https://example.com/?u= cid:${contentId}">Space</a>`,
      // Text in comments and in elements like <style> may look like tags with
      // a cid: URL attribute, but isn't.
      `<style id="style">a { background: url("https://example.com/?q=<x=cid:${contentId}>"); }</style>`,
      `<style id="notEnd">b { content: "</stylex <x=cid:${contentId}>"; }</style>`,
      `<style id="verticalTab">e { content: "</style\v<x=cid:${contentId}>"; }</style>`,
      `<!-- <x=cid:${contentId}> -->`,
      `<STYLE>c {}</STYLE><img id="afterStyle" src="cid:${contentId}">`,
      `<!--[if mso]><style>d {}</style><![endif]--><img id="afterComment" src="cid:${contentId}">`,
    ].join("\n"),
    { contentType: "text/html" }
  );
  const imagePart = new SyntheticPartLeaf("R0lGODlhAQABAAAAACw=", {
    contentType: "image/gif",
    contentId,
    disposition: "inline",
    encoding: "base64",
    filename: "image.gif",
  });
  const relatedPart = new SyntheticPartMultiRelated([htmlPart, imagePart]);
  const message = messageGenerator.makeMessage({ bodyPart: relatedPart });
  const messageSet = new SyntheticMessageSet([message]);
  await messageInjection.addSetsToFolders([inbox], [messageSet]);

  const messageURI = messageSet.getMsgURI(0);
  const messageService = MailServices.messageServiceFromURI(messageURI);
  const streamListener = new PromiseTestUtils.PromiseStreamListener();
  messageService.streamMessage(
    messageURI,
    streamListener,
    null,
    true,
    "filter",
    false
  );
  const html = await streamListener.promise;
  const document = new DOMParser().parseFromString(html, "text/html");

  for (const id of ["whole", "padded", "afterStyle", "afterComment"]) {
    const src = document.getElementById(id).getAttribute("src").trim();
    Assert.ok(
      src.startsWith("mailbox:"),
      `the cid: URL of #${id} should be replaced by the part URL: ${src}`
    );
  }
  for (const id of ["tab", "space"]) {
    const href = document.getElementById(id).getAttribute("href");
    Assert.ok(
      href.endsWith(`cid:${contentId}`) && !href.includes("mailbox:"),
      `the cid: URL in #${id} should not be replaced: ${href}`
    );
  }
  for (const id of ["style", "notEnd", "verticalTab"]) {
    const css = document.getElementById(id).textContent;
    Assert.ok(
      css.includes(`<x=cid:${contentId}>`) && !css.includes("mailbox:"),
      `the cid: URL in #${id} should not be replaced: ${css}`
    );
  }
  Assert.ok(
    html.includes(`<!-- <x=cid:${contentId}> -->`),
    "the cid: URL in the comment should not be replaced"
  );
});

add_task(async function test_largeHeadDiskBuffer() {
  const contentId = "large-head@example.invalid";
  // Exceed the 50 KiB in-memory MimePartBuffer so the head spills to disk.
  const htmlPart = new SyntheticPartLeaf(
    `<html><body><!-- ${"x".repeat(60 * 1024)} --><img id="logo" src="cid:${contentId}"></body></html>`,
    { contentType: "text/html" }
  );
  const imagePart = new SyntheticPartLeaf("R0lGODlhAQABAAAAACw=", {
    contentType: "image/gif",
    contentId,
    disposition: "inline",
    encoding: "base64",
    filename: "logo.gif",
  });
  const relatedPart = new SyntheticPartMultiRelated([htmlPart, imagePart]);
  const message = messageGenerator.makeMessage({ bodyPart: relatedPart });
  const messageSet = new SyntheticMessageSet([message]);
  await messageInjection.addSetsToFolders([inbox], [messageSet]);

  const messageURI = messageSet.getMsgURI(0);
  const messageService = MailServices.messageServiceFromURI(messageURI);
  const streamListener = new PromiseTestUtils.PromiseStreamListener();
  messageService.streamMessage(
    messageURI,
    streamListener,
    null,
    true,
    "filter",
    false
  );
  const html = await streamListener.promise;
  const document = new DOMParser().parseFromString(html, "text/html");
  const src = document.getElementById("logo")?.getAttribute("src");
  Assert.ok(
    src?.startsWith("mailbox:"),
    `a disk-buffered related head should still rewrite cid: URLs: ${src}`
  );
});

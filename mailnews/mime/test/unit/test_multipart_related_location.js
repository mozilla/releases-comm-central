/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that URLs in the HTML of a multipart/related message are resolved
 * against the base given by Content-Base or Content-Location, and replaced by
 * the URL of the related part with that Content-Location.
 */

var {
  MessageGenerator,
  SyntheticMessageSet,
  SyntheticPartLeaf,
  SyntheticPartMultiMixed,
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

function makeImagePart(extraHeaders) {
  return new SyntheticPartLeaf("R0lGODlhAQABAAAAACw=", {
    contentType: "image/gif",
    disposition: "inline",
    encoding: "base64",
    filename: "image.gif",
    extraHeaders,
  });
}

async function streamToDocument(bodyPart) {
  const message = messageGenerator.makeMessage({ bodyPart });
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
  return new DOMParser().parseFromString(html, "text/html");
}

function assertReplaced(document, ids) {
  for (const id of ids) {
    const src = document.getElementById(id).getAttribute("src");
    Assert.ok(
      src.startsWith("mailbox:"),
      `the URL of #${id} should be replaced by the part URL: ${src}`
    );
  }
}

function assertNotReplaced(document, ids) {
  for (const id of ids) {
    const src = document.getElementById(id).getAttribute("src");
    Assert.ok(
      !src.startsWith("mailbox:"),
      `the URL of #${id} should not be replaced: ${src}`
    );
  }
}

add_task(async function test_headContentLocation() {
  const htmlPart = new SyntheticPartLeaf(
    [
      `<img id="relative" src="image.gif">`,
      `<img id="absolute" src="https://example.com/dir/image.gif">`,
      `<img id="other" src="other.gif">`,
    ].join("\n"),
    {
      contentType: "text/html",
      extraHeaders: { "Content-Location": "https://example.com/dir/page.html" },
    }
  );
  const imagePart = makeImagePart({ "Content-Location": "image.gif" });
  const document = await streamToDocument(
    new SyntheticPartMultiRelated([htmlPart, imagePart])
  );
  assertReplaced(document, ["relative", "absolute"]);
  assertNotReplaced(document, ["other"]);
});

add_task(async function test_childContentBase() {
  const htmlPart = new SyntheticPartLeaf(
    `<img id="moved" src="../images/image.gif">`,
    {
      contentType: "text/html",
      extraHeaders: { "Content-Location": "https://example.com/dir/page.html" },
    }
  );
  const imagePart = makeImagePart({
    "Content-Base": "https://example.com/images/",
    "Content-Location": "image.gif",
  });
  const document = await streamToDocument(
    new SyntheticPartMultiRelated([htmlPart, imagePart])
  );
  assertReplaced(document, ["moved"]);
});

add_task(async function test_relatedContentBase() {
  const htmlPart = new SyntheticPartLeaf(
    `<img id="relative" src="image.gif">`,
    { contentType: "text/html" }
  );
  const imagePart = makeImagePart({
    "Content-Location": "https://example.com/dir/image.gif",
  });
  const relatedPart = new SyntheticPartMultiRelated([htmlPart, imagePart], {
    extraHeaders: { "Content-Base": "https://example.com/dir/" },
  });
  const document = await streamToDocument(
    new SyntheticPartMultiMixed([relatedPart])
  );
  assertReplaced(document, ["relative"]);
});

add_task(async function test_overlongBase() {
  const base = `https://example.com/${"a".repeat(4096)}/`;
  const htmlPart = new SyntheticPartLeaf(
    [
      `<img id="relative" src="image.gif">`,
      `<img id="absolute" src="${base}image.gif">`,
    ].join("\n"),
    {
      contentType: "text/html",
      extraHeaders: { "Content-Location": base },
    }
  );
  const imagePart = makeImagePart({ "Content-Location": "image.gif" });
  const document = await streamToDocument(
    new SyntheticPartMultiRelated([htmlPart, imagePart])
  );
  // The base is too long to be used, so only the unresolved URL matches.
  assertReplaced(document, ["relative"]);
  assertNotReplaced(document, ["absolute"]);
  Assert.equal(
    document.querySelector("base"),
    null,
    "the overlong base should not be written to the HTML"
  );
});

add_task(async function test_overlongContentBase() {
  const htmlPart = new SyntheticPartLeaf(
    `<img id="relative" src="image.gif">`,
    {
      contentType: "text/html",
      extraHeaders: {
        "Content-Base": `https://example.com/${"a".repeat(4096)}/`,
        "Content-Location": "https://example.com/dir/page.html",
      },
    }
  );
  const imagePart = makeImagePart({
    "Content-Location": "https://example.com/dir/image.gif",
  });
  const document = await streamToDocument(
    new SyntheticPartMultiRelated([htmlPart, imagePart])
  );
  assertReplaced(document, ["relative"]);
  Assert.equal(
    document.querySelector("base")?.getAttribute("href"),
    "https://example.com/dir/page.html",
    "the base should be taken from Content-Location instead"
  );
});

add_task(async function test_foldedBase() {
  // Close to the maximum length once the folding whitespace is removed.
  const base = `https://example.com/${"a".repeat(2000)}/`;
  const folded = base.match(/.{1,40}/g).join("\r\n ");
  const htmlPart = new SyntheticPartLeaf(
    `<img id="relative" src="image.gif">`,
    {
      contentType: "text/html",
      extraHeaders: { "Content-Location": folded },
    }
  );
  const imagePart = makeImagePart({ "Content-Location": `${base}image.gif` });
  const document = await streamToDocument(
    new SyntheticPartMultiRelated([htmlPart, imagePart])
  );
  assertReplaced(document, ["relative"]);
  Assert.equal(
    document.querySelector("base")?.getAttribute("href"),
    base,
    "the base should be written to the HTML without the folding whitespace"
  );
});

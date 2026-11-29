/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that tokenizing a non-ASCII body word made of a very long run of
 * punctuation does not overflow the stack.
 */

const kProTrait = 3;
const kAntiTrait = 4;

add_task(async function test_longPunctuationWord() {
  localAccountUtils.loadLocalMailAccount();

  const path = PathUtils.join(PathUtils.profileDir, "longPunctuation.eml");
  await IOUtils.writeUTF8(
    path,
    "From: sender@example.com\r\n" +
      "To: recipient@example.org\r\n" +
      "Subject: punctuation\r\n" +
      "MIME-Version: 1.0\r\n" +
      "Content-Type: text/plain; charset=UTF-8\r\n" +
      "Content-Transfer-Encoding: 8bit\r\n" +
      "\r\n" +
      "!".repeat(300000) +
      "wörld\r\n"
  );
  const uri = Services.io
    .newFileURI(await IOUtils.getFile(path))
    .QueryInterface(Ci.nsIURL)
    .mutate()
    .setQuery("type=application/x-message-display")
    .finalize();

  await new Promise(resolve => {
    MailServices.junk.setMsgTraitClassification(uri.spec, [], [kProTrait], {
      onMessageTraitsClassified: resolve,
    });
  });

  const tokens = await new Promise(resolve => {
    MailServices.junk.detailMessage(uri.spec, kProTrait, kAntiTrait, {
      onMessageTraitDetails(msgURI, proTrait, tokenStrings) {
        resolve(tokenStrings);
      },
    });
  });
  Assert.ok(
    tokens.includes("wörld"),
    "The word after the punctuation should be tokenized"
  );
});

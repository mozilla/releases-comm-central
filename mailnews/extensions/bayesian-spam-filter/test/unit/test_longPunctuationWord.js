/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that tokenizing very long non-ASCII body words neither overflows the
 * stack nor takes quadratic time.
 */

const kProTrait = 3;
const kAntiTrait = 4;

add_setup(function () {
  localAccountUtils.loadLocalMailAccount();
});

/**
 * Trains a message with the given body and returns its tokens.
 *
 * @param {string} fileName - Name of the message file to create.
 * @param {string} body - The plain text body of the message.
 * @returns {Promise<string[]>}
 */
async function getBodyTokens(fileName, body) {
  const path = PathUtils.join(PathUtils.profileDir, fileName);
  await IOUtils.writeUTF8(
    path,
    "From: sender@example.com\r\n" +
      "To: recipient@example.org\r\n" +
      "Subject: long word\r\n" +
      "MIME-Version: 1.0\r\n" +
      "Content-Type: text/plain; charset=UTF-8\r\n" +
      "Content-Transfer-Encoding: 8bit\r\n" +
      "\r\n" +
      body +
      "\r\n"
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

  return new Promise(resolve => {
    MailServices.junk.detailMessage(uri.spec, kProTrait, kAntiTrait, {
      onMessageTraitDetails(msgURI, proTrait, tokenStrings) {
        resolve(tokenStrings);
      },
    });
  });
}

add_task(async function test_longPunctuationWord() {
  const tokens = await getBodyTokens(
    "longPunctuation.eml",
    "!".repeat(300000) + "wörld"
  );
  Assert.ok(
    tokens.includes("wörld"),
    "The word after the punctuation should be tokenized"
  );
});

add_task(async function test_longThaiWord() {
  const tokens = await getBodyTokens(
    "longThai.eml",
    "สวัสดี".repeat(1000) + "!wörld"
  );
  Assert.ok(
    tokens.includes("wörld"),
    "The word after the Thai text should be tokenized"
  );
});

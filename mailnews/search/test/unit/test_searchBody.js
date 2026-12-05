/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * This tests various body search criteria.
 */

const { OpenPGPTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mail/OpenPGPTestUtils.sys.mjs"
);
const { SmimeUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/SmimeUtils.sys.mjs"
);

const { MailSearchTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MailSearchTestUtils.sys.mjs"
);
const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

var { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);

var Isnt = Ci.nsMsgSearchOp.Isnt;
var Is = Ci.nsMsgSearchOp.Is;
var IsEmpty = Ci.nsMsgSearchOp.IsEmpty;
var IsntEmpty = Ci.nsMsgSearchOp.IsntEmpty;
var Contains = Ci.nsMsgSearchOp.Contains;
var DoesntContain = Ci.nsMsgSearchOp.DoesntContain;
var IsBefore = Ci.nsMsgSearchOp.IsBefore; // control entry not enabled

var offlineMail = Ci.nsMsgSearchScope.offlineMail;
var onlineMail = Ci.nsMsgSearchScope.onlineMail;
var offlineMailFilter = Ci.nsMsgSearchScope.offlineMailFilter;
var news = Ci.nsMsgSearchScope.news; // control entry not enabled

var Body = Ci.nsMsgSearchAttrib.Body;

// This test distinguishes groups of messages by near-identical markers that
// differ only in their diacritics ("huhu" vs. "hühü"), so run the body tests
// with diacritics significant. The `matchdiacritics` property overrides this
// per test. See mail.matchdiacritics.
const DIACRITICS_ALWAYS = 1;
const DIACRITICS_AUTO = 2;

var Files = [
  "../../../data/base64-1",
  "../../../data/basic1",
  "../../../data/multipart-base64-2",
  "../../../data/bug132340",
  "../../../data/bad-charset.eml",
  "../../../data/HTML-with-split-tag1.eml",
  "../../../data/HTML-with-split-tag2.eml",

  // Base64 encoded bodies.
  "../../../data/01-plaintext.eml",
  "../../../data/02-plaintext+attachment.eml",
  "../../../data/03-HTML.eml",
  "../../../data/04-HTML+attachment.eml",
  "../../../data/05-HTML+embedded-image.eml",
  "../../../data/06-plaintext+HMTL.eml",
  "../../../data/07-plaintext+(HTML+embedded-image).eml",
  "../../../data/08-plaintext+HTML+attachment.eml",
  "../../../data/09-(HTML+embedded-image)+attachment.eml",
  "../../../data/10-plaintext+(HTML+embedded-image)+attachment.eml",

  // Bodies with non-ASCII characters in UTF-8 and other charsets.
  "../../../data/11-plaintext.eml",
  "../../../data/11-plaintext-greek.eml", // using ISO-8859-7 (Greek)
  "../../../data/12-plaintext+attachment.eml", // using ISO-8859-7 (Greek)
  "../../../data/13-HTML.eml",
  "../../../data/14-HTML+attachment.eml",
  "../../../data/15-HTML+embedded-image.eml",
  "../../../data/16-plaintext+HMTL.eml", // text part is base64 encoded
  "../../../data/17-plaintext+(HTML+embedded-image).eml", // HTML part is base64 encoded
  "../../../data/18-plaintext+HTML+attachment.eml",
  "../../../data/19-(HTML+embedded-image)+attachment.eml",
  "../../../data/20-plaintext+(HTML+embedded-image)+attachment.eml", // using windows-1252

  // Bodies with non-ASCII characters in UTF-8 and other charsets, all encoded with quoted printable.
  "../../../data/21-plaintext.eml",
  "../../../data/22-plaintext+attachment.eml", // using ISO-8859-7 (Greek)
  "../../../data/23-HTML.eml",
  "../../../data/24-HTML+attachment.eml",
  "../../../data/25-HTML+embedded-image.eml",
  "../../../data/26-plaintext+HMTL.eml", // text part is base64 encoded
  "../../../data/27-plaintext+(HTML+embedded-image).eml", // HTML part is base64 encoded
  "../../../data/28-plaintext+HTML+attachment.eml",
  "../../../data/29-(HTML+embedded-image)+attachment.eml",
  "../../../data/30-plaintext+(HTML+embedded-image)+attachment.eml", // using windows-1252

  // Messages with message attachments, Content-Type: message/rfc822.
  "../../../data/multipart-message-1.eml", // plaintext, has "bodyOfAttachedMessagePlain"
  "../../../data/multipart-message-2.eml", // plaintext, base64, non-ASCII, has "bodyOfAttachedMessagePläin"
  "../../../data/multipart-message-3.eml", // plaintext+HTML, non-ASCII in plaintext, has "bodyOfAttachedMessagePläin"
  "../../../data/multipart-message-4.eml", // plaintext+HTML, non-ASCII in HTML, has "bodyOfAttachedMessägeHTML"

  // Message using ISO-2022-JP and CTE: quoted-printable.
  "../../../data/iso-2022-jp-qp.eml", // plaintext, has 日本 (Japan), we shouldn't find =1B$BF|K.

  // Message using ISO-2022-JP and 7bit, but containing something that looks like quoted-printable.
  // (bug 314637).
  "../../../data/iso-2022-jp-not-qp.eml", // plaintext, has 現況 which contains =67.

  // HTML with CSS blocks and various HTML entities.
  "../../../data/html-entities-and-styles.eml",

  // OpenPGP encrypted message.
  "../../../../mail/test/browser/openpgp/data/eml/encrypted-and-signed-alice-to-bob-nonascii.eml",

  // S/MIME encrypted message.
  "../../../../mail/test/browser/smime/data/alice.env.eml",

  // Bare "Content-Type: text" and missing Content-Type.
  "../../../data/bare-text-type.eml",
  "../../../data/no-content-type.eml",

  // Quoted-printable bodies ending on a soft line break, i.e. with a
  // trailing "=" at the end of the message.
  "../../../data/qp-trailing-equals-plain.eml",
  "../../../data/qp-trailing-equals-html.eml",

  // Quoted-printable body whose decoded text starts with a line break.
  "../../../data/qp-leading-newline.eml",

  // TODO: apparently search opaque does not work
  //"../../../../mail/test/browser/smime/data/alice.sig.SHA256.opaque.env.eml",
];
var Tests = [
  // Message basic1 has body: "Hello, world!"
  { value: "Hello, world!", op: Is, count: 1 },
  { value: "Hello, world!", op: Isnt, count: Files.length - 1 },

  /* Translate Base64 messages */
  // "World!" is contained in three messages, but in bug132340 it's not in a text
  // part and should not be found.
  { value: "World!", op: Contains, count: 2 },
  /* Don't match the base64 text */
  { value: "DQp", op: Contains, count: 0 },
  /* Nested multipart/mixed, don't match */
  { value: "PGh", op: Contains, count: 0 },
  /* An encoded base-64 text/plain match */
  { value: "base 64 text", op: Contains, count: 1 },

  // From the message with the bad charset.
  { value: "Mätterhorn", op: Contains, count: 1 },
  { value: "Matterhörn", op: Contains, count: 1 },

  // Comprehensive test of various MIME structures, messages 01 to 10.
  // Messages 01 to 10 contain "huhu" once.
  { value: "huhu", op: Contains, count: 10 },

  // Messages 06, 07, 08, 10 contain "hihi" in the plaintext part.
  { value: "hihi", op: Contains, count: 4 },

  // The base64 of embedded images and attachments contains "iVBORw" and we don't
  // want to find that.
  { value: "iVBORw", op: Contains, count: 0 },

  // The base64 of attachments contains "wMA005J0z" and we don't want to find that.
  { value: "wMA005J0z", op: Contains, count: 0 },

  // The base64 of the plaintext and HTML parts contains "U2VhcmNoIGZ"
  // and we don't want to find that.
  { value: "U2VhcmNoIGZ", op: Contains, count: 0 },

  // Messages 11 and 13 to 20 contain "hühü" once.
  { value: "hühü", op: Contains, count: 9 },
  // Messages 11-plaintext-greek.eml and 12 contain Καλησπέρα (good evening in Greek).
  { value: "Καλησπέρα", op: Contains, count: 2 },

  // Messages 16, 17, 18, 20 contain "hïhï" in the plaintext part.
  { value: "hïhï", op: Contains, count: 4 },

  // Messages 21 and 23 to 30 contain "höhö" once.
  { value: "höhö", op: Contains, count: 9 },
  // Message 22 contains Καλημέρα (good morning in Greek).
  { value: "Καλημέρα", op: Contains, count: 1 },

  // Messages 21, 23 and 24 contain "softbreak" broken by a soft line break.
  { value: "softbreak", op: Contains, count: 3 },

  // Messages 16, 17, 18, 20 contain "hähä" in the plaintext part.
  { value: "hähä", op: Contains, count: 4 },

  // The four messages with message/rfc822 attachment contain "bodyOfAttachedMessagePlain"
  // or "bodyOfAttachedMessagePläin" in the plaintext part and "bodyOfAttachedMessageHTML"
  // or "bodyOfAttachedMessägeHTML" in the HTML part.
  { value: "bodyOfAttachedMessagePlain", op: Contains, count: 2 },
  { value: "bodyOfAttachedMessagePläin", op: Contains, count: 2 },
  { value: "bodyOfAttachedMessageHTML", op: Contains, count: 1 },
  { value: "bodyOfAttachedMessägeHTML", op: Contains, count: 1 },

  // Test that we don't find anything in HTML tags.
  { value: "ShouldNotFindThis", op: Contains, count: 0 },
  { value: "ShouldntFindThisEither", op: Contains, count: 0 },
  { value: "ShouldntFindHref", op: Contains, count: 0 },
  { value: "ShouldNotFindAcrossLines", op: Contains, count: 0 },
  { value: "ShouldFindThisAgain", op: Contains, count: 2 },
  { value: "ShouldFind AcrossLines", op: Contains, count: 2 },

  // Test for ISO-2022-JP and CTE: quoted-printable, also 7bit looking like quoted-printable.
  { value: "日本", op: Contains, count: 1 },
  { value: "=1B$BF|K", op: Contains, count: 0 },
  { value: "現況", op: Contains, count: 1 },

  // Test for OpenPGP encrypted message.
  { value: "Detta är krypterat!", Contains, count: 1 },

  // Test for S/MIME encrypted messsage.
  { value: "This is a test message from Alice to Bob", Contains, count: 1 },

  // Body search should find text in messages with bare "Content-Type: text"
  // or no Content-Type header at all.
  { value: "waldo", op: Contains, count: 2 },

  // Tests for HTML entities and style stripping.

  // 1. Test for Bug 999038: CSS style blocks should be skipped.
  // The test file contains ".header { opacity: 0.8; }" inside a <style> block.
  { value: "city", op: Contains, count: 0 },
  { value: "opacity", op: Contains, count: 0 },

  // 2. Test for Bug 521649: Latin-1 Supplement entities should be decoded (Tier 4).
  // The test file contains "M&uuml;nster".
  { value: "Münster", op: Contains, count: 1 },

  // 3. Test for The Big Five structural entities (Tier 3).
  // The test file contains "AT&amp;T" and "A &lt; B".
  { value: "AT&T", op: Contains, count: 1 },
  { value: "A < B", op: Contains, count: 1 },

  // 4. Test for Word Splitters (Tier 2).
  // The test file contains "beauti&shy;ful" and "co&zwnj;worker".
  // The entities should be deleted entirely, allowing the full words to match.
  { value: "beautiful", op: Contains, count: 1 },
  { value: "coworker", op: Contains, count: 1 },

  // 5. Test for Word Mergers (Tier 1).
  // The test file contains "Sale&nbsp;Today".
  // The entity should become a space. Searching for the exact phrase should work,
  // but searching for the merged word should fail.
  { value: "Sale Today", op: Contains, count: 1 },
  { value: "SaleToday", op: Contains, count: 0 },

  // Body text accumulated across quoted-printable soft line breaks must
  // still be searched when the message ends on one.
  { value: "qptrailingplain", op: Contains, count: 1 },
  { value: "qptrailinghtml", op: Contains, count: 1 },

  // Body text must be searched even when it starts with an encoded line break.
  { value: "qpleadingnewline", op: Contains, count: 1 },
  { value: "IP-Top 20", op: Contains, count: 1 },

  // With the default diacritics handling an unaccented search term also finds
  // accented text, so "huhu" matches the ten "huhu" messages plus the nine
  // "hühü" ones, while the accented term stays exact.
  {
    value: "huhu",
    op: Contains,
    count: 19,
    matchdiacritics: DIACRITICS_AUTO,
  },
  {
    value: "hühü",
    op: Contains,
    count: 9,
    matchdiacritics: DIACRITICS_AUTO,
  },
];

function fixFile(file) {
  var fstream = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(
    Ci.nsIFileInputStream
  );
  fstream.init(file, -1, -1, Ci.nsIFileInputStream.CLOSE_ON_EOF);
  var sstream = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(
    Ci.nsIScriptableInputStream
  );
  sstream.init(fstream);

  var str = sstream.read(4096);
  if (str.startsWith("From ")) {
    sstream.close();
    fstream.close();
    return file;
  }
  var data = "From - Tue Oct 02 00:26:47 2007\r\n";
  do {
    data += str;
    str = sstream.read(4096);
  } while (str.length > 0);

  sstream.close();
  fstream.close();

  const targetFile = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  targetFile.initWithFile(do_get_profile());
  targetFile.append(file.leafName);
  const ostream = Cc[
    "@mozilla.org/network/file-output-stream;1"
  ].createInstance(Ci.nsIFileOutputStream);
  ostream.init(targetFile, -1, -1, 0);
  ostream.write(data, data.length);
  ostream.close();
  return targetFile;
}

add_setup(async function () {
  do_get_profile();

  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("mail.matchdiacritics");
  });

  await OpenPGPTestUtils.initOpenPGP();
  await OpenPGPTestUtils.importPrivateKey(
    null,
    do_get_file(
      `../../../../mail/test/browser/openpgp/data/keys/alice@openpgp.example-0xf231550c4f47e38e-secret.asc`
    )
  );

  SmimeUtils.ensureNSS();

  SmimeUtils.loadPEMCertificate(
    do_get_file("../../../../mailnews/test/data/smime/TestCA.pem"),
    Ci.nsIX509Cert.CA_CERT
  );
  SmimeUtils.loadCertificateAndKey(
    do_get_file("../../../../mailnews/test/data/smime/Bob.p12"),
    "nss"
  );

  localAccountUtils.loadLocalMailAccount();
});

add_task(async function run_tests() {
  localAccountUtils.loadLocalMailAccount();

  // test that validity table terms are valid

  // offline mail table
  MailSearchTestUtils.assertValidity(offlineMail, Contains, Body, true);
  MailSearchTestUtils.assertValidity(offlineMail, DoesntContain, Body, true);
  MailSearchTestUtils.assertValidity(offlineMail, Is, Body, true);
  MailSearchTestUtils.assertValidity(offlineMail, Isnt, Body, true);
  MailSearchTestUtils.assertValidity(offlineMail, IsEmpty, Body, false);
  MailSearchTestUtils.assertValidity(offlineMail, IsntEmpty, Body, false);
  MailSearchTestUtils.assertValidity(offlineMail, IsBefore, Body, false);

  // offline mail filter table
  MailSearchTestUtils.assertValidity(offlineMailFilter, Contains, Body, true);
  MailSearchTestUtils.assertValidity(
    offlineMailFilter,
    DoesntContain,
    Body,
    true
  );
  MailSearchTestUtils.assertValidity(offlineMailFilter, Is, Body, true);
  MailSearchTestUtils.assertValidity(offlineMailFilter, Isnt, Body, true);
  MailSearchTestUtils.assertValidity(offlineMailFilter, IsEmpty, Body, false);
  MailSearchTestUtils.assertValidity(offlineMailFilter, IsntEmpty, Body, false);
  MailSearchTestUtils.assertValidity(offlineMailFilter, IsBefore, Body, false);

  // online mail
  MailSearchTestUtils.assertValidity(onlineMail, Contains, Body, true);
  MailSearchTestUtils.assertValidity(onlineMail, DoesntContain, Body, true);
  MailSearchTestUtils.assertValidity(onlineMail, Is, Body, false);
  MailSearchTestUtils.assertValidity(onlineMail, Isnt, Body, false);
  MailSearchTestUtils.assertValidity(onlineMail, IsEmpty, Body, false);
  MailSearchTestUtils.assertValidity(onlineMail, IsntEmpty, Body, false);
  MailSearchTestUtils.assertValidity(onlineMail, IsBefore, Body, false);

  // online mail filter
  /* MailSearchTestUtils.assertValidity(onlineMailFilter, Contains, Body, true);
  MailSearchTestUtils.assertValidity(onlineMailFilter, DoesntContain, Body, true);
  MailSearchTestUtils.assertValidity(onlineMailFilter, Is, Body, false);
  MailSearchTestUtils.assertValidity(onlineMailFilter, Isnt, Body, false);
  MailSearchTestUtils.assertValidity(onlineMailFilter, IsEmpty, Body, false);
  MailSearchTestUtils.assertValidity(onlineMailFilter, IsntEmpty, Body, false);
  MailSearchTestUtils.assertValidity(onlineMailFilter, IsBefore, Body, false);*/

  // News does not support body tests
  MailSearchTestUtils.assertValidity(news, Contains, Body, false);
  MailSearchTestUtils.assertValidity(news, DoesntContain, Body, false);
  MailSearchTestUtils.assertValidity(news, Is, Body, false);
  MailSearchTestUtils.assertValidity(news, Isnt, Body, false);
  MailSearchTestUtils.assertValidity(news, IsEmpty, Body, false);
  MailSearchTestUtils.assertValidity(news, IsntEmpty, Body, false);
  MailSearchTestUtils.assertValidity(news, IsBefore, Body, false);

  for (const fileName of Files) {
    const listener = new PromiseTestUtils.PromiseCopyListener();
    MailServices.copy.copyFileMessage(
      fixFile(do_get_file(fileName)),
      localAccountUtils.inboxFolder,
      null,
      false,
      0,
      "",
      listener,
      null
    );
    await listener.promise;
  }

  for (const test of Tests) {
    Services.prefs.setIntPref(
      "mail.matchdiacritics",
      test.matchdiacritics ?? DIACRITICS_ALWAYS
    );
    await MailSearchTestUtils.assertHitCount(
      localAccountUtils.inboxFolder,
      { value: test.value, attrib: Body, op: test.op },
      test.count
    );
  }
});

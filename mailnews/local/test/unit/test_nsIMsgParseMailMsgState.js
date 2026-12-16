/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

var MSG_LINEBREAK = "\r\n";

add_task(async function run_the_test() {
  localAccountUtils.loadLocalMailAccount();

  await test_parse_headers_without_crash("./data/mailformed_recipients.eml");
  await test_parse_headers_without_crash("./data/mailformed_subject.eml");
  await test_parse_headers_without_crash("./data/invalid_mozilla_keys.eml");
  await test_parse_header_without_linebreak();
  test_ignore_mozilla_headers();
  await test_bare_cr_does_not_end_header();
  await test_bare_cr_line_does_not_end_headers();
  test_blank_keywords_header_first();
});

async function test_parse_headers_without_crash(eml) {
  const file = do_get_file(eml);

  const parser = Cc[
    "@mozilla.org/messenger/messagestateparser;1"
  ].createInstance(Ci.nsIMsgParseMailMsgState);

  parser.SetMailDB(localAccountUtils.inboxFolder.getDatabaseWOReparse());
  parser.state = Ci.nsIMsgParseMailMsgState.ParseHeadersState;

  const bytes = await IOUtils.read(file.path);
  const mailData = new TextDecoder().decode(bytes);
  const lines = mailData.split(MSG_LINEBREAK);

  for (let line = 0; line < lines.length; line++) {
    parser.ParseAFolderLine(
      lines[line] + MSG_LINEBREAK,
      lines[line].length + 2
    );
  }
  // Apparently getDatabaseWOReparse doesn't like being called too often
  // in a row.
  await PromiseTestUtils.promiseDelay(200);
}

async function test_parse_header_without_linebreak() {
  const parser = Cc[
    "@mozilla.org/messenger/messagestateparser;1"
  ].createInstance(Ci.nsIMsgParseMailMsgState);

  parser.SetMailDB(localAccountUtils.inboxFolder.getDatabaseWOReparse());
  parser.state = Ci.nsIMsgParseMailMsgState.ParseHeadersState;

  const header = "Subject: " + "A".repeat(16375);
  parser.ParseAFolderLine(header, header.length);
  parser.ParseAFolderLine(MSG_LINEBREAK, MSG_LINEBREAK.length);
}

/**
 * Parses the headers of a message with the given extra header lines, and
 * returns the resulting header, if any.
 */
function parseMessageHeaders(extraHeaders, ignoreMozillaHeaders) {
  const parser = Cc[
    "@mozilla.org/messenger/messagestateparser;1"
  ].createInstance(Ci.nsIMsgParseMailMsgState);
  parser.SetMailDB(localAccountUtils.inboxFolder.getDatabaseWOReparse());
  parser.state = Ci.nsIMsgParseMailMsgState.ParseHeadersState;
  parser.ignoreMozillaHeaders = ignoreMozillaHeaders;

  for (const line of [
    "From: sender@example.invalid",
    ...extraHeaders,
    "Subject: Mozilla headers",
    "",
  ]) {
    parser.ParseAFolderLine(line + MSG_LINEBREAK, line.length + 2);
  }
  try {
    return parser.newMsgHdr;
  } catch (e) {
    // No header was created.
    return null;
  }
}

function test_ignore_mozilla_headers() {
  const flagsAndKeys = [
    "X-Mozilla-Status: 0040",
    "X-Mozilla-Status2: 00040000",
    "X-Mozilla-Keys: $label1",
  ];
  const expunged = ["X-Mozilla-Status: 0008"];

  let hdr = parseMessageHeaders(flagsAndKeys, false);
  Assert.ok(
    hdr.flags & Ci.nsMsgMessageFlags.FeedMsg,
    "X-Mozilla-Status should be used by default"
  );
  Assert.ok(
    hdr.flags & Ci.nsMsgMessageFlags.Ignored,
    "X-Mozilla-Status2 should be used by default"
  );
  Assert.equal(
    hdr.getStringProperty("keywords"),
    "$label1",
    "X-Mozilla-Keys should be used by default"
  );
  Assert.ok(
    !parseMessageHeaders(expunged, false),
    "no header should be created for an expunged message by default"
  );

  hdr = parseMessageHeaders(flagsAndKeys, true);
  Assert.ok(
    !(hdr.flags & Ci.nsMsgMessageFlags.FeedMsg),
    "X-Mozilla-Status should be ignored"
  );
  Assert.ok(
    !(hdr.flags & Ci.nsMsgMessageFlags.Ignored),
    "X-Mozilla-Status2 should be ignored"
  );
  Assert.equal(
    hdr.getStringProperty("keywords"),
    "",
    "X-Mozilla-Keys should be ignored"
  );
  Assert.ok(
    parseMessageHeaders(expunged, true),
    "a header should be created when X-Mozilla-Status is ignored"
  );
}

async function test_bare_cr_does_not_end_header() {
  const parser = Cc[
    "@mozilla.org/messenger/messagestateparser;1"
  ].createInstance(Ci.nsIMsgParseMailMsgState);

  parser.SetMailDB(localAccountUtils.inboxFolder.getDatabaseWOReparse());
  parser.state = Ci.nsIMsgParseMailMsgState.ParseHeadersState;

  for (const line of [
    "Subject: Q4 payment instructions\rFrom: CEO <ceo@bank.example>\r\n",
    "From: Attacker <a@attacker.example>\r\n",
    "To: victim@example.com\r\n",
    "\r\n",
  ]) {
    parser.ParseAFolderLine(line, line.length);
  }

  const hdr = parser.newMsgHdr;
  Assert.equal(
    hdr.author,
    "Attacker <a@attacker.example>",
    "author should be the only CRLF-delimited From"
  );
  // RFC 5322 section 4.1 (obs-unstruct) allows a bare CR in an unstructured
  // field, so it doesn't end the Subject. The RFC doesn't say what it means:
  // turning it into a space is our choice.
  Assert.equal(
    hdr.subject,
    "Q4 payment instructions From: CEO <ceo@bank.example>",
    "bare CR in the subject should become a space"
  );
}

async function test_bare_cr_line_does_not_end_headers() {
  const parser = Cc[
    "@mozilla.org/messenger/messagestateparser;1"
  ].createInstance(Ci.nsIMsgParseMailMsgState);

  parser.SetMailDB(localAccountUtils.inboxFolder.getDatabaseWOReparse());
  parser.state = Ci.nsIMsgParseMailMsgState.ParseHeadersState;

  for (const line of [
    "Sender: CEO <ceo@bank.example>\r\n",
    "\rX-Junk: a\r\n",
    "From: Attacker <a@attacker.example>\r\n",
    "\r\n",
  ]) {
    parser.ParseAFolderLine(line, line.length);
  }

  Assert.equal(
    parser.newMsgHdr.author,
    "Attacker <a@attacker.example>",
    "author should be the From after the bare CR line"
  );
}

function test_blank_keywords_header_first() {
  const hdr = parseMessageHeaders(
    [`X-Mozilla-Keys: ${" ".repeat(80)}`, "X-Mozilla-Keys: $label1 sender-tag"],
    false
  );
  Assert.equal(
    hdr.getStringProperty("keywords"),
    "",
    "a blank first X-Mozilla-Keys header should not be replaced by a later one"
  );
}

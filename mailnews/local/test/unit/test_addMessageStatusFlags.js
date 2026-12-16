/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that addMessage() takes the upper flags from X-Mozilla-Status2 only,
 * and the keywords from the first X-Mozilla-Keys header.
 */

function makeMessage(statusHeaders) {
  return (
    "From - Wed Oct 28 12:00:00 2026\r\n" +
    statusHeaders +
    "From: sender@invalid\r\n" +
    "To: recipient@invalid\r\n" +
    "Subject: Status flags\r\n" +
    "Date: Wed, 28 Oct 2026 12:00:00 +0000\r\n" +
    "Content-Type: text/plain; charset=UTF-8\r\n" +
    "\r\n" +
    "Hello\r\n"
  );
}

add_setup(function () {
  localAccountUtils.loadLocalMailAccount();
});

add_task(function test_status2Flags() {
  const hdr = localAccountUtils.inboxFolder.addMessage(
    makeMessage("X-Mozilla-Status: 0001\r\nX-Mozilla-Status2: 10000000\r\n")
  );
  Assert.ok(
    hdr.flags & Ci.nsMsgMessageFlags.Read,
    "Read flag from X-Mozilla-Status should be set"
  );
  Assert.ok(
    hdr.flags & Ci.nsMsgMessageFlags.Attachment,
    "Attachment flag from X-Mozilla-Status2 should be set"
  );
});

add_task(function test_eightDigitStatusIgnored() {
  const hdr = localAccountUtils.inboxFolder.addMessage(
    makeMessage("X-Mozilla-Status: 10000001\r\n")
  );
  Assert.ok(
    !(hdr.flags & Ci.nsMsgMessageFlags.Attachment),
    "Upper flags from an eight digit X-Mozilla-Status should not be set"
  );
});

add_task(function test_firstKeywordsHeader() {
  const hdr = localAccountUtils.inboxFolder.addMessage(
    makeMessage(
      `X-Mozilla-Keys: ${" ".repeat(80)}\r\n` +
        "X-Mozilla-Keys: $label1 sender-tag\r\n"
    )
  );
  Assert.equal(
    hdr.getStringProperty("keywords"),
    "",
    "A later X-Mozilla-Keys header should not set the keywords"
  );
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that the search criteria of an IMAP URL can't contain control
 * characters other than the CRLF of a literal, since the criteria is sent to
 * the server as is.
 */

function imapUrl(criteria) {
  return Services.io
    .newURI(`imap://localhost:143/search%3EUID%3E%2FINBOX%3E${criteria}`)
    .QueryInterface(Ci.nsIImapUrl);
}

add_task(function test_validSearchCriteria() {
  for (const [criteria, expected] of [
    ["SEARCH%20ALL", "SEARCH ALL"],
    ["SEARCH%20HEADER%20Subject%20%22x%22", 'SEARCH HEADER Subject "x"'],
    ["SEARCH%20SUBJECT%20%22a%5C%22b%22", 'SEARCH SUBJECT "a\\"b"'],
    ["SEARCH%20SUBJECT%20%22%7Bx%7D%22", 'SEARCH SUBJECT "{x}"'],
    [
      "SEARCH%20CHARSET%20UTF-8%20SUBJECT%20%7B2%7D%0D%0A%C3%A4",
      "SEARCH CHARSET UTF-8 SUBJECT {2}\r\n\u00c3\u00a4",
    ],
    [
      "SEARCH%20CHARSET%20UTF-8%20OR%20SUBJECT%20%7B2%7D%0D%0A%C3%A4%20FROM%20%7B2%7D%0D%0A%C3%A4",
      "SEARCH CHARSET UTF-8 OR SUBJECT {2}\r\n\u00c3\u00a4 FROM {2}\r\n\u00c3\u00a4",
    ],
    [
      "SEARCH%20CHARSET%20UTF-8%20SUBJECT%20%7B4%7D%0D%0Aa%3E%C3%A4",
      "SEARCH CHARSET UTF-8 SUBJECT {4}\r\na>\u00c3\u00a4",
    ],
    [
      "SEARCH%20CHARSET%20UTF-8%20SUBJECT%20%7B3%7D%0D%0A%22%C3%A4%20FROM%20%22a%3Eb%22",
      'SEARCH CHARSET UTF-8 SUBJECT {3}\r\n"\u00c3\u00a4 FROM "a>b"',
    ],
    ["SEARCH%20SUBJECT%20%22a%3Eb%22%3Eignored", 'SEARCH SUBJECT "a>b"'],
    ["SEARCH%20SUBJECT%20%22a%5C%5C%22%3Eignored", 'SEARCH SUBJECT "a\\\\"'],
    ["SEARCH%20SUBJECT%20x%7B1%7D%3Eignored", "SEARCH SUBJECT x{1}"],
  ]) {
    const url = imapUrl(criteria);
    Assert.ok(url.validUrl, `${criteria} should be a valid URL`);
    const result = {};
    url.createSearchCriteriaString(result);
    Assert.equal(result.value, expected, `${criteria} should be parsed as is`);
  }
});

add_task(function test_emptySearchCriteria() {
  for (const criteria of ["", "%3E", "%3E%3E"]) {
    const url = imapUrl(criteria);
    Assert.ok(!url.validUrl, `"${criteria}" should not be a valid URL`);
    Assert.throws(
      () => url.createSearchCriteriaString({}),
      /./,
      `"${criteria}" should have no search criteria`
    );
  }
});

add_task(function test_controlCharactersInSearchCriteria() {
  for (const criteria of [
    "SEARCH%20ALL%0D%0Az002%20LOGOUT",
    "SEARCH%20ALL%0Az002%20LOGOUT",
    "SEARCH%20ALL%0Dz002%20LOGOUT",
    "SEARCH%20ALL%0A",
    "SEARCH%20ALL%0D",
    "SEARCH%20ALL%09",
    "SEARCH%20ALL%7F",
    "SEARCH%20HEADER%20Subject%20%22x%22%0D%0Az002%20CREATE%20%22Phishing%22",
    "SEARCH%20SUBJECT%20%22x%0D%0Az002%20LOGOUT%22",
    "SEARCH%20SUBJECT%20%22%7B1%7D%0D%0Ax%22",
    "SEARCH%20SUBJECT%20%22%5C%0D%0Az002%20LOGOUT%22",
    "SEARCH%20SUBJECT%20%7B%7D%0D%0Az002%20LOGOUT",
    "SEARCH%20SUBJECT%20%7B1x%7D%0D%0Az002%20LOGOUT",
    "SEARCH%20SUBJECT%20%7B1%2B%7D%0D%0Ax",
    "SEARCH%20SUBJECT%20%7B5%7D%0D%0Aab",
    "SEARCH%20SUBJECT%20%7B1%7D%0D%0Ax%0D%0Az002%20LOGOUT",
    "SEARCH%20SUBJECT%20%7B2%7D%0D%0A%0D%0Az002%20LOGOUT",
    "SEARCH%20SUBJECT%20%7B99999999999999999999999%7D%0D%0Ax",
    "SEARCH%20ALL%7B0%7D%0D%0Az002%20LOGOUT",
    "SEARCH%20SUBJECT%20x%7B1%7D%0D%0Ax",
    "%7B1%7D%0D%0Ax",
    "SEARCH%20SUBJECT%20%7B0%7D%0D%0A",
    "SEARCH%20SUBJECT%20%7B0%7D%0D%0Az002%20LOGOUT",
  ]) {
    const url = imapUrl(criteria);
    Assert.ok(!url.validUrl, `${criteria} should not be a valid URL`);
  }
});

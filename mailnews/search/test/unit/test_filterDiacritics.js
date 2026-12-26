/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Filters must always match diacritics exactly, whatever
 * mail.matchdiacritics says, because they act on messages unattended.
 * Searches must still follow the pref.
 */

const { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);

const NEVER = 0;
const AUTO = 2;

const SUBJECTS = {
  payment: "Ihre Zahlung",
  stories: "Romane, Geschichten, Erzählungen",
};

/**
 * Each filter adds a tag with its own name to the messages it matches.
 * `expectedMatches` are the subjects of these messages.
 */
const FILTERS = [
  {
    name: "contains-unaccented",
    condition: "AND (subject,contains,Zahlung)",
    expectedMatches: [SUBJECTS.payment],
  },
  {
    name: "contains-accented",
    condition: "AND (subject,contains,zählung)",
    expectedMatches: [SUBJECTS.stories],
  },
  {
    name: "doesnt-contain-unaccented",
    condition: "AND (subject,doesn't contain,Zahlung)",
    expectedMatches: [SUBJECTS.stories],
  },
];

let inbox;
let filterList;

function encodeWord(str) {
  const bytes = new TextEncoder().encode(str);
  return `=?UTF-8?B?${btoa(String.fromCharCode(...bytes))}?=`;
}

add_setup(async function () {
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("mail.matchdiacritics");
  });

  localAccountUtils.loadLocalMailAccount();
  inbox = localAccountUtils.inboxFolder;
  for (const [id, subject] of Object.entries(SUBJECTS)) {
    inbox.addMessage(
      "From: sender@test.invalid\r\n" +
        "To: recipient@test.invalid\r\n" +
        `Subject: ${encodeWord(subject)}\r\n` +
        `Message-ID: <${id}@test.invalid>\r\n` +
        "\r\n" +
        "body\r\n"
    );
  }

  let rules = 'version="9"\nlogging="no"\n';
  for (const { name, condition } of FILTERS) {
    rules +=
      `name="${name}"\n` +
      'enabled="yes"\n' +
      'type="17"\n' +
      'action="AddTag"\n' +
      `actionValue="${name}"\n` +
      `condition="${condition}"\n`;
  }
  const file = do_get_profile();
  file.append("msgFilterRules.dat");
  await IOUtils.writeUTF8(file.path, rules);
  filterList = MailServices.filters.OpenFilterList(
    file,
    localAccountUtils.incomingServer.rootFolder,
    null
  );
  Assert.equal(
    filterList.filterCount,
    FILTERS.length,
    "all filters should have been loaded"
  );
});

/**
 * Check that a manual filter run matches exactly. It searches the folder instead
 * of using nsIMsgFilter.MatchHdr().
 */
add_task(async function testManualRun() {
  for (const pref of [AUTO, NEVER]) {
    Services.prefs.setIntPref("mail.matchdiacritics", pref);

    const listener = new PromiseTestUtils.PromiseMsgOperationListener();
    MailServices.filters.applyFiltersToFolders(
      filterList,
      [inbox],
      false,
      listener
    );
    await listener.promise;

    for (const { name, expectedMatches } of FILTERS) {
      const matched = [...inbox.messages].filter(msgHdr =>
        msgHdr.getStringProperty("keywords").split(" ").includes(name)
      );
      Assert.deepEqual(
        matched.map(msgHdr => msgHdr.mime2DecodedSubject),
        expectedMatches,
        `manually run filter "${name}" should match exactly with pref ${pref}`
      );
      inbox.removeKeywordsFromMessages(matched, name);
    }
  }
});

/**
 * Check nsIMsgFilter.MatchHdr(), which is used to filter incoming messages. The
 * filters are loaded anew, so that the manual run can't influence the result.
 */
add_task(function testMatchHdr() {
  const freshList = MailServices.filters.OpenFilterList(
    filterList.defaultFile,
    localAccountUtils.incomingServer.rootFolder,
    null
  );
  for (const pref of [AUTO, NEVER]) {
    Services.prefs.setIntPref("mail.matchdiacritics", pref);

    for (const [index, { name, expectedMatches }] of FILTERS.entries()) {
      const filter = freshList.getFilterAt(index);
      const matched = [...inbox.messages].filter(msgHdr =>
        filter.MatchHdr(msgHdr, inbox, inbox.msgDatabase, "")
      );
      Assert.deepEqual(
        matched.map(msgHdr => msgHdr.mime2DecodedSubject),
        expectedMatches,
        `filter "${name}" should match exactly with pref ${pref}`
      );
    }
  }
});

/**
 * Saved searches parse their terms through a temporary filter, but they are
 * searches and must keep following the pref.
 */
add_task(function testSavedSearchTerms() {
  Services.prefs.setIntPref("mail.matchdiacritics", AUTO);

  const tempList = MailServices.filters.getTempFilterList(inbox);
  const tempFilter = tempList.createFilter("temp");
  tempList.parseCondition(tempFilter, "AND (subject,contains,Zahlung)");

  const searchSession = Cc[
    "@mozilla.org/messenger/searchSession;1"
  ].createInstance(Ci.nsIMsgSearchSession);
  searchSession.addScopeTerm(Ci.nsMsgSearchScope.offlineMail, inbox);
  for (const term of tempFilter.searchTerms) {
    searchSession.appendTerm(term);
  }

  Assert.deepEqual(
    [...inbox.messages]
      .filter(msgHdr => searchSession.MatchHdr(msgHdr, inbox.msgDatabase))
      .map(msgHdr => msgHdr.mime2DecodedSubject),
    Object.values(SUBJECTS),
    "a saved search should still ignore diacritics"
  );
});

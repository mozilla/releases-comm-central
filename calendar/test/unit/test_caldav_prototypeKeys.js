/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that CalDAV items whose UIDs match built-in object property names are
 * synchronised, modified and deleted like any other item.
 */

var { CalDAVServer } = ChromeUtils.importESModule(
  "resource://testing-common/calendar/CalDAVServer.sys.mjs"
);

const UIDS = ["__proto__", "constructor", "toString", "hasOwnProperty", "known-good-event"];
const COLLECTION = "/calendars/alice/test/";

function buildIcs(uid, summary) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Test//Test//EN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `SUMMARY:${summary}`,
    "DTSTART:20220317T120000Z",
    "DTEND:20220317T130000Z",
    "DTSTAMP:20220317T100000Z",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

function registerTestCalendar(cached) {
  const calendar = cal.manager.createCalendar(
    "caldav",
    Services.io.newURI(`${CalDAVServer.origin}${COLLECTION}`)
  );
  calendar.name = "prototypeKeys";
  calendar.id = cal.getUUID();
  calendar.setProperty("cache.enabled", cached);
  calendar.setProperty("username", "alice");
  cal.manager.registerCalendar(calendar);

  const registered = cal.manager.getCalendarById(calendar.id);
  registerCleanupFunction(() => {
    if (cal.manager.getCalendarById(registered.id)) {
      cal.manager.unregisterCalendar(registered);
    }
  });
  return new Promise(resolve => {
    const observer = {
      QueryInterface: ChromeUtils.generateQI(["calIObserver"]),
      onStartBatch() {},
      onEndBatch() {},
      onAddItem() {},
      onModifyItem() {},
      onDeleteItem() {},
      onError() {},
      onPropertyChanged() {},
      onPropertyDeleting() {},
      onLoad() {
        registered.removeObserver(observer);
        registered.setProperty("refreshInterval", "0");
        resolve(registered);
      },
    };
    registered.addObserver(observer);
  });
}

async function waitForServerQuiescence() {
  let last = -1;
  while (last != CalDAVServer.requestCount) {
    last = CalDAVServer.requestCount;
    await new Promise(resolve => do_timeout(250, resolve));
  }
}

async function runTest(cached) {
  CalDAVServer.reset();
  for (const [i, uid] of UIDS.entries()) {
    await CalDAVServer.putItemInternal(`${COLLECTION}item-${i}.ics`, buildIcs(uid, "Original"));
  }

  const calendar = await registerTestCalendar(cached);

  for (const uid of UIDS) {
    const item = await calendar.getItem(uid);
    Assert.ok(item, `item ${uid} should be synchronised`);
    Assert.equal(item?.title, "Original", `item ${uid} should have its own data`);
  }

  for (const [i, uid] of UIDS.entries()) {
    const path = `${COLLECTION}item-${i}.ics`;
    const oldItem = await calendar.getItem(uid);
    const newItem = oldItem.clone();
    newItem.title = "Modified";
    await calendar.modifyItem(newItem, oldItem);
    Assert.ok(
      CalDAVServer.items.get(path)?.ics.includes("SUMMARY:Modified"),
      `modifying ${uid} should update its own resource`
    );

    await calendar.deleteItem(await calendar.getItem(uid));
    Assert.ok(!CalDAVServer.items.has(path), `deleting ${uid} should remove its own resource`);
    Assert.equal(await calendar.getItem(uid), null, `item ${uid} should be deleted locally`);
  }

  await waitForServerQuiescence();
  cal.manager.unregisterCalendar(calendar);
}

add_setup(async function () {
  do_get_profile();

  CalDAVServer.open("alice", "alice");
  const loginInfo = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(Ci.nsILoginInfo);
  loginInfo.init(CalDAVServer.origin, null, "test", "alice", "alice", "", "");
  await Services.logins.addLoginAsync(loginInfo);

  registerCleanupFunction(() => CalDAVServer.close());
});

add_task(async function testCached() {
  await runTest(true);
});

add_task(async function testRestoreFromCache() {
  CalDAVServer.reset();
  for (const [i, uid] of UIDS.entries()) {
    await CalDAVServer.putItemInternal(`${COLLECTION}item-${i}.ics`, buildIcs(uid, "Original"));
  }
  const calendar = await registerTestCalendar(true);

  // A new provider on the same offline storage restores its state from the
  // stored metadata, like on startup.
  const restored = Cc["@mozilla.org/calendar/calendar;1?type=caldav"].createInstance(
    Ci.calICalendar
  ).wrappedJSObject;
  restored.uri = calendar.uri;
  restored.offlineStorage = calendar.wrappedJSObject.mCachedCalendar;
  await restored.ensureMetaData();

  Assert.equal(restored.mItemInfoCache.size, UIDS.length, "all item metadata should be restored");
  for (const [i, uid] of UIDS.entries()) {
    const path = `${COLLECTION}item-${i}.ics`;
    const info = restored.mItemInfoCache.get(uid);
    Assert.equal(info?.locationPath, `item-${i}.ics`, `${uid} should restore its location`);
    Assert.equal(info?.etag, CalDAVServer.items.get(path).etag, `${uid} should restore its etag`);
    Assert.equal(info?.isInboxItem, false, `${uid} should restore its inbox flag`);
    Assert.equal(restored.mHrefIndex.get(path), uid, `${path} should map to ${uid}`);
  }

  await waitForServerQuiescence();
  cal.manager.unregisterCalendar(calendar);
});

add_task(async function testUncached() {
  await runTest(false);
});

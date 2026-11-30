/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that memory calendar items whose UIDs match built-in object property
 * names are stored, found and removed like any other item.
 */

var { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");

const UIDS = ["__proto__", "constructor", "toString", "hasOwnProperty", "known-good-event"];

function createEvent(uid, title) {
  const event = new CalEvent();
  event.id = uid;
  event.title = title;
  event.startDate = cal.createDateTime("20220317T120000Z");
  event.endDate = cal.createDateTime("20220317T130000Z");
  return event;
}

async function getAllIds(calendar, filter = Ci.calICalendar.ITEM_FILTER_ALL_ITEMS) {
  const items = await calendar.getItemsAsArray(filter, 0, null, null);
  return items.map(item => item.id).sort();
}

add_task(async function testItems() {
  const calendar = getMemoryCal();

  for (const uid of UIDS) {
    Assert.equal(await calendar.getItem(uid), null, `${uid} should not be found before adding`);
  }

  for (const uid of UIDS) {
    await calendar.addItem(createEvent(uid, "Original"));
  }
  Assert.deepEqual(await getAllIds(calendar), [...UIDS].sort(), "all items should be listed");

  for (const uid of UIDS) {
    const oldItem = await calendar.getItem(uid);
    Assert.equal(oldItem?.title, "Original", `${uid} should be found`);
    const newItem = oldItem.clone();
    newItem.title = "Modified";
    await calendar.modifyItem(newItem, oldItem);
    Assert.equal((await calendar.getItem(uid)).title, "Modified", `${uid} should be modified`);
  }

  for (const uid of UIDS) {
    await calendar.deleteItem(await calendar.getItem(uid));
    Assert.equal(await calendar.getItem(uid), null, `${uid} should be deleted`);
  }
  Assert.deepEqual(await getAllIds(calendar), [], "no items should be left");
});

add_task(async function testOfflineFlags() {
  const calendar = getMemoryCal();
  const created = Ci.calIChangeLog.OFFLINE_FLAG_CREATED_RECORD;
  const deleted = Ci.calIChangeLog.OFFLINE_FLAG_DELETED_RECORD;

  for (const uid of UIDS) {
    await calendar.addItem(createEvent(uid, "Original"));
    const item = await calendar.getItem(uid);
    Assert.equal(await calendar.getItemOfflineFlag(item), null, `${uid} should have no flag`);
    await calendar.addOfflineItem(item);
    Assert.equal(await calendar.getItemOfflineFlag(item), created, `${uid} should be created`);
  }
  Assert.deepEqual(
    await getAllIds(
      calendar,
      Ci.calICalendar.ITEM_FILTER_TYPE_ALL | Ci.calICalendar.ITEM_FILTER_OFFLINE_CREATED
    ),
    [...UIDS].sort(),
    "all items should be listed as created offline"
  );

  for (const uid of UIDS) {
    const item = await calendar.getItem(uid);
    await calendar.resetItemOfflineFlag(item);
    Assert.equal(await calendar.getItemOfflineFlag(item), null, `${uid} flag should be reset`);
    await calendar.deleteOfflineItem(item);
    Assert.equal(await calendar.getItemOfflineFlag(item), deleted, `${uid} should be deleted`);
  }
  Assert.deepEqual(await getAllIds(calendar), [], "deleted items should not be listed");
});

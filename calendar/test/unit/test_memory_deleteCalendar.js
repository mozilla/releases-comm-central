/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that deleting a memory calendar also clears its offline flags, so a
 * re-added item does not pick up the flag of a deleted one.
 */

var { CalEvent } = ChromeUtils.importESModule("resource:///modules/CalEvent.sys.mjs");

function createEvent(uid, title) {
  const event = new CalEvent();
  event.id = uid;
  event.title = title;
  event.startDate = cal.createDateTime("20220317T120000Z");
  event.endDate = cal.createDateTime("20220317T130000Z");
  return event;
}

add_task(async function testDeleteCalendarClearsOfflineFlags() {
  const calendar = getMemoryCal();
  await calendar.addItem(createEvent("flagged", "Original"));
  await calendar.addOfflineItem(await calendar.getItem("flagged"));

  await calendar.QueryInterface(Ci.calICalendarProvider).deleteCalendar(calendar);
  Assert.equal(await calendar.getItem("flagged"), null, "the item should be deleted");

  await calendar.addItem(createEvent("flagged", "Re-added"));
  const item = await calendar.getItem("flagged");
  Assert.equal(await calendar.getItemOfflineFlag(item), null, "no stale flag should remain");
  const items = await calendar.getItemsAsArray(
    Ci.calICalendar.ITEM_FILTER_ALL_ITEMS,
    0,
    null,
    null
  );
  Assert.equal(items.length, 1, "the re-added item should be listed");
  const created = await calendar.getItemsAsArray(
    Ci.calICalendar.ITEM_FILTER_TYPE_ALL | Ci.calICalendar.ITEM_FILTER_OFFLINE_CREATED,
    0,
    null,
    null
  );
  Assert.equal(created.length, 0, "the re-added item should not be listed as created offline");
});

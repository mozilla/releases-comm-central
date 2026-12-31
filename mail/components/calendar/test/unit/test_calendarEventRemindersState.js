/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { CalAlarm } = ChromeUtils.importESModule(
  "resource:///modules/CalAlarm.sys.mjs"
);
const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);
const { store } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/base/content/state/store.mjs"
);
const { getDefaultEventReminders, snapshotEventReminder } =
  ChromeUtils.importESModule(
    "moz-src:///comm/mail/components/calendar/content/calendar-event-reminder-data.mjs"
  );
const { resetFromSource, clearCalendarEventDraft } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs"
);
const { selectReminders, selectDirtySections } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/state/calendar-event-create-edit-selectors.mjs"
);

const sessionKey = "reminders-test";
const reminderPrefs = [
  "calendar.alarms.onforevents",
  "calendar.alarms.eventalarmlen",
  "calendar.alarms.eventalarmunit",
];

add_setup(function () {
  registerCleanupFunction(() => {
    store.dispatch(clearCalendarEventDraft({ sessionKey }));
    for (const pref of reminderPrefs) {
      Services.prefs.clearUserPref(pref);
    }
  });
});

add_task(function test_create_reminder_defaults() {
  for (const pref of reminderPrefs) {
    Services.prefs.clearUserPref(pref);
  }

  Assert.deepEqual(
    getDefaultEventReminders(),
    [],
    "A new event should have no reminders when the default setting is off"
  );

  Services.prefs.setIntPref(reminderPrefs[0], 1);

  Assert.deepEqual(
    getDefaultEventReminders()[0].offset,
    { amount: 15, unit: "minutes", relation: "before", anchor: "start" },
    "A new event should use the default duration of 15 minutes when reminders are enabled"
  );

  Services.prefs.setIntPref(reminderPrefs[0], 0);

  Assert.deepEqual(
    getDefaultEventReminders(),
    [],
    "A new event should have no reminders after reminders are turned off"
  );

  Services.prefs.setIntPref(reminderPrefs[0], 1);
  Services.prefs.setIntPref(reminderPrefs[1], 2);
  Services.prefs.setStringPref(reminderPrefs[2], "hours");

  Assert.deepEqual(
    getDefaultEventReminders()[0].offset,
    { amount: 2, unit: "hours", relation: "before", anchor: "start" },
    "A new event should use the configured reminder duration"
  );

  Services.prefs.setIntPref(reminderPrefs[0], 0);

  Assert.deepEqual(
    getDefaultEventReminders(),
    [],
    "A new event should have no reminders when reminders are turned off explicitly"
  );
});

add_task(function test_saved_reminders_start_a_clean_draft() {
  const relative = new CalAlarm();
  relative.action = "DISPLAY";
  relative.related = Ci.calIAlarm.ALARM_RELATED_END;
  relative.offset = cal.createDuration("P1DT2H30M");
  relative.description = "Keep this description";

  const absolute = new CalAlarm();
  absolute.action = "DISPLAY";
  absolute.related = Ci.calIAlarm.ALARM_RELATED_ABSOLUTE;
  absolute.alarmDate = cal.createDateTime("20261215T180000Z");

  const reminders = [relative, absolute].map(snapshotEventReminder);

  Assert.deepEqual(
    reminders[0].offset,
    { amount: 1590, unit: "minutes", relation: "after", anchor: "end" },
    "A relative reminder should keep the entire offset and its event anchor"
  );
  Assert.equal(
    reminders[1].offset,
    null,
    "An absolute reminder should have no relative offset"
  );
  Assert.deepEqual(
    reminders.map(reminder => reminder.icalString),
    [relative.icalString, absolute.icalString],
    "The draft should preserve complete copies of saved alarms"
  );

  store.dispatch(
    resetFromSource({ sessionKey, snapshot: { event: { reminders } } })
  );

  Assert.deepEqual(
    selectReminders(store.getState(), sessionKey),
    JSON.parse(JSON.stringify(reminders)),
    "The edit draft should contain plain copies of the saved reminders"
  );
  Assert.deepEqual(
    selectDirtySections(store.getState(), sessionKey),
    [],
    "Loading the reminders should leave the draft clean"
  );
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { CalAlarm } = ChromeUtils.importESModule(
  "resource:///modules/CalAlarm.sys.mjs"
);
const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);
const { CalEvent } = ChromeUtils.importESModule(
  "resource:///modules/CalEvent.sys.mjs"
);
const { updateAppInfo } = ChromeUtils.importESModule(
  "resource://testing-common/AppInfo.sys.mjs"
);
const { calendarEventRemindersSaveField } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/calendar-event-save-fields.mjs"
);
const { saveCalendarEventCreate } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/calendar-event-create-save.mjs"
);
const { saveCalendarEventEdit } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/calendar-event-edit-save.mjs"
);
const {
  loadCalendarEventSnapshot,
  selectCalendarEventSourceSession,
  clearSession,
} = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/state/calendar-event-source-state.mjs"
);
const {
  startCreateSession,
  startEditSession,
  clearCalendarEventCreateEditSession,
} = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/state/calendarEventCreateEditSessionSlice.mjs"
);
const { store } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/base/content/state/store.mjs"
);
const { getDefaultEventReminders, snapshotEventReminder } =
  ChromeUtils.importESModule(
    "moz-src:///comm/mail/components/calendar/content/calendar-event-reminder-data.mjs"
  );
const {
  resetForCreate,
  resetFromSource,
  updateSection,
  clearCalendarEventDraft,
} = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs"
);
const { selectReminders, selectDirtySections } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/components/calendar/content/state/calendar-event-create-edit-selectors.mjs"
);

const sessionKey = "reminders-test";
const fields = { reminders: calendarEventRemindersSaveField };
let calendar;
const reminderPrefs = [
  "calendar.alarms.onforevents",
  "calendar.alarms.eventalarmlen",
  "calendar.alarms.eventalarmunit",
];

add_setup(function () {
  registerCleanupFunction(() => {
    store.dispatch(clearCalendarEventDraft({ sessionKey }));
    store.dispatch(clearCalendarEventCreateEditSession({ sessionKey }));
    store.dispatch(clearSession({ sessionKey }));
    for (const pref of reminderPrefs) {
      Services.prefs.clearUserPref(pref);
    }
    if (calendar) {
      cal.manager.unregisterCalendar(calendar);
    }
  });

  do_get_profile();
  updateAppInfo();
  calendar = cal.manager.createCalendar(
    "memory",
    Services.io.newURI("moz-memory-calendar://")
  );
  cal.manager.registerCalendar(calendar);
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

add_task(async function test_create_save_writes_unique_alarm_triggers() {
  const reminders = [
    {
      id: "hour",
      offset: { amount: 1, unit: "hours", relation: "before", anchor: "start" },
    },
    {
      id: "minutes",
      offset: {
        amount: 60,
        unit: "minutes",
        relation: "before",
        anchor: "start",
      },
    },
    {
      id: "end",
      offset: { amount: 1, unit: "hours", relation: "after", anchor: "end" },
    },
  ];
  store.dispatch(startCreateSession({ sessionKey }));
  store.dispatch(
    resetForCreate({
      sessionKey,
      initialDraft: { calendarId: calendar.id, reminders },
    })
  );

  let savedEvent;
  const result = await saveCalendarEventCreate({
    store,
    sessionKey,
    fields,
    async transact(event) {
      savedEvent = await calendar.addItem(event);
    },
  });

  Assert.equal(
    result.status,
    "success",
    "Create Save should write the event with reminders"
  );
  Assert.deepEqual(
    savedEvent
      .getAlarms()
      .map(alarm => [alarm.offset.inSeconds, alarm.related, alarm.action]),
    [
      [-3600, Ci.calIAlarm.ALARM_RELATED_START, "DISPLAY"],
      [3600, Ci.calIAlarm.ALARM_RELATED_END, "DISPLAY"],
    ],
    "Create Save should convert offsets and collapse equivalent start alarms"
  );
});

add_task(
  async function test_edit_save_preserves_other_alarm_data_and_retries() {
    const relative = new CalAlarm();
    relative.action = "DISPLAY";
    relative.related = Ci.calIAlarm.ALARM_RELATED_START;
    relative.offset = cal.createDuration("-PT15M");
    relative.description = "Keep this reminder text";
    relative.repeat = 2;
    relative.repeatOffset = cal.createDuration("PT5M");

    const absolute = new CalAlarm();
    absolute.action = "DISPLAY";
    absolute.related = Ci.calIAlarm.ALARM_RELATED_ABSOLUTE;
    absolute.alarmDate = cal.createDateTime("20261215T180000Z");

    const event = new CalEvent();
    event.title = "Reminder save";
    event.startDate = cal.createDateTime("20261215T190000Z");
    event.endDate = cal.createDateTime("20261215T200000Z");
    event.alarmLastAck = cal.createDateTime("20261215T190000Z");
    event.setProperty("X-MOZ-SNOOZE-TIME", "20261215T190500Z");
    event.addAlarm(relative);
    event.addAlarm(absolute);
    const saved = await calendar.addItem(event);

    await store.dispatch(
      loadCalendarEventSnapshot({
        sessionKey,
        identity: {
          calendarId: calendar.id,
          eventId: saved.id,
          recurrenceId: null,
        },
      })
    );
    const { snapshot } = selectCalendarEventSourceSession(
      store.getState(),
      sessionKey
    );

    store.dispatch(startEditSession({ sessionKey }));
    store.dispatch(resetFromSource({ sessionKey, snapshot }));

    const reminders = selectReminders(store.getState(), sessionKey).map(
      reminder =>
        reminder.offset
          ? {
              ...reminder,
              offset: {
                amount: 2,
                unit: "hours",
                relation: "after",
                anchor: "end",
              },
            }
          : reminder
    );
    store.dispatch(
      updateSection({ sessionKey, section: "reminders", patch: { reminders } })
    );

    const failed = await saveCalendarEventEdit({
      store,
      sessionKey,
      fields,
      chooseOccurrence: original => original,
      transact() {
        throw new Error("Test calendar write failed");
      },
    });

    Assert.equal(
      failed.status,
      "error",
      "The edit should report the calendar write failure"
    );
    Assert.deepEqual(
      selectReminders(store.getState(), sessionKey),
      reminders,
      "A failed Save should retain reminder changes for retry"
    );
    const unchanged = await calendar.getItem(saved.id);
    Assert.deepEqual(
      unchanged.getAlarms().map(alarm => alarm.icalString),
      saved.getAlarms().map(alarm => alarm.icalString),
      "A failed Save should leave the stored alarms intact"
    );

    const result = await saveCalendarEventEdit({
      store,
      sessionKey,
      fields,
      chooseOccurrence: original => original,
      transact: (updated, original) => calendar.modifyItem(updated, original),
    });
    Assert.equal(
      result.status,
      "success",
      "Retrying Save should write the reminder changes"
    );
    const updated = await calendar.getItem(saved.id);
    const alarms = updated.getAlarms();
    const editedAlarm = alarms.find(
      alarm => alarm.related == Ci.calIAlarm.ALARM_RELATED_END
    );

    Assert.equal(
      editedAlarm.offset.inSeconds,
      7200,
      "The edited alarm should use the new end offset"
    );
    Assert.equal(
      editedAlarm.description,
      relative.description,
      "Editing the trigger should preserve the alarm description"
    );
    Assert.equal(
      editedAlarm.repeat,
      2,
      "Editing the trigger should preserve repeated alarms"
    );
    Assert.equal(
      editedAlarm.repeatOffset.inSeconds,
      300,
      "Editing the trigger should preserve the repeat interval"
    );
    Assert.equal(
      alarms.find(alarm => alarm.related == Ci.calIAlarm.ALARM_RELATED_ABSOLUTE)
        .icalString,
      absolute.icalString,
      "Editing a relative reminder should preserve the absolute alarm"
    );
    Assert.equal(
      updated.alarmLastAck,
      null,
      "Changing alarms should clear the old dismissal"
    );
    Assert.equal(
      updated.getProperty("X-MOZ-SNOOZE-TIME"),
      null,
      "Changing alarms should clear old snooze data"
    );
  }
);

add_task(function test_removing_duplicate_alarms_keeps_the_snooze() {
  const alarm = new CalAlarm();
  alarm.action = "DISPLAY";
  alarm.related = Ci.calIAlarm.ALARM_RELATED_START;
  alarm.offset = cal.createDuration("-PT1H");
  const duplicate = alarm.clone();
  duplicate.offset = cal.createDuration("-PT60M");

  const event = new CalEvent();
  event.addAlarm(alarm);
  event.addAlarm(duplicate);
  event.alarmLastAck = cal.createDateTime("20261215T190000Z");
  event.setProperty("X-MOZ-SNOOZE-TIME", "20261215T190500Z");

  calendarEventRemindersSaveField.apply(event, {});

  Assert.equal(
    event.getAlarms().length,
    1,
    "Save should remove duplicate saved alarms"
  );
  Assert.equal(
    event.alarmLastAck.icalString,
    "20261215T190000Z",
    "Removing a duplicate should preserve the dismissal"
  );
  Assert.equal(
    event.getProperty("X-MOZ-SNOOZE-TIME"),
    "20261215T190500Z",
    "Removing a duplicate should preserve the snooze"
  );
});

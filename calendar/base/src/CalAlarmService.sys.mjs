/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { cal } from "resource:///modules/calendar/calUtils.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CalDateTime: "resource:///modules/CalDateTime.sys.mjs",
});

var kHoursBetweenUpdates = 6;

function nowUTC() {
  return cal.dtz.jsDateToDateTime(new Date()).getInTimezone(cal.dtz.UTC);
}

function newTimerWithCallback(aCallback, aDelay, aRepeating) {
  const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);

  timer.initWithCallback(
    aCallback,
    aDelay,
    aRepeating ? timer.TYPE_REPEATING_PRECISE : timer.TYPE_ONE_SHOT
  );
  return timer;
}

/**
 * Keeps track of seemingly immutable items with alarms that we can't dismiss.
 * Some servers quietly discard our modifications to repeating events which will
 * cause dismissed alarms to re-appear if we do not keep track.
 *
 * We track the items by their "hashId" property storing it in the calendar
 * property "alarms.ignored".
 */
const IgnoredAlarmsStore = {
  /**
   * @type {number}
   */
  maxItemsPerCalendar: 1500,

  _getCache(calendar) {
    return calendar.getProperty("alarms.ignored")?.split(",") || [];
  },

  _entryId(entry) {
    const sep = entry.lastIndexOf("|");
    return sep == -1 ? entry : entry.substring(0, sep);
  },

  /**
   * Adds an item to the store, optionally recording the acknowledgement time so
   * only alarms at or before it are suppressed (future occurrences still fire).
   *
   * @param {calIItemBase} item
   * @param {calIDateTime} [ackTime] - Time the alarm was dismissed.
   */
  add(item, ackTime) {
    const cache = this._getCache(item.calendar);
    const id = item.parentItem.hashId;
    const entry = ackTime ? `${id}|${ackTime.icalString}` : id;
    const index = cache.findIndex(existing => this._entryId(existing) == id);
    if (index != -1) {
      cache[index] = entry;
    } else if (cache.length >= this.maxItemsPerCalendar) {
      cache[0] = entry;
    } else {
      cache.push(entry);
    }
    item.calendar.setProperty("alarms.ignored", cache.join(","));
  },

  /**
   * Returns the locally stored acknowledgement time for the item, or null when
   * it is absent or was stored without one (legacy entries).
   *
   * @param {calIItemBase} item
   * @returns {calIDateTime|null}
   */
  getAck(item) {
    const id = item.parentItem.hashId;
    for (const entry of this._getCache(item.calendar)) {
      const sep = entry.lastIndexOf("|");
      if (sep != -1 && entry.substring(0, sep) == id) {
        return cal.createDateTime(entry.substring(sep + 1));
      }
    }
    return null;
  },

  /**
   * Drops legacy entries stored without an acknowledgement time, which older
   * builds used to suppress the whole item. Ack-bearing entries are kept.
   *
   * @param {calICalendar} calendar
   */
  clearLegacy(calendar) {
    const cache = this._getCache(calendar);
    const kept = cache.filter(entry => this._entryId(entry) != entry);
    if (kept.length != cache.length) {
      calendar.setProperty("alarms.ignored", kept.join(","));
    }
  },

  /**
   * Returns true if the item's hashId is in the store.
   *
   * @param {calIItemBase} item
   * @returns {boolean}
   */
  has(item) {
    return this._getCache(item.calendar).some(
      entry => this._entryId(entry) == item.parentItem.hashId
    );
  },

  /**
   * Drops any ignore entry for the item. Used when the user changes the alarm
   * definition (event dialog clears alarmLastAck) so a new offset can fire
   * again despite a prior local dismiss ack.
   *
   * @param {calIItemBase} item
   */
  remove(item) {
    const id = item.parentItem.hashId;
    const cache = this._getCache(item.calendar);
    const kept = cache.filter(entry => this._entryId(entry) != id);
    if (kept.length != cache.length) {
      item.calendar.setProperty("alarms.ignored", kept.join(","));
    }
  },
};

export function CalAlarmService() {
  this.wrappedJSObject = this;

  this.mLoadedCalendars = {};
  this.mTimerMap = {};
  this.mNotificationTimerMap = {};
  this.mObservers = new cal.data.ListenerSet(Ci.calIAlarmServiceObserver);

  XPCOMUtils.defineLazyPreferenceGetter(
    this,
    "gNotificationsTimes",
    "calendar.notifications.times",
    "",
    () => this.initAlarms(cal.manager.getCalendars())
  );

  /** @type {calIObserver} */
  this.calendarObserver = {
    QueryInterface: ChromeUtils.generateQI(["calIObserver"]),
    alarmService: this,

    /**
     * Ids of calendars in batch.
     *
     * @type {Set<string>}
     */
    calendarIdsInBatch: new Set(),

    // calIObserver:

    /**
     * @param {calICalendar} calendar
     */
    onStartBatch(calendar) {
      this.calendarIdsInBatch.add(calendar.id);
    },

    /**
     * @param {calICalendar} calendar
     */
    onEndBatch(calendar) {
      this.calendarIdsInBatch.delete(calendar.id);
    },

    /**
     * @param {calICalendar} calendar
     */
    onLoad(calendar) {
      // ignore any onLoad events until initial getItems() call of startup has finished:
      if (calendar && this.alarmService.mLoadedCalendars[calendar.id]) {
        // a refreshed calendar signals that it has been reloaded
        // (and cannot notify detailed changes), thus reget all alarms of it:
        this.alarmService.initAlarms([calendar]);
      }
    },

    /**
     * @param {calIItemBase} item
     */
    onAddItem(item) {
      // If we're in a batch, ignore this notification. We're going to reload anyway.
      if (!this.calendarIdsInBatch.has(item.calendar.id)) {
        this.alarmService.addAlarmsForOccurrences(item);
      }
    },

    /**
     * @param {calIItemBase} newItem
     * @param {calIItemBase} oldItem
     */
    onModifyItem(newItem, oldItem) {
      // If we're in a batch, ignore this notification. We're going to reload anyway.
      if (this.calendarIdsInBatch.has(newItem.calendar.id)) {
        // The reload rebuilds alarms, but first discard any local acknowledgement
        // invalidated by a change to the reminder.
        const previousItem = newItem.recurrenceId ? oldItem : oldItem.parentItem;
        if (this.alarmService._alarmDefinitionsDiffer(newItem, previousItem)) {
          IgnoredAlarmsStore.remove(newItem);
        }
        return;
      }

      this.alarmService.updateAlarmsForModifiedItem(newItem, oldItem);
    },

    /**
     * @param {calIItemBase} item
     */
    onDeleteItem(item) {
      this.alarmService.removeAlarmsForOccurrences(item);
    },
    onError() {},

    /**
     * @param {calICalendar} calendar
     * @param {string} name
     */
    onPropertyChanged(calendar, name) {
      switch (name) {
        case "suppressAlarms":
        case "disabled":
        case "notifications.times":
          this.alarmService.initAlarms([calendar]);
          break;
      }
    },

    /**
     * @param {calICalendar} calendar
     * @param {string} name
     */
    onPropertyDeleting(calendar, name) {
      this.onPropertyChanged(calendar, name);
    },
  };

  this.calendarManagerObserver = {
    QueryInterface: ChromeUtils.generateQI(["calICalendarManagerObserver"]),
    alarmService: this,

    onCalendarRegistered(aCalendar) {
      this.alarmService.observeCalendar(aCalendar);
      // initial refresh of alarms for new calendar:
      this.alarmService.initAlarms([aCalendar]);
    },
    onCalendarUnregistering(aCalendar) {
      // XXX todo: we need to think about calendar unregistration;
      // there may still be dangling items (-> alarm dialog),
      // dismissing those alarms may write data...
      this.alarmService.unobserveCalendar(aCalendar);
      delete this.alarmService.mLoadedCalendars[aCalendar.id];
    },
    onCalendarDeleting(aCalendar) {
      this.alarmService.unobserveCalendar(aCalendar);
      delete this.alarmService.mLoadedCalendars[aCalendar.id];
    },

    onCalendarOrderChanged() {},
  };
}

var calAlarmServiceClassID = Components.ID("{7a9200dd-6a64-4fff-a798-c5802186e2cc}");
var calAlarmServiceInterfaces = [Ci.calIAlarmService, Ci.nsIObserver];
CalAlarmService.prototype = {
  mRangeStart: null,
  mRangeEnd: null,
  mUpdateTimer: null,
  mStarted: false,
  mTimerMap: null,
  mObservers: null,
  mTimezone: null,

  // Exposed for the alarm dialog (skip auto-snooze of already-dismissed items).
  IgnoredAlarmsStore,

  classID: calAlarmServiceClassID,
  QueryInterface: cal.generateQI(["calIAlarmService", "nsIObserver"]),
  classInfo: cal.generateCI({
    classID: calAlarmServiceClassID,
    contractID: "@mozilla.org/calendar/alarm-service;1",
    classDescription: "Calendar Alarm Service",
    interfaces: calAlarmServiceInterfaces,
    flags: Ci.nsIClassInfo.SINGLETON,
  }),

  _logger: console.createInstance({
    logModule: "calendar.alarms",
    maxLogLevel: "Warn",
    maxLogLevelPref: "calendar.alarms.loglevel",
  }),

  /**
   * nsIObserver
   *
   * @param {nsISupports} aSubject - The subject of the observation.
   * @param {string} aTopic - The topic of the observation.
   */
  observe(aSubject, aTopic) {
    // This will also be called on app-startup, but nothing is done yet, to
    // prevent unwanted dialogs etc. See bug 325476 and 413296
    if (aTopic == "profile-after-change" || aTopic == "wake_notification") {
      this.shutdown();
      this.startup();
    }
    if (aTopic == "xpcom-shutdown") {
      this.shutdown();
    }
  },

  /**
   * calIAlarmService APIs
   */
  get timezone() {
    // TODO Do we really need this? Do we ever set the timezone to something
    // different than the default timezone?
    return this.mTimezone || cal.dtz.defaultTimezone;
  },

  set timezone(aTimezone) {
    this.mTimezone = aTimezone;
  },

  async snoozeAlarm(aItem, aAlarm, aDuration) {
    // Right now we only support snoozing all alarms for the given item for
    // aDuration.

    // Remove from the dialog first so a slow or failing CalDAV round-trip does
    // not leave the reminder stuck on screen (same rationale as dismissAlarm).
    this.removeAlarmsForItem(aItem);

    const now = nowUTC();
    // Record the local ack *before* awaiting modifyItem so a concurrent reload
    // cannot re-fire while the snooze write is in flight (same race as dismiss).
    IgnoredAlarmsStore.add(aItem, now);

    // Make sure we're working with the parent, otherwise we'll accidentally
    // create an exception
    const newEvent = aItem.parentItem.clone();

    // Set the last acknowledged time to now.
    newEvent.alarmLastAck = now;

    const alarmTime = now.clone();
    alarmTime.addDuration(aDuration);

    let propName = "X-MOZ-SNOOZE-TIME";
    if (aItem.parentItem != aItem) {
      // This is the *really* hard case where we've snoozed a single
      // instance of a recurring event.  We need to not only know that
      // there was a snooze, but also which occurrence was snoozed.  Part
      // of me just wants to create a local db of snoozes here...
      propName = "X-MOZ-SNOOZE-TIME-" + aItem.recurrenceId.nativeTime;
    }
    newEvent.setProperty(propName, alarmTime.icalString);

    let modifiedItem;
    try {
      modifiedItem = await newEvent.calendar.modifyItem(newEvent, aItem.parentItem);
    } catch (e) {
      this._logger.warn(
        `Failed to snooze alarm for item ${aItem.hashId}. This alarm will be ignored.`,
        e
      );
    }
    if (modifiedItem?.getProperty(propName) == alarmTime.icalString) {
      this.updateAlarmsForModifiedItem(modifiedItem, aItem.parentItem);
      return;
    }

    // The server did not persist the snooze. Keep the pre-await local ack so
    // future occurrences can still arm, and clear any reminder a reload may
    // have put back while modifyItem was pending.
    this.removeAlarmsForItem(aItem);
  },

  /**
   * Whether this occurrence's alarm is already covered by the latest local or
   * server acknowledgement. Used by snooze-all so a prior dismiss of one
   * occurrence does not skip snoozing a later one (series-level has() would).
   *
   * @param {calIItemBase} aItem
   * @param {calIAlarm} aAlarm
   * @returns {boolean}
   */
  isOccurrenceAlarmAcknowledged(aItem, aAlarm) {
    let alarmDate = cal.alarms.calculateAlarmDate(aItem, aAlarm);
    if (!alarmDate || aAlarm.action != "DISPLAY") {
      return false;
    }
    if (alarmDate.isDate) {
      alarmDate = alarmDate.getInTimezone(this.timezone);
      alarmDate.isDate = false;
    }
    alarmDate = alarmDate.getInTimezone(cal.dtz.UTC);

    // Match addAlarmsForItem: a later snooze time is the effective fire time.
    let snoozeDate;
    if (aItem.parentItem == aItem) {
      snoozeDate = aItem.getProperty("X-MOZ-SNOOZE-TIME");
    } else {
      snoozeDate = aItem.parentItem.getProperty(
        "X-MOZ-SNOOZE-TIME-" + aItem.recurrenceId.nativeTime
      );
    }
    if (
      snoozeDate &&
      !(snoozeDate instanceof lazy.CalDateTime) &&
      !(snoozeDate instanceof Ci.calIDateTime)
    ) {
      snoozeDate = cal.createDateTime(snoozeDate);
    }
    if (snoozeDate && snoozeDate.compare(alarmDate) > 0) {
      alarmDate = snoozeDate;
    }

    const ignoredAck = IgnoredAlarmsStore.getAck(aItem);
    const parentAck = aItem.parentItem.alarmLastAck;
    let lastAck = parentAck || ignoredAck;
    if (parentAck && ignoredAck && ignoredAck.compare(parentAck) > 0) {
      lastAck = ignoredAck;
    }
    return !!(lastAck && lastAck.compare(alarmDate) >= 0);
  },

  /**
   * Choose snooze-all actions for fired reminders in display order. Already-
   * acknowledged entries are removed only and must not claim the series for
   * parent dedupe, or a newer occurrence of the same series would be skipped.
   *
   * @param {{item: calIItemBase, alarm: calIAlarm}[]} aEntries
   * @returns {{item: calIItemBase, alarm: calIAlarm, action: "remove"|"snooze"}[]}
   */
  selectSnoozeAllEntries(aEntries) {
    const parentSeen = new Set();
    const selected = [];
    for (const entry of aEntries) {
      const { item, alarm } = entry;
      if (this.isOccurrenceAlarmAcknowledged(item, alarm)) {
        selected.push({ item, alarm, action: "remove" });
        continue;
      }
      const parentId = item.parentItem.hashId;
      if (parentSeen.has(parentId)) {
        continue;
      }
      parentSeen.add(parentId);
      selected.push({ item, alarm, action: "snooze" });
    }
    return selected;
  },

  async dismissAlarm(aItem) {
    // Remove the alarm from the dialog first: every outcome below ends with it
    // removed, and a repeated dismiss during the server round trip would race
    // the pending request with a stale etag. For a read-only calendar this is
    // the whole dismiss from the user's point of view: the alarm neither pops
    // up again in this session nor after a restart, since it is missed by then.
    this.removeAlarmsForItem(aItem);
    if (cal.acl.isCalendarWritable(aItem.calendar) && cal.acl.userCanModifyItem(aItem)) {
      const now = nowUTC();
      // Record the local ack *before* awaiting modifyItem. CalDAV providers
      // (e.g. Nextcloud) may notify onModifyItem/onLoad while the PUT is still
      // in flight or when they re-fetch an item that stripped X-MOZ-LASTACK.
      // Without a pre-emptive local ack, addAlarmsForItem would re-fire the
      // same alarm and the dismiss button would appear to do nothing.
      IgnoredAlarmsStore.add(aItem, now);

      // We want the parent item, otherwise we're going to accidentally
      // create an exception.  We've relnoted (for 0.1) the slightly odd
      // behavior this can cause if you move an event after dismissing an
      // alarm
      const oldParent = aItem.parentItem;
      const newParent = oldParent.clone();
      newParent.alarmLastAck = now;
      // Make sure to clear out any snoozes that were here.
      if (aItem.recurrenceId) {
        newParent.deleteProperty("X-MOZ-SNOOZE-TIME-" + aItem.recurrenceId.nativeTime);
      } else {
        newParent.deleteProperty("X-MOZ-SNOOZE-TIME");
      }

      let modifiedItem;
      try {
        modifiedItem = await newParent.calendar.modifyItem(newParent, oldParent);
      } catch (e) {
        this._logger.warn(
          `Failed to dismiss alarm for item ${aItem.hashId}. This alarm will be ignored.`,
          e
        );
      }
      if (modifiedItem?.alarmLastAck && now.compare(modifiedItem.alarmLastAck) == 0) {
        this.updateAlarmsForModifiedItem(modifiedItem, oldParent);
      }
      // Whether or not the server persisted the ack, the local ignore entry
      // already keeps alarms up to `now` dismissed while future occurrences
      // can still fire.
    }
  },

  addObserver(aObserver) {
    this.mObservers.add(aObserver);
  },

  removeObserver(aObserver) {
    this.mObservers.delete(aObserver);
  },

  /**
   * One-time cleanup for bug 2051453: older builds stored ignore-list entries
   * without an acknowledgement time and then suppressed the item entirely, so a
   * single dismiss on an ack-stripping server silenced it forever. Drop those
   * legacy entries so the items re-arm. Skipped when missed alarms are shown, to
   * avoid surfacing a burst of past alarms.
   */
  migrateClearIgnoredAlarms() {
    if (Services.prefs.getBoolPref("calendar.alarms.ignored.legacyCleared", false)) {
      return;
    }
    // Skip while missed alarms are shown, to avoid surfacing a burst of past
    // alarms. Leave the flag unset in that case so the cleanup can still run
    // later if the user turns the preference off.
    if (Services.prefs.getBoolPref("calendar.alarms.showmissed", false)) {
      return;
    }
    for (const calendar of cal.manager.getCalendars()) {
      IgnoredAlarmsStore.clearLegacy(calendar);
    }
    Services.prefs.setBoolPref("calendar.alarms.ignored.legacyCleared", true);
  },

  startup() {
    if (this.mStarted) {
      return;
    }

    Services.obs.addObserver(this, "profile-after-change");
    Services.obs.addObserver(this, "xpcom-shutdown");
    Services.obs.addObserver(this, "wake_notification");

    // Make sure the alarm monitor is alive so it's observing the notification.
    Cc["@mozilla.org/calendar/alarm-monitor;1"].getService(Ci.calIAlarmServiceObserver);
    // Tell people that we're alive so they can start monitoring alarms.
    Services.obs.notifyObservers(null, "alarm-service-startup");

    cal.manager.addObserver(this.calendarManagerObserver);

    this.migrateClearIgnoredAlarms();

    for (const calendar of cal.manager.getCalendars()) {
      this.observeCalendar(calendar);
    }

    /* set up a timer to update alarms every N hours */
    const timerCallback = {
      alarmService: this,
      notify() {
        const now = nowUTC();
        let start;
        if (this.alarmService.mRangeEnd) {
          // This is a subsequent search, so we got all the past alarms before
          start = this.alarmService.mRangeEnd.clone();
        } else {
          // This is our first search for alarms.  We're going to look for
          // alarms +/- 1 month from now.  If someone sets an alarm more than
          // a month ahead of an event, or doesn't start Thunderbird
          // for a month, they'll miss some, but that's a slim chance
          start = now.clone();
          start.month -= Ci.calIAlarmService.MAX_SNOOZE_MONTHS;
          this.alarmService.mRangeStart = start.clone();
        }
        const until = now.clone();
        until.month += Ci.calIAlarmService.MAX_SNOOZE_MONTHS;

        // We don't set timers for every future alarm, only those within 6 hours
        const end = now.clone();
        end.hour += kHoursBetweenUpdates;
        this.alarmService.mRangeEnd = end.getInTimezone(cal.dtz.UTC);

        this.alarmService.findAlarms(cal.manager.getCalendars(), start, until);
      },
    };
    timerCallback.notify();

    this.mUpdateTimer = newTimerWithCallback(timerCallback, kHoursBetweenUpdates * 3600000, true);

    this.mStarted = true;
  },

  shutdown() {
    if (!this.mStarted) {
      return;
    }

    // Tell people that we're no longer running.
    Services.obs.notifyObservers(null, "alarm-service-shutdown");

    if (this.mUpdateTimer) {
      this.mUpdateTimer.cancel();
      this.mUpdateTimer = null;
    }

    cal.manager.removeObserver(this.calendarManagerObserver);

    // Stop observing all calendars. This will also clear the timers.
    for (const calendar of cal.manager.getCalendars()) {
      this.unobserveCalendar(calendar);
    }

    this.mRangeEnd = null;

    Services.obs.removeObserver(this, "profile-after-change");
    Services.obs.removeObserver(this, "xpcom-shutdown");
    Services.obs.removeObserver(this, "wake_notification");

    this.mStarted = false;
  },

  /**
   * @param {calICalendar} calendar
   */
  observeCalendar(calendar) {
    calendar.addObserver(this.calendarObserver);
  },

  /**
   * @param {calICalendar} calendar
   */
  unobserveCalendar(calendar) {
    calendar.removeObserver(this.calendarObserver);
    this.disposeCalendarTimers([calendar]);
    this.mObservers.notify("onRemoveAlarmsByCalendar", [calendar]);
  },

  /**
   * Replaces the alarms of an item that has been modified.
   *
   * The calendar observer skips notifications delivered inside a batch, so
   * snoozeAlarm and dismissAlarm call this directly for the item they
   * modified: providers that reload a modified item from the server notify
   * the change inside a batch.
   *
   * @param {calIItemBase} newItem - The modified item.
   * @param {calIItemBase} oldItem - The item before the modification.
   */
  updateAlarmsForModifiedItem(newItem, oldItem) {
    if (!newItem.recurrenceId) {
      // deleting an occurrence currently calls modifyItem(newParent, *oldOccurrence*)
      oldItem = oldItem.parentItem;
    }

    // saveReminder() clears alarmLastAck when VALARMs change. A prior dismiss
    // may still sit in IgnoredAlarmsStore with an ack time of "now", which would
    // keep suppressing the new (still-past) offset — same hang as
    // browser_alarmDialog.js after changing 1day → 2days. Drop the local entry
    // only when the alarm definition itself changed, not when a server merely
    // stripped X-MOZ-LASTACK on an otherwise identical item.
    if (this._alarmDefinitionsDiffer(newItem, oldItem)) {
      IgnoredAlarmsStore.remove(newItem);
    }

    this.removeAlarmsForOccurrences(oldItem);
    this.addAlarmsForOccurrences(newItem);
  },

  /**
   * @param {calIItemBase} aNewItem
   * @param {calIItemBase} aOldItem
   * @returns {boolean}
   */
  _alarmDefinitionsDiffer(aNewItem, aOldItem) {
    const toKey = item =>
      item
        .getAlarms()
        .map(alarm => alarm.icalString)
        .sort()
        .join("\0");
    return toKey(aNewItem) != toKey(aOldItem);
  },

  addAlarmsForItem(aItem) {
    if (aItem.isTodo() && aItem.isCompleted) {
      return;
    }
    const ignoredAck = IgnoredAlarmsStore.getAck(aItem);
    if (IgnoredAlarmsStore.has(aItem) && !ignoredAck) {
      // Legacy ignored entry with no recorded ack time: suppress entirely.
      return;
    }

    const showMissed = Services.prefs.getBoolPref("calendar.alarms.showmissed", false);

    const alarms = aItem.getAlarms();
    for (const alarm of alarms) {
      let alarmDate = cal.alarms.calculateAlarmDate(aItem, alarm);

      if (!alarmDate || alarm.action != "DISPLAY") {
        // Only take care of DISPLAY alarms with an alarm date.
        continue;
      }

      // Handle all day events.  This is kinda weird, because they don't have
      // a well defined startTime.  We just consider the start/end to be
      // midnight in the user's timezone.
      if (alarmDate.isDate) {
        alarmDate = alarmDate.getInTimezone(this.timezone);
        alarmDate.isDate = false;
      }
      alarmDate = alarmDate.getInTimezone(cal.dtz.UTC);

      // Check for snooze
      let snoozeDate;
      if (aItem.parentItem == aItem) {
        snoozeDate = aItem.getProperty("X-MOZ-SNOOZE-TIME");
      } else {
        snoozeDate = aItem.parentItem.getProperty(
          "X-MOZ-SNOOZE-TIME-" + aItem.recurrenceId.nativeTime
        );
      }

      if (
        snoozeDate &&
        !(snoozeDate instanceof lazy.CalDateTime) &&
        !(snoozeDate instanceof Ci.calIDateTime)
      ) {
        snoozeDate = cal.createDateTime(snoozeDate);
      }

      // an alarm can only be snoozed to a later time, if earlier it's from another alarm.
      if (snoozeDate && snoozeDate.compare(alarmDate) > 0) {
        // If the alarm was snoozed, the snooze time is more important.
        alarmDate = snoozeDate;
      }

      let now = nowUTC();
      if (alarmDate.timezone.isFloating) {
        now = cal.dtz.now();
        now.timezone = cal.dtz.floating;
      }

      if (alarmDate.compare(now) >= 0) {
        // We assume that future alarms haven't been acknowledged
        // Delay is in msec, so don't forget to multiply
        const timeout = alarmDate.subtractDate(now).inSeconds * 1000;

        // No sense in keeping an extra timeout for an alarm that's past
        // our range.
        const timeUntilRefresh = this.mRangeEnd.subtractDate(now).inSeconds * 1000;
        if (timeUntilRefresh < timeout) {
          continue;
        }

        this.addTimer(aItem, alarm, timeout);
      } else if (cal.acl.isCalendarWritable(aItem.calendar) && cal.acl.userCanModifyItem(aItem)) {
        // This alarm is in the past and the calendar is writable, so we
        // could snooze or dismiss alarms. See if it has been previously
        // ack'd.
        // Use the most recent acknowledgement: an offline dismiss recorded
        // locally (ignoredAck) can be newer than a server-persisted alarmLastAck.
        const parentAck = aItem.parentItem.alarmLastAck;
        let lastAck = parentAck || ignoredAck;
        if (parentAck && ignoredAck && ignoredAck.compare(parentAck) > 0) {
          lastAck = ignoredAck;
        }
        if (lastAck && lastAck.compare(alarmDate) >= 0) {
          // The alarm was previously dismissed or snoozed, no further
          // action required.
          continue;
        }
        if (showMissed) {
          // The alarm was not snoozed or dismissed, fire it now.
          this.alarmFired(aItem, alarm);
          continue;
        }

        const tz = alarmDate.timezone.isFloating ? cal.dtz.floating : cal.dtz.UTC;
        const itemStart = aItem[cal.dtz.startDateProp(aItem)]?.getInTimezone(tz);
        const itemEnd = aItem[cal.dtz.endDateProp(aItem)]?.getInTimezone(tz);
        // Ensure isDate false so we get hour/minute/second for all-day events.
        if (itemStart) {
          itemStart.isDate = false;
        }
        if (itemEnd) {
          itemEnd.isDate = false;
        }

        // If the event ends in the future / task is due in the future OR
        // start date is in (was moved to?) the future, show reminder.
        // Especially important for all-day events where alarm would have set
        // off at midnight.
        if (itemEnd?.compare(now) >= 0 || itemStart?.compare(now) >= 0) {
          this.alarmFired(aItem, alarm);
        }
      }
    }

    this.addNotificationForItem(aItem);
  },

  /**
   * @param {calIItemBase} aItem
   */
  removeAlarmsForItem(aItem) {
    // make sure already fired alarms are purged out of the alarm window:
    this.mObservers.notify("onRemoveAlarmsByItem", [aItem]);
    // Purge alarms specifically for this item (i.e. exception).
    for (const alarm of aItem.getAlarms()) {
      this.removeTimer(aItem, alarm);
    }

    this.removeNotificationForItem(aItem);
  },

  /**
   * Get the timeouts before notifications are fired for an item.
   *
   * @param {calIItemBase} item - A calendar item instance.
   * @returns {number[]} Timeouts of notifications in milliseconds in ascending order.
   */
  calculateNotificationTimeouts(item) {
    const now = nowUTC();
    const until = now.clone();
    until.month += 1;
    // We only care about items no more than a month ahead.
    if (!cal.item.checkIfInRange(item, now, until)) {
      return [];
    }
    const startDate = item[cal.dtz.startDateProp(item)];
    const endDate = item[cal.dtz.endDateProp(item)];
    const timeouts = [];
    // The calendar level notifications setting overrides the global setting.
    const prefValue = (
      item.calendar.getProperty("notifications.times") || this.gNotificationsTimes
    ).split(",");
    for (let entry of prefValue) {
      entry = entry.trim();
      if (!entry) {
        continue;
      }
      let [tag, value] = entry.split(":");
      if (!value) {
        value = tag;
        tag = "";
      }
      let duration;
      try {
        duration = cal.createDuration(value);
      } catch (e) {
        this._logger.error(`Failed to parse ${entry}`, e);
        continue;
      }
      let fireDate;
      if (tag == "END" && endDate) {
        fireDate = endDate.clone();
      } else if (startDate) {
        fireDate = startDate.clone();
      } else {
        continue;
      }
      fireDate.addDuration(duration);
      const timeout = fireDate.subtractDate(now).inSeconds * 1000;
      if (timeout > 0) {
        timeouts.push(timeout);
      }
    }
    return timeouts.sort((x, y) => x - y);
  },

  /**
   * Set up notification timers for an item.
   *
   * @param {calIItemBase} item - A calendar item instance.
   */
  addNotificationForItem(item) {
    const alarmTimerCallback = {
      notify: () => {
        this.mObservers.notify("onNotification", [item]);
        this.removeFiredNotificationTimer(item);
      },
    };
    const timeouts = this.calculateNotificationTimeouts(item);
    const timers = timeouts.map(timeout =>
      newTimerWithCallback(alarmTimerCallback, timeout, false)
    );

    if (timers.length) {
      this._logger.debug(
        `addNotificationForItem hashId=${item.hashId}: adding ${timers.length} timers, timeouts=${timeouts}`
      );
      this.mNotificationTimerMap[item.calendar.id] =
        this.mNotificationTimerMap[item.calendar.id] || {};
      this.mNotificationTimerMap[item.calendar.id][item.hashId] = timers;
    }
  },

  /**
   * Remove notification timers for an item.
   *
   * @param {calIItemBase} item - A calendar item instance.
   */
  removeNotificationForItem(item) {
    if (
      !this.mNotificationTimerMap[item.calendar.id] ||
      !this.mNotificationTimerMap[item.calendar.id][item.hashId]
    ) {
      return;
    }

    for (const timer of this.mNotificationTimerMap[item.calendar.id][item.hashId]) {
      timer.cancel();
    }

    delete this.mNotificationTimerMap[item.calendar.id][item.hashId];

    // If the calendar map is empty, remove it from the timer map
    if (!Object.keys(this.mNotificationTimerMap[item.calendar.id]).length) {
      delete this.mNotificationTimerMap[item.calendar.id];
    }
  },

  /**
   * Remove the first notification timers for an item to release some memory.
   *
   * @param {calIItemBase} item - A calendar item instance.
   */
  removeFiredNotificationTimer(item) {
    // The first timer is fired first.
    const removed = this.mNotificationTimerMap[item.calendar.id][item.hashId].shift();

    const remainingTimersCount = this.mNotificationTimerMap[item.calendar.id][item.hashId].length;
    this._logger.debug(
      `removeFiredNotificationTimer hashId=${item.hashId}: removed=${removed.delay}, remaining ${remainingTimersCount} timers`
    );
    if (remainingTimersCount == 0) {
      delete this.mNotificationTimerMap[item.calendar.id][item.hashId];
    }

    // If the calendar map is empty, remove it from the timer map
    if (!Object.keys(this.mNotificationTimerMap[item.calendar.id]).length) {
      delete this.mNotificationTimerMap[item.calendar.id];
    }
  },

  getOccurrencesInRange(aItem) {
    // We search 1 month in each direction for alarms.  Therefore,
    // we need occurrences between initial start date and 1 month from now
    const until = nowUTC();
    until.month += 1;

    if (aItem && aItem.recurrenceInfo) {
      return aItem.recurrenceInfo.getOccurrences(this.mRangeStart, until, 0);
    }
    return cal.item.checkIfInRange(aItem, this.mRangeStart, until) ? [aItem] : [];
  },

  addAlarmsForOccurrences(aParentItem) {
    const occs = this.getOccurrencesInRange(aParentItem);

    // Add an alarm for each occurrence
    occs.forEach(this.addAlarmsForItem, this);
  },

  removeAlarmsForOccurrences(aParentItem) {
    const occs = this.getOccurrencesInRange(aParentItem);

    // Remove alarm for each occurrence
    occs.forEach(this.removeAlarmsForItem, this);
  },

  addTimer(aItem, aAlarm, aTimeout) {
    this.mTimerMap[aItem.calendar.id] = this.mTimerMap[aItem.calendar.id] || {};
    this.mTimerMap[aItem.calendar.id][aItem.hashId] =
      this.mTimerMap[aItem.calendar.id][aItem.hashId] || {};

    const self = this;
    const alarmTimerCallback = {
      notify() {
        self.alarmFired(aItem, aAlarm);
      },
    };

    const timer = newTimerWithCallback(alarmTimerCallback, aTimeout, false);
    this.mTimerMap[aItem.calendar.id][aItem.hashId][aAlarm.icalString] = timer;
  },

  removeTimer(aItem, aAlarm) {
    /* Is the calendar in the timer map */
    if (
      aItem.calendar.id in this.mTimerMap &&
      /* ...and is the item in the calendar map */
      aItem.hashId in this.mTimerMap[aItem.calendar.id] &&
      /* ...and is the alarm in the item map ? */
      aAlarm.icalString in this.mTimerMap[aItem.calendar.id][aItem.hashId]
    ) {
      // First cancel the existing timer
      const timer = this.mTimerMap[aItem.calendar.id][aItem.hashId][aAlarm.icalString];
      timer.cancel();

      // Remove the alarm from the item map
      delete this.mTimerMap[aItem.calendar.id][aItem.hashId][aAlarm.icalString];

      // If the item map is empty, remove it from the calendar map
      if (this.mTimerMap[aItem.calendar.id][aItem.hashId].toSource() == "({})") {
        delete this.mTimerMap[aItem.calendar.id][aItem.hashId];
      }

      // If the calendar map is empty, remove it from the timer map
      if (this.mTimerMap[aItem.calendar.id].toSource() == "({})") {
        delete this.mTimerMap[aItem.calendar.id];
      }
    }
  },

  disposeCalendarTimers(aCalendars) {
    for (const calendar of aCalendars) {
      if (calendar.id in this.mTimerMap) {
        for (const hashId in this.mTimerMap[calendar.id]) {
          const itemTimerMap = this.mTimerMap[calendar.id][hashId];
          for (const icalString in itemTimerMap) {
            const timer = itemTimerMap[icalString];
            timer.cancel();
          }
        }
        delete this.mTimerMap[calendar.id];
      }
      if (calendar.id in this.mNotificationTimerMap) {
        for (const timers of Object.values(this.mNotificationTimerMap[calendar.id])) {
          for (const timer of timers) {
            timer.cancel();
          }
        }
        delete this.mNotificationTimerMap[calendar.id];
      }
    }
  },

  async findAlarms(aCalendars, aStart, aUntil) {
    const filter =
      Ci.calICalendar.ITEM_FILTER_COMPLETED_ALL |
      Ci.calICalendar.ITEM_FILTER_CLASS_OCCURRENCES |
      Ci.calICalendar.ITEM_FILTER_TYPE_ALL;

    await Promise.all(
      aCalendars.map(async calendar => {
        if (calendar.getProperty("suppressAlarms") && calendar.getProperty("disabled")) {
          this.mLoadedCalendars[calendar.id] = true;
          this.mObservers.notify("onAlarmsLoaded", [calendar]);
          return;
        }

        // Assuming that suppressAlarms does not change anymore until next refresh.
        this.mLoadedCalendars[calendar.id] = false;

        for await (const items of cal.iterate.streamValues(
          calendar.getItems(filter, 0, aStart, aUntil)
        )) {
          await new Promise((resolve, reject) => {
            cal.iterate.forEach(
              items,
              item => {
                try {
                  this.removeAlarmsForItem(item);
                  this.addAlarmsForItem(item);
                } catch (e) {
                  console.error("Promise was rejected: " + e);
                  this.mLoadedCalendars[calendar.id] = true;
                  this.mObservers.notify("onAlarmsLoaded", [calendar]);
                  reject(e);
                }
              },
              () => {
                resolve();
              }
            );
          });
        }

        // The calendar has been loaded, so until now, onLoad events can be ignored.
        this.mLoadedCalendars[calendar.id] = true;

        // Notify observers that the alarms for the calendar have been loaded.
        this.mObservers.notify("onAlarmsLoaded", [calendar]);
      })
    );
  },

  initAlarms(aCalendars) {
    // Purge out all alarm timers belonging to the refreshed/loaded calendars
    this.disposeCalendarTimers(aCalendars);

    // Purge out all alarms from dialog belonging to the refreshed/loaded calendars
    for (const calendar of aCalendars) {
      this.mLoadedCalendars[calendar.id] = false;
      this.mObservers.notify("onRemoveAlarmsByCalendar", [calendar]);
    }

    // Total refresh similar to startup.  We're going to look for
    // alarms +/- 1 month from now.  If someone sets an alarm more than
    // a month ahead of an event, or doesn't start Thunderbird
    // for a month, they'll miss some, but that's a slim chance
    const start = nowUTC();
    const until = start.clone();
    start.month -= Ci.calIAlarmService.MAX_SNOOZE_MONTHS;
    until.month += Ci.calIAlarmService.MAX_SNOOZE_MONTHS;
    this.findAlarms(aCalendars, start, until);
  },

  alarmFired(aItem, aAlarm) {
    if (
      !aItem.calendar.getProperty("suppressAlarms") &&
      !aItem.calendar.getProperty("disabled") &&
      aItem.getProperty("STATUS") != "CANCELLED"
    ) {
      this.mObservers.notify("onAlarm", [aItem, aAlarm]);
    }
  },

  get isLoading() {
    for (const calId in this.mLoadedCalendars) {
      // The calendar may have been unregistered since it was recorded as
      // loading, in which case it no longer counts as loading.
      const calendar = cal.manager.getCalendarById(calId);
      if (!calendar) {
        continue;
      }
      // We need to exclude calendars which failed to load explicitly, to
      // prevent the alarm dialog staying open after dismissing all
      // alarms if there is a network calendar that failed to load.
      const currentStatus = calendar.getProperty("currentStatus");
      if (!this.mLoadedCalendars[calId] && Components.isSuccessCode(currentStatus)) {
        return true;
      }
    }
    return false;
  },
};

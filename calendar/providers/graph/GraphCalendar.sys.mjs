/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { cal } from "resource:///modules/calendar/calUtils.sys.mjs";
import { CalAttendee } from "resource:///modules/CalAttendee.sys.mjs";
import { CalEvent } from "resource:///modules/CalEvent.sys.mjs";
import { MailServices } from "resource:///modules/MailServices.sys.mjs";

const lazy = {};
ChromeUtils.defineLazyGetter(lazy, "log", () => {
  return console.createInstance({
    logModule: "calendar",
    maxLogLevel: "Warn",
    maxLogLevelPref: "calendar.loglevel",
  });
});

/**
 * Parses a Graph date and its time zone.
 *
 * @param {string} value - The Graph `dateTime` value.
 * @param {string} timeZone - A time zone recognized by the calendar time zone
 *   service, such as a Windows or IANA identifier.
 * @param {boolean} isAllDay - Whether or not the event is an all day event.
 * @returns {calIDateTime} The parsed date and time.
 * @throws {Components.Exception} If the date or time zone is unsupported.
 */
function graphDateTime(value, timeZone, isAllDay) {
  const zone = cal.timezoneService.getTimezone(timeZone);
  // Accept YYYY-MM-DDTHH:mm:ss, optional fractional seconds, and an optional
  // Z or numeric offset. The parser drops fractional seconds.
  if (
    !zone ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value)
  ) {
    throw new Components.Exception("Invalid Graph date or time zone", Cr.NS_ERROR_INVALID_ARG);
  }
  const date = cal.dtz.fromRFC3339(value, zone);
  if (!date) {
    throw new Components.Exception(`Invalid Graph date: ${value}`, Cr.NS_ERROR_INVALID_ARG);
  }

  date.isDate = isAllDay;
  if (date.isDate) {
    date.timezone = cal.dtz.floating;
  }

  return date;
}

const SYNC_TOKEN_METADATA_KEY = "graph-sync-state-token";

/**
 * The description/body of an event in a Graph calendar.
 *
 * This class is used to synchronize changes that originated locally and are
 * shared with a `GraphCalendar` in the form of `calIItemBase` objects. As per
 * their documentation, these objects do not differentiate between events that
 * have an HTML description and events that only have a text one (if no HTML
 * description is available, the text description is converted to HTML).
 * Therefore, in this direction, we're always working with HTML descriptions,
 * and the `contentType` getter always return `ContentTypeHTML`.
 */
class GraphEventDescription {
  QueryInterface = ChromeUtils.generateQI(["IGraphEventDescription"]);

  #content;

  constructor(content) {
    this.#content = content;
  }

  /**
   * The string representation of the event description.
   *
   * @type {string}
   * @readonly
   */
  get content() {
    return this.#content;
  }

  /**
   * The description's content type.
   */
  get contentType() {
    return Ci.IGraphEventDescription.ContentTypeHTML;
  }
}

/**
 * GraphCalendar class implementing calICalendar
 */
export class GraphCalendar extends cal.provider.BaseClass {
  QueryInterface = ChromeUtils.generateQI(["calICalendar", "calIChangeLog", "IGraphCalendar"]);

  /**
   * @type {calICalendar}
   */
  #memoryCalendar;

  /**
   * @type {GraphCalendarObserver}
   */
  #observer;

  #offlineStorage;

  /**
   * @type {calIOperation | null}
   */
  #syncOperation;

  #syncStateToken;

  /**
   * Constructor for GraphCalendar.
   */
  constructor() {
    super();
    this.initProviderBase();
    this.#memoryCalendar = null;
    this.#observer = null;
    this.#syncOperation = null;
    this.syncStateToken = "";
    this.resetMemoryCalendar();
  }

  /**
   * Get the preferred underlying calendar to apply operations to.
   *
   * @returns {calICalendar}
   */
  get backingCalendar() {
    return this.#offlineStorage || this.#memoryCalendar;
  }

  resetMemoryCalendar() {
    this.#memoryCalendar = Cc["@mozilla.org/calendar/calendar;1?type=memory"].createInstance(
      Ci.calICalendar
    );

    this.#memoryCalendar.superCalendar = this;
    this.#observer = new GraphCalendarObserver(this);
    this.#memoryCalendar.addObserver(this.#observer); // XXX Not removed
  }

  get memoryCalendar() {
    return this.#memoryCalendar;
  }

  get username() {
    return this.getProperty("username");
  }

  set username(username) {
    this.setProperty("username", username);
  }

  get location() {
    return this.getProperty("location");
  }

  set location(location) {
    this.setProperty("location", location);
  }

  get syncStateToken() {
    return this.#syncStateToken;
  }

  /**
   * @param {string} token
   */
  set syncStateToken(token) {
    this.#syncStateToken = token;
    this.offlineStorage?.setMetaData(SYNC_TOKEN_METADATA_KEY, token);
  }

  get offlineStorage() {
    return this.#offlineStorage;
  }

  /**
   * @param {calISyncWriteCalendar} offlineStorage
   */
  set offlineStorage(offlineStorage) {
    this.#offlineStorage = offlineStorage;
    this.#syncStateToken = offlineStorage.getMetaData(SYNC_TOKEN_METADATA_KEY) || "";
  }

  resetLog() {
    this.syncStateToken = "";
    this.#offlineStorage?.deleteMetaData(SYNC_TOKEN_METADATA_KEY);
  }

  /**
   * Get the calendar type.
   *
   * @returns {string}
   */
  get type() {
    return "graph";
  }

  /**
   * Get the provider ID.
   *
   * @returns {string}
   */
  get providerID() {
    return null;
  }

  /**
   * Get the super calendar.
   *
   * @returns {calICalendar}
   */
  get superCalendar() {
    return this;
  }

  set superCalendar(_value) {}

  /**
   * Get whether refresh is supported.
   *
   * @returns {boolean}
   */
  get canRefresh() {
    return !this.#offlineStorage;
  }

  /**
   * Get scheduling support.
   *
   * @returns {boolean}
   */
  get supportsScheduling() {
    return false;
  }

  /**
   * Get scheduling support object.
   *
   * @returns {calISchedulingSupport}
   */
  getSchedulingSupport() {
    throw new Components.Exception("getSchedulingSupport", Cr.NS_ERROR_NOT_IMPLEMENTED);
  }

  /**
   * Add an item to the calendar.
   *
   * @param {calIItemBase} item - Item to add
   * @returns {Promise<calIItemBase>}
   */
  async addItem(item) {
    return this.adoptItem(item.clone());
  }

  /**
   * Adopt an item (without cloning).
   *
   * @param {calIItemBase} item - Item to adopt. It should be safe to assume
   *   that the item is new and results from a previous clone, and can be safely
   *   edited in place.
   * @returns {Promise<calIItemBase>}
   */
  async adoptItem(item) {
    const client = MailServices.protocolClient
      .getClient("graph", this.location, this.username)
      .QueryInterface(Ci.IGraphCalendarClient);
    const listener = new EventCreateListener();

    // We represent time zone values for all day events internally as
    // "floating", so we'll just put them in the local time zone for Graph.
    // Additionally, according to
    // https://learn.microsoft.com/en-us/graph/api/resources/event?view=graph-rest-1.0#properties
    // Graph requires "start, and endtime must be set to midnight and be in the
    // same time zone." Note that Graph also accepts a simple date string for
    // all day events, which is what toString will return for an all day date
    // time.
    if (item.startDate.isDate || item.endDate.isDate) {
      // Setting isDate automatically sets H:M:S to 0:0:0.
      item.startDate.isDate = item.endDate.isDate = true;
      // If it results in a less than one day event, make it a
      // single day event.
      if (item.endDate.compare(item.startDate) <= 0) {
        const endDate = item.startDate.clone();
        endDate.day += 1;
        item.endDate = endDate;
      }
      item.startDate.timezone = item.endDate.timezone = cal.dtz.defaultTimezone;
    }

    const attendeeEmailAddresses = [];
    const attendeeCommonNames = [];
    const attendeeTypes = [];

    for (const attendee of item.getAttendees({})) {
      attendeeEmailAddresses.push(cal.email.removeMailTo(attendee.id));
      attendeeCommonNames.push(attendee.commonName || "");
      attendeeTypes.push(mapAttendeeRole(attendee.role));
    }

    client.createCalendarEvent(
      this.id,
      item.title,
      item.startDate.toString(),
      item.startDate.timezone.toString(),
      item.endDate.toString(),
      item.endDate.timezone.toString(),
      item.startDate.isDate,
      new GraphEventDescription(item.descriptionHTML),
      attendeeEmailAddresses,
      attendeeCommonNames,
      attendeeTypes,
      listener
    );
    const newIds = await listener.getNewIds();
    if (newIds.length != 1) {
      throw new Components.Exception(
        `Unexpected number of created IDs: ${newIds.length}`,
        Cr.NS_ERROR_UNEXPECTED
      );
    }
    item.id = newIds[0];
    this.backingCalendar.addItem(item);
    return item;
  }

  /**
   * Modify an existing item.
   *
   * @param {calIItemBase} _newItem - New item version
   * @param {calIItemBase} _oldItem - Old item version
   * @returns {Promise<calIItemBase>}
   */
  async modifyItem(_newItem, _oldItem) {
    throw new Components.Exception("modifyItem", Cr.NS_ERROR_NOT_IMPLEMENTED);
  }

  /**
   * Delete an item.
   *
   * @param {calIItemBase} _item - Item to delete
   * @returns {Promise<void>}
   */
  async deleteItem(_item) {
    throw new Components.Exception("deleteItem", Cr.NS_ERROR_NOT_IMPLEMENTED);
  }

  /**
   * Get a single item by ID.
   *
   * @param {string} id - Item UID
   * @returns {Promise<calIItemBase|null>}
   */
  async getItem(id) {
    return await this.backingCalendar.getItem(id);
  }

  /**
   * Get items with filters.
   *
   * @param {number} itemFilter - Filter flags
   * @param {number} count - Max items to return
   * @param {calIDateTime} rangeStart - Range start time
   * @param {calIDateTime} rangeEnd - Range end time (exclusive)
   * @returns {ReadableStream<calIItemBase>}
   */
  getItems(itemFilter, count, rangeStart, rangeEnd) {
    return this.backingCalendar.getItems(itemFilter, count, rangeStart, rangeEnd);
  }

  /**
   * Get items as array.
   *
   * @param {number} itemFilter - Filter flags
   * @param {number} count - Max items to return
   * @param {calIDateTime} rangeStart - Range start time
   * @param {calIDateTime} rangeEndEx - Range end time (exclusive)
   * @returns {Promise<Array<calIItemBase>>}
   */
  async getItemsAsArray(itemFilter, count, rangeStart, rangeEndEx) {
    return this.backingCalendar.getItemsAsArray(itemFilter, count, rangeStart, rangeEndEx);
  }

  /**
   * Refresh the calendar.
   *
   * @returns {calIOperation}
   */
  refresh() {
    return this.replayChangesOn(null);
  }

  /**
   * @param {calIGenericOperationListener | null} changeLogListener
   * @returns {calIOperation}
   */
  replayChangesOn(changeLogListener) {
    if (this.#syncOperation?.isPending) {
      this.#syncOperation.addListener(changeLogListener);
      return this.#syncOperation;
    }

    const client = MailServices.protocolClient
      .getClient("graph", this.location, this.username)
      .QueryInterface(Ci.IGraphCalendarClient);
    const listener = new EventSyncListener(this);
    listener.addListener(changeLogListener);
    this.#syncOperation = listener;
    this.startBatch();

    try {
      client.syncCalendarEvents(this.id, listener, this.syncStateToken);
    } catch (error) {
      listener.onComplete(error?.result ?? Cr.NS_ERROR_FAILURE);
    }
    return listener;
  }

  /**
   * Notify this calendar that a refresh has completed.
   *
   * @param {number} status - A Components.results result
   * @param {*} errorDetail - Error information to pass to
   *   `notifyOperationComplete`
   * @param {bool} notifyOnLoad - Whether the observer's `onLoad` should be
   *   invoked here; false if it will be handled elsewhere
   */
  notifyRefreshComplete(status, errorDetail, notifyOnLoad) {
    this.#syncOperation = null;
    this.notifyOperationComplete(null, status, Ci.calIOperationListener.GET, null, errorDetail);

    if (notifyOnLoad) {
      this.#observer.onLoad(this);
    }
  }
}

class EventSyncListener extends cal.data.OperationGroup {
  QueryInterface = ChromeUtils.generateQI(["IGraphCalendarEventListener", "calIOperation"]);

  #calendar = null;

  /**
   * Resolves after all the queued changes for this sync have finished.
   *
   * @type {Promise<void>}
   */
  #pendingChanges = Promise.resolve();

  /**
   * Stores the first error encountered as #pendingChanges apply. Once set,
   * prevents further changes from attempting.
   */
  #pendingError = null;

  /**
   * The sync state token from this sync. This isn't committed back to the
   * calendar until the local operations have all succeeded.
   *
   * @type {string | null}
   */
  #nextSyncStateToken = null;

  /**
   * Additional listeners that will need to be notified of completion.
   *
   * @type {Set<calIGenericOperationListener>}
   */
  #additionalListeners = new Set();

  constructor(calendar) {
    super();
    this.#calendar = calendar;
  }

  #queueChange(callback) {
    this.#pendingChanges = this.#pendingChanges.then(async () => {
      if (this.#pendingError) {
        return;
      }

      try {
        await callback();
      } catch (error) {
        if (!this.#pendingError) {
          this.#pendingError = error;
        }
      }
    });
  }

  /**
   * Handle the presence of a calendar event.
   *
   * The arrays represent attributes of a single object and must be
   * of the same length.
   *
   * @param {string} id
   * @param {string} title
   * @param {string} startDateTime
   * @param {string} endDateTime
   * @param {string} startTimeZone
   * @param {string} endTimeZone
   * @param {boolean} isAllDay
   * @param {string[]} attendeeEmailAddresses
   * @param {string[]} attendeeCommonNames
   * @param {string[]} attendeeResponseStatuses
   * @param {string[]} attendeeTypes
   * @param {IGraphEventDescription} description
   */
  onEventPresent(
    id,
    title,
    startDateTime,
    endDateTime,
    startTimeZone,
    endTimeZone,
    isAllDay,
    attendeeEmailAddresses,
    attendeeCommonNames,
    attendeeResponseStatuses,
    attendeeTypes,
    description
  ) {
    this.#queueChange(async () => {
      const oldEvent = await this.#calendar.backingCalendar.getItem(id);
      const newEvent = oldEvent?.clone() ?? new CalEvent();
      newEvent.id = id;
      newEvent.title = title;
      newEvent.startDate = graphDateTime(startDateTime, startTimeZone, isAllDay);
      newEvent.endDate = graphDateTime(endDateTime, endTimeZone, isAllDay);

      if (
        ![attendeeCommonNames, attendeeResponseStatuses, attendeeTypes].every(
          a => a.length === attendeeEmailAddresses.length
        )
      ) {
        throw new Components.Exception("Attendee data length mismatch", Cr.NS_ERROR_UNEXPECTED);
      }

      newEvent.removeAllAttendees();

      for (const [email, commonName, status, type] of Iterator.zip([
        attendeeEmailAddresses,
        attendeeCommonNames,
        attendeeResponseStatuses,
        attendeeTypes,
      ])) {
        const newAttendee = new CalAttendee();
        newAttendee.id = email;
        newAttendee.commonName = commonName;
        newAttendee.role = mapGraphType(type);
        newAttendee.participationStatus = mapGraphResponseStatus(status);
        newEvent.addAttendee(newAttendee);
      }

      if (description.contentType == Ci.IGraphEventDescription.ContentTypeHTML) {
        newEvent.descriptionHTML = description.content;
      } else {
        newEvent.descriptionText = description.content;
      }

      if (oldEvent) {
        await this.#calendar.backingCalendar.modifyItem(newEvent, oldEvent);
      } else {
        await this.#calendar.backingCalendar.addItem(newEvent);
      }
    });
  }

  onEventDeleted(id) {
    this.#queueChange(async () => {
      const eventToDelete = await this.#calendar.backingCalendar.getItem(id);
      if (eventToDelete) {
        await this.#calendar.backingCalendar.deleteItem(eventToDelete);
      }
      // No else/error case, to be more lenient with items deleted in prior
      // partially successful syncs that are being retried.
    });
  }

  onSyncStateTokenChanged(syncStateToken) {
    this.#nextSyncStateToken = syncStateToken;
  }

  onComplete(status) {
    // Do the pending work in an async context.
    void this.#finish(status).catch(error => {
      lazy.log.error("Unexpected rejection from Graph sync #finish", error);
    });
  }

  async #finish(status) {
    let finalStatus = status;
    let errorDetail = null;

    if (!Components.isSuccessCode(status) && !this.#pendingError) {
      this.#pendingError = { result: status, message: "protocol handler encountered an error" };
    }

    try {
      await this.#pendingChanges;
      if (this.#pendingError) {
        throw this.#pendingError;
      }

      if (Components.isSuccessCode(status)) {
        if (!this.#nextSyncStateToken) {
          throw new Components.Exception(
            "Successful delta sync without a delta link",
            Cr.NS_ERROR_UNEXPECTED
          );
        }
        this.#calendar.syncStateToken = this.#nextSyncStateToken;
      }
    } catch (error) {
      finalStatus = error.result || Cr.NS_ERROR_FAILURE;
      errorDetail = error;
    }

    this.#calendar.endBatch();
    this.notifyCompleted(finalStatus);

    try {
      this.#calendar.notifyRefreshComplete(
        finalStatus,
        errorDetail,
        this.#additionalListeners.size == 0
      );
    } catch (error) {
      lazy.log.error("Failed to notify Graph refresh listener", error);
    }

    for (const listener of this.#additionalListeners) {
      try {
        listener.onResult(this, finalStatus);
      } catch (error) {
        lazy.log.error("Failed to notify Graph replay listener", error);
      }
    }
  }

  cancel(_status) {
    // No-op; the Rust implementation doesn't currently support cancellation.
  }

  /**
   * Adds an additional listener that will be notified on completion.
   *
   * @param {calIGenericOperationListener | null} listener
   */
  addListener(listener) {
    if (listener) {
      this.#additionalListeners.add(listener);
    }
  }
}

/**
 * Listener class to manage a promise associated with the Graph client callback
 * structure.
 *
 * @implements {IExchangeSimpleOperationListener}
 */
class EventCreateListener {
  QueryInterface = ChromeUtils.generateQI(["IExchangeSimpleOperationListener"]);

  /**
   * The promise that will resolve when the callback completes.
   *
   * @type {Promise<string[]>}
   */
  #promise;

  /**
   * The promise resolve callback.
   */
  #resolve;

  constructor() {
    const { promise, resolve } = Promise.withResolvers();
    this.#promise = promise;
    this.#resolve = resolve;
  }

  /**
   * Notify that the operation was successful.
   *
   * @param {string[]} newIds
   * @param {*} _useLegacyFallback
   */
  onOperationSuccess(newIds, _useLegacyFallback) {
    this.#resolve(newIds);
  }

  /**
   * Wait until the new IDs have been created and return them.
   *
   * @returns {string[]}
   */
  async getNewIds() {
    return await this.#promise;
  }
}

/**
 * @implements {calIObserver}
 */
class GraphCalendarObserver {
  #calendar = null;

  constructor(calendar) {
    this.#calendar = calendar;
  }

  onStartBatch(aCalendar) {
    this.#calendar.observers.notify("onStartBatch", [aCalendar]);
  }

  onEndBatch(aCalendar) {
    this.#calendar.observers.notify("onEndBatch", [aCalendar]);
  }

  onLoad(aCalendar) {
    this.#calendar.observers.notify("onLoad", [aCalendar]);
  }

  onAddItem(aItem) {
    this.#calendar.observers.notify("onAddItem", [aItem]);
  }

  onModifyItem(aNewItem, aOldItem) {
    this.#calendar.observers.notify("onModifyItem", [aNewItem, aOldItem]);
  }

  onDeleteItem(aDeletedItem) {
    this.#calendar.observers.notify("onDeleteItem", [aDeletedItem]);
  }

  onError(_aCalendar, aErrNo, aMessage) {
    this.#calendar.readOnly = true;
    this.#calendar.notifyError(aErrNo, aMessage);
  }

  onPropertyChanged(aCalendar, aName, aValue, aOldValue) {
    this.#calendar.observers.notify("onPropertyChanged", [aCalendar, aName, aValue, aOldValue]);
  }

  onPropertyDeleting(aCalendar, aName) {
    this.#calendar.observers.notify("onPropertyDeleting", [aCalendar, aName]);
  }
}

/**
 * Map from Graph API response status strings to calIAttendee participation
 * status strings.
 *
 * @param {string} graphResponseStatus
 * @returns {string}
 */
function mapGraphResponseStatus(graphResponseStatus) {
  switch (graphResponseStatus) {
    case "none":
      return "NEEDS-ACTION";
    case "organizer":
    case "accepted":
      return "ACCEPTED";
    case "tentativelyAccepted":
      return "TENTATIVE";
    case "declined":
      return "DECLINED";
    case "notResponded":
    default:
      return "NEEDS-ACTION";
  }
}

/**
 * Map from Graph API attendee type strings to calIAttendee role strings.
 *
 * @param {string} graphType
 * @returns {string}
 */
function mapGraphType(graphType) {
  switch (graphType) {
    case "required":
      return "REQ-PARTICIPANT";
    case "optional":
      return "OPT-PARTICIPANT";
    default:
      return "NON-PARTICIPANT";
  }
}

/**
 * Map from calIAttendee role strings to Graph API attendee type strings.
 *
 * @param {string} attendeeRole
 * @returns {string}
 */
function mapAttendeeRole(attendeeRole) {
  switch (attendeeRole) {
    case "REQ-PARTICIPANT":
    case "CHAIR":
      return "required";
    case "OPT-PARTICIPANT":
      return "optional";
    default:
      return "resource";
  }
}

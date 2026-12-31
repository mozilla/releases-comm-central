/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { snapshotEventReminder } from "./calendar-event-reminder-data.mjs";
import {
  canChangeEventCalendar,
  canMoveCalendarEvent,
  snapshotCalendar,
} from "./calendar-event-calendar-options.mjs";
import { descriptionFromSource } from "./calendar-event-description-format.mjs";
import { getEventVideoUrl } from "./calendar-event-save-fields.mjs";
import { readRepeatRule } from "./calendar-event-repeat.mjs";

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

/**
 * The route attributes that identify one calendar event.
 *
 * @typedef {object} CalendarEventSourceIdentity
 * @property {string} calendarId - The calendar ID.
 * @property {string} eventId - The event ID.
 * @property {?string} recurrenceId - The optional occurrence ID.
 */

/**
 * Serializable date and time data for an event snapshot.
 *
 * @typedef {object} CalendarEventDateTimeSnapshot
 * @property {string} icalString - The iCalendar date and time value.
 * @property {boolean} isDate - True for a date without a time.
 * @property {string} nativeTime - The exact microsecond time value.
 * @property {?string} timezoneId - The time zone ID, if one exists.
 * @property {string} [timezoneDefinition] - The iCalendar definition of a time
 *   zone absent from the shared time zone database.
 */

/**
 * The availability string options for an event snapshot.
 *
 * @typedef {"default"|"busy"|"free"} CalendarEventAvailability
 */

/**
 * The privacy string options for an event snapshot.
 *
 * @typedef {"default"|"datetime"|"private"} CalendarEventPrivacy
 */

/**
 * Serializable event fields for a dialog source session.
 *
 * @typedef {object} CalendarEventSourceEventSnapshot
 * @property {string} calendarId - The calendar ID.
 * @property {string} eventId - The event ID.
 * @property {?string} recurrenceId - The optional occurrence ID.
 * @property {?CalendarEventDateTimeSnapshot} start - The start data.
 * @property {?CalendarEventDateTimeSnapshot} end - The end data.
 * @property {CalendarEventRepeatRule|null} [recurrenceRule] - The repeat rule.
 *   Present with a null value if the event repeats using explicit dates only.
 * @property {string} title - The event title.
 * @property {CalendarEventAvailability} availability - The saved availability.
 * @property {CalendarEventPrivacy} privacy - The privacy set for the event.
 * @property {string[]} categories - A copy of all selected names, including
 *   names absent from category preferences.
 * @property {number} attachmentCount - Number of event attachments.
 * @property {string} description - The Description document as HTML.
 * @property {string} videoUrl - The URL of the video conference, or an empty
 *   string. A CONFERENCE property without FEATURE=VIDEO gives an empty string.
 * @property {string} location - The LOCATION text, or an empty string.
 * @property {CalendarEventAttendeeSnapshot[]} attendees - The event attendees.
 * @property {CalendarEventReminderSnapshot[]} reminders - The event reminders.
 * @property {?CalendarEventAttendeeSnapshot} organizer - The event organizer.
 */

/**
 * Serializable attendee data for an event snapshot.
 *
 * @typedef {object} CalendarEventAttendeeSnapshot
 * @property {string} id - The attendee ID.
 * @property {?string} commonName - The attendee's display name.
 * @property {?string} participationStatus - The attendee's response.
 */

/**
 * A copy of the loaded event data that Redux can store.
 * The dialog uses this snapshot to create its editable draft. Calendar
 * methods remain on the platform event returned alongside the snapshot.
 *
 * @typedef {object} CalendarEventSourceSnapshot
 * @property {CalendarEventSourceIdentity} identity - The route identity.
 * @property {CalendarEventSourceEventSnapshot} event - The event data.
 * @property {CalendarEventCalendarData} calendar - The source calendar ID and
 *   name copied when the event loads.
 * @property {boolean} canMoveCalendar - The result of the source permission
 *   checks when the event loads. Destination choices have separate checks.
 * @property {boolean} canChangeCalendar - True if the user can modify the loaded
 *   event and the event is neither an occurrence nor an invitation. Source
 *   calendar permission has separate checks.
 */

/**
 * An event and its serializable snapshot.
 *
 * @typedef {object} CalendarEventSource
 * @property {calIEvent} event - The platform event.
 * @property {CalendarEventSourceSnapshot} snapshot - The event snapshot.
 */

/**
 * A controlled error that identifies why an event source did not load.
 */
export class CalendarEventSourceError extends Error {
  /**
   * @param {string} code - The error code for callers.
   * @param {string} message - The error message.
   * @param {*} [cause] - The original error, if one exists.
   */
  constructor(code, message, cause = null) {
    super(message, cause ? { cause } : undefined);
    /**
     * The error code for callers.
     *
     * @type {string}
     */
    this.code = code;
  }
}

/**
 * Copies the date, time, and time zone into plain data for Redux.
 *
 * @param {?calIDateTime} dateTime - The Calendar date and time.
 * @returns {?CalendarEventDateTimeSnapshot} The copied value, or null if absent.
 */
export function snapshotDateTime(dateTime) {
  if (!dateTime) {
    return null;
  }

  const timezone = dateTime.timezone;
  const timezoneId = timezone?.tzid ?? null;
  const component =
    timezone && !cal.timezoneService.timezoneIds.includes(timezoneId)
      ? timezone.icalComponent
      : null;

  return {
    icalString: dateTime.icalString,
    isDate: dateTime.isDate,
    // nativeTime is a signed 64-bit microsecond value. Number can lose data.
    // BigInt cannot go in a JSON-compatible Redux snapshot. Keep the string.
    nativeTime: String(dateTime.nativeTime),
    timezoneId,
    ...(component && { timezoneDefinition: component.serializeToICS() }),
  };
}

/**
 * Copies attendee values into a plain object.
 *
 * @param {calIAttendee} attendee - The attendee or organizer.
 * @returns {CalendarEventAttendeeSnapshot} The copied attendee values.
 */
function snapshotAttendee(attendee) {
  return {
    id: attendee.id,
    commonName: attendee.commonName,
    participationStatus: attendee.participationStatus,
  };
}

/**
 * Returns copied event values and calendar data for the dialog state.
 *
 * The returned `identity` holds the IDs used to find the saved event.
 * The returned `event` values become the draft's starting values. The draft's
 * calendar can change while `identity` keeps the original IDs.
 *
 * Category names come from the event, not the available choices. Copying all
 * names preserves selections absent from preferences.
 *
 * The video URL comes from a CONFERENCE property whose FEATURE lists VIDEO.
 * Other conferences leave it empty.
 *
 * @param {CalendarEventSourceIdentity} identity - The route used to load the
 *   event, including the occurrence ID if present.
 * @param {calIEvent} event - The loaded event or occurrence.
 * @returns {CalendarEventSourceSnapshot} Copied values and the result of the
 *   source permission checks at the time of loading.
 */
function snapshotEvent(identity, event) {
  const recurrence = event.parentItem.recurrenceInfo;
  const alternateDescription = event.getPropertyParameter(
    "DESCRIPTION",
    "ALTREP"
  );
  const prefix = "data:text/html,";
  let descriptionHTML = "";

  if (alternateDescription?.startsWith(prefix)) {
    try {
      descriptionHTML = decodeURIComponent(
        alternateDescription.slice(prefix.length)
      );
    } catch {
      // Use DESCRIPTION when the ALTREP value cannot be decoded.
    }
  }

  const reminders = event.getAlarms().map(alarm => ({
    alarm,
    date: cal.alarms.calculateAlarmDate(event, alarm),
  }));
  reminders.sort((a, b) => {
    if (!a.date || !b.date) {
      return Number(!a.date) - Number(!b.date);
    }

    return b.date.compare(a.date);
  });

  return {
    identity: { ...identity },
    calendar: snapshotCalendar(event.calendar),
    canMoveCalendar: canMoveCalendarEvent(event),
    canChangeCalendar: canChangeEventCalendar(event),
    event: {
      calendarId: identity.calendarId,
      eventId: event.id,
      recurrenceId: event.recurrenceId
        ? String(event.recurrenceId.nativeTime)
        : null,
      start: snapshotDateTime(event.startDate),
      end: snapshotDateTime(event.endDate),
      ...(recurrence && { recurrenceRule: readRepeatRule(recurrence) }),
      title: event.title,
      availability: availabilityFromTransparency(event.getProperty("TRANSP")),
      privacy: privacyOptionFromEventPrivacy(event.getProperty("CLASS")),
      categories: [...event.getCategories()],
      attachmentCount: event.getAttachments().length,
      description: descriptionFromSource(
        descriptionHTML,
        event.descriptionText ?? ""
      ),
      videoUrl: getEventVideoUrl(event),
      location: event.getProperty("LOCATION") ?? "",
      attendees: event.getAttendees().map(snapshotAttendee),
      reminders: reminders.map(({ alarm }) => snapshotEventReminder(alarm)),
      organizer: event.organizer ? snapshotAttendee(event.organizer) : null,
    },
  };
}

/**
 * Returns the Availability choice for an iCalendar `TRANSP` value.
 *
 * @param {?string} transparency - The saved transparency or a calendar default.
 * @returns {CalendarEventAvailability} Default if the value is missing or
 *   unsupported.
 */
export function availabilityFromTransparency(transparency) {
  switch (String(transparency).toUpperCase()) {
    case "OPAQUE":
      return "busy";
    case "TRANSPARENT":
      return "free";
    default:
      return "default";
  }
}

/**
 * Returns a string based off of the calendar events privacy property for
 * the calendar event privacy select options.
 *
 * @param {?string} privacy - The saved privacy or a calendar default.
 * @returns {CalendarEventPrivacy} Default if the value is missing or
 *   unsupported.
 */
export function privacyOptionFromEventPrivacy(privacy) {
  switch (privacy) {
    case "CONFIDENTIAL":
      return "datetime";
    case "PRIVATE":
      return "private";
    default:
      return "default";
  }
}

/**
 * Load an event from route attributes shared by event dialogs.
 *
 * This function does not use dialog elements or Redux. A caller maps the
 * platform event before it puts event data in Redux.
 *
 * @param {CalendarEventSourceIdentity} identity
 * @returns {Promise<CalendarEventSource>}
 */
export async function loadCalendarEventSource(identity) {
  const { calendarId, eventId, recurrenceId } = identity;
  const calendar = cal.manager.getCalendarById(calendarId);
  if (!calendar) {
    throw new CalendarEventSourceError(
      "calendar-not-found",
      `No calendar found for ${calendarId}`
    );
  }

  let event;
  try {
    event = await calendar.getItem(eventId);
  } catch (error) {
    throw new CalendarEventSourceError(
      "event-load-failed",
      `Could not load ${eventId} from ${calendarId}`,
      error
    );
  }

  if (!event) {
    throw new CalendarEventSourceError(
      "event-not-found",
      `No event found for ${eventId}`
    );
  }
  if (!event.isEvent()) {
    throw new CalendarEventSourceError(
      "item-not-event",
      `${eventId} is not an event`
    );
  }

  if (recurrenceId !== null) {
    // Route attributes are strings, while nativeTime is a signed 64-bit
    // integer. Validate the representation before assigning it to the
    // platform object so malformed attributes report an identity error rather
    // than being folded into a generic loading failure.
    if (!/^-?\d+$/.test(recurrenceId)) {
      throw new CalendarEventSourceError(
        "invalid-recurrence-id",
        `Invalid recurrence ID for ${eventId}`
      );
    }

    const occurrenceId = cal.createDateTime();
    try {
      occurrenceId.nativeTime = recurrenceId;
    } catch (error) {
      throw new CalendarEventSourceError(
        "invalid-recurrence-id",
        `Invalid recurrence ID for ${eventId}`,
        error
      );
    }
    if (!occurrenceId.isValid) {
      throw new CalendarEventSourceError(
        "invalid-recurrence-id",
        `Invalid recurrence ID for ${eventId}`
      );
    }

    try {
      // nativeTime records an instant but loses the date form. An all-day date
      // has no time; a floating time has no time zone. Exception lookup uses
      // these forms in its key, so restore them from the source series first.
      const sourceDate = event.recurrenceStartDate;
      if (sourceDate) {
        occurrenceId.isDate = sourceDate.isDate;
        if (sourceDate.timezone.isFloating) {
          occurrenceId.timezone = sourceDate.timezone;
        }
      }

      const exception = event.recurrenceInfo?.getExceptionFor(occurrenceId);
      if (exception) {
        // An exception is an edited occurrence. Its recurrence ID still names
        // the original date even if the user moved its start. Load the stored
        // exception by that ID instead of searching by its new start time.
        event = exception;
      } else if (sourceDate?.compare(occurrenceId) == 0) {
        // Use the series start so the first occurrence keeps its time zone.
        event = event.recurrenceInfo?.getOccurrenceFor(sourceDate);
      } else {
        // getOccurrenceFor creates a proxy for any recurrence ID, including
        // IDs that the item's rules do not produce. Find the next real
        // occurrence instead, beginning just before the requested instant.
        const instantBeforeOccurrence = occurrenceId.clone();
        // Date-only arithmetic cannot represent one second before midnight.
        // Use a date-time cursor without changing the requested occurrence ID.
        instantBeforeOccurrence.isDate = false;
        instantBeforeOccurrence.addDuration(cal.createDuration("-PT1S"));
        event = event.recurrenceInfo?.getNextOccurrence(
          instantBeforeOccurrence
        );
        if (event?.recurrenceId?.compare(occurrenceId) != 0) {
          event = null;
        } else if (sourceDate && !sourceDate.timezone.isFloating) {
          // getNextOccurrence gives a rule occurrence the time zone of the
          // cursor, here UTC, without converting its time. Label it with the
          // time zone of the series. Converting the cursor instead is wrong
          // for some times on the day of a daylight saving change. An explicit
          // recurrence date keeps its own time zone, as in the calendar view.
          const isRuleOccurrence = event.parentItem.recurrenceInfo
            .getRecurrenceItems()
            .some(
              item =>
                item instanceof Ci.calIRecurrenceRule &&
                !item.isNegative &&
                item
                  .getNextOccurrence(sourceDate, instantBeforeOccurrence)
                  ?.compare(occurrenceId) == 0
            );
          if (isRuleOccurrence) {
            const seriesZoneId = event.recurrenceId.clone();
            seriesZoneId.timezone = sourceDate.timezone;
            if (seriesZoneId.compare(occurrenceId) == 0) {
              event =
                event.parentItem.recurrenceInfo.getOccurrenceFor(seriesZoneId);
            }
          }
        }
      }
    } catch (error) {
      throw new CalendarEventSourceError(
        "occurrence-load-failed",
        `Could not load the requested occurrence for ${eventId}`,
        error
      );
    }
    if (!event) {
      throw new CalendarEventSourceError(
        "occurrence-not-found",
        `No occurrence found for ${eventId}`
      );
    }
  }

  return { event, snapshot: snapshotEvent(identity, event) };
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * A recipient to a `GraphMessage`. Note that the structure of this class does
 * *not* match the structure of the `recipient` type from the Graph API.
 */
export class EmailAddress {
  /**
   * The recipient's name.
   *
   * @type {string}
   */
  name;

  /**
   * The recipient's email address.
   *
   * @type {string}
   */
  address;

  constructor(name, address) {
    this.name = name;
    this.address = address;
  }

  toJSON() {
    return {
      name: this.name,
      address: this.address,
    };
  }
}

/**
 * A message saved on a Graph server. Note that the structure of this class does
 * *not* match the structure of the `message` type from the Graph API, and is
 * not the type typically used to store actual messages for retrieval from the
 * server (that would be the `MockServer`'s `ItemInfo` type).
 */
export class GraphMessage {
  /**
   * The unique identifier for this message.
   *
   * @type {string}
   */
  id;

  /**
   * The message's Bcc recipients.
   *
   * @type {Array<EmailAddress>}
   */
  bccRecipients = [];

  /**
   * Whether the user has requested DSN (Delivery Status Notification) for this
   * message.
   *
   * @type {boolean}
   */
  dsnRequested = false;

  /**
   * The raw RFC822 content for this message.
   *
   * @type {string}
   */
  content;

  constructor(id, bccRecipients, dsnRequested, content) {
    this.id = id;
    this.bccRecipients = bccRecipients;
    this.dsnRequested = dsnRequested;
    this.content = content;
  }
}

/**
 * Data representation of a Graph API calendar attendee.
 *
 * See https://learn.microsoft.com/en-us/graph/api/resources/attendee?view=graph-rest-1.0
 */
export class GraphCalendarAttendee {
  /**
   * Identity information for the attendee.
   *
   * @type {EmailAddress}
   */
  emailAddress;
  /**
   * Acceptance status.
   *
   * @type {string}
   */
  status;
  /**
   * Participant type.
   *
   * @type {string}
   */
  type;

  /**
   * @param {EmailAddress} emailAddress
   * @param {string} status
   * @param {string} type
   */
  constructor(emailAddress, status, type) {
    this.emailAddress = emailAddress;
    this.status = status;
    this.type = type;
  }

  toJSON() {
    return {
      emailAddress: this.emailAddress.toJSON(),
      status: { response: this.status, time: "0001-01-01T00:00:00Z" },
      type: this.type,
    };
  }
}

/**
 * Graph's time representation.
 * See https://learn.microsoft.com/en-us/graph/api/resources/datetimetimezone?view=graph-rest-1.0
 *
 * @typedef {object} GraphDateTimeTimeZone
 * @property {string} dateTime
 * @property {string} timeZone
 */

/**
 * Representation of a calendar event body, which in Graph is represented as an
 * `ItemBody`.
 *
 * See
 * https://learn.microsoft.com/en-us/graph/api/resources/itembody?view=graph-rest-1.0
 */
export class GraphCalendarBody {
  /**
   * @type {string}
   */
  content;

  /**
   * The content type of the event's description. Must be either "text" or
   * "html".
   */
  contentType;

  /**
   * @param {string} content - The event's description.
   * @param {string} contentType - Either "text" or "html".
   */
  constructor(content, contentType) {
    this.content = content;
    this.contentType = contentType;
  }

  toJSON() {
    return {
      content: this.content,
      contentType: this.contentType,
    };
  }
}

/**
 * Graph's representation of a calendar event.
 */
export class GraphCalendarEvent {
  /**
   * Create an event.
   *
   * The date/time types should conform to the object structure
   * defined in
   * https://learn.microsoft.com/en-us/graph/api/resources/datetimetimezone?view=graph-rest-1.0
   *
   * @param {string} id - Graph ID (same space as message IDs)
   * @param {string} subject
   * @param {GraphDateTimeTimeZone} startDateTime
   * @param {GraphDateTimeTimeZone} endDateTime
   * @param {GraphCalendarAttendee[]} attendees
   * @param {GraphCalendarBody} body
   */
  constructor(
    id,
    subject,
    startDateTime,
    endDateTime,
    attendees = [],
    body = new GraphCalendarBody("", "html")
  ) {
    this.id = id;
    this.subject = subject;
    this.startDateTime = startDateTime;
    this.endDateTime = endDateTime;
    this.attendees = attendees;
    this.body = body;

    this.isAllDay = false;
  }

  toJSON() {
    return {
      "@odata.type": "#microsoft.graph.event",
      id: this.id,
      subject: this.subject,
      start: this.startDateTime,
      end: this.endDateTime,
      isAllDay: this.isAllDay,
      attendees: this.attendees.map(x => x.toJSON()),
      body: this.body.toJSON(),
    };
  }
}

/**
 * A simple class to hold the data associated with an HTTP response.
 */
export class HttpResponseData {
  constructor(
    statusCode,
    statusMessage,
    bodyContent = "",
    httpVersion = "1.1"
  ) {
    this.httpVersion = httpVersion;
    this.statusCode = statusCode;
    this.statusMessage = statusMessage;
    this.bodyContent = bodyContent;
  }
}

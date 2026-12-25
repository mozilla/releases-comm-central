/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { HttpServer } from "resource://testing-common/httpd.sys.mjs";

import {
  MockServer,
  RemoteFolder,
} from "resource://testing-common/mailnews/MockServer.sys.mjs";

import {
  EmailAddress,
  GraphCalendarAttendee,
  GraphCalendarBody,
  GraphCalendarEvent,
  GraphMessage,
  HttpResponseData,
} from "resource://testing-common/mailnews/GraphTypes.sys.mjs";

import { CommonUtils } from "resource://services-common/utils.sys.mjs";

import { SyntheticMessage } from "resource://testing-common/mailnews/MessageGenerator.sys.mjs";

/**
 * A mock server to mimic operations with Graph API.
 */
export class GraphServer extends MockServer {
  /**
   * The max number of folders to include in a single delta response.
   * Usually infinity, but can be lowered to test syncing that needs more than
   * one request.
   *
   * @type {number}
   */
  maxSyncItems = Infinity;

  /**
   * Number of upcoming delta requests containing a state token to reject with
   * 410 Gone. The first page of an initial sync is always unaffected.
   *
   * @type {number}
   */
  invalidateNextDeltaTokens = 0;

  /**
   * Number of upcoming requests to reject with 429 Too Many Requests.
   *
   * @type {number}
   */
  throttledResponses = 0;

  /**
   * The value, in seconds, of the `Retry-After` header to include in throttled
   * responses. If null, the header is omitted.
   *
   * @type {?number}
   */
  retryAfter = null;

  /**
   * The mock HTTP server to use to handle Graph requests.
   *
   * @type {HttpServer}
   * @name GraphServer.httpServer
   */
  #httpServer;

  /**
   * The username that must be supplied on requests to this server if HTTP
   * basic authentication is used.
   *
   * @type {string}
   * @name GraphServer.username
   * @private
   */
  #username;

  /**
   * The password that must be supplied on requests to this server if HTTP
   * basic authentication is used.
   *
   * @type {string}
   * @name GraphServer.password
   * @private
   */
  #password;

  /**
   * A network proxy to turn this HTTP server into an HTTPS server.
   *
   * @type {HttpsProxy}
   * @name EwsServer.httpsProxy
   * @private
   */
  #httpsProxy;

  /**
   * Certificate to use for HTTPS requests. See ServerTestUtils.getCertificate.
   *
   * @type {nsIX509Cert}
   * @name EwsServer.tlsCert
   * @private
   */
  #tlsCert;

  /**
   * The port for the server to listen on.
   *
   * @type {number}
   * @name GraphServer.listenPort
   * @private
   */
  #listenPort;

  /**
   * A map from message IDs to RFC822 message payloads.
   *
   * @type {Map<string, GraphMessage>}
   * @private
   */
  #createdMessagesById = new Map();

  /**
   * The latest `GraphMessage` sent. Similar to `lastSentMessage` except this
   * also includes metadata such as Bcc recipients, DSN, etc.
   *
   * @type {GraphMessage}
   * @name GraphServer.lastSentGraphMessage
   * @private
   */
  #lastSentGraphMessage = null;

  /**
   * A map from calendar event IDs to the event data.
   *
   * @type {Map<string, GraphCalendarEvent>}
   */
  #calendarEventsById = new Map();

  /**
   * The hostname to use when constructing context and link responses.
   *
   * Note: This may not match the listen hostname depending upon proxying.
   *
   * @type {string}
   */
  #apparentHostname = null;

  /**
   * The port to use when constructing context and link responses.
   *
   * Note: This may not match the listen port depending upon proxying.
   *
   * @type {number}
   */
  #apparentPort = -1;

  constructor({
    hostname,
    port,
    tlsCert,
    username = "user",
    password = "password",
    listenPort = -1,
  } = {}) {
    super();
    this.#httpServer = new HttpServer();
    this.#httpServer.registerPrefixHandler("/", (request, response) => {
      try {
        this.#dispatchResource(request, response);
      } catch (e) {
        console.error("Error when processing request:", e);
        throw e;
      }
    });
    if (hostname && port) {
      // Used by ServerTestUtils to make this server appear at hostname:port.
      // This doesn't mean the HTTP server is listening on that host and port.
      this.#httpServer.identity.add(
        port == 443 || port == 8443 ? "https" : "http",
        hostname,
        port
      );

      this.#apparentHostname = hostname;
      this.#apparentPort = port;
    }

    this.#tlsCert = tlsCert;
    this.#username = username;
    this.#password = password;
    this.#listenPort = listenPort;
    this.setRemoteFolders(this.getWellKnownFolders());
  }

  /**
   * Create a list of `RemoteFolder`s, representing well-known folders typically
   * synchronised first from an EWS server.
   *
   * @returns {RemoteFolder[]} A list of well-known folders.
   */
  getWellKnownFolders() {
    return [
      new RemoteFolder("root", null, "Root", "msgfolderroot"),
      new RemoteFolder("inbox", "root", "Inbox", "inbox"),
      new RemoteFolder("deleteditems", "root", "Deleted Items", "deleteditems"),
      new RemoteFolder("drafts", "root", "Drafts", "drafts"),
      new RemoteFolder("outbox", "root", "Outbox", "outbox"),
      new RemoteFolder("sentitems", "root", "Sent", "sentitems"),
      new RemoteFolder("junkemail", "root", "Junk", "junkemail"),
      new RemoteFolder("archive", "root", "Archives", "archive"),
    ];
  }

  /**
   * Start listening for requests.
   */
  start() {
    this.#httpServer.start(this.#listenPort);
    if (this.#tlsCert) {
      const { HttpsProxy } = ChromeUtils.importESModule(
        "resource://testing-common/mailnews/HttpsProxy.sys.mjs"
      );
      this.#httpsProxy = new HttpsProxy(
        this.#httpServer.identity.primaryPort,
        this.#tlsCert
      );
    }
  }

  /**
   * Stop listening for requests.
   */
  stop() {
    this.#httpServer.stop();
    this.#httpsProxy?.close();
  }

  /**
   * Return the port the server is listening on. This might not match the value
   * passed to the class constructor.
   */
  get port() {
    return this.#httpsProxy?.port ?? this.#httpServer.identity.primaryPort;
  }

  get lastSentGraphMessage() {
    return this.#lastSentGraphMessage;
  }

  /**
   * Add the given event to the calendar with the given ID.
   *
   * @param {string} calendarId - Graph ID of the calendar (same space as folder
   *   IDs)
   * @param {GraphCalendarEvent} calendarEvent
   */
  addCalendarEvent(calendarId, calendarEvent) {
    this.addItemToFolder(calendarEvent.id, calendarId, null);
    this.#calendarEventsById.set(calendarEvent.id, calendarEvent);
  }

  /**
   * Update the given (already existing) event.
   *
   * @param {GraphCalendarEvent} calendarEvent
   */
  updateCalendarEvent(calendarEvent) {
    const itemInfo = this.getItemInfo(calendarEvent.id);
    if (!itemInfo) {
      throw new Error(`Cannot find calendar event with ID ${calendarEvent.id}`);
    }

    this.#calendarEventsById.set(calendarEvent.id, calendarEvent);
    this.itemChanges.push({
      kind: "update",
      parentId: itemInfo.parentId,
      id: calendarEvent.id,
    });
  }

  /**
   * Delete the event with the given ID.
   *
   * @param {string} eventId
   */
  deleteCalendarEvent(eventId) {
    this.#calendarEventsById.delete(eventId);
    this.deleteItem(eventId);
  }

  /**
   * Attempts to fetch a calendar event with the given ID.
   *
   * @param {string} eventId
   * @returns {GraphCalendarEvent}
   */
  getCalendarEvent(eventId) {
    const item = this.#calendarEventsById.get(eventId);
    if (!item) {
      throw new Error(`Cannot find calendar event with ID ${eventId}`);
    }

    return item;
  }

  /**
   * Dispatch a request to the appropriate resource handler based on the
   * request API path and method.
   *
   * @param {nsIHttpRequest} request
   * @param {nsIHttpResponse} response
   */
  #dispatchResource(request, response) {
    // Try to read the value of the `Authorization` header.
    if (request.hasHeader("Authorization")) {
      const authorizationValue = request.getHeader("Authorization");

      if (authorizationValue.startsWith("Basic ")) {
        const [username, password] = atob(
          authorizationValue.substring(6)
        ).split(":");
        if (username != this.#username || password != this.#password) {
          response.setStatusLine("1.1", 401, "Unauthorized");
          response.setHeader("WWW-Authenticate", `Basic realm="test"`);
          return;
        }
      } else if (authorizationValue.startsWith("Bearer ")) {
        const token = authorizationValue.substring(7);
        const { OAuth2TestUtils } = ChromeUtils.importESModule(
          "resource://testing-common/mailnews/OAuth2TestUtils.sys.mjs"
        );
        if (!OAuth2TestUtils.validateToken(token, "test_mail")) {
          response.setStatusLine("1.1", 401, "Unauthorized");
          response.setHeader("WWW-Authenticate", `Basic realm="test"`);
          return;
        }
      }
    }

    if (this.throttledResponses > 0) {
      this.throttledResponses -= 1;
      response.setStatusLine("1.1", 429, "Too Many Requests");
      response.setHeader("Cache-Control", "no-store");
      if (this.retryAfter !== null) {
        response.setHeader("Retry-After", String(this.retryAfter));
      }
      return;
    }

    if (!request.path.startsWith("/v1.0")) {
      // Make sure all of the endpoints always include the version string. This
      // is to mimic what M365 does and catch nonconformance in testing.
      throw new Error(`Invalid API version in request: ${request.path}`);
    }

    // Strip the API version to get the actual resource path.
    const resourcePath = request.path.substring(5);

    if (resourcePath === "/$batch") {
      this.#handleBatchRequest(request, response);
    } else {
      this.#handleResourcePath(request, response, resourcePath);
    }
  }

  #handleResourcePath(request, response, resourcePath) {
    const method = request.method;
    const resourceQuery = request.queryString;
    const requestBody = CommonUtils.decodeUTF8(
      CommonUtils.readBytesFromInputStream(request.bodyInputStream)
    );

    const requestHeaders = new Map(
      [...request.headers].map(headerName => [
        headerName.data,
        request.getHeader(headerName.data),
      ])
    );
    const httpResponseData = this.#dispatchRequest(
      method,
      requestHeaders,
      resourcePath,
      resourceQuery,
      requestBody
    );
    response.setStatusLine(
      httpResponseData.httpVersion,
      httpResponseData.statusCode,
      httpResponseData.statusMessage
    );
    if (httpResponseData.statusCode == 410) {
      // Don't replay a cached invalidation.
      response.setHeader("Cache-Control", "no-store");
    }
    const responseBody = CommonUtils.encodeUTF8(httpResponseData.bodyContent);
    response.bodyOutputStream.write(responseBody, responseBody.length);
  }

  #handleBatchRequest(request, response) {
    const requestBody = CommonUtils.decodeUTF8(
      CommonUtils.readBytesFromInputStream(request.bodyInputStream)
    );
    const batchRequest = JSON.parse(requestBody);

    const responseJsonObject = {
      responses: [],
    };

    for (const batchRequestItem of batchRequest.requests) {
      const id = batchRequestItem.id;
      const method = batchRequestItem.method;
      const headers = new Map(Object.entries(batchRequestItem.headers));
      const path = batchRequestItem.url;
      const body = batchRequestItem.body;

      const itemResponseData = this.#dispatchRequest(
        method,
        headers,
        path,
        null,
        JSON.stringify(body)
      );

      let itemResponseJson;
      if (itemResponseData.bodyContent) {
        itemResponseJson = JSON.parse(itemResponseData.bodyContent);
      } else {
        itemResponseJson = null;
      }

      const batchResponseItem = {
        id,
        status: itemResponseData.statusCode,
        headers: {
          "content-type": "application/json",
        },
      };

      // Only add the body item if there is a json object to put there.
      if (itemResponseJson) {
        batchResponseItem.body = itemResponseJson;
      }

      responseJsonObject.responses.push(batchResponseItem);
    }

    response.setStatusLine("1.1", 200, "OK");
    const responseBody = CommonUtils.encodeUTF8(
      JSON.stringify(responseJsonObject)
    );
    response.bodyOutputStream.write(responseBody, responseBody.length);
  }

  /**
   * Dispatch a request to the appropriate handler.
   *
   * This method will collect user identification information (if provided) and
   * call handlers with the resource path with the user id information stripped
   * out.
   *
   * @param {string} requestMethod
   * @param {Map<string, string>} requestHeaders
   * @param {string} resourcePath
   * @param {string} resourceQuery
   * @param {string} requestBody
   * @returns {HttpResponseData} The response status code and content for the
   *   request.
   */
  #dispatchRequest(
    requestMethod,
    requestHeaders,
    resourcePath,
    resourceQuery,
    requestBody
  ) {
    const params = new URLSearchParams(resourceQuery);

    // Before invoking an actual handler, check if this is a delta request set
    // for invalidation.
    if (
      this.invalidateNextDeltaTokens > 0 &&
      (params.has("$deltatoken") || params.has("$skiptoken")) &&
      (resourcePath.endsWith("/delta") || resourcePath.endsWith("/delta()"))
    ) {
      this.invalidateNextDeltaTokens--;
      return new HttpResponseData(
        410,
        "Gone",
        JSON.stringify({
          error: {
            code: "syncStateNotFound",
            message: "The delta token is no longer valid.",
          },
        })
      );
    }

    // Try to find a handler that matches the method and path for the request.
    let responseJsonObject = {};
    let pathMatch;

    // Strip the user ID from the path, if it's there.
    const userIdPathRegex = /^\/users\/([a-zA-Z@.\-_]+)/;
    let userId = "";
    let operationPath = resourcePath;
    const idMatch = userIdPathRegex.exec(resourcePath);
    if (idMatch) {
      userId = idMatch[1];
      operationPath = operationPath.replace(idMatch[0], "");
    }

    switch (requestMethod) {
      case "GET":
        if (resourcePath === "/me") {
          // The /me path is the only one we access without an associated user ID.
          responseJsonObject = this.#me();
        } else if (operationPath === "/calendars") {
          responseJsonObject = this.#calendars();
        } else if (
          (pathMatch = /\/calendars\/([0-9a-zA-Z=]+)\/events\/delta/.exec(
            operationPath
          ))
        ) {
          const calendarId = pathMatch[1];
          responseJsonObject = this.#syncCalendarEvents(
            requestHeaders,
            userId,
            calendarId,
            resourceQuery
          );
        } else if (
          (pathMatch = /\/calendars\/([0-9a-zA-Z=]+)\/events/.exec(
            operationPath
          ))
        ) {
          const calendarId = pathMatch[1];
          responseJsonObject = this.#calendarEvents(calendarId);
        } else if (
          (pathMatch = /\/mailFolders\/([\w\-]+)\/messages\/delta/.exec(
            operationPath
          ))
        ) {
          const folderName = pathMatch[1];
          responseJsonObject = this.#syncFolderMessages(
            requestHeaders,
            userId,
            folderName,
            resourceQuery
          );
        } else if (
          (pathMatch = /\/mailFolders\('([\w\-]+)'\)\/messages\/delta/.exec(
            operationPath
          ))
        ) {
          const folderName = pathMatch[1];
          responseJsonObject = this.#syncFolderMessages(
            requestHeaders,
            userId,
            folderName,
            resourceQuery
          );
        } else if (operationPath === "/mailFolders/delta()") {
          responseJsonObject = this.#mailFoldersDelta(
            requestHeaders,
            userId,
            resourceQuery
          );
        } else if (operationPath.startsWith("/mailFolders/")) {
          responseJsonObject = this.#mailFolder(operationPath.substring(13));
        } else if (
          (pathMatch = /\/messages\/([0-9a-zA-Z_-]+)\/\$value/.exec(
            operationPath
          ))
        ) {
          const content = this.#messageMediaResource(pathMatch[1]);
          // This endpoint does not return a JSON object, so we can return
          // the content directly here.
          return content;
        }
        break;

      case "POST":
        if ((pathMatch = /\/calendars\/([0-9a-zA-Z=]+)/.exec(operationPath))) {
          const calendarId = pathMatch[1];
          return this.#createCalendarEvent(calendarId, requestBody);
        } else if (operationPath === "/messages") {
          responseJsonObject = this.#createMessage(requestBody);
        } else if (
          operationPath.startsWith("/messages") &&
          operationPath.endsWith("/send")
        ) {
          // `#sendMessage()` takes care of setting the necessary properties on
          // the response, so we should skip the body serialization part here.
          return this.#sendMessage(operationPath);
        } else if (
          operationPath.startsWith("/mailFolders") &&
          operationPath.endsWith("/move")
        ) {
          responseJsonObject = this.#moveFolder(operationPath, requestBody);
        } else if (
          operationPath.startsWith("/mailFolders") &&
          operationPath.endsWith("/copy")
        ) {
          responseJsonObject = this.#copyFolder(operationPath, requestBody);
        } else if (operationPath.startsWith("/mailFolders/")) {
          return this.#createFolder(operationPath.substring(13), requestBody);
        } else if (
          operationPath.startsWith("/messages") &&
          operationPath.endsWith("/move")
        ) {
          responseJsonObject = this.#moveMessages(operationPath, requestBody);
        } else if (
          operationPath.startsWith("/messages") &&
          operationPath.endsWith("/copy")
        ) {
          responseJsonObject = this.#copyMessages(operationPath, requestBody);
        }
        break;

      case "PATCH":
        if (operationPath.startsWith("/messages")) {
          responseJsonObject = this.#updateMessage(operationPath, requestBody);
        } else if (operationPath.startsWith("/mailFolders")) {
          responseJsonObject = this.#updateFolder(operationPath, requestBody);
        }
        break;

      case "DELETE":
        if (operationPath.startsWith("/mailFolders")) {
          this.#deleteFolder(operationPath);
          // There is no body, so we return 204 No Content to indicate success.
          return new HttpResponseData(204, "No Content");
        } else if (operationPath.startsWith("/messages")) {
          this.#deleteMessage(operationPath);
          // There is no body, so we return 204 No Content to indicate success.
          return new HttpResponseData(204, "No Content");
        }
        break;
    }

    // If we don't have a body to respond with, it likely means we've failed to
    // find a handler for our request.
    if (Object.keys(responseJsonObject).length === 0) {
      throw new Error(
        `Unexpected Graph resource: ${requestMethod} ${resourcePath}`
      );
    }

    return new HttpResponseData(200, "OK", JSON.stringify(responseJsonObject));
  }

  /**
   * Handle the GET /me resource.
   *
   * @returns {object}
   */
  #me() {
    return {
      businessPhones: ["+1 425 555 0109"],
      displayName: "Adele Vance",
      givenName: "Adele",
      jobTitle: "Retail Manager",
      mail: "AdeleV@contoso.com",
      mobilePhone: "+1 425 555 0109",
      officeLocation: "18/2111",
      preferredLanguage: "en-US",
      surname: "Vance",
      userPrincipalName: "AdeleV@contoso.com",
      id: "87d349ed-44d7-43e1-9a83-5f2406dee5bd",
    };
  }

  /**
   * Handle the GET /calendars resource.
   *
   * @returns {object}
   */
  #calendars() {
    return {
      "@odata.context": `${this.#apparentEndpoint}/v1.0/$metadata#me/calendars`,
      value: [
        {
          id: "AAMkAGI2TGuLAAA=",
          name: "New Calendar",
          color: "auto",
          changeKey: "nfZyf7VcrEKLNoU37KWlkQAAA0x0+w==",
          canShare: true,
          canViewPrivateItems: true,
          hexColor: "",
          canEdit: true,
          allowedOnlineMeetingProviders: ["teamsForBusiness"],
          defaultOnlineMeetingProvider: "teamsForBusiness",
          isTallyingResponses: true,
          isRemovable: false,
          owner: {
            name: "Samantha Booth",
            address: "samanthab@contoso.com",
          },
        },
      ],
    };
  }

  /**
   * Get calendar events.
   *
   * @param {string} _calendarId
   * @returns {object}
   */
  #calendarEvents(_calendarId) {
    return {
      value: [],
    };
  }

  /**
   * Handle GET /mailFolders/{mailFolderId}.
   *
   * @param {string} folderId
   * @returns {object}
   */
  #mailFolder(folderId) {
    const decodedFolderId = decodeURIComponent(folderId);

    return this.#folderToJSON(decodedFolderId);
  }

  /**
   * Handle POST /mailFolders/...
   *
   * @param {string} folderPath
   * @param {string} requestBody
   * @param {nsIHttpResponse} response
   * @returns {object}
   */
  #createFolder(folderPath, requestBody, response) {
    if (
      folderPath.endsWith("/childFolders") &&
      folderPath.split("/").length == 2
    ) {
      return this.#createChildFolder(
        folderPath.substring(0, folderPath.indexOf("/")),
        requestBody,
        response
      );
    }

    throw new Error(`Unexpected folder create path: ${folderPath}`);
  }

  /**
   * Handle POST /mailFolders/{mailFolderId}/childFolders.
   *
   * @param {string} parentFolderId
   * @param {string} requestBody
   *
   * @returns {HttpResponseData}
   */
  #createChildFolder(parentFolderId, requestBody) {
    const decodedParentId = decodeURIComponent(parentFolderId);
    const parentFolder =
      this.getDistinguishedFolder(decodedParentId) ||
      this.getFolder(decodedParentId);
    if (!parentFolder) {
      throw new Error(`Unexpected parent folder id: ${decodedParentId}`);
    }

    const requestJson = JSON.parse(requestBody);
    const folderName = requestJson.displayName;

    if (
      this.folders.find(
        f => f.parentId == decodedParentId && f.displayName == folderName
      )
    ) {
      return new HttpResponseData(
        409,
        "Conflict",
        JSON.stringify({
          error: {
            code: "ErrorFolderExists",
            message: `A folder with the specified name already exists., Could not create folder ${folderName}.`,
          },
        })
      );
    }

    const folderId = `created-folder-${this.folders.length}`;

    this.appendRemoteFolder(
      new RemoteFolder(folderId, parentFolder.id, folderName, null)
    );

    return new HttpResponseData(
      201,
      "Created",
      JSON.stringify({
        "@odata.context": `${this.#apparentEndpoint}/$metadata#users('me')/mailFolders/$entity`,
        id: folderId,
        displayName: folderName,
        parentFolderId: parentFolder.id,
      })
    );
  }

  /**
   * Handle GET /messages/{id}/$value
   *
   * @param {string} messageId The ID of the message.
   * @returns {string?} The message content.
   */
  #messageMediaResource(messageId) {
    const itemInfo = this.getItemInfo(messageId);
    if (!itemInfo) {
      return null;
    }

    const message = itemInfo.syntheticMessage;
    if (!message) {
      return null;
    }

    return new HttpResponseData(200, "OK", message.toMessageString());
  }

  /**
   * Handle POST /messages
   *
   * @param {string} requestBody
   * @returns {object}
   */
  #createMessage(requestBody) {
    // TODO: at some point we'll want to create messages in specific folders, in
    // which case we'll want to stop hardcoding the drafts folder here. This is
    // fine for now, since Graph defaults to that folder when none is provided.
    const draftFolder = this.folders.filter(
      folder => folder.distinguishedId == "drafts"
    )[0];

    // Create a new item, with an empty `SyntheticMessage`. The
    // `SyntheticMessage` is currently mostly used to hold metadata such as the
    // message's read status; it's fine to leave it empty since we're unlikely
    // to have any test that needs to retrieve a message created here via the
    // API (since it would have already been created locally at the same time).
    const newItemId = "created-item-" + this.itemsCreated;
    this.addItemToFolder(newItemId, draftFolder.id, new SyntheticMessage());
    this.itemsCreated += 1;

    const message = new GraphMessage(newItemId, [], false, atob(requestBody));

    this.#createdMessagesById.set(newItemId, message);

    // Note: returning only the ID and parent ID should be fine for now because
    // they're the only bits of the message we actually use, but in the future
    // we'll probably want to expand this response with more fields.
    return {
      id: newItemId,
      parentFolderId: draftFolder.id,
    };
  }

  /**
   * Handle PATCH /messages/{messageId}
   *
   * @param {string} resourcePath
   * @param {string} requestBody
   */
  #updateMessage(resourcePath, requestBody) {
    const messageId = resourcePath.split("/").at(-1);

    const parsedReq = JSON.parse(requestBody);

    // Fetch the corresponding message and update its metadata.
    const message = this.#createdMessagesById.get(messageId);

    // `GraphMessage.bccRecipients` defaults to an empty array, so we should
    // only update it if the request contains a non-empty array.
    if (parsedReq.bccRecipients) {
      for (const recipient of parsedReq.bccRecipients) {
        const bccRecipient = new EmailAddress(
          recipient.emailAddress.name,
          recipient.emailAddress.address
        );
        message.bccRecipients.push(bccRecipient);
      }
    }

    // `GraphMessage.dsnRequested` defaults to `false`, so we should only update
    // it if the request sets it to `true`.
    if (parsedReq.isDeliveryReceiptRequested) {
      message.dsnRequested = parsedReq.isDeliveryReceiptRequested;
    }

    // Set the read status if necessary, for which we need to get the relevant
    // `ItemInfo` (so we can access its `SyntheticMessage`).
    if (parsedReq.hasOwnProperty("isRead")) {
      const item = this.getItemInfo(messageId);
      item.syntheticMessage.metaState.read = parsedReq.isRead;
    }

    if (parsedReq.flag?.flagStatus) {
      const item = this.getItemInfo(messageId);
      item.syntheticMessage.metaState.graphFlagStatus =
        parsedReq.flag.flagStatus;
      item.syntheticMessage.metaState.flagged =
        parsedReq.flag.flagStatus == "flagged";
      this.itemChanges.push({
        kind: "update",
        parentId: item.parentId,
        id: messageId,
      });
    }

    // Note: returning only the ID should be fine for now because we don't
    // actually look at the response from this request (beyond basic things like
    // the HTTP status code), but in the future we'll probably want to expand
    // this response with more fields.
    return {
      id: messageId,
    };
  }

  /**
   * Handle PATCH /mailFolders/{mailFolderId}
   *
   * @param {string} resourcePath
   * @param {string} requestBody
   */
  #updateFolder(resourcePath, requestBody) {
    const folderId = resourcePath.split("/").at(-1);

    const parsedReq = JSON.parse(requestBody);

    const newName = parsedReq.displayName;

    this.renameFolderById(folderId, newName);

    return {
      id: folderId,
      displayName: newName,
    };
  }

  /**
   * Handle POST /messages/{messageId}/send
   *
   * Note that, unlike other handlers, this one sets the necessary properties on
   * the response directly.
   *
   * @param {string} requestPath
   *
   * @returns {Array<string|number>} The resulting HTTP status: version,
   *   status code, and message, in that order.
   */
  #sendMessage(requestPath) {
    const messageId = /\/messages\/(.+)\/send/.exec(requestPath)[1];

    const message = this.#createdMessagesById.get(messageId);
    if (!message) {
      return new HttpResponseData(404, "Not Found");
    }

    this.lastSentMessage = message.content;
    this.#lastSentGraphMessage = message;
    return new HttpResponseData(202, "Accepted");
  }

  /**
   * Check if the query string requests the extended property with the given ID.
   *
   * @param {string} queryString
   * @param {string} propId
   * @returns {boolean}
   */
  #requestsExtendedProperty(queryString, propId) {
    const params = new URLSearchParams(queryString);
    const expand = params.get("expand") ?? params.get("$expand");
    return (
      expand?.includes(
        `singleValueExtendedProperties($filter=id eq '${propId}')`
      ) ?? false
    );
  }

  /**
   * Adds any expanded single value extended properties from `itemId` requested
   * in `queryString` to `itemData`.
   *
   * Currently only supports size requests ("Integer 0x0E08").
   *
   * @param {object} itemData
   * @param {string} itemId
   * @param {string} queryString
   */
  #appendExpandedSingleValueExtendedProperties(itemData, itemId, queryString) {
    if (!this.#requestsExtendedProperty(queryString, "Integer 0x0E08")) {
      return;
    }

    const item = this.getItemInfo(itemId);
    let messageSize = null;
    messageSize = item.syntheticMessage.toMessageString().length;

    if (messageSize !== null) {
      itemData.singleValueExtendedProperties = [
        {
          id: "Integer 0xe08",
          value: `${messageSize}`,
        },
      ];
    }
  }

  /**
   * Handles GET /calendars/{calendarId}/events/delta
   *
   * @param {Map<string, string>} requestHeaders - The map of headers included
   *   in the request.
   * @param {string} userId
   * @param {string} calendarId
   * @param {string} queryString - The query parameters from the request.
   * @returns {object}
   */
  #syncCalendarEvents(requestHeaders, userId, calendarId, queryString) {
    return this.#handleDeltaRequest(requestHeaders, calendarId, queryString, {
      odataType: "event",
      itemToJSON: (_parentId, itemId) => this.#calendarEventsById.get(itemId),
      getChanges: (offset, calendar, maxItems) =>
        this.getChangesSince(offset, calendar, maxItems),
      deltaPath: `/users/${userId}/calendars/${calendarId}/events/delta`,
    });
  }

  /**
   * Handle GET /mailFolders/delta().
   *
   * @param {Map<string, string>} requestHeaders - The map of headers included
   *   in the request.
   * @param {string} userId
   * @param {string} queryString
   * @returns {object}
   */
  #mailFoldersDelta(requestHeaders, userId, queryString) {
    return this.#handleDeltaRequest(requestHeaders, null, queryString, {
      odataType: "mailFolder",
      itemToJSON: (_parentId, folderId) => this.#folderToJSON(folderId),
      getChanges: (offset, _parentId, maxItems) =>
        this.getFolderChangesSince(offset, maxItems),
      deltaPath: `/users/${userId}/mailFolders/delta()`,
    });
  }

  /**
   * Handles GET /mailFolders/{folderId}/delta
   *
   * @param {Map<string, string>} requestHeaders - The map of headers included
   *   in the request.
   * @param {string} userId
   * @param {string} folderName - The name of the folder to sync.
   * @param {string} queryString - The query parameters from the request.
   */
  #syncFolderMessages(requestHeaders, userId, folderName, queryString) {
    return this.#handleDeltaRequest(requestHeaders, folderName, queryString, {
      odataType: "message",
      itemToJSON: (parentId, itemId) => this.#messageToJSON(parentId, itemId),
      getChanges: (offset, parentId, maxItems) =>
        this.getChangesSince(offset, parentId, maxItems),
      deltaPath: `/user/${userId}/mailFolders('${folderName}')/messages/delta`,
    });
  }

  /**
   * Handles a delta request generically.
   *
   * @param {Map<string, string>} requestHeaders - The map of headers included
   *   in the request.
   * @param {?string} containerName - Name of the folder or calendar to sync, or
   *   null when syncing the folder hierarchy.
   * @param {string} queryString - The query parameters from the request.
   * @param {object} options
   * @param {string} options.odataType - The Graph type of the returned items.
   * @param {function(string, string):object} options.itemToJSON - Convert a
   *   parent ID and item ID to the item's Graph JSON representation.
   * @param {function(number, ?string, number):ChangePage} options.getChanges -
   *   Get a page of changes from the appropriate log.
   * @param {string} options.deltaPath - The path for continuation links.
   * @returns {object} - Object corresponding to JSON of the delta response.
   */
  #handleDeltaRequest(
    requestHeaders,
    containerName,
    queryString,
    { odataType, itemToJSON, getChanges, deltaPath }
  ) {
    const preferHeaderValue = requestHeaders.get("prefer");
    let maxPageSizeMatch;
    if (
      (maxPageSizeMatch = /odata\.maxpagesize=([0-9]+)/.exec(preferHeaderValue))
    ) {
      this.lastMaxMessagePageSize = parseInt(maxPageSizeMatch[1]);
    } else {
      this.lastMaxMessagePageSize = null;
    }

    const params = new URLSearchParams(queryString);
    let offset;
    if (params.has("$skiptoken")) {
      offset = parseInt(params.get("$skiptoken"));
    } else if (params.has("$deltatoken")) {
      offset = parseInt(params.get("$deltatoken"));
    } else {
      offset = 0;
    }

    const context = `${this.#apparentEndpoint}/$metadata#Collection(${odataType})`;

    const { changes, hasMore, nextOffset } = getChanges(
      offset,
      containerName,
      this.maxSyncItems
    );

    const page = [];
    for (const { kind, parentId, id } of changes) {
      // Graph doesn't differentiate between creation, update and read flag
      // updates, they all appear the same in delta responses.
      if (kind == "create" || kind == "update" || kind == "readflag") {
        const itemData = itemToJSON(parentId, id);
        if (
          odataType == "message" &&
          params.has("$select") &&
          !params.get("$select").split(",").includes("hasAttachments")
        ) {
          delete itemData.hasAttachments;
        }
        this.#appendExpandedSingleValueExtendedProperties(
          itemData,
          id,
          queryString
        );
        page.push(itemData);
      } else if (kind == "delete") {
        const itemData = {
          "@odata.type": `#microsoft.graph.${odataType}`,
          id,
          "@removed": { reason: "deleted" },
        };
        page.push(itemData);
      }
    }

    const result = {
      "@odata.context": context,
      value: page,
    };

    const nextParams = new URLSearchParams(params);
    nextParams.delete("$skiptoken");
    nextParams.delete("$deltatoken");
    nextParams.delete("skiptoken");
    nextParams.delete("deltatoken");
    const [tokenKey, odataKey] = hasMore
      ? ["$skiptoken", "@odata.nextLink"]
      : ["$deltatoken", "@odata.deltaLink"];
    nextParams.set(tokenKey, `${nextOffset}`);
    result[odataKey] = `${this.#apparentEndpoint}${deltaPath}?${nextParams}`;

    return result;
  }

  /**
   * Handle POST /messages/{messageId}/move
   *
   * @param {string} resourcePath
   * @param {string} requestBody
   */
  #moveMessages(resourcePath, requestBody) {
    // Extract the message ID, i.e. the second-to-last section of the path.
    const messageId = resourcePath.split("/").at(-2);

    const parsedReq = JSON.parse(requestBody);

    const folderId = parsedReq.DestinationId;
    if (!folderId) {
      dump(`${requestBody}\n`);
      throw new Error("missing destination ID for move");
    }

    const newId = this.moveItemToFolder(messageId, folderId);

    // Note: returning only the ID should be fine for now because that's the
    // only bit of the message we actually use, but in the future we'll probably
    // want to expand this response with more fields.
    return {
      id: newId,
    };
  }

  /**
   * Handle POST /messages/{messageId}/copy
   *
   * @param {string} resourcePath
   * @param {string} requestBody
   */
  #copyMessages(resourcePath, requestBody) {
    // Extract the message ID, i.e. the second-to-last section of the path.
    const messageId = resourcePath.split("/").at(-2);

    const parsedReq = JSON.parse(requestBody);

    const folderId = parsedReq.DestinationId;
    if (!folderId) {
      dump(`${requestBody}\n`);
      throw new Error("missing destination ID for move");
    }

    const newId = messageId + "_copy";
    const newMessage = this.getItemInfo(messageId).syntheticMessage.clone();
    this.addItemToFolder(newId, folderId, newMessage);

    // Note: returning only the ID should be fine for now because that's the
    // only bit of the message we actually use, but in the future we'll probably
    // want to expand this response with more fields.
    return {
      id: newId,
    };
  }

  /**
   * Handle POST /mailFolders/{folderId}/move
   *
   * @param {string} resourcePath
   * @param {string} requestBody
   */
  #moveFolder(resourcePath, requestBody) {
    // Extract the folder ID, i.e. the second-to-last section of the path.
    const folderId = resourcePath.split("/").at(-2);

    const parsedReq = JSON.parse(requestBody);

    const newParentFolderId = parsedReq.DestinationId;
    if (!folderId) {
      dump(`${requestBody}\n`);
      throw new Error("missing destination ID for move");
    }

    // Graph IDs are observed to not be stable during a move.
    const graphIsNotStable = false;
    const newId = this.reparentFolderById(
      folderId,
      newParentFolderId,
      graphIsNotStable
    );

    // Note: returning only the ID should be fine for now because that's the
    // only bit of the folder we actually use, but in the future we'll probably
    // want to expand this response with more fields.
    return {
      id: newId,
    };
  }
  /**
   * Handle POST /mailFolders/{folderId}/copy
   *
   * @param {string} resourcePath
   * @param {string} requestBody
   */
  #copyFolder(resourcePath, requestBody) {
    // Extract the folder ID, i.e. the second-to-last section of the path.
    const folderId = resourcePath.split("/").at(-2);

    const parsedReq = JSON.parse(requestBody);

    const newParentFolderId = parsedReq.DestinationId;
    if (!folderId) {
      dump(`${requestBody}\n`);
      throw new Error("missing destination ID for move");
    }

    const sourceFolder = this.getFolder(folderId);
    const newId = this.copyFolderToId(sourceFolder, newParentFolderId);

    // Note: returning only the ID should be fine for now because that's the
    // only bit of the folder we actually use, but in the future we'll probably
    // want to expand this response with more fields.
    return {
      id: newId,
    };
  }

  /**
   * Handle DELETE /mailFolders/{folderId}
   *
   * @param {string} resourcePath
   */
  #deleteFolder(resourcePath) {
    const folderId = resourcePath.split("/").at(-1);
    this.deleteRemoteFolderById(folderId);
  }

  /**
   * Handle DELETE /messages/{messageId}
   *
   * @param {string} resourcePath
   */
  #deleteMessage(resourcePath) {
    const messageId = resourcePath.split("/").at(-1);
    this.deleteItem(messageId);
  }

  /**
   * Handle POST /calendars/{calendarId}
   *
   * @param {string} calendarId
   * @param {string} requestBody
   * @returns {object}
   */
  #createCalendarEvent(calendarId, requestBody) {
    const parsedReq = JSON.parse(requestBody);

    // The graph documentation states that for all-day/multi-day events, the
    // start and end time must be set to midnight in the same time zone.
    if (
      parsedReq.isAllDay &&
      (!isMidnightDate(parsedReq.start.dateTime) ||
        !isMidnightDate(parsedReq.end.dateTime) ||
        parsedReq.start.timeZone != parsedReq.end.timeZone)
    ) {
      return new HttpResponseData(400, "Bad Request", "");
    }

    const newEvent = new GraphCalendarEvent(
      `create-event-${this.#calendarEventsById.size}`,
      parsedReq.subject,
      {
        dateTime: parsedReq.start.dateTime,
        timeZone: parsedReq.start.timeZone,
      },
      { dateTime: parsedReq.end.dateTime, timeZone: parsedReq.end.timezone },
      parsedReq.attendees.map(
        a =>
          new GraphCalendarAttendee(
            new EmailAddress(a.emailAddress.name, a.emailAddress.address),
            "none",
            a.type
          )
      ),
      new GraphCalendarBody(parsedReq.body.content, parsedReq.body.contentType)
    );

    newEvent.isAllDay = parsedReq.isAllDay;

    this.addCalendarEvent(calendarId, newEvent);

    return new HttpResponseData(
      201,
      "Created",
      JSON.stringify(newEvent.toJSON())
    );
  }

  get #apparentEndpoint() {
    const protocol =
      this.#apparentPort == 443 || this.#apparentPort == 8443
        ? "https"
        : "http";
    const port = this.#apparentPort > -1 ? this.#apparentPort : this.port;
    const hostname = this.#apparentHostname ?? "127.0.0.1";
    return `${protocol}://${hostname}:${port}/v1.0`;
  }

  /**
   * Helper to get a folder by its ID, and return an object structured the same
   * as its Graph JSON representation.
   *
   * @param {string} folderId
   * @returns {object}
   */
  #folderToJSON(folderId) {
    const folder =
      this.getDistinguishedFolder(folderId) ||
      this.folders.find(f => f.id == folderId);
    if (!folder) {
      throw new Error(`Unexpected folder id: ${folderId}`);
    }

    return {
      "@odata.context": `${this.#apparentEndpoint}/$metadata#users('me')/mailFolders/$entity`,
      id: folder.id,
      displayName: folder.displayName,
      parentFolderId: folder.parentId,
    };
  }

  /**
   * Helper to get a message and return an object structured the same as its
   * Graph JSON representation.
   *
   * @param {string} parentId
   * @param {string} itemId
   * @returns {object}
   */
  #messageToJSON(parentId, itemId) {
    const item = this.getItemInfo(itemId);
    const data = {
      "@odata.type": "#microsoft.graph.message",
      id: itemId,
      parentFolderId: parentId,
      internetMessageId: item.syntheticMessage.messageId,
      subject: item.syntheticMessage.subject,
      bodyPreview: item.syntheticMessage.bodyPart
        .toMessageString()
        .slice(0, 10),
      isRead: item.syntheticMessage.metaState.read,
      hasAttachments: item.syntheticMessage.metaState.hasAttachments,
      flag: {
        flagStatus:
          item.syntheticMessage.metaState.graphFlagStatus ??
          (item.syntheticMessage.metaState.flagged ? "flagged" : "notFlagged"),
      },
      toRecipients: syntheticRecipientsToGraph(item.syntheticMessage.to),
      ccRecipients: syntheticRecipientsToGraph(item.syntheticMessage.cc),
    };
    if (item.syntheticMessage.date) {
      data.sentDateTime = item.syntheticMessage.date.toISOString();
    }
    if (item.syntheticMessage.from) {
      data.sender = {
        emailAddress: new EmailAddress(
          item.syntheticMessage.from[0],
          item.syntheticMessage.from[1]
        ).toJSON(),
      };
    }
    return data;
  }
}

/**
 * Maps a list of recipients in a `SyntheticMessage` to an array with the
 * relevant structure from the Graph API. Each element of the resulting array is
 * an object, itself containing an `emailAddress` object, which has a `name` and
 * an `address`.
 *
 * @param {?string[][]} recipients - A single recipient (e.g. to or cc) from a
 *   `SyntheticMessage`, which is an array with the display name as the first
 *   element and the address as the second.
 * @returns {object[]} - The recipients formatted as expected in the Graph API.
 */
function syntheticRecipientsToGraph(recipients) {
  if (!recipients) {
    return [];
  }

  return recipients.map(recipientArray => {
    const recipient = new EmailAddress(recipientArray[0], recipientArray[1]);
    return { emailAddress: recipient.toJSON() };
  });
}

/**
 * Return true if, and only if a string represents a date.
 *
 * @param {string} s
 * @returns {boolean}
 */
function isMidnightDate(s) {
  const date = new Date(s);
  if (
    isNaN(date.valueOf()) ||
    date.getUTCHours() != 0 ||
    date.getUTCMinutes() != 0 ||
    date.getUTCSeconds() != 0
  ) {
    return false;
  }
  return true;
}

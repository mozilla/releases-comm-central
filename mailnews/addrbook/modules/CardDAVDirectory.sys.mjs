/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { SQLiteDirectory } from "resource:///modules/SQLiteDirectory.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  BANISHED_PROPERTIES: "resource:///modules/VCardUtils.sys.mjs",
  CardDAVUtils: "resource:///modules/CardDAVUtils.sys.mjs",
  NotificationCallbacks: "resource:///modules/CardDAVUtils.sys.mjs",
  OAuth2Module: "resource:///modules/OAuth2Module.sys.mjs",
  VCardProperties: "resource:///modules/VCardUtils.sys.mjs",
  VCardPropertyEntry: "resource:///modules/VCardUtils.sys.mjs",
  VCardUtils: "resource:///modules/VCardUtils.sys.mjs",
  clearInterval: "resource://gre/modules/Timer.sys.mjs",
  setInterval: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});

const PREFIX_BINDINGS = {
  card: "urn:ietf:params:xml:ns:carddav",
  cs: "http://calendarserver.org/ns/",
  d: "DAV:",
};
const NAMESPACE_STRING = Object.entries(PREFIX_BINDINGS)
  .map(([prefix, url]) => `xmlns:${prefix}="${url}"`)
  .join(" ");

const log = console.createInstance({
  logModule: "carddav.sync",
  maxLogLevel: "Warn",
  maxLogLevelPref: "carddav.sync.loglevel",
});

/**
 * Adds CardDAV sync to SQLiteDirectory.
 */
export class CardDAVDirectory extends SQLiteDirectory {
  /** nsIAbDirectory */

  init(uri) {
    super.init(uri);

    const serverURL = this._serverURL;
    if (serverURL) {
      // Google's server escapes values in ways that violate the vCard specs,
      // so we use this property to undo that when reading cards. Cards from
      // this directory inherit the same property. Google also enforces some
      // vCard 3.0-isms (or just fails badly if you don't provide exactly what
      // it wants), which is handled by carddav.vcard3 like any other server
      // that only accepts vCard 3.0.
      this._isGoogleCardDAV = serverURL.startsWith(
        "https://www.googleapis.com/"
      );
      if (this._isGoogleCardDAV) {
        this.setBoolValue("carddav.vcard3", true);
      }

      // If this directory is configured, start sync'ing with the server in 30s.
      // Don't do this immediately, as this code runs at start-up and could
      // impact performance if there are lots of changes to process.
      if (this.getIntValue("carddav.syncinterval", 30) > 0) {
        this._syncTimer = lazy.setTimeout(() => this.syncWithServer(), 30000);
      }
    }

    const uidsToSync = this.getStringValue("carddav.uidsToSync", "");
    this._uidsToSync = new Set(uidsToSync.split(" ").filter(Boolean));
    if (uidsToSync) {
      log.debug(`Retrieved list of cards to sync: ${uidsToSync}`);
    }

    const hrefsToRemove = this.getStringValue("carddav.hrefsToRemove", "");
    this._hrefsToRemove = new Set(hrefsToRemove.split(" ").filter(Boolean));
    if (hrefsToRemove) {
      log.debug(`Retrieved list of cards to remove: ${hrefsToRemove}`);
    }
  }
  async cleanUp() {
    await super.cleanUp();

    if (this._syncTimer) {
      lazy.clearInterval(this._syncTimer);
      this._syncTimer = null;
    }
  }

  get propertiesChromeURI() {
    return "chrome://messenger/content/addressbook/abCardDAVProperties.xhtml";
  }
  get dirType() {
    return Ci.nsIAbManager.CARDDAV_DIRECTORY_TYPE;
  }
  get supportsMailingLists() {
    return false;
  }

  addCard(card, withNewUID) {
    // Ideally, we'd not add the card until it was on the server, but we have
    // to return newCard synchronously.
    const newCard = super.addCard(card, withNewUID);
    this._sendCardToServer(newCard).catch(console.error);
    return newCard;
  }
  modifyCard(card) {
    // Well this is awkward. Because it's defined in nsIAbDirectory,
    // modifyCard must not be async, but we need to do async operations.
    const oldProperties = this.loadCardProperties(card.UID);
    const newCard = super.modifyCard(card);
    if (oldProperties.get("_vCard") != newCard.getProperty("_vCard", "")) {
      // Only send the card to server if the vCard changed.
      this._modifyCard(newCard);
    }
  }
  async _modifyCard(card) {
    try {
      await this._sendCardToServer(card);
    } catch (ex) {
      console.error(ex);
    }
  }
  deleteCards(cards) {
    super.deleteCards(cards);
    this._deleteCards(cards);
  }
  async _deleteCards(cards) {
    for (const card of cards) {
      try {
        await this._deleteCardFromServer(card);
      } catch (ex) {
        console.error(ex);
        break;
      }
    }

    for (const card of cards) {
      this._uidsToSync.delete(card.UID);
    }
    this._saveUidsToSync();
  }
  addMailList() {
    throw Components.Exception(
      "CardDAVDirectory does not implement addMailList",
      Cr.NS_ERROR_NOT_IMPLEMENTED
    );
  }
  setIntValue(name, value) {
    super.setIntValue(name, value);

    // Capture changes to the sync interval from the UI.
    if (name == "carddav.syncinterval") {
      this._scheduleNextSync();
    }
  }

  /** CardDAV specific */
  _syncInProgress = false;
  _syncTimer = null;

  get _serverURL() {
    return this.getStringValue("carddav.url", "");
  }
  get _syncToken() {
    return this.getStringValue("carddav.token", "");
  }
  set _syncToken(value) {
    this.setStringValue("carddav.token", value);
  }

  // Storing these lists when they change, rather than when the directory
  // shuts down, keeps them from outliving a directory that has been deleted
  // and being inherited by the next one with the same name.
  _saveUidsToSync() {
    this.setStringValue("carddav.uidsToSync", [...this._uidsToSync].join(" "));
  }
  _saveHrefsToRemove() {
    this.setStringValue(
      "carddav.hrefsToRemove",
      [...this._hrefsToRemove].join(" ")
    );
  }
  get _multigetBatchSize() {
    return Math.max(
      Services.prefs.getIntPref("carddav.multiget.batchSize", 500),
      1
    );
  }

  /**
   * Wraps CardDAVUtils.makeRequest, resolving path this directory's server
   * URL, and providing a mechanism to give a username and password specific
   * to this directory.
   *
   * @param {string} path - A path relative to the server URL.
   * @param {object} details - See CardDAVUtils.makeRequest.
   * @returns {Promise<object>} - See CardDAVUtils.makeRequest.
   */
  async _makeRequest(path, details = {}) {
    const serverURI = Services.io.newURI(this._serverURL);
    if (!this._isOnServer(path)) {
      throw Components.Exception(
        `Refusing to send a request for ${path} to a different server than ${serverURI.prePath}`,
        Cr.NS_ERROR_ABORT
      );
    }
    const uri = serverURI.resolve(path);
    const username = this.getStringValue("carddav.username", "");

    const callbacks = new lazy.NotificationCallbacks(username);
    details.callbacks = callbacks;

    details.userContextId =
      this._userContextId ?? lazy.CardDAVUtils.contextForUsername(username);

    let response;
    try {
      // Notify before resolving authentication. That reads from the login
      // manager, which can take a while, and the directory is already busy.
      Services.obs.notifyObservers(
        this,
        "addrbook-directory-request-start",
        this.UID
      );

      if (!("_oAuth" in this)) {
        for (const login of await Services.logins.searchLoginsAsync({
          origin: serverURI.prePath,
        })) {
          // If we have a saved login, it might be a Fastmail user with an app password,
          // in which case we want to use it for authentication instead of OAuth2.
          if (login.username == username) {
            this._oAuth = null; // Use this saved login instead of OAuth.
            break;
          }
        }
      }
      if (!("_oAuth" in this)) {
        const oAuth = new lazy.OAuth2Module();
        if (
          oAuth.initFromHostname(
            serverURI.host,
            username || this.UID,
            "carddav"
          )
        ) {
          this._oAuth = oAuth;
        } else {
          this._oAuth = null; // Prevents this block from running again.
        }
      }
      details.oAuth = this._oAuth;

      response = await lazy.CardDAVUtils.makeRequest(uri, details);
    } finally {
      Services.obs.notifyObservers(
        this,
        "addrbook-directory-request-end",
        this.UID
      );
    }
    if (callbacks.shouldSaveAuth) {
      // Save before checking the status: a 401 rejects in makeRequest.
      this.setStringValue("carddav.username", callbacks.authInfo?.username);
      await callbacks.saveAuth();
    }

    if (
      details.expectedStatuses &&
      !details.expectedStatuses.includes(response.status)
    ) {
      throw Components.Exception(
        `Incorrect response from server: ${response.status} ${response.statusText}`,
        Cr.NS_ERROR_FAILURE
      );
    }

    return response;
  }

  /**
   * Checks that a path or URL, resolved against this directory's server URL,
   * has the same origin as the server URL. Anything else must not be
   * requested, as the server's credentials would go with the request.
   *
   * @param {string} href
   * @returns {boolean}
   */
  _isOnServer(href) {
    const serverURL = new URL(this._serverURL);
    return URL.parse(href, serverURL)?.origin == serverURL.origin;
  }

  /**
   * Makes sure an href from the server refers to this directory's server.
   * Some servers (e.g. behind a proxy) give URLs with a different origin, of
   * which only the path is used.
   *
   * @param {string} href
   * @returns {?string} The href, or null if it is not a valid URL.
   */
  _toServerHref(href) {
    const serverURL = new URL(this._serverURL);
    const url = URL.parse(href, serverURL);
    if (!url) {
      return null;
    }
    if (url.origin == serverURL.origin) {
      return href;
    }
    return url.pathname + url.search;
  }

  /**
   * Gets or creates the path for storing this card on the server. Cards that
   * already exist on the server have this value in the _href property.
   *
   * @param {nsIAbCard} card
   * @returns {string}
   */
  _getCardHref(card) {
    let href = this._toServerHref(card.getProperty("_href", ""));
    if (href) {
      return href;
    }
    href = Services.io.newURI(this._serverURL).resolve(`${card.UID}.vcf`);
    return new URL(href).pathname;
  }

  _multigetRequest(hrefsToFetch) {
    log.debug(`Making a multiget request for ${hrefsToFetch.length} cards`);
    hrefsToFetch = hrefsToFetch.map(
      href => `      <d:href>${xmlEncode(href)}</d:href>`
    );
    const data = `<?xml version="1.0" encoding="utf-8"?>
    <card:addressbook-multiget ${NAMESPACE_STRING}>
      <d:prop>
        <d:getetag/>
        <card:address-data/>
      </d:prop>
      ${hrefsToFetch.join("\n")}
    </card:addressbook-multiget>`;

    return this._makeRequest("", {
      method: "REPORT",
      body: data,
      headers: {
        Depth: 1,
      },
      expectedStatuses: [207],
    });
  }

  /**
   * Performs a multiget request for the provided hrefs, and adds each response
   * to the directory, adding or modifying as necessary.
   *
   * @param {string[]} hrefsToFetch - The href of each card to be requested.
   */
  async _fetchAndStore(hrefsToFetch) {
    if (!hrefsToFetch.length) {
      return;
    }

    const response = await this._multigetRequest(hrefsToFetch);

    const cardsToAdd = [];
    for (const { href, properties } of this._readResponse(response.dom)) {
      if (!properties) {
        continue;
      }

      const etag = properties.querySelector("getetag")?.textContent;
      const vCard = normalizeLineEndings(
        properties.querySelector("address-data")?.textContent
      );

      const abCard = lazy.VCardUtils.vCardToAbCard(vCard);
      abCard.setProperty("_etag", etag);
      abCard.setProperty("_href", href);

      if (!this.cards.has(abCard.UID)) {
        cardsToAdd.push(abCard);
      } else if (this.loadCardProperties(abCard.UID).get("_etag") != etag) {
        super.modifyCardInternal(abCard);
      }
    }
    if (cardsToAdd.length > 25) {
      // Don't make observers work too hard, especially if the book is
      // currently displayed in the address book tab.
      await super.bulkAddCardsInternal(cardsToAdd);
    } else {
      for (const abCard of cardsToAdd) {
        super.addCardInternal(abCard);
      }
    }
  }

  /**
   * Reads a multistatus response, yielding once for each response element.
   *
   * @param {Document} dom - as returned by CardDAVUtils.makeRequest.
   * @yields {object} - An object representing a single <response> element
   *     from the document:
   *     - href, the href of the object represented
   *     - notFound, if a 404 status applies to this response
   *     - properties, the <prop> element, if any, containing properties
   *         of the object represented
   */
  _readResponse = function* (dom) {
    if (!dom || dom.documentElement.localName != "multistatus") {
      throw Components.Exception(
        `Expected a multistatus response, but didn't get one`,
        Cr.NS_ERROR_FAILURE
      );
    }

    let warned = false;
    for (const r of dom.querySelectorAll("response")) {
      const response = {
        href: r.querySelector("href")?.textContent,
      };
      if (response.href) {
        const href = this._toServerHref(response.href);
        if (!href) {
          continue;
        }
        if (href != response.href && !warned) {
          log.warn(
            `${response.href} is not on this server, using only the paths of such hrefs.`
          );
          warned = true;
        }
        response.href = href;
      }

      const responseStatus = r.querySelector("response > status");
      if (responseStatus?.textContent.startsWith("HTTP/1.1 404")) {
        response.notFound = true;
        yield response;
        continue;
      }

      for (const p of r.querySelectorAll("response > propstat")) {
        const status = p.querySelector("propstat > status").textContent;
        if (status == "HTTP/1.1 200 OK") {
          response.properties = p.querySelector("propstat > prop");
        }
      }

      yield response;
    }
  };

  /**
   * Converts the card to a vCard and performs a PUT request to store it on the
   * server. Then immediately performs a GET request ensuring the local copy
   * matches the server copy. Stores the card in the database on success.
   *
   * @param {nsIAbCard} card
   * @returns {boolean} true if the PUT request succeeded without conflict,
   *   false if there was a conflict.
   * @throws {Error} if the server responded with anything other than a
   *   success or conflict status code.
   */
  async _sendCardToServer(card) {
    const cardHref = this._getCardHref(card);
    const requestDetails = {
      method: "PUT",
      contentType: "text/vcard",
    };

    await this._queryServerVCardSupportLevel();

    const vCard = card.getProperty("_vCard", "");
    if (
      this.getBoolValue("carddav.vcard3", false) ||
      /^VERSION:3\.0\r?$/im.test(vCard)
    ) {
      const vCardProperties = lazy.VCardProperties.fromVCard(vCard);
      if (!vCardProperties) {
        throw new Error(`Invalid vCard: ${vCard}`);
      }
      if (vCardProperties.getFirstValue("version") == "4.0") {
        convertToVCard3(vCardProperties);
      }
      convertValueTypes(vCardProperties);
      addPlaceholderYears(vCardProperties);
      addPhotoTypes(vCardProperties);
      // There must be an `N` property, even if empty. See RFC 2426, section
      // 3.1.2.
      if (!vCardProperties.getFirstEntry("n")) {
        vCardProperties.addValue("n", ["", "", "", "", ""]);
      }
      requestDetails.body = vCardProperties.toVCard();
    } else {
      requestDetails.body = vCard;
    }

    let response;
    try {
      log.debug(`Sending ${cardHref} to server.`);
      response = await this._makeRequest(cardHref, requestDetails);
    } catch (ex) {
      Services.obs.notifyObservers(this, "addrbook-directory-sync-failed");
      this._uidsToSync.add(card.UID);
      this._saveUidsToSync();
      throw ex;
    }

    if (response.status >= 400) {
      throw Components.Exception(
        `Sending card to the server failed, response was ${response.status} ${response.statusText}`,
        Cr.NS_ERROR_FAILURE
      );
    }

    // At this point we *should* be able to make a simple GET request and
    // store the response. But Google moves the data (fair enough) without
    // telling us where it went (c'mon, really?). Fortunately a multiget
    // request at the original location works.

    response = await this._multigetRequest([cardHref]);

    for (const { href, properties } of this._readResponse(response.dom)) {
      if (!properties) {
        continue;
      }

      const etag = properties.querySelector("getetag")?.textContent;
      const responseCard = normalizeLineEndings(
        properties.querySelector("address-data")?.textContent
      );

      const abCard = lazy.VCardUtils.vCardToAbCard(responseCard);
      abCard.setProperty("_etag", etag);
      abCard.setProperty("_href", href);

      // Copy properties that the server doesn't know about.
      const excluded = [
        "_vCard",
        "_etag",
        "_href",
        "LastModifiedDate",
        ...lazy.BANISHED_PROPERTIES,
      ];
      for (const [key, value] of this.loadCardProperties(abCard.UID)) {
        if (!excluded.includes(key)) {
          abCard.setProperty(key, value);
        }
      }

      if (abCard.UID == card.UID) {
        super.modifyCard(abCard);
      } else {
        // Add a property so the UI can work out if it's still displaying the
        // old card and respond appropriately.
        abCard.setProperty("_originalUID", card.UID);
        super.addCard(abCard);
        super.deleteCards([card]);
      }
    }
  }

  /**
   * Deletes card from the server.
   *
   * @param {nsIAbCard|string} cardOrHRef
   */
  async _deleteCardFromServer(cardOrHRef) {
    let href;
    if (typeof cardOrHRef == "string") {
      href = cardOrHRef;
    } else {
      href = cardOrHRef.getProperty("_href", "");
    }
    href = this._toServerHref(href);
    if (!href) {
      return;
    }

    try {
      log.debug(`Removing ${href} from server.`);
      await this._makeRequest(href, { method: "DELETE" });
    } catch (ex) {
      Services.obs.notifyObservers(this, "addrbook-directory-sync-failed");
      this._hrefsToRemove.add(href);
      this._saveHrefsToRemove();
      throw ex;
    }
  }

  /**
   * Set up a repeating timer for synchronisation with the server. The timer's
   * interval is defined by pref, set it to 0 to disable sync'ing altogether.
   */
  _scheduleNextSync() {
    if (this._syncTimer) {
      lazy.clearInterval(this._syncTimer);
      this._syncTimer = null;
    }

    const interval = this.getIntValue("carddav.syncinterval", 30);
    if (interval <= 0) {
      return;
    }

    this._syncTimer = lazy.setInterval(
      () => this.syncWithServer(false),
      interval * 60000
    );
  }

  /**
   * Get a map of all known cards, indexed by their hrefs. The map's values
   * are objects containing the UID and etag of the card. The returned map is
   * not updated when cards change, so it should not be stored.
   *
   * @returns {Map<string, object>}
   */
  _getCardsByHref() {
    const cardsByHref = new Map();
    for (const [uid, properties] of this.cards) {
      const href = this._toServerHref(properties.get("_href") ?? "");
      if (href) {
        cardsByHref.set(href, {
          uid,
          etag: properties.get("_etag"),
        });
      }
    }
    return cardsByHref;
  }

  /**
   * Get all cards on the server and add them to this directory.
   *
   * This is usually used for the initial population of a directory, but it
   * can also be used for a complete re-sync.
   */
  async fetchAllFromServer() {
    log.log("Fetching all cards from the server.");
    this._syncInProgress = true;

    try {
      const data = `<propfind xmlns="${PREFIX_BINDINGS.d}" ${NAMESPACE_STRING}>
        <prop>
          <resourcetype/>
          <getetag/>
          <cs:getctag/>
        </prop>
      </propfind>`;

      let response = await this._makeRequest("", {
        method: "PROPFIND",
        body: data,
        headers: {
          Depth: 1,
        },
        expectedStatuses: [207],
      });

      // A map of all existing hrefs and etags. If the etag for an href matches
      // what we already have, we won't fetch it.
      const currentHrefs = this._getCardsByHref();

      const hrefsToFetch = [];
      for (const { href, properties } of this._readResponse(response.dom)) {
        if (
          !properties ||
          properties.querySelector("resourcetype collection")
        ) {
          continue;
        }

        const cardByHref = currentHrefs.get(href);
        currentHrefs.delete(href);

        const etag = properties.querySelector("getetag")?.textContent;
        if (etag && cardByHref?.etag == etag) {
          continue;
        }

        hrefsToFetch.push(href);
      }

      // Delete any existing cards we didn't see. They're not on the server so
      // they shouldn't be on the client.
      if (currentHrefs.size > 0) {
        super.deleteCards(
          Array.from(currentHrefs.values(), cardByHref =>
            this.getCard(cardByHref.uid)
          )
        );
      }

      // Fetch any cards we don't already have, or that have changed.
      while (hrefsToFetch.length) {
        response = await this._multigetRequest(
          hrefsToFetch.splice(0, this._multigetBatchSize)
        );

        const abCards = [];

        for (const { href, properties } of this._readResponse(response.dom)) {
          if (!properties) {
            continue;
          }

          const etag = properties.querySelector("getetag")?.textContent;
          const vCard = normalizeLineEndings(
            properties.querySelector("address-data")?.textContent
          );

          try {
            const abCard = lazy.VCardUtils.vCardToAbCard(vCard);
            abCard.setProperty("_etag", etag);
            abCard.setProperty("_href", href);
            if (abCard.UID && this.cards.has(abCard.UID)) {
              super.modifyCard(abCard);
            } else {
              abCards.push(abCard);
            }
          } catch (ex) {
            log.error(`Error parsing: ${vCard}`);
            console.error(ex);
          }
        }

        await this.bulkAddCardsInternal(abCards);
      }

      await this._getSyncToken();

      log.log("Sync with server completed successfully.");
      Services.obs.notifyObservers(this, "addrbook-directory-synced");

      this._scheduleNextSync();
    } finally {
      this._syncInProgress = false;
    }
  }

  /**
   * Begin a sync operation. This function will decide which sync protocol to
   * use based on the directory's configuration. It will also (re)start the
   * timer for the next synchronisation unless told not to.
   *
   * @param {boolean} shouldResetTimer
   */
  async syncWithServer(shouldResetTimer = true) {
    if (this._syncInProgress || !this._serverURL) {
      return;
    }

    log.log("Performing sync with server.");
    this._syncInProgress = true;

    try {
      // First perform all pending removals. We don't want to have deleted cards
      // reappearing when we sync.
      for (const href of this._hrefsToRemove) {
        await this._deleteCardFromServer(href);
      }
      this._hrefsToRemove.clear();
      this._saveHrefsToRemove();

      // Now update any cards that were modified while not connected to the
      // server. A card deleted since then has nothing to send, and getCard
      // would hand us an empty one.
      for (const uid of this._uidsToSync) {
        const card = this.getCard(uid);
        if (card.getProperty("_vCard", "")) {
          await this._sendCardToServer(card);
        }
      }
      this._uidsToSync.clear();
      this._saveUidsToSync();

      if (this._syncToken) {
        await this.updateAllFromServerV2();
      } else {
        await this.updateAllFromServerV1();
      }
    } catch (ex) {
      log.error("Sync with server FAILED.", ex);
      throw ex;
    } finally {
      if (shouldResetTimer) {
        this._scheduleNextSync();
      }
      this._syncInProgress = false;
    }
  }

  /**
   * Compares cards in the directory with cards on the server, and updates the
   * directory to match what is on the server.
   */
  async updateAllFromServerV1() {
    const data = `<propfind xmlns="${PREFIX_BINDINGS.d}" ${NAMESPACE_STRING}>
      <prop>
        <resourcetype/>
        <getetag/>
        <cs:getctag/>
      </prop>
    </propfind>`;

    const response = await this._makeRequest("", {
      method: "PROPFIND",
      body: data,
      headers: {
        Depth: 1,
      },
      expectedStatuses: [207],
    });

    const hrefMap = new Map();
    for (const { href, properties } of this._readResponse(response.dom)) {
      if (
        !properties ||
        !properties.querySelector("resourcetype") ||
        properties.querySelector("resourcetype collection")
      ) {
        continue;
      }

      const etag = properties.querySelector("getetag").textContent;
      hrefMap.set(href, etag);
    }

    const cardMap = new Map();
    const hrefsToFetch = [];
    const cardsToDelete = [];
    for (const card of this.childCards) {
      const href = this._toServerHref(card.getProperty("_href", ""));
      const etag = card.getProperty("_etag", "");

      if (!href || !etag) {
        // Not sure how we got here. Ignore it.
        continue;
      }
      cardMap.set(href, card);
      if (hrefMap.has(href)) {
        if (hrefMap.get(href) != etag) {
          // The card was updated on server.
          hrefsToFetch.push(href);
        }
      } else {
        // The card doesn't exist on the server.
        cardsToDelete.push(card);
      }
    }

    for (const href of hrefMap.keys()) {
      if (!cardMap.has(href)) {
        // The card is new on the server.
        hrefsToFetch.push(href);
      }
    }

    if (cardsToDelete.length) {
      super.deleteCardsInternal(cardsToDelete);
    }

    while (hrefsToFetch.length) {
      await this._fetchAndStore(
        hrefsToFetch.splice(0, this._multigetBatchSize)
      );
    }

    log.log("Sync with server completed successfully.");
    Services.obs.notifyObservers(this, "addrbook-directory-synced");
  }

  /**
   * Asks the server which vCard versions it accepts, once per session, and
   * sets carddav.vcard3 to whether it announces vCard 3.0 but not 4.0. Google
   * always gets vCard 3.0, so isn't asked. Concurrent calls share the same
   * request. If the request fails, the next call tries again.
   *
   * RFC 6352 says that if the property is absent, only vCard 3.0 is accepted,
   * but we keep the current setting then: some servers that don't have the
   * property (e.g. SOGo) accept vCard 4.0 just fine.
   *
   * @see RFC 6352, section 6.2.2
   * @returns {Promise<void>}
   */
  async _queryServerVCardSupportLevel() {
    if (this._isGoogleCardDAV) {
      return;
    }
    this._serverVCardSupportLevelQuery ??=
      this._fetchServerVCardSupportLevel().catch(ex => {
        log.warn("Checking supported address data FAILED.", ex);
        this._serverVCardSupportLevelQuery = null;
      });
    await this._serverVCardSupportLevelQuery;
  }

  async _fetchServerVCardSupportLevel() {
    const data = `<propfind xmlns="${PREFIX_BINDINGS.d}" ${NAMESPACE_STRING}>
      <prop>
        <card:supported-address-data/>
      </prop>
    </propfind>`;

    const response = await this._makeRequest("", {
      method: "PROPFIND",
      body: data,
      headers: {
        Depth: 0,
      },
    });
    if (response.status != 207) {
      return;
    }

    for (const { properties } of this._readResponse(response.dom)) {
      // RFC 6352 names the element "address-data-type", but some servers
      // (e.g. DAViCal) wrongly name it "address-data".
      const types = Array.from(
        properties?.querySelector("supported-address-data")?.children ?? []
      ).filter(t =>
        ["address-data-type", "address-data"].includes(t.localName)
      );
      // Missing attributes default to text/vcard version 3.0, per
      // RFC 6352, section 6.2.2.
      const versions = types
        .filter(
          t =>
            (t.getAttribute("content-type") ?? "text/vcard").toLowerCase() ==
            "text/vcard"
        )
        .map(t => t.getAttribute("version") ?? "3.0");
      if (!versions.length) {
        continue;
      }
      const isVCard3 = versions.includes("3.0") && !versions.includes("4.0");
      if (isVCard3 != this.getBoolValue("carddav.vcard3", false)) {
        log.log(
          isVCard3
            ? "Server only supports vCard 3.0."
            : "Server supports vCard 4.0."
        );
        this.setBoolValue("carddav.vcard3", isVCard3);
      }
      return;
    }
  }

  /**
   * Retrieves the current sync token from the server.
   *
   * @see RFC 6578
   */
  async _getSyncToken() {
    log.log("Fetching new sync token");

    const data = `<propfind xmlns="${PREFIX_BINDINGS.d}" ${NAMESPACE_STRING}>
      <prop>
        <displayname/>
        <cs:getctag/>
        <sync-token/>
      </prop>
    </propfind>`;

    const response = await this._makeRequest("", {
      method: "PROPFIND",
      body: data,
      headers: {
        Depth: 0,
      },
    });

    if (response.status == 207) {
      for (const { properties } of this._readResponse(response.dom)) {
        const token = properties?.querySelector("prop sync-token");
        if (token) {
          this._syncToken = token.textContent;
          return;
        }
      }
    }

    this._syncToken = "";
  }

  /**
   * Gets a list of changes on the server since the last call to getSyncToken
   * or updateAllFromServerV2, and updates the directory to match what is on
   * the server.
   *
   * @see RFC 6578
   */
  async updateAllFromServerV2() {
    const syncToken = this._syncToken;
    if (!syncToken) {
      throw new Components.Exception("No sync token", Cr.NS_ERROR_UNEXPECTED);
    }

    const data = `<sync-collection xmlns="${
      PREFIX_BINDINGS.d
    }" ${NAMESPACE_STRING}>
      <sync-token>${xmlEncode(syncToken)}</sync-token>
      <sync-level>1</sync-level>
      <prop>
        <getetag/>
        <card:address-data/>
      </prop>
    </sync-collection>`;

    const response = await this._makeRequest("", {
      method: "REPORT",
      body: data,
      headers: {
        Depth: 1, // Only Google seems to need this.
      },
    });

    // RFC 3253 puts the refused condition in a DAV:error body; RFC 6578 answers
    // a Depth other than 0 with a 400. The status is not specified - 400, 403
    // and 412 are all in use.
    if (
      response.status == 400 ||
      response.dom?.querySelector("error valid-sync-token")
    ) {
      log.warn(
        `Server ${this._serverURL} responded with: ${response.status} ${response.statusText}`
      );
      await this.fetchAllFromServer();
      return;
    }

    if (response.status != 207) {
      throw Components.Exception(
        `Incorrect response from server: ${response.status} ${response.statusText}`,
        Cr.NS_ERROR_FAILURE
      );
    }

    const currentHrefs = this._getCardsByHref();
    const dom = response.dom;

    const hrefsToFetch = [];
    const cardsToAdd = [];
    const cardsToDelete = [];
    for (const { href, notFound, properties } of this._readResponse(dom)) {
      const cardByHref = currentHrefs.get(href);
      if (notFound) {
        if (cardByHref) {
          cardsToDelete.push(cardByHref);
        }
        continue;
      }
      if (!properties) {
        continue;
      }

      const etag = properties.querySelector("getetag")?.textContent;
      if (!etag) {
        continue;
      }
      let vCard = properties.querySelector("address-data")?.textContent;
      if (!vCard) {
        hrefsToFetch.push(href);
        continue;
      }
      vCard = normalizeLineEndings(vCard);

      const abCard = lazy.VCardUtils.vCardToAbCard(vCard);
      abCard.setProperty("_etag", etag);
      abCard.setProperty("_href", href);

      if (cardByHref) {
        if (cardByHref.etag != etag) {
          super.modifyCardInternal(abCard);
        }
      } else {
        cardsToAdd.push(abCard);
      }
    }

    if (cardsToDelete.length) {
      super.deleteCardsInternal(
        cardsToDelete.map(cardByHref => this.getCard(cardByHref.uid))
      );
    }
    if (cardsToAdd.length > 25) {
      // Don't make observers work too hard, especially if the book is
      // currently displayed in the address book tab.
      await super.bulkAddCardsInternal(cardsToAdd);
    } else {
      for (const abCard of cardsToAdd) {
        super.addCardInternal(abCard);
      }
    }

    while (hrefsToFetch.length) {
      await this._fetchAndStore(
        hrefsToFetch.splice(0, this._multigetBatchSize)
      );
    }

    this._syncToken = dom.querySelector("sync-token").textContent;

    log.log("Sync with server completed successfully.");
    Services.obs.notifyObservers(this, "addrbook-directory-synced");
  }

  static forFile(fileName) {
    const directory = super.forFile(fileName);
    if (directory instanceof CardDAVDirectory) {
      return directory;
    }
    return undefined;
  }
}

CardDAVDirectory.prototype.classID = Components.ID(
  "{1fa9941a-07d5-4a6f-9673-15327fc2b9ab}"
);

/**
 * Ensure that `string` always has Windows line-endings. Some functions,
 * notably DOMParser.parseFromString, strip \r, but we want it because \r\n
 * is a part of the vCard specification.
 *
 * @param {string} string - The string to normalize.
 */
function normalizeLineEndings(string) {
  if (string.includes("\r\n")) {
    return string;
  }
  return string.replace(/\n/g, "\r\n");
}

/**
 * Converts a vCard 4.0 to vCard 3.0, in place.
 *
 * @param {VCardProperties} vCardProperties
 */
function convertToVCard3(vCardProperties) {
  vCardProperties.addEntry(
    new lazy.VCardPropertyEntry("version", {}, "text", "3.0")
  );
  for (const entry of vCardProperties.getAllEntries("photo")) {
    const newEntry = lazy.VCardUtils.photoEntryFromDataURL(entry.value, "3.0");
    if (newEntry) {
      vCardProperties.removeEntry(entry);
      vCardProperties.addEntry(newEntry);
    }
  }
}

/**
 * Converts values with value types that vCard 3.0 doesn't have, such as those
 * of a converted vCard 4.0, or those the contact editor creates.
 *
 * @param {VCardProperties} vCardProperties - A vCard 3.0, changed in place.
 */
function convertValueTypes(vCardProperties) {
  for (const entry of vCardProperties.entries) {
    if (typeof entry.value != "string") {
      continue;
    }
    if (entry.type == "date-and-or-time") {
      // vCard 3.0 dates are a date or a date-time (RFC 2426, section 3.1.5).
      entry.type = entry.value.includes("T") ? "date-time" : "date";
    } else if (entry.type == "timestamp") {
      // REV is a date-time in vCard 3.0 (RFC 2426, section 3.6.4).
      entry.type = "date-time";
    } else if (entry.name == "tel" && entry.type == "text") {
      // vCard 3.0 TEL is a plain phone number (RFC 2426, section 3.3.1).
      entry.type = "phone-number";
    } else if (entry.name == "tel" && entry.type == "uri") {
      // Only convert simple tel: URIs, and values that aren't URIs at all,
      // which vCard 4.0 TEL without a VALUE parameter is parsed as. Leave the
      // other URIs as they are.
      const match = /^tel:([^;%]+)$/i.exec(entry.value);
      if (match) {
        entry.type = "phone-number";
        entry.value = match[1];
      } else if (!/^[a-z][a-z0-9+.-]*:/i.test(entry.value)) {
        entry.type = "phone-number";
      }
    } else if (entry.name == "geo" && entry.type == "uri") {
      // vCard 3.0 GEO is latitude and longitude (RFC 2426, section 3.4.2).
      // Only convert plain geo: URIs, so that e.g. an altitude or uncertainty
      // isn't lost.
      const match = /^geo:([^,;]+),([^,;]+)$/i.exec(entry.value);
      if (match && isFinite(match[1]) && isFinite(match[2])) {
        entry.type = "float";
        entry.value = [+match[1], +match[2]];
      }
    }
  }
}

/**
 * Gives dates without a year a placeholder year, as iOS and DAVx5 do, since
 * vCard 3.0 can't express them. Google keeps such dates, but drops ones like
 * "--04-15". See VCardUtils.parseDate.
 *
 * @param {VCardProperties} vCardProperties - A vCard 3.0, changed in place.
 */
function addPlaceholderYears(vCardProperties) {
  for (const entry of vCardProperties.entries) {
    if (
      !["bday", "anniversary"].includes(entry.name) ||
      entry.type == "text" ||
      entry.params["x-apple-omit-year"]
    ) {
      continue;
    }
    let date;
    try {
      date = lazy.VCardUtils.parseDate(entry.value, entry.params);
    } catch (ex) {
      continue;
    }
    if (date.year === null && date.month !== null && date.day !== null) {
      date.year = 1604;
      entry.params["x-apple-omit-year"] = "1604";
      entry.type = "date";
      entry.value = date.toString();
    }
  }
}

/**
 * Gives inline photos without a TYPE parameter the type of their image. It is
 * optional (RFC 2426, section 3.1.4), but iOS doesn't show photos without it.
 *
 * @param {VCardProperties} vCardProperties - A vCard 3.0, changed in place.
 */
function addPhotoTypes(vCardProperties) {
  for (const entry of vCardProperties.getAllEntries("photo")) {
    if (
      entry.type != "binary" ||
      entry.params.type ||
      typeof entry.value != "string"
    ) {
      continue;
    }
    const mimeType = lazy.VCardUtils.imageTypeFromBase64(entry.value);
    if (mimeType) {
      entry.params.type = mimeType.substring("image/".length).toUpperCase();
    }
  }
}

/**
 * Encode special characters safely for XML.
 *
 * @param {string} string - The string to encode.
 */
function xmlEncode(string) {
  return string
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

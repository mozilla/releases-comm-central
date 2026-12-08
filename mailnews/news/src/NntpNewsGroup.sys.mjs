/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { MailServices } from "resource:///modules/MailServices.sys.mjs";

import { MsgKeySet } from "resource:///modules/MsgKeySet.sys.mjs";

/**
 * A helper class for NntpClient to deal with msg db and folders.
 */
export class NntpNewsGroup {
  /**
   * @param {nsINntpIncomingServer} server - The associated server instance.
   * @param {nsIMsgNewsFolder} folder - The associated news folder.
   */
  constructor(server, folder) {
    this._server = server;
    this._folder = folder;
    this._db = this._folder.msgDatabase;
    this._msgHdrs = [];
    // The msg hdrs created from the XOVER response, by article number.
    this._xoverHdrs = new Map();
    // The articles left out in the download dialog, to mark read in cleanUp().
    this._omittedRange = null;
  }

  /**
   * The current read set of the database. Don't keep it, since another
   * download of the same group replaces it when it finishes.
   *
   * @type {nsIMsgKeySet}
   */
  get _readSet() {
    return this._db.QueryInterface(Ci.nsINewsDatabase).readSet;
  }

  /**
   * Whether to fetch old messages.
   *
   * @type {boolean}
   */
  set getOldMessages(value) {
    this._getOldMessages = value;
  }

  /**
   * Get the articles range to fetch, depending on server setting and user
   * selection.
   *
   * @param {number} firstPossible - The first article that can be fetched.
   * @param {number} lastPossible - The last article that can be fetched.
   * @returns {[number, number]} A tuple of the first and last article to fetch.
   */
  getArticlesRangeToFetch(firstPossible, lastPossible) {
    this._folderFilterList = this._folder.getFilterList();
    this._serverFilterList = this._server.getFilterList();
    this._filterHeaders = new Set(
      (
        this._folderFilterList.arbitraryHeaders +
        " " +
        this._serverFilterList.arbitraryHeaders
      )
        .split(" ")
        .filter(Boolean)
    );

    const groupInfo = this._db.dBFolderInfo;
    if (groupInfo) {
      this._knownKeySet = new MsgKeySet(groupInfo.knownArtsSet);
    } else {
      this._knownKeySet = new MsgKeySet();
    }

    if (this._getOldMessages || !this._knownKeySet.has(lastPossible)) {
      let [start, end] = this._knownKeySet.getLastMissingRange(
        firstPossible,
        lastPossible
      );
      if (this._getOldMessages) {
        return [Math.max(start, end - this._server.maxArticles + 1), end];
      }
      if (
        start &&
        end - start > this._server.maxArticles &&
        this._server.notifyOn
      ) {
        // Show a dialog to let user decide how many articles to download.

        const propBag = Cc["@mozilla.org/hash-property-bag;1"].createInstance(
          Ci.nsIWritablePropertyBag2
        );
        propBag.setPropertyAsInt32("articleCount", end - start + 1);
        propBag.setPropertyAsAString("groupName", this._folder.name);
        propBag.setPropertyAsACString("serverKey", this._server.key);
        Services.wm
          .getMostRecentWindow("mail:3pane")
          .openDialog(
            "chrome://messenger/content/downloadheaders.xhtml",
            "_blank",
            "centerscreen,chrome,modal,titlebar",
            propBag
          );
        if (!propBag.getPropertyAsBool("hitOK")) {
          return [];
        }
        start = propBag.getPropertyAsBool("downloadAll")
          ? start
          : Math.max(start, end - this._server.maxArticles + 1);
        if (this._server.markOldRead && start > firstPossible) {
          // Don't add article 0. Some news readers can't read a newsrc line
          // that starts with 0.
          this._omittedRange = [Math.max(firstPossible, 1), start - 1];
        }
      }
      return [start, end];
    }
    return [];
  }

  /**
   * Set a message subject and its HasRe flag.
   *
   * @param {nsIMsgDBHdr} msgHdr - The message header to update.
   * @param {string} subject - The unprocessed subject.
   */
  setSubject(msgHdr, subject) {
    const hasEncodedWords = subject.includes("=?");
    const decodedSubject = hasEncodedWords
      ? MailServices.mimeConverter.decodeMimeHeader(subject, null, false, true)
      : subject;
    const strippedSubject =
      MailServices.subjects.stripReplyPrefixes(decodedSubject);
    const hadReplyPrefix = strippedSubject != decodedSubject;
    if (Services.prefs.getBoolPref("mail.panorama.enabled", false)) {
      msgHdr.subject = strippedSubject;
    } else if (hadReplyPrefix && hasEncodedWords) {
      msgHdr.subject =
        MailServices.subjects.encodeForLegacyStorage(strippedSubject);
    } else if (hadReplyPrefix) {
      msgHdr.subject = strippedSubject;
    } else {
      msgHdr.subject = subject;
    }
    msgHdr.flags =
      (msgHdr.flags & ~Ci.nsMsgMessageFlags.HasRe) |
      (hadReplyPrefix ? Ci.nsMsgMessageFlags.HasRe : 0);
  }

  /**
   * Parse an XOVER line to a msg hdr.
   *
   * @param {string} line - An XOVER response line.
   */
  processXOverLine(line) {
    const parts = line.split("\t");
    if (parts.length < 8) {
      return;
    }
    const [
      articleNumber,
      subject,
      from,
      date,
      messageId,
      references,
      bytes,
      lines,
    ] = parts;
    const msgHdr = this._db.createNewHdrWithSpecificMsgKey(articleNumber);
    msgHdr.orFlags(Ci.nsMsgMessageFlags.New);
    this.setSubject(msgHdr, subject);
    msgHdr.author = from;
    msgHdr.date = new Date(date).valueOf() * 1000;
    msgHdr.messageId = messageId;
    msgHdr.setReferences(references);
    msgHdr.messageSize = bytes;
    msgHdr.lineCount = lines;
    this._msgHdrs.push(msgHdr);
    this._xoverHdrs.set(msgHdr.messageKey, msgHdr);
  }

  /**
   * Add a range (usually XOVER range) to the known key set.
   */
  addKnownArticles(start, end) {
    this._knownKeySet.addRange(start, end);
  }

  /**
   * Finish processing XOVER responses.
   */
  finishProcessingXOver() {
    this._runFilters();
    const groupInfo = this._db.dBFolderInfo;
    if (groupInfo) {
      groupInfo.knownArtsSet = this._knownKeySet.toString();
    }
  }

  /**
   * Extra headers needed by filters, but not returned in XOVER response.
   */
  getXHdrFields() {
    return [...this._filterHeaders].filter(
      x => !["message-id", "references"].includes(x)
    );
  }

  /**
   * Update msgHdr according to XHDR line.
   *
   * @param {string} header - The requested header.
   * @param {string} line - A XHDR response line.
   */
  processXHdrLine(header, line) {
    const spaceIndex = line.indexOf(" ");
    const articleNumber = line.slice(0, spaceIndex);
    const value = line.slice(spaceIndex).trim();
    // Skip articles that weren't in the XOVER response, there's no msg hdr
    // to update.
    const msgHdr = this._xoverHdrs.get(+articleNumber);
    if (!msgHdr) {
      return;
    }
    msgHdr.setStringProperty(header, value);
  }

  /**
   * Init a msgHdr to prepare to take HEAD response.
   *
   * @param {number} articleNumber - The article number.
   */
  initHdr(articleNumber) {
    if (this._msgHdr) {
      this._msgHdrs.push(this._msgHdr);
    }

    if (articleNumber >= 0) {
      this._msgHdr = this._db.createNewHdrWithSpecificMsgKey(articleNumber);
    }
  }

  /**
   * Update msgHdr according to HEAD line.
   *
   * @param {string} line - A HEAD response line.
   */
  processHeadLine(line) {
    const colonIndex = line.indexOf(":");
    const name = line.slice(0, colonIndex).toLowerCase();
    const value = line.slice(colonIndex + 1).trim();
    switch (name) {
      case "from":
        this._msgHdr.author = value;
        break;
      case "date":
        this._msgHdr.date = new Date(value).valueOf() * 1000;
        break;
      case "subject":
        this.setSubject(this._msgHdr, value);
        this._msgHdr.orFlags(Ci.nsMsgMessageFlags.New);
        break;
      case "message-id":
        this._msgHdr.messageId = value;
        break;
      case "references":
        this._msgHdr.setReferences(value);
        break;
      case "bytes":
        this._msgHdr.messageSize = value;
        break;
      case "lines":
        this._msgHdr.lineCount = value;
        break;
      default:
        if (this._filterHeaders.has(name)) {
          this._msgHdr.setStringProperty(name, value);
        }
    }
  }

  /**
   * Run filters to all newly added msg hdrs.
   */
  _runFilters() {
    const folderFilterCount = this._folderFilterList.filterCount;
    const serverFilterCount = this._serverFilterList.filterCount;

    for (const msgHdr of this._msgHdrs) {
      this._filteringHdr = msgHdr;
      this._addHdrToDB = true;
      let headers = "";
      if (folderFilterCount || serverFilterCount) {
        const author = this._filteringHdr.author;
        const subject = this._filteringHdr.subject;
        if (author) {
          headers += `From: ${author}\0`;
        }
        if (subject) {
          headers += `Subject: ${subject}\0`;
        }
      }
      if (folderFilterCount) {
        this._folderFilterList.applyFiltersToHdr(
          Ci.nsMsgFilterType.NewsRule,
          msgHdr,
          this._folder,
          this._db,
          headers,
          this,
          null
        );
        this._folderFilterList.flushLogIfNecessary();
      }
      if (serverFilterCount) {
        this._serverFilterList.applyFiltersToHdr(
          Ci.nsMsgFilterType.NewsRule,
          msgHdr,
          this._folder,
          this._db,
          headers,
          this,
          null
        );
        this._serverFilterList.flushLogIfNecessary();
      }
      if (this._addHdrToDB && !this._db.containsKey(msgHdr.messageKey)) {
        if (this._readSet.has(msgHdr.messageKey)) {
          msgHdr.flags |= Ci.nsMsgMessageFlags.Read;
        }
        this._db.addNewHdrToDB(msgHdr, true);
        MailServices.mfn.notifyMsgAdded(msgHdr);
        this._folder.orProcessingFlags(
          msgHdr.messageKey,
          Ci.nsMsgProcessingFlags.NotReportedClassified
        );
      }
    }
  }

  /**
   * Callback of nsIMsgFilterList.applyFiltersToHdr.
   *
   * @see nsIMsgFilterHitNotify
   */
  applyFilterHit(filter, _interactive) {
    const loggingEnabled = filter.filterList.loggingEnabled;
    let applyMore = true;

    for (const action of filter.sortedActionList) {
      switch (action.type) {
        case Ci.nsMsgFilterAction.Delete:
          this._addHdrToDB = false;
          break;
        case Ci.nsMsgFilterAction.MarkRead:
          this._db.markRead(this._filteringHdr.messageKey, true, null);
          break;
        case Ci.nsMsgFilterAction.MarkUnread:
          this._db.markRead(this._filteringHdr.messageKey, false, null);
          break;
        case Ci.nsMsgFilterAction.KillThread:
          this._filteringHdr.setUint32Property(
            "ProtoThreadFlags",
            Ci.nsMsgMessageFlags.Ignored
          );
          break;
        case Ci.nsMsgFilterAction.KillSubthread:
          this._filteringHdr.orFlags(Ci.nsMsgMessageFlags.Ignored);
          break;
        case Ci.nsMsgFilterAction.WatchThread:
          this._filteringHdr.orFlags(Ci.nsMsgMessageFlags.Watched);
          break;
        case Ci.nsMsgFilterAction.MarkFlagged:
          this._filteringHdr.markFlagged(true);
          break;
        case Ci.nsMsgFilterAction.ChangePriority:
          this._filteringHdr.priority = action.priority;
          break;
        case Ci.nsMsgFilterAction.AddTag:
          this._folder.addKeywordsToMessages(
            [this._filteringHdr],
            action.strValue
          );
          break;
        case Ci.nsMsgFilterAction.StopExecution:
          applyMore = false;
          break;
        case Ci.nsMsgFilterAction.Custom:
          action.customAction.applyAction(
            [this._filteringHdr],
            action.strValue,
            null,
            Ci.nsMsgFilterType.NewsRule
          );
          break;
        default:
          if (loggingEnabled) {
            filter.logRuleHitFail(
              action,
              this._filteringHdr,
              Cr.NS_ERROR_UNEXPECTED,
              "filter-failure-action"
            );
          }
          applyMore = false;
      }
      if (loggingEnabled && applyMore) {
        filter.logRuleHit(action, this._filteringHdr);
      }
    }
    return applyMore;
  }

  /**
   * Commit changes to msg db.
   */
  cleanUp() {
    if (this._omittedRange) {
      const readSet = this._readSet;
      readSet.addRange(...this._omittedRange);
      // Setting the read set again also marks the headers already in the
      // database read, unless the database was saved with the same read set.
      this._folder.setReadSetFromStr(readSet.toString());
      // setReadSetFromStr() doesn't set this flag. Without it, the newsrc file
      // isn't saved and the headers are unread again after a restart.
      this._server.newsrcHasChanged = true;
      this._omittedRange = null;
    }
    this._folder.notifyFinishedDownloadinghdrs();
    this._db.commit(Ci.nsMsgDBCommitType.kSessionCommit);
    this._db.close(true);
  }
}

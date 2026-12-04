/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

/* globals mailContextMenu */ // mailContext.js
/* globals CrossFolderNavigation */ // msgViewNavigation.js
/* globals ThreadPaneColumns */ // about3pane.js

var { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
var { XPCOMUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/XPCOMUtils.sys.mjs"
);

ChromeUtils.defineESModuleGetters(this, {
  ConversationOpener: "resource:///modules/ConversationOpener.sys.mjs",
  DBViewWrapper: "resource:///modules/DBViewWrapper.sys.mjs",
  EnigmailPersistentCrypto:
    "chrome://openpgp/content/modules/persistentCrypto.sys.mjs",
  MailUtils: "resource:///modules/MailUtils.sys.mjs",
  MessageArchiver: "resource:///modules/MessageArchiver.sys.mjs",
  TagUtils: "resource:///modules/TagUtils.sys.mjs",
  TreeSelection: "chrome://messenger/content/TreeSelection.mjs",
  VirtualFolderHelper: "resource:///modules/VirtualFolderWrapper.sys.mjs",
});

XPCOMUtils.defineLazyServiceGetter(
  this,
  "gEncryptedURIService",
  "@mozilla.org/messenger/encrypted-msg-uris-service;1",
  Ci.nsIEncryptedMsgURIsService
);

Object.defineProperty(this, "gDBView", {
  configurable: false,
  enumerable: true,
  get() {
    // eslint-disable-next-line no-restricted-properties
    return gViewWrapper?.dbView;
  },
});

const nsMsgViewIndex_None = 0xffffffff;
const nsMsgKey_None = 0xffffffff;

var gFolder, gViewWrapper;

/**
 * Creates a listener that collects folder errors for a manual filter run.
 * Shows the collected errors in the final failure prompt.
 *
 * @param {nsIMsgFolder} folder - The folder to filter.
 * @returns {nsIMsgOperationListener} The run's completion and feedback listener.
 */
function filterRunListener(folder) {
  const errors = new Set();
  return {
    QueryInterface: ChromeUtils.generateQI([
      "nsIMsgOperationListener",
      "nsIMsgUserFeedbackListener",
    ]),
    onAlert(message, serverKey, silent) {
      if (silent || window.closed) {
        return false;
      }
      errors.add(message);
      return true;
    },
    onCertError() {
      throw Components.Exception(
        "Certificate errors require the mail session feedback listeners",
        Cr.NS_ERROR_NOT_IMPLEMENTED
      );
    },
    async onStopOperation(status) {
      if (Components.isSuccessCode(status)) {
        return;
      }
      const [message, openLogLabel] = await document.l10n.formatValues([
        "apply-filters-failed",
        "apply-filters-failed-open-log-button",
      ]);
      if (
        !Services.prompt.confirmEx(
          window.top,
          null,
          [message, ...errors].join("\n\n"),
          Services.prompt.BUTTON_TITLE_IS_STRING *
            Services.prompt.BUTTON_POS_0 +
            Services.prompt.BUTTON_TITLE_CANCEL * Services.prompt.BUTTON_POS_1,
          openLogLabel,
          null,
          null,
          null,
          {}
        )
      ) {
        window.top.openDialog(
          "chrome://messenger/content/viewLog.xhtml",
          "FilterLog",
          "chrome,dependent,titlebar,resizable,centerscreen",
          { filterList: folder.getFilterList() }
        );
      }
    },
  };
}

var commandController = {
  _clearReadTimer() {
    if (window.ClearPendingReadTimer) {
      window.ClearPendingReadTimer();
    } else if (window.messageBrowser) {
      window.messageBrowser.contentWindow.ClearPendingReadTimer();
    }
  },

  _composeCommands: {
    cmd_editDraftMsg: Ci.nsIMsgCompType.Draft,
    cmd_newMsgFromTemplate: Ci.nsIMsgCompType.Template,
    cmd_editTemplateMsg: Ci.nsIMsgCompType.EditTemplate,
    cmd_newMessage: Ci.nsIMsgCompType.New,
    cmd_replyGroup: Ci.nsIMsgCompType.ReplyToGroup,
    cmd_replySender: Ci.nsIMsgCompType.ReplyToSender,
    cmd_replyall: Ci.nsIMsgCompType.ReplyAll,
    cmd_replylist: Ci.nsIMsgCompType.ReplyToList,
    cmd_forwardInline: Ci.nsIMsgCompType.ForwardInline,
    cmd_forwardAttachment: Ci.nsIMsgCompType.ForwardAsAttachment,
    cmd_redirect: Ci.nsIMsgCompType.Redirect,
    cmd_editAsNew: Ci.nsIMsgCompType.EditAsNew,
  },
  _navigationCommands: {
    cmd_goForward: Ci.nsMsgNavigationType.forward,
    cmd_goBack: Ci.nsMsgNavigationType.back,
    cmd_nextUnreadMsg: Ci.nsMsgNavigationType.nextUnreadMessage,
    cmd_nextUnreadThread: Ci.nsMsgNavigationType.nextUnreadThread,
    cmd_nextMsg: Ci.nsMsgNavigationType.nextMessage,
    cmd_nextFlaggedMsg: Ci.nsMsgNavigationType.nextFlagged,
    cmd_previousMsg: Ci.nsMsgNavigationType.previousMessage,
    cmd_previousUnreadMsg: Ci.nsMsgNavigationType.previousUnreadMessage,
    cmd_previousFlaggedMsg: Ci.nsMsgNavigationType.previousFlagged,
  },
  _viewCommands: {
    cmd_markAsNotJunk: Ci.nsMsgViewCommandType.unjunk,
    cmd_watchThread: Ci.nsMsgViewCommandType.toggleThreadWatched,
  },
  _callbackCommands: {
    cmd_cancel() {
      gFolder
        .QueryInterface(Ci.nsIMsgNewsFolder)
        .cancelMessage(gDBView.hdrForFirstSelectedMessage, null, true);
    },
    cmd_openConversation() {
      new ConversationOpener(window).openConversationForMessages(
        gDBView.getSelectedMsgHdrs()
      );
    },
    cmd_reply(event) {
      if (
        gFolder?.flags & Ci.nsMsgFolderFlags.Newsgroup ||
        (window.messageBrowser?.contentWindow ?? window).currentHeaderData
          ?.newsgroups
      ) {
        commandController.doCommand("cmd_replyGroup", event);
      } else {
        commandController.doCommand("cmd_replySender", event);
      }
    },
    cmd_forward(event) {
      if (Services.prefs.getIntPref("mail.forward_message_mode", 0) == 0) {
        commandController.doCommand("cmd_forwardAttachment", event);
      } else {
        commandController.doCommand("cmd_forwardInline", event);
      }
    },
    cmd_openMessage(event) {
      const forceTab = event?.button == 1;
      MailUtils.displayMessages(
        gDBView.getSelectedMsgHdrs(),
        gViewWrapper,
        top.document.getElementById("tabmail"),
        forceTab,
        event?.shiftKey
      );
    },
    cmd_tag() {
      // Does nothing, just here to enable/disable the tags sub-menu.
    },
    cmd_tag1: () => commandController._toggleMessageTagKey(1),
    cmd_tag2: () => commandController._toggleMessageTagKey(2),
    cmd_tag3: () => commandController._toggleMessageTagKey(3),
    cmd_tag4: () => commandController._toggleMessageTagKey(4),
    cmd_tag5: () => commandController._toggleMessageTagKey(5),
    cmd_tag6: () => commandController._toggleMessageTagKey(6),
    cmd_tag7: () => commandController._toggleMessageTagKey(7),
    cmd_tag8: () => commandController._toggleMessageTagKey(8),
    cmd_tag9: () => commandController._toggleMessageTagKey(9),
    cmd_addTag: () => commandController._addTag(),
    cmd_manageTags() {
      window.browsingContext.topChromeWindow.openPreferencesTab(
        "paneGeneral",
        "tagsCategory"
      );
    },
    cmd_removeTags: () => commandController._removeAllMessageTags(),
    cmd_toggleTag: event => {
      commandController._toggleMessageTag(
        event.target.value,
        event.target.hasAttribute("checked")
      );
    },
    cmd_markAsRead() {
      commandController._clearReadTimer();
      MailUtils.batchByFolder(
        gDBView.getSelectedMsgHdrs(),
        (folder, messages) => folder.markMessagesRead(messages, true)
      );
    },
    cmd_markAsUnread() {
      commandController._clearReadTimer();
      MailUtils.batchByFolder(
        gDBView.getSelectedMsgHdrs(),
        (folder, messages) => folder.markMessagesRead(messages, false)
      );
    },
    cmd_toggleRead() {
      commandController._clearReadTimer();
      const selectedMessages = gDBView.getSelectedMsgHdrs();
      const isRead = selectedMessages[0].isRead;
      MailUtils.batchByFolder(selectedMessages, (folder, messages) =>
        folder.markMessagesRead(messages, !isRead)
      );
    },
    cmd_markThreadAsRead() {
      commandController._clearReadTimer();
      const threads = new Set();
      for (const index of gDBView.getIndicesForSelection()) {
        threads.add(gDBView.getThreadContainingIndex(index));
      }
      const selectedMessages = new Set();
      for (const thread of threads) {
        for (let i = 0; i < thread.numChildren; i++) {
          selectedMessages.add(thread.getChildHdrAt(i));
        }
      }
      // Can a thread be in multiple folders? In the new database, sure!
      MailUtils.batchByFolder(selectedMessages, (folder, messages) =>
        folder.markMessagesRead(messages, true)
      );
    },
    cmd_markReadByDate() {
      window.browsingContext.topChromeWindow.openDialog(
        "chrome://messenger/content/markByDate.xhtml",
        "",
        "chrome,modal,titlebar,centerscreen",
        gFolder
      );
    },
    cmd_markAllRead() {
      // Note we're only marking the messages in the view read, not every
      // message in every folder of the view.
      commandController._clearReadTimer();
      MailUtils.batchByFolder(gDBView.getAllMsgHdrs(), (folder, messages) =>
        folder.markMessagesRead(messages, true)
      );
    },
    cmd_markAsFlagged() {
      const selectedMessages = gDBView.getSelectedMsgHdrs();
      const isFlagged = selectedMessages[0].isFlagged;
      MailUtils.batchByFolder(selectedMessages, (folder, messages) =>
        folder.markMessagesFlagged(messages, !isFlagged)
      );
    },
    cmd_markAsJunk() {
      if (
        Services.prefs.getBoolPref("mailnews.ui.junk.manualMarkAsJunkMarksRead")
      ) {
        commandController.doCommand("cmd_markAsRead");
      }
      gDBView.doCommand(Ci.nsMsgViewCommandType.junk);
    },
    /**
     * Moves the selected messages to the destination folder.
     *
     * @param {nsIMsgFolder} destFolder - the destination folder
     */
    cmd_moveMessage(destFolder) {
      if (parent.location.href == "about:3pane") {
        // If we're in about:message inside about:3pane, it's the parent
        // window that needs to advance to the next message.
        parent.commandController.doCommand("cmd_moveMessage", destFolder);
        return;
      }
      dbViewWrapperListener.threadPaneCommandUpdater.updateNextMessageAfterDelete();
      MailUtils.batchByFolder(
        gDBView.getSelectedMsgHdrs(),
        (folder, messages) => {
          if (folder == destFolder) {
            return;
          }
          MailServices.copy.copyMessages(
            folder,
            messages,
            destFolder,
            true /* isMove */,
            null /* listener */,
            true /* interactive */,
            true /* allowUndo */
          );
        }
      );
      Services.prefs.setStringPref(
        "mail.last_msg_movecopy_target_uri",
        destFolder.URI
      );
      Services.prefs.setBoolPref("mail.last_msg_movecopy_was_move", true);
    },
    async cmd_copyDecryptedTo(destFolder) {
      const msgHdrs = gDBView.getSelectedMsgHdrs();
      if (!msgHdrs || msgHdrs.length === 0) {
        return;
      }

      const total = msgHdrs.length;
      let failures = 0;
      for (const msgHdr of msgHdrs) {
        await EnigmailPersistentCrypto.cryptMessage(
          msgHdr,
          destFolder.URI,
          false, // not moving
          false
        ).catch(() => {
          failures++;
        });
      }

      if (failures) {
        const info = await document.l10n.formatValue(
          "decrypt-and-copy-failures-multiple",
          {
            failures,
            total,
          }
        );
        Services.prompt.alert(null, document.title, info);
      }
    },
    /**
     * Copies the selected messages to the destination folder.
     *
     * @param {nsIMsgFolder} destFolder - the destination folder
     */
    async cmd_copyMessage(destFolder) {
      if (window.gMessageURI?.startsWith("file:")) {
        const file = Services.io
          .newURI(window.gMessageURI)
          .QueryInterface(Ci.nsIFileURL).file;
        await MailUtils.copyFileMessageAsync(file, destFolder, true).catch(
          console.warn
        );
        await MailUtils.updateFolderAsync(destFolder).catch(console.warn);
      } else {
        MailUtils.batchByFolder(
          gDBView.getSelectedMsgHdrs(),
          (folder, messages) => {
            if (folder == destFolder) {
              return;
            }
            MailServices.copy.copyMessages(
              folder,
              messages,
              destFolder,
              false /* isMove */,
              null /* listener */,
              true /* interactive */,
              true /* allowUndo */
            );
          }
        );
      }
      Services.prefs.setStringPref(
        "mail.last_msg_movecopy_target_uri",
        destFolder.URI
      );
      Services.prefs.setBoolPref("mail.last_msg_movecopy_was_move", false);
    },
    async cmd_archive() {
      if (parent.location.href == "about:3pane") {
        // If we're in about:message inside about:3pane, it's the parent
        // window that needs to advance to the next message.
        parent.commandController.doCommand("cmd_archive");
        return;
      }
      dbViewWrapperListener.threadPaneCommandUpdater.updateNextMessageAfterDelete();
      const archiver = new MessageArchiver();
      // Set this property so the operation can be undone if requested.
      archiver.interactive = true;
      // Archive the selected message(s).
      try {
        await archiver.archiveMessages(gDBView.getSelectedMsgHdrs());
      } catch (e) {
        console.error("Unable to archive messages", e);
        const messageId =
          e.result == Cr.NS_MSG_ERROR_FOLDER_MISSING
            ? "archive-folder-missing"
            : "archive-message-error";
        const [title, message] = await document.l10n.formatValues([
          "archive-message-error-title",
          messageId,
        ]);
        Services.prompt.alert(window, title, message);
      }
    },
    cmd_moveToFolderAgain() {
      if (parent.location.href == "about:3pane") {
        // If we're in about:message inside about:3pane, it's the parent
        // window that needs to advance to the next message.
        parent.commandController.doCommand("cmd_moveToFolderAgain");
        return;
      }
      const folder = MailUtils.getOrCreateFolder(
        Services.prefs.getStringPref("mail.last_msg_movecopy_target_uri")
      );
      if (Services.prefs.getBoolPref("mail.last_msg_movecopy_was_move")) {
        dbViewWrapperListener.threadPaneCommandUpdater.updateNextMessageAfterDelete();
        commandController.doCommand("cmd_moveMessage", folder);
      } else {
        commandController.doCommand("cmd_copyMessage", folder);
      }
    },
    cmd_deleteMessage() {
      if (parent.location.href == "about:3pane") {
        // If we're in about:message inside about:3pane, it's the parent
        // window that needs to advance to the next message.
        parent.commandController.doCommand("cmd_deleteMessage");
        return;
      }
      if (!MailUtils.confirmDelete(false, gDBView, gFolder)) {
        return;
      }
      dbViewWrapperListener.threadPaneCommandUpdater.updateNextMessageAfterDelete();
      gDBView.doCommand(Ci.nsMsgViewCommandType.deleteMsg);
    },
    cmd_shiftDeleteMessage() {
      if (parent.location.href == "about:3pane") {
        // If we're in about:message inside about:3pane, it's the parent
        // window that needs to advance to the next message.
        parent.commandController.doCommand("cmd_shiftDeleteMessage");
        return;
      }
      if (!MailUtils.confirmDelete(true, gDBView, gFolder)) {
        return;
      }
      dbViewWrapperListener.threadPaneCommandUpdater.updateNextMessageAfterDelete();
      gDBView.doCommand(Ci.nsMsgViewCommandType.deleteNoTrash);
    },
    cmd_createFilterFromMenu() {
      const msgHdr = gDBView.hdrForFirstSelectedMessage;
      const emailAddress =
        MailServices.headerParser.extractHeaderAddressMailboxes(msgHdr.author);
      if (emailAddress) {
        top.MsgFilters(emailAddress, msgHdr.folder);
      }
    },
    cmd_viewPageSource() {
      const uris = window.gMessageURI
        ? [window.gMessageURI]
        : gDBView.getURIsForSelection();
      for (const uri of uris) {
        // Now, we need to get a URL from a URI
        let url = MailServices.mailSession.ConvertMsgURIToMsgURL(uri, true);

        // Strip out the message-display parameter to ensure that attached emails
        // display the message source, not the processed HTML.
        url = url.replace(/type=application\/x-message-display&?/, "");
        window.openDialog(
          "chrome://messenger/content/viewSource.xhtml",
          "_blank",
          "all,dialog=no",
          { URL: url }
        );
      }
    },
    cmd_saveAsFile() {
      const uris = window.gMessageURI
        ? [window.gMessageURI]
        : gDBView.getURIsForSelection();
      top.SaveAsFile(uris);
    },
    async cmd_saveAsTemplate() {
      try {
        await top.SaveAsTemplate(gDBView.getURIsForSelection()[0]);
      } catch (e) {
        console.error("Unable to save message as a template", e);
        const messageId =
          e.result == Cr.NS_MSG_ERROR_FOLDER_MISSING
            ? "template-folder-missing"
            : "save-template-error";
        const [title, message] = await document.l10n.formatValues([
          "save-template-error-title",
          messageId,
        ]);
        Services.prompt.alert(window, title, message);
      }
    },
    cmd_applyFilters() {
      const curFilterList = gFolder.getFilterList();
      // Create a new filter list and copy over the enabled filters to it.
      // We do this instead of having the filter after the fact code ignore
      // disabled filters because the Filter Dialog filter after the fact
      // code would have to clone filters to allow disabled filters to run,
      // and we don't support cloning filters currently.
      const tempFilterList = MailServices.filters.getTempFilterList(gFolder);
      const numFilters = curFilterList.filterCount;
      // Make sure the temp filter list uses the same log stream.
      tempFilterList.loggingEnabled = curFilterList.loggingEnabled;
      tempFilterList.logStream = curFilterList.logStream;
      let newFilterIndex = 0;
      for (let i = 0; i < numFilters; i++) {
        const curFilter = curFilterList.getFilterAt(i);
        // Only add enabled, UI visible filters that are in the manual context.
        if (
          curFilter.enabled &&
          !curFilter.temporary &&
          curFilter.filterType & Ci.nsMsgFilterType.Manual
        ) {
          tempFilterList.insertFilterAt(newFilterIndex, curFilter);
          newFilterIndex++;
        }
      }
      MailServices.filters.applyFiltersToFolders(
        tempFilterList,
        [gFolder],
        true,
        filterRunListener(gFolder)
      );
    },
    cmd_applyFiltersToSelection() {
      const selectedMessages = gDBView.getSelectedMsgHdrs();
      if (selectedMessages.length) {
        const folder = selectedMessages[0].folder;
        MailServices.filters.applyFilters(
          Ci.nsMsgFilterType.Manual,
          selectedMessages,
          [],
          folder,
          true,
          filterRunListener(folder)
        );
      }
    },
    async cmd_space(event) {
      let messagePaneBrowser;
      let scrollSource;
      let messageScroller;
      if (window.messageBrowser) {
        messagePaneBrowser =
          window.messageBrowser.contentWindow.getMessagePaneBrowser();
      } else {
        messagePaneBrowser = window.getMessagePaneBrowser();
      }

      scrollSource = messageScroller = messagePaneBrowser.contentWindow;

      if (!scrollSource) {
        messageScroller =
          messagePaneBrowser.browsingContext.currentWindowGlobal.getActor(
            "MessageScroll"
          );
        scrollSource = await messageScroller.getSize();
      }

      if (event?.shiftKey) {
        // If at the start of the message, go to the previous one.
        if (scrollSource.scrollY > 0) {
          messageScroller.scrollByPages(-1);
        } else if (Services.prefs.getBoolPref("mail.advance_on_spacebar")) {
          top.goDoCommand("cmd_previousUnreadMsg");
        }
      } else if (Math.ceil(scrollSource.scrollY) < scrollSource.scrollMaxY) {
        // If at the end of the message, go to the next one.
        messageScroller.scrollByPages(1);
      } else if (Services.prefs.getBoolPref("mail.advance_on_spacebar")) {
        top.goDoCommand("cmd_nextUnreadMsg");
      }
    },
  },
  _isCallbackEnabled: {},

  registerCallback(name, callback, isEnabled = true) {
    this._callbackCommands[name] = callback;
    this._isCallbackEnabled[name] = isEnabled;
  },

  supportsCommand(command) {
    return (
      command in this._composeCommands ||
      command in this._navigationCommands ||
      command in this._viewCommands ||
      command in this._callbackCommands
    );
  },
  // eslint-disable-next-line complexity
  isCommandEnabled(command) {
    const type = typeof this._isCallbackEnabled[command];
    if (type == "function") {
      return this._isCallbackEnabled[command]();
    } else if (type == "boolean") {
      return this._isCallbackEnabled[command];
    }

    const hasIdentities = MailServices.accounts.allIdentities.length;
    switch (command) {
      case "cmd_newMessage":
        return hasIdentities;
      case "cmd_space":
      case "cmd_manageTags":
        return true;
    }

    if (!gDBView) {
      return false;
    }

    const isDummyMessage = !gViewWrapper.isSynthetic && !gFolder;

    if (["cmd_goBack", "cmd_goForward"].includes(command)) {
      const activeMessageHistory = (
        window.messageBrowser?.contentWindow ?? window
      ).messageHistory;
      const relPos = command === "cmd_goBack" ? -1 : 1;
      if (relPos === -1 && activeMessageHistory.canPop(0)) {
        return !isDummyMessage;
      }
      return !isDummyMessage && activeMessageHistory.canPop(relPos);
    }

    if (command in this._navigationCommands) {
      return !isDummyMessage;
    }

    const numSelectedMessages = isDummyMessage
      ? 1
      : Number(gDBView?.numSelected);

    // Evaluate these properties only if needed, not once for each command.
    const folder = () => {
      if (gFolder) {
        return gFolder;
      }
      if (gDBView?.numSelected >= 1) {
        return gDBView.hdrForFirstSelectedMessage?.folder;
      }
      return null;
    };
    const isNewsgroup = () =>
      folder()?.isSpecialFolder(Ci.nsMsgFolderFlags.Newsgroup, true);
    const canMove = () =>
      numSelectedMessages >= 1 &&
      (folder()?.canDeleteMessages || gViewWrapper.isSynthetic) &&
      !gViewWrapper.isExpandedGroupedByHeaderAtIndex(
        gDBView.viewIndexForFirstSelectedMsg
      );

    switch (command) {
      case "cmd_cancel":
        if (numSelectedMessages == 1 && isNewsgroup()) {
          // Ensure author of message matches own identity
          const author = gDBView.hdrForFirstSelectedMessage.mime2DecodedAuthor;
          return MailServices.accounts
            .getIdentitiesForServer(folder().server)
            .some(id => id.fullAddress == author);
        }
        return false;
      case "cmd_openConversation":
        return (
          // This (instead of numSelectedMessages) is necessary to be able to
          // also open a collapsed thread in conversation.
          gDBView.selection.count == 1 &&
          ConversationOpener.isMessageIndexed(
            gDBView.hdrForFirstSelectedMessage
          )
        );
      case "cmd_replylist":
        if (
          !mailContextMenu.selectionIsOverridden &&
          hasIdentities &&
          numSelectedMessages == 1
        ) {
          return (window.messageBrowser?.contentWindow ?? window)
            .currentHeaderData?.["list-post"];
        }
        return false;
      case "cmd_viewPageSource":
        return numSelectedMessages > 0;
      case "cmd_saveAsTemplate":
        return numSelectedMessages == 1 && !isDummyMessage;
      case "cmd_reply":
      case "cmd_replySender":
      case "cmd_replyall":
      case "cmd_forward":
      case "cmd_forwardInline":
      case "cmd_forwardAttachment":
      case "cmd_redirect":
      case "cmd_editAsNew":
        return (
          hasIdentities &&
          (numSelectedMessages == 1 ||
            (numSelectedMessages > 1 &&
              // Exclude collapsed threads.
              numSelectedMessages == gDBView.selection.count))
        );
      case "cmd_copyMessage":
      case "cmd_saveAsFile":
        return numSelectedMessages >= 1;
      case "cmd_openMessage":
        return (
          (location.href == "about:3pane" ||
            parent.location.href == "about:3pane") &&
          numSelectedMessages >= 1 &&
          !isDummyMessage
        );
      case "cmd_tag":
      case "cmd_tag1":
      case "cmd_tag2":
      case "cmd_tag3":
      case "cmd_tag4":
      case "cmd_tag5":
      case "cmd_tag6":
      case "cmd_tag7":
      case "cmd_tag8":
      case "cmd_tag9":
      case "cmd_addTag":
      case "cmd_removeTags":
      case "cmd_toggleTag":
      case "cmd_toggleRead":
      case "cmd_markAsFlagged":
        return numSelectedMessages >= 1 && !isDummyMessage;
      case "cmd_applyFiltersToSelection":
        return (
          numSelectedMessages >= 1 &&
          !isDummyMessage &&
          (numSelectedMessages == 1 || gViewWrapper.isSingleFolder)
        );
      case "cmd_copyDecryptedTo": {
        let showDecrypt = numSelectedMessages > 1;
        if (numSelectedMessages == 1 && !isDummyMessage) {
          const msgURI = gDBView.URIForFirstSelectedMessage;
          if (msgURI) {
            showDecrypt = gEncryptedURIService.isEncrypted(msgURI);
          }
        }
        return showDecrypt;
      }
      case "cmd_editDraftMsg":
        return (
          numSelectedMessages >= 1 &&
          !!(
            folder()?.getNearestFlags(
              Ci.nsMsgFolderFlags.Drafts | Ci.nsMsgFolderFlags.Templates
            ) & Ci.nsMsgFolderFlags.Drafts
          )
        );
      case "cmd_newMsgFromTemplate":
      case "cmd_editTemplateMsg":
        return (
          numSelectedMessages >= 1 &&
          !!(
            folder()?.getNearestFlags(
              Ci.nsMsgFolderFlags.Drafts | Ci.nsMsgFolderFlags.Templates
            ) & Ci.nsMsgFolderFlags.Templates
          )
        );
      case "cmd_replyGroup":
        return (
          isNewsgroup() ||
          (window.messageBrowser?.contentWindow ?? window).currentHeaderData
            ?.newsgroups
        );
      case "cmd_markAsRead":
        return (
          numSelectedMessages >= 1 &&
          !isDummyMessage &&
          gDBView.getSelectedMsgHdrs().some(msg => !msg.isRead)
        );
      case "cmd_markAsUnread":
        return (
          numSelectedMessages >= 1 &&
          !isDummyMessage &&
          gDBView.getSelectedMsgHdrs().some(msg => msg.isRead)
        );
      case "cmd_markThreadAsRead": {
        if (numSelectedMessages == 0 || isDummyMessage) {
          return false;
        }
        return gDBView
          .getIndicesForSelection()
          .some(
            index =>
              gDBView.getThreadContainingIndex(index).numUnreadChildren > 0
          );
      }
      case "cmd_markReadByDate":
      case "cmd_markAllRead":
        return gDBView?.msgFolder?.getNumUnread(false) > 0;
      case "cmd_markAsJunk":
      case "cmd_markAsNotJunk":
        return gDBView?.getCommandStatus(Ci.nsMsgViewCommandType.junk);
      case "cmd_archive":
        return (
          !isDummyMessage &&
          MessageArchiver.canArchive(
            gDBView.getSelectedMsgHdrs(),
            gViewWrapper.isSingleFolder
          )
        );
      case "cmd_moveMessage": {
        return canMove();
      }
      case "cmd_moveToFolderAgain": {
        // Disable "Move to <folder> Again" for news and other read only
        // folders since we can't really move messages from there - only copy.
        let canMoveAgain = numSelectedMessages >= 1;
        if (Services.prefs.getBoolPref("mail.last_msg_movecopy_was_move")) {
          canMoveAgain = canMove() && !isNewsgroup();
        }
        if (canMoveAgain) {
          const targetURI = Services.prefs.getStringPref(
            "mail.last_msg_movecopy_target_uri"
          );
          canMoveAgain = targetURI && MailUtils.getExistingFolder(targetURI);
        }
        return !!canMoveAgain;
      }
      case "cmd_deleteMessage":
        return canMove();
      case "cmd_shiftDeleteMessage":
        return gDBView?.getCommandStatus(Ci.nsMsgViewCommandType.deleteNoTrash);
      case "cmd_createFilterFromMenu":
        return (
          numSelectedMessages == 1 &&
          !isDummyMessage &&
          folder()?.server.canHaveFilters
        );
      case "cmd_watchThread": {
        if (gViewWrapper?.showGroupedBySort) {
          return false;
        }
        return gDBView?.getCommandStatus(
          Ci.nsMsgViewCommandType.toggleThreadWatched
        );
      }
      case "cmd_applyFilters": {
        return (
          !gViewWrapper.isVirtual &&
          gDBView.getCommandStatus(Ci.nsMsgViewCommandType.applyFilters)
        );
      }
    }

    return false;
  },
  doCommand(command, ...args) {
    if (!this.isCommandEnabled(command)) {
      return;
    }

    if (command in this._composeCommands) {
      this._composeMsgByType(this._composeCommands[command], ...args);
      return;
    }

    if (command in this._navigationCommands) {
      if (parent.location.href == "about:3pane") {
        // If we're in about:message inside about:3pane, it's the parent
        // window that needs to advance to the next message.
        parent.commandController.doCommand(command, ...args);
      } else {
        this._navigate(this._navigationCommands[command]);
      }
      return;
    }

    if (command in this._viewCommands) {
      if (command.endsWith("Read") || command.endsWith("Unread")) {
        this._clearReadTimer();
      }
      gDBView.doCommand(this._viewCommands[command]);
      return;
    }

    if (command in this._callbackCommands) {
      this._callbackCommands[command](...args);
    }
  },

  /**
   * Toggle the state of a message tag on the selected messages (based on the
   * state of the first selected message, like for starring).
   *
   * @param {number} keyNumber - The number (1 through 9) associated with the tag.
   */
  _toggleMessageTagKey(keyNumber) {
    const msgHdr = gDBView.hdrForFirstSelectedMessage;
    if (!msgHdr) {
      return;
    }

    const tagArray = MailServices.tags.getAllTags();
    if (keyNumber > tagArray.length) {
      return;
    }

    // Determine if the tag needs to be added or removed based on the first
    // message.
    const key = tagArray[keyNumber - 1].key;
    const curKeys = msgHdr.getStringProperty("keywords").split(" ");
    this._toggleMessageTag(key, !curKeys.includes(key));
  },

  _removeAllMessageTags() {
    const selectedMessages = gDBView.getSelectedMsgHdrs();
    if (!selectedMessages.length) {
      return;
    }

    // Get all known valid tags so we don't delete internal keywords (like
    // $Junk).
    const allKnownKeys = new Set(
      MailServices.tags.getAllTags().map(t => t.key)
    );

    // Group selected messages by folder, and collect only the tags actually
    // present.
    const folderMap = new Map();

    for (const msgHdr of selectedMessages) {
      const folder = msgHdr.folder;

      if (!folderMap.has(folder)) {
        folderMap.set(folder, { messages: [], keysToRemove: new Set() });
      }

      const folderData = folderMap.get(folder);
      folderData.messages.push(msgHdr);

      // Look at the tags actually applied to this specific message.
      const curKeys = msgHdr
        .getStringProperty("keywords")
        .split(" ")
        .filter(Boolean);

      // Add it to our removal list only if it's currently on the message and
      // is a known tag.
      for (const key of curKeys) {
        if (allKnownKeys.has(key)) {
          folderData.keysToRemove.add(key);
        }
      }
    }

    // Dispatch the removal command per folder.
    for (const [folder, data] of folderMap) {
      if (data.keysToRemove.size > 0) {
        const keysStr = Array.from(data.keysToRemove).join(" ");
        folder.removeKeywordsFromMessages(data.messages, keysStr);
      }
    }
  },

  /**
   * @param {string} key - nsIMsgTag.key
   * @param {boolean} addKey - true to add, false to remove
   */
  _toggleMessageTag(key, addKey) {
    const selectedMessages = gDBView.getSelectedMsgHdrs();
    if (!selectedMessages.length) {
      return;
    }

    // Group selected messages by folder to properly handle cross-folder
    // virtual folders and saved searches.
    const folderMap = new Map();

    for (const msgHdr of selectedMessages) {
      const folder = msgHdr.folder;

      if (!folderMap.has(folder)) {
        folderMap.set(folder, []);
      }
      folderMap.get(folder).push(msgHdr);
    }

    for (const [folder, messages] of folderMap) {
      if (addKey) {
        folder.addKeywordsToMessages(messages, key);
      } else {
        folder.removeKeywordsFromMessages(messages, key);
      }
    }
  },

  _addTag() {
    top.openDialog(
      "chrome://messenger/content/newTagDialog.xhtml",
      "",
      "chrome,titlebar,modal,centerscreen",
      {
        result: "",
        okCallback: (name, color) => {
          MailServices.tags.addTag(name, color, "");
          const key = MailServices.tags.getKeyForTag(name);
          TagUtils.addTagToAllDocumentSheets(key, color);

          this._toggleMessageTag(key, true);
          return true;
        },
      }
    );
  },

  /**
   * Calls the ComposeMessage function with the desired type, and proper default
   * based on the event that fired it.
   *
   * @param {nsIMsgCompType} composeType - The nsIMsgCompType type to pass.
   * @param {Event} [event] - The event that triggered the call.
   */
  async _composeMsgByType(composeType, event) {
    const msgFolder = gFolder;
    const msgUris =
      gFolder || gViewWrapper?.isSynthetic
        ? gDBView?.getURIsForSelection()
        : [window.gMessageURI];

    let messagePaneBrowser;
    let autodetectCharset;
    let selection;
    if (!mailContextMenu.selectionIsOverridden) {
      if (window.messageBrowser) {
        if (!window.messageBrowser.hidden) {
          messagePaneBrowser =
            window.messageBrowser.contentWindow.getMessagePaneBrowser();
          autodetectCharset =
            window.messageBrowser.contentWindow.autodetectCharset;
        }
      } else {
        messagePaneBrowser = window.getMessagePaneBrowser();
        autodetectCharset = window.autodetectCharset;
      }
      if (
        messagePaneBrowser &&
        !messagePaneBrowser.isRemoteBrowser &&
        Services.prefs.getBoolPref("mailnews.reply_quoting_selection")
      ) {
        const actor =
          messagePaneBrowser.browsingContext.currentWindowGlobal.getActor(
            "MailMessage"
          );
        selection = await actor.sendQuery("MailMessage:GetSelectionForQuoting");
      }
    }

    top.ComposeMessage(
      composeType,
      event?.shiftKey
        ? Ci.nsIMsgCompFormat.OppositeOfDefault
        : Ci.nsIMsgCompFormat.Default,
      msgFolder,
      msgUris,
      selection,
      autodetectCharset
    );
  },

  _navigate(navigationType) {
    if (
      [Ci.nsMsgNavigationType.back, Ci.nsMsgNavigationType.forward].includes(
        navigationType
      )
    ) {
      const { messageHistory } = window.messageBrowser?.contentWindow ?? window;
      const noCurrentMessage = messageHistory.canPop(0);
      let relativePosition = -1;
      if (navigationType === Ci.nsMsgNavigationType.forward) {
        relativePosition = 1;
      } else if (noCurrentMessage) {
        relativePosition = 0;
      }
      const newMessageURI = messageHistory.pop(relativePosition)?.messageURI;
      if (!newMessageURI) {
        return;
      }
      const msgHdr =
        MailServices.messageServiceFromURI(newMessageURI).messageURIToMsgHdr(
          newMessageURI
        );
      if (msgHdr) {
        if (window.threadPane) {
          window.selectMessage(msgHdr);
        } else {
          window.displayMessage(newMessageURI);
        }
      }
      return;
    }

    const resultKey = { value: nsMsgKey_None };
    const resultIndex = { value: nsMsgViewIndex_None };
    const threadIndex = {};

    let expandCurrentThread = false;
    const currentIndex = window.threadTree
      ? window.threadTree.currentIndex
      : -1;
    let addedRowsByViewNavigate = 0;

    // If we're doing next unread, and a collapsed thread is selected, and
    // the top level message is unread, just set the result manually to
    // the top level message, without using viewNavigate.
    if (
      navigationType == Ci.nsMsgNavigationType.nextUnreadMessage &&
      currentIndex != -1 &&
      gViewWrapper.isCollapsedThreadAtIndex(currentIndex) &&
      !(gDBView.getFlagsAt(currentIndex) & Ci.nsMsgMessageFlags.Read)
    ) {
      expandCurrentThread = true;
      resultIndex.value = currentIndex;
      resultKey.value = gDBView.getKeyAt(currentIndex);
    } else {
      const countBefore = gDBView.rowCount;
      gDBView.viewNavigate(
        navigationType,
        resultKey,
        resultIndex,
        threadIndex,
        true
      );
      addedRowsByViewNavigate = gDBView.rowCount - countBefore;
      if (resultIndex.value == nsMsgViewIndex_None) {
        CrossFolderNavigation(navigationType, this._navigate);
        return;
      }
      if (resultKey.value == nsMsgKey_None) {
        return;
      }
    }

    if (window.threadTree) {
      if (
        gDBView.selection.count == 1 &&
        window.threadTree.selectedIndex == resultIndex.value &&
        !expandCurrentThread
      ) {
        return;
      }
      const addedRows = Math.max(
        addedRowsByViewNavigate,
        window.threadTree.expandRowAtIndex(resultIndex.value)
      );
      // Do an instant scroll before setting the index to avoid animation.
      window.threadTree.scrollToIndex(resultIndex.value, true);
      window.threadTree.selectedIndex = resultIndex.value;
      // If the thread index has not been determined by viewNavigate(), its
      // return value will be either 0 or nsMsgViewIndex_None.
      const firstIndex =
        threadIndex.value == 0 || threadIndex.value == nsMsgViewIndex_None
          ? resultIndex.value
          : threadIndex.value;
      // Scroll the thread to the most reasonable position.
      window.threadTree.scrollExpandedRowIntoView(
        resultIndex.value,
        addedRows,
        false,
        firstIndex
      );
      // Focus the thread tree, unless the message pane has focus.
      if (
        Services.focus.focusedWindow !=
        window.messageBrowser.contentWindow?.getMessagePaneBrowser()
          .contentWindow
      ) {
        // There's something strange going on here – calling `focus`
        // immediately can cause the scroll position to return to where it was
        // before changing folders, which starts a cascade of "scroll" events
        // until the tree scrolls to the top.
        setTimeout(() => window.threadTree.table.body.focus());
      }
    } else {
      if (window.gMessage.messageKey == resultKey.value) {
        return;
      }

      gDBView.selection.select(resultIndex.value);
      window.displayMessage(gDBView.URIForFirstSelectedMessage, gViewWrapper);
    }
  },
};
// Add the controller to this window's controllers, so that built-in commands
// such as cmd_selectAll run our code instead of the default code.
window.controllers.insertControllerAt(0, commandController);

var dbViewWrapperListener = {
  _allMessagesLoaded: false,
  _nextViewIndexAfterDelete: null,
  /**
   * Incremented every time `_nextViewIndexAfterDelete` is set, so that a
   * deferred handler can tell whether the value still belongs to the removal
   * it was scheduled for.
   *
   * @type {integer}
   */
  _nextViewIndexGeneration: 0,

  interactive: true,
  threadPaneCommandUpdater: {
    QueryInterface: ChromeUtils.generateQI([
      "nsIMsgDBViewCommandUpdater",
      "nsISupportsWeakReference",
    ]),
    updateNextMessageAfterDelete() {
      dbViewWrapperListener._nextViewIndexAfterDelete = gDBView
        ? gDBView.msgToSelectAfterDelete
        : null;
      dbViewWrapperListener._nextViewIndexGeneration++;
    },
    selectedMessageRemoved() {
      // Virtual folders end up here while being loaded, when they restore their
      // hits from cache, and then realize that some messages no longer exist.
      // Exit early, to not trigger code which resets the selection after delete,
      // which would interfere with selection restore while the virtual folder is
      // being loaded.
      if (
        !dbViewWrapperListener.allMessagesLoaded &&
        gFolder.getFlag(Ci.nsMsgFolderFlags.Virtual)
      ) {
        return;
      }

      // Remember which removal the deferred call below is about. Another
      // delete/move/archive operation may store its own index before the
      // timeout runs, and that operation must update the selection itself
      // when it completes. Acting on its index here would select a message
      // before anything has been removed, firing a spurious "select" event.
      this._generation = dbViewWrapperListener._nextViewIndexGeneration;

      // We need to invalidate the tree, but this method could get called
      // multiple times, so we won't invalidate until we get to the end of the
      // event loop.
      if (this._timeout) {
        return;
      }
      this._timeout = setTimeout(() => {
        if (
          this._generation == dbViewWrapperListener._nextViewIndexGeneration
        ) {
          dbViewWrapperListener.onMessagesRemoved();
        }
        window.threadTree?.invalidate();
        delete this._timeout;
      });
    },
  },

  get allMessagesLoaded() {
    return this._allMessagesLoaded;
  },
  get shouldUseMailViews() {
    return !!top.ViewPickerBinding?.isVisible;
  },
  get shouldDeferMessageDisplayUntilAfterServerConnect() {
    return false;
  },

  /**
   * Let the viewWrapper know if it should mark the messages read when leaving
   * the provided folder.
   *
   * TODO: Consider retiring this in favor of an folders.onLeavingFolder API
   * event (or something similar) that add-ons could hook into.
   *
   * @param {nsIMsgFolder} msgFolder
   * @returns {boolean} true if we should mark this folder as read when leaving
   *   it.
   */
  shouldMarkMessagesReadOnLeavingFolder(msgFolder) {
    return Services.prefs.getBoolPref(
      `mailnews.mark_message_read.${msgFolder.server.type}`,
      false
    );
  },
  onFolderLoading() {},
  onSearching() {},
  onCreatedView() {
    this._allMessagesLoaded = false;

    if (!window.threadTree || !gViewWrapper) {
      if (
        location.href == "about:message" &&
        (window.msgLoading || window.msgLoaded)
      ) {
        // Apparently the view has been re-created after the underlying folder
        // has been compacted.
        window.ReloadMessage();
      }
      return;
    }

    for (const col of ThreadPaneColumns.getCustomColumns()) {
      gDBView.addColumnHandler(col.id, col.handler);
    }
    window.threadPane.updateCardColumns();
    window.threadPane.setTreeView(gDBView);
    window.threadPane.restoreSortIndicator();
    window.threadPane.restoreThreadState(gViewWrapper.isSingleFolder);
    window.threadPane.isFirstScroll = true;
    window.threadPane.scrollDetected = false;
    window.threadPane.scrollToLatestRowIfNoSelection();
  },
  onDestroyingView(folderIsComingBack) {
    this._allMessagesLoaded = false;

    if (!window.threadTree) {
      return;
    }

    if (folderIsComingBack) {
      // We'll get a new view of the same folder (e.g. with a quick filter) -
      // try to preserve the selection.
      window.threadPane.saveSelection();
      return;
    }
    gDBView?.setJSTree(null);
    window.threadPane.setTreeView(null);
  },
  onLoadingFolder() {
    window.quickFilterBar?.onFolderChanged();
  },
  onDisplayingFolder() {},
  onLeavingFolder() {},
  /**
   * @param {boolean} all - Whether all messages have now been loaded.
   *   When false, expect that updateFolder or a search will soon come along
   *   with another load. The all==false case is needed for good perceived
   *   performance. Updating the folder can take seconds during which you
   *   would otherwise not be able to see the message list for the folder, which
   *   may or may not really change once we get the update from the server.
   */
  onMessagesLoaded(all) {
    this._allMessagesLoaded = all;

    if (!window.threadPane) {
      return;
    }

    if (all) {
      window.threadPane.restoreThreadState(
        gViewWrapper?.search.hasSearchTerms || gViewWrapper?.isSynthetic
      );
    }

    // Try to restore what was selected. Keep the saved selection (if there is
    // one) until we have all of the messages. This will also reveal selected
    // messages in collapsed threads.
    window.threadPane.restoreSelection({ discard: all });

    if (all || gViewWrapper.search.hasSearchTerms) {
      let newMessageFound = false;
      if (window.threadPane.scrollToNewMessage) {
        const firstNewMsg = gFolder.firstNewMessage;
        if (firstNewMsg) {
          const index = gDBView.findIndexOfMsgHdr(firstNewMsg, true);
          if (index != nsMsgViewIndex_None) {
            window.threadTree.scrollToIndex(index, true);
            newMessageFound = true;
          }
        }
        window.threadPane.scrollToNewMessage = false;
      }
      window.threadTree.reset();
      if (!newMessageFound && !window.threadPane.scrollDetected) {
        window.threadPane.scrollToLatestRowIfNoSelection();
      }
      if (all) {
        window.dispatchEvent(new CustomEvent("allMessagesLoaded"));
      }
    }
    // To be consistent with the behavior in saved searches, update the message
    // count in synthetic views when a quick filter term is entered or cleared.
    if (gViewWrapper?.isSynthetic) {
      window.threadPaneHeader.updateMessageCount(gDBView.numMsgsInView);
    }
    window.quickFilterBar?.onMessagesChanged();
  },
  onMailViewChanged() {
    window.dispatchEvent(new CustomEvent("MailViewChanged"));
  },
  onSortChanged() {
    // If there is no selection, scroll to the most relevant end.
    window.threadPane?.scrollToLatestRowIfNoSelection();
  },
  onMessagesRemoved() {
    window.quickFilterBar?.onMessagesChanged();

    if (!gDBView || (!gFolder && !gViewWrapper?.isSynthetic)) {
      // This can't be a notification about the message currently displayed.
      return;
    }

    const rowCount = gDBView.rowCount;

    // There's no messages left.
    if (rowCount == 0) {
      if (location.href == "about:3pane") {
        // In a 3-pane tab, clear the message pane and selection.
        window.threadTree.selectedIndex = -1;
      } else if (window.parent && window.parent.location != "about:3pane") {
        // In a standalone message tab or window, close the tab or window.
        const tabmail = window.parent.document.getElementById("tabmail");
        if (tabmail) {
          tabmail.closeTab(window.tabOrWindow);
        } else {
          window.parent.close();
        }
      }
      this._nextViewIndexAfterDelete = null;
      return;
    }

    if (
      this._nextViewIndexAfterDelete != null &&
      this._nextViewIndexAfterDelete != nsMsgViewIndex_None
    ) {
      // Select the next message in the view, based on what we were told in
      // updateNextMessageAfterDelete.
      if (this._nextViewIndexAfterDelete >= rowCount) {
        this._nextViewIndexAfterDelete = rowCount - 1;
      }
      if (
        this._nextViewIndexAfterDelete > -1 &&
        !mailContextMenu.selectionIsOverridden
      ) {
        if (location.href == "about:3pane") {
          // A "select" event should fire here, but setting the selected index
          // might not fire it. OTOH, we want it to fire only once, so see if
          // the event is fired, and if not, fire it.
          let eventFired = false;
          const onSelect = () => (eventFired = true);

          window.threadTree.addEventListener("select", onSelect, {
            once: true,
          });
          window.threadTree.selectedIndex = this._nextViewIndexAfterDelete;
          window.threadTree.removeEventListener("select", onSelect);

          if (!eventFired) {
            window.threadTree.dispatchEvent(new CustomEvent("select"));
          }
        } else if (parent?.location != "about:3pane") {
          if (
            Services.prefs.getBoolPref("mail.close_message_window.on_delete")
          ) {
            // Bail out early if this is about a partial POP3 message that has
            // just been completed and reloaded.
            if (document.body.classList.contains("completed-message")) {
              document.body.classList.remove("completed-message");
              return;
            }
            // Close the tab or window if the displayed message is deleted.
            const tabmail = top.document.getElementById("tabmail");
            if (tabmail) {
              tabmail.closeTab(window.tabOrWindow);
            } else {
              top.close();
            }
            return;
          }
          gDBView.selection.select(this._nextViewIndexAfterDelete);
          window.displayMessage(
            gDBView.getURIForViewIndex(this._nextViewIndexAfterDelete),
            gViewWrapper
          );
        }
      }
      this._nextViewIndexAfterDelete = null;
    }
  },
  onMessageRemovalFailed() {
    this._nextViewIndexAfterDelete = null;
  },
  onMessageCountsChanged() {
    window.quickFilterBar?.onMessagesChanged();
  },
};

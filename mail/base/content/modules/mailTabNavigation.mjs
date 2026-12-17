/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
const { XPCOMUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/XPCOMUtils.sys.mjs"
);

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  FolderUtils: "resource:///modules/FolderUtils.sys.mjs",
  MailUtils: "resource:///modules/MailUtils.sys.mjs",
});
XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "nextMode",
  "mailnews.nav_crosses_folders"
);
ChromeUtils.defineLazyGetter(lazy, "messengerBundle", () =>
  Services.strings.createBundle(
    "chrome://messenger/locale/messenger.properties"
  )
);

/**
 * Find the next message matching the criteria, and select it.
 *
 * @param {?integer} start - If given, only include rows after this index.
 * @param {?integer} end - If given, only include rows before this index.
 * @param {-1|1} delta - The direction to move. -1 is up, 1 is down.
 * @param {?string} match - If given, a row's properties must include this to
 *   be selected. If not given, any row can be selected.
 * @param {?string} container - If given, a container row's properties must
 *   include this to be opened. If not given, a container row will always be
 *   opened.
 * @returns {?object} An object containing these values (or null):
 *   - index - The index of a matching message.
 *   - addedRows - If a thread was expanded, the number of rows that were
 *       added.
 *   - threadRootIndex - If a thread was expanded, the index of the root
 *       message in that thread.
 */
function findNext(start, end, delta, match, container) {
  const dbView = window.gDBView;

  start ??= -1;
  end ??= dbView.rowCount;
  // TODO: Instead of regexp, use `row.hasProperty` once it's available.
  const matchPattern = match ? new RegExp(`\\b${match}\\b`) : null;
  const containerPattern = container ? new RegExp(`\\b${container}\\b`) : null;

  let index = delta == -1 ? end : start;
  let addedRows = 0;
  let threadRootIndex;

  if (
    delta == 1 &&
    index >= 0 &&
    index < dbView.rowCount &&
    dbView.isContainer(index) &&
    !dbView.isContainerOpen(index)
  ) {
    // Special case where we're going downwards and there's a collapsed thread
    // at the current index. We should check the messages in the thread, even
    // the one at the current index.
    start--;
  } else {
    index += delta;
  }

  function openContainer() {
    if (
      dbView.getLevel(index) == 0 &&
      dbView.isContainer(index) &&
      !dbView.isContainerOpen(index)
    ) {
      threadRootIndex = index;
      const countBefore = dbView.rowCount;
      dbView.toggleOpenState(index);
      addedRows = dbView.rowCount - countBefore;
      end += addedRows;
      return true;
    }
    return false;
  }

  while (index > start && index < end) {
    if (
      !containerPattern ||
      containerPattern.test(dbView.getRowProperties(index))
    ) {
      // (Yes, these conditions could be collapsed, but it's confusing.)
      if (openContainer() && delta == -1) {
        // If we expanded a thread, go the last message before moving upwards.
        index += addedRows;
      }
    }
    if (!matchPattern || matchPattern.test(dbView.getRowProperties(index))) {
      openContainer();
      return { index, addedRows, threadRootIndex };
    }
    index += delta;
  }
  return null;
}

/**
 * Find the next message matching the criteria, and select it.
 *
 * @param {-1|1} delta - The direction to move. -1 is up, 1 is down.
 * @param {?string} match - See `findNext`.
 * @param {?string} container - See `findNext`.
 * @param {boolean} [wrap=false] - Should the search wrap around?
 * @returns {boolean} If we selected a message.
 */
function selectNextOrPrevious(delta, match, container, wrap = false) {
  const dbView = window.gDBView;

  let current = dbView.selection.currentIndex;
  let next;
  if (delta == -1) {
    if (current == -1) {
      // No current message, start searching from the bottom.
      current = dbView.rowCount;
    }
    next = findNext(undefined, current, delta, match, container);
  } else {
    next = findNext(current, undefined, delta, match, container);
  }
  if (!next && wrap) {
    if (delta == -1) {
      next = findNext(current, undefined, delta, match, container);
    } else {
      next = findNext(undefined, current, delta, match, container);
    }
  }
  if (!next) {
    return false;
  }

  let { index, addedRows, threadRootIndex } = next;
  if (index < 0 || index >= dbView.rowCount) {
    return false;
  }

  if (window.threadTree) {
    // Save the scroll position from before we select a new row.
    const visibleTop = window.threadTree.scrollTop;
    window.threadTree.selectedIndex = index;

    if (threadRootIndex === undefined) {
      // We need to find the index of the thread root and size of the thread
      // so that scrollExpandedRowIntoView works properly.
      // TODO: Once the view is a TreeDataAdapter, use the more performant
      // methods available there.
      let parentIndex = index;
      do {
        threadRootIndex = parentIndex;
        parentIndex = dbView.getParentIndex(threadRootIndex);
      } while (parentIndex != -1);
      let nextIndex = threadRootIndex + 1;
      while (nextIndex < dbView.rowCount && dbView.getLevel(nextIndex) > 0) {
        nextIndex++;
      }
      addedRows = nextIndex - threadRootIndex - 1;
    }

    // Scroll the thread to the most reasonable position.
    window.threadTree.scrollExpandedRowIntoView(
      index,
      addedRows,
      false,
      threadRootIndex,
      visibleTop
    );
    // Focus the thread tree, unless the message pane has focus.
    if (
      Services.focus.focusedWindow !=
      window.messageBrowser.contentWindow?.getMessagePaneBrowser().contentWindow
    ) {
      window.threadTree.table.body.focus();
    }
  } else {
    dbView.selection.select(index);
    window.displayMessage(
      dbView.URIForFirstSelectedMessage,
      window.gViewWrapper
    );
  }

  return true;
}

/**
 * Should next/previous commands be enabled?
 *
 * @returns {boolean}
 */
function canSelectNextOrPrevious() {
  if (window.parent && window.parent.location == "about:3pane") {
    // If we're in about:message inside about:3pane, defer to about:3pane.
    return false;
  }
  return !!(
    window.gDBView &&
    (window.gViewWrapper.isSynthetic || window.gFolder)
  );
}

window.commandController.registerCallback(
  "cmd_nextMsg",
  () => selectNextOrPrevious(1),
  canSelectNextOrPrevious
);
window.commandController.registerCallback(
  "cmd_previousMsg",
  () => selectNextOrPrevious(-1),
  canSelectNextOrPrevious
);
window.commandController.registerCallback(
  "cmd_nextUnreadMsg",
  () => {
    const found = selectNextOrPrevious(1, "unread", "hasUnread", true);
    // 0: "next" goes to the next folder, without prompting
    // 1: "next" goes to the next folder, and prompts (the default)
    // 2: "next" does nothing when there are no unread messages
    if (found || ![0, 1].includes(lazy.nextMode) || !window.gFolder) {
      return;
    }

    // Ignore these folders when doing cross-folder navigation.
    const ignoreFlags =
      Ci.nsMsgFolderFlags.Trash |
      Ci.nsMsgFolderFlags.SentMail |
      Ci.nsMsgFolderFlags.Drafts |
      Ci.nsMsgFolderFlags.Queue |
      Ci.nsMsgFolderFlags.Templates |
      Ci.nsMsgFolderFlags.Junk;
    const canNavigateTo = f =>
      !f.isSpecialFolder(ignoreFlags, true) && f.getNumUnread(false);

    const allFolders = lazy.FolderUtils.allFoldersSorted();
    const thisFolder = allFolders.indexOf(window.gFolder);
    let nextFolder;
    // Look for a folder after the current folder.
    for (let i = thisFolder + 1; i < allFolders.length; i++) {
      if (canNavigateTo(allFolders[i])) {
        nextFolder = allFolders[i];
        break;
      }
    }
    if (!nextFolder) {
      // Look for a folder before the current folder.
      for (let i = 0; i < thisFolder; i++) {
        if (canNavigateTo(allFolders[i])) {
          nextFolder = allFolders[i];
          break;
        }
      }
    }
    if (!nextFolder) {
      return;
    }

    if (lazy.nextMode == 1) {
      const promptText = lazy.messengerBundle.formatStringFromName(
        "advanceNextPrompt",
        [nextFolder.localizedName]
      );
      if (
        Services.prompt.confirmEx(
          window,
          null,
          promptText,
          Services.prompt.STD_YES_NO_BUTTONS,
          null,
          null,
          null,
          null,
          {}
        )
      ) {
        return;
      }
    }

    if (window.threadPane) {
      // In about:3pane.
      window.addEventListener(
        "allMessagesLoaded",
        () => selectNextOrPrevious(1, "unread", "hasUnread", true),
        { once: true }
      );
      window.threadPane.forgetSavedSelection(nextFolder.URI);
      window.displayFolder(nextFolder.URI);
    } else {
      // In standalone about:message. Do just enough to call
      // `selectNextOrPrevious` again.
      window.gViewWrapper.close();
      window.gViewWrapper = new window.DBViewWrapper(
        window.dbViewWrapperListener
      );
      window.gViewWrapper._viewFlags = Ci.nsMsgViewFlagsType.kThreadedDisplay;
      window.gViewWrapper.open(nextFolder);
      const selection = (window.gDBView.selection = new window.TreeSelection());
      selection.view = window.gDBView;
      // We're now in a bit of a weird state until `displayMessage` is called,
      // but being here means we have everything we need for that to happen.
      selectNextOrPrevious(1, "unread", "hasUnread", true);
    }
  },
  canSelectNextOrPrevious
);
window.commandController.registerCallback(
  "cmd_previousUnreadMsg",
  () => selectNextOrPrevious(-1, "unread", "hasUnread"),
  canSelectNextOrPrevious
);
window.commandController.registerCallback(
  "cmd_nextUnreadThread",
  () => {
    const dbView = window.gDBView;
    if (dbView.selection.currentIndex >= 0) {
      const currentThread = dbView.getThreadContainingIndex(
        dbView.selection.currentIndex
      );
      const currentMessages = new Set();
      for (let i = 0; i < currentThread.numChildren; i++) {
        const message = currentThread.getChildHdrAt(i);
        if (!message.isRead) {
          currentMessages.add(message);
        }
      }
      // Can a thread be in multiple folders? In the new database, sure!
      lazy.MailUtils.batchByFolder(currentMessages, (folder, messages) =>
        folder.markMessagesRead(messages, true)
      );
    }
    window.commandController.doCommand("cmd_nextUnreadMsg");
  },
  canSelectNextOrPrevious
);
// TODO: `hasFlagged` isn't a thing. But it should be. Collapsed threads with
// flagged messages inside will not be opened.
window.commandController.registerCallback(
  "cmd_nextFlaggedMsg",
  () => selectNextOrPrevious(1, "flagged", "hasFlagged", true),
  canSelectNextOrPrevious
);
window.commandController.registerCallback(
  "cmd_previousFlaggedMsg",
  () => selectNextOrPrevious(-1, "flagged", "hasFlagged", true),
  canSelectNextOrPrevious
);

/**
 * Go forward/back in the message display history.
 *
 * @param {"cmd_goForward"|"cmd_goBack"} command
 */
function goForwardOrBack(command) {
  const { messageHistory } = window.messageBrowser?.contentWindow ?? window;
  const noCurrentMessage = messageHistory.canPop(0);
  let relativePosition = -1;
  if (command == "cmd_goForward") {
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
}

/**
 * Should forward/back commands be enabled?
 *
 * @param {"cmd_goForward"|"cmd_goBack"} command
 * @returns {boolean}
 */
function canGoForwardOrBack(command) {
  if (window.parent && window.parent.location == "about:3pane") {
    // If we're in about:message inside about:3pane, defer to about:3pane.
    return false;
  }
  if (!window.gDBView) {
    return false;
  }

  const isDummyMessage = !window.gViewWrapper.isSynthetic && !window.gFolder;

  const activeMessageHistory = (window.messageBrowser?.contentWindow ?? window)
    .messageHistory;
  const relPos = command === "cmd_goBack" ? -1 : 1;
  if (relPos === -1 && activeMessageHistory.canPop(0)) {
    return !isDummyMessage;
  }
  return !isDummyMessage && activeMessageHistory.canPop(relPos);
}

window.commandController.registerCallback(
  "cmd_goForward",
  () => goForwardOrBack("cmd_goForward"),
  () => canGoForwardOrBack("cmd_goForward")
);
window.commandController.registerCallback(
  "cmd_goBack",
  () => goForwardOrBack("cmd_goBack"),
  () => canGoForwardOrBack("cmd_goBack")
);

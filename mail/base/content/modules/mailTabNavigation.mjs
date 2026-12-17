/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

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

  const { index, addedRows, threadRootIndex } = next;
  if (index < 0 || index >= window.gDBView.rowCount) {
    return false;
  }

  if (window.threadTree) {
    window.threadTree.selectedIndex = index;

    // Scroll the thread to the most reasonable position.
    window.threadTree.scrollExpandedRowIntoView(
      index,
      addedRows,
      false,
      threadRootIndex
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

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);
const { XULStoreUtils } = ChromeUtils.importESModule(
  "resource:///modules/XULStoreUtils.sys.mjs"
);

// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://messenger/content/pane-splitter.mjs";
import { TreeSelection } from "chrome://messenger/content/TreeSelection.mjs";

// Account for the mac OS accelerator key variation.
// Use these strings to check keyboard event properties.
const accelKeyName = AppConstants.platform == "macosx" ? "metaKey" : "ctrlKey";
const otherKeyName = AppConstants.platform == "macosx" ? "ctrlKey" : "metaKey";

/**
 * Definition of a TreeView table column. Not all of these properties are for
 * every TreeView, and their implementation should be moved out of this file.
 *
 * @typedef {object} ColumnDef
 * @property {string} id - How this column is referred to by code. Should be
 *   unique to the document containing the TreeView, and avoid characters that
 *   might cause problems for CSS or JS identifiers.
 * @property {boolean} [cellIcon=false] - Cell content contains an
 *   <img class="icon"> element as well as any text content.
 * @property {string} [checkbox] - Cell content is an <input type="checkbox">
 *   element, which is checked if the row has the named property. Toggling the
 *   checkbox element adds or removes the row property as appropriate.
 * @property {boolean} [custom=false] - Custom column for about:3pane.
 * @property {boolean} [delete=false] - Column handles delete actions.
 * @property {boolean} [hidden=false] - Column is hidden.
 * @property {boolean} [icon=false] - Cell content is an icon.
 * @property {object} [l10n] - Fluent string definitions.
 * @property {string} [l10n.cell] - Fluent string to use in cells.
 * @property {string} [l10n.a11y] - Fluent string to use as the screen-reader
 *   label for the column header.
 * @property {string} [l10n.header] - Fluent string to use in the column header.
 * @property {string} [l10n.menuitem] - Fluent string to use in the column
 *   picker menu.
 * @property {string} [name] - Hard-wired string to use in the column header,
 *   if `l10n.header` isn't specified.
 * @property {integer} [ordinal] - Position of the column (deprecated).
 * @property {boolean} [picker=true] - If false, the column will be disabled
 *   in the column picker menu.
 * @property {boolean} [resizable=true] - Whether the column will be resizable.
 * @property {boolean} [select=false] - Column handles bulk selection.
 * @property {boolean} [sortable=true] - Whether the column will be sortable.
 * @property {string} [sortKey] - Used for sorting about:3pane message list.
 * @property {boolean} [thread=false] - Column handles thread toggling.
 * @property {boolean} [twisty=false] - Cell content contains a twisty as well
 *   as any text content.
 * @property {integer} [width] - Width of the column.
 */

/**
 * Main tree view container that takes care of generating the main scrollable
 * DIV and the tree table.
 */
export class BaseTreeView extends HTMLElement {
  static observedAttributes = ["rows"];

  /**
   * If true, calls to the invalidate* and rowCountChanged functions return
   * early with no effect. This should be set and cleared within the same
   * synchronous operation (i.e. no `await` calls) and a try/finally block
   * should be used to ensure it is cleared in all cases.
   *
   * @type {boolean}
   */
  #ignoreChanges = false;

  /**
   * The number of rows on either side to keep of the visible area to keep in
   * memory in order to avoid visible blank spaces while the user scrolls.
   *
   * This member is visible for testing and should not be used outside of this
   * class in production code.
   *
   * @type {integer}
   */
  _toleranceSize = 0;

  /**
   * Set the size of the tolerance buffer based on the number of rows which can
   * be visible at once.
   */
  #calculateToleranceBufferSize() {
    this._toleranceSize = this._calculateVisibleRowCount() * 2;
  }

  /**
   * @type {ResizeObserver}
   */
  #resizeObserver = null;

  /**
   * Index of the first row that exists in the DOM. Includes rows in the
   * tolerance buffer if they have been added.
   *
   * @type {integer}
   */
  #firstBufferRowIndex = 0;

  /**
   * Index of the last row that exists in the DOM. Includes rows in the
   * tolerance buffer if they have been added.
   *
   * @type {integer}
   */
  #lastBufferRowIndex = 0;

  /**
   * Index of the first visible row.
   *
   * @type {integer}
   */
  #firstVisibleRowIndex = 0;

  /**
   * Index of the last visible row.
   *
   * @type {integer}
   */
  #lastVisibleRowIndex = 0;

  /**
   * Row indices mapped to the row elements that exist in the DOM.
   *
   * @type {Map<integer, HTMLTableRowElement>}
   */
  _rows = new Map();

  /**
   * The current view.
   *
   * @type {nsITreeView|TreeDataAdapter}
   */
  _view = null;

  /**
   * The current selection. This remains null in `BaseTreeView` but it's
   * defined here to keep things simple.
   *
   * @type {nsITreeSelection}
   */
  _selection = null;

  /**
   * A handle to the callback to fill the buffer when we aren't busy painting.
   *
   * @type {number}
   */
  #bufferFillIdleCallbackHandle = null;

  /**
   * Returns true if this tree view is ready for interaction.
   *
   * @type {boolean}
   */
  get isReady() {
    return (
      this.hasConnected &&
      this._view &&
      (this._height > 0 || this._view.rowCount === 0) &&
      !this.#bufferFillIdleCallbackHandle
    );
  }
  /**
   * The virtualized table containing our rows.
   *
   * @type {TreeViewTable}
   */
  table = null;

  /**
   * An event to fire to indicate the work of filling the buffer is complete.
   * This will fire once both visible and tolerance rows are ready. It will also
   * fire if no change to the buffer is required.
   *
   * This member is visible in order to provide a reliable indicator to tests
   * that all expected rows should be in place. It should not be used in
   * production code.
   *
   * @type {Event}
   */
  _rowBufferReadyEvent = null;

  /**
   * Fire the provided event, if any, in order to indicate that any necessary
   * buffer modification work is complete, including if no work is necessary.
   */
  #dispatchRowBufferReadyEvent() {
    // Don't fire if we're currently waiting on buffer fills; let the callback
    // do that when it's finished.
    if (this._rowBufferReadyEvent && !this.#bufferFillIdleCallbackHandle) {
      this.dispatchEvent(this._rowBufferReadyEvent);
    }
  }

  /**
   * Determine the height of the visible row area, excluding any chrome which
   * covers elements.
   *
   * @returns {integer} - The height of the area into which visible rows are
   *   rendered.
   */
  #calculateVisibleHeight() {
    if (this.headerHidden) {
      return this._height;
    }
    // Account for the table header height in a sticky position above the body.
    return this._height - this.table.header._height;
  }

  /**
   * Determine how many rows are visible in the client presently.
   *
   * WARNING: This may cause synchronous reflow if used after modifying the DOM.
   *
   * @protected
   * @returns {integer} - The number of visible or partly-visible rows.
   */
  _calculateVisibleRowCount() {
    return Math.ceil(
      this.#calculateVisibleHeight() / this._rowElementClass.ROW_HEIGHT
    );
  }

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    // Prevent this element from being part of the roving tab focus since we
    // handle that independently for the TreeViewTableBody and we don't want any
    // interference from this.
    this.tabIndex = -1;
    this.classList.add("tree-view-scrollable-container");

    this.table = document.createElement("table", { is: "tree-view-table" });
    this.appendChild(this.table);

    this.placeholder = this.querySelector(`slot[name="placeholders"]`);

    this.addEventListener("click", this);
    this.addEventListener("keydown", this);
    this.addEventListener("scroll", this);
    this.addEventListener("mousedown", this);

    this._height = this.clientHeight;
    this.#resizeObserver = new ResizeObserver(() => {
      if (this.clientHeight === 0) {
        // Ignore this change if the widget has been hidden. There's not much
        // point in continuing with a height of 0. When it becomes visible
        // again, another resize event will happen.
        return;
      }

      const previousHeight = this._height;
      this._height = this.clientHeight;

      // The width of the table isn't important to virtualizing the table. Skip
      // updating if the height hasn't changed.
      if (this._height == previousHeight) {
        this.#dispatchRowBufferReadyEvent();
        return;
      }

      if (!this._rowElementClass) {
        this.#dispatchRowBufferReadyEvent();
        return;
      }

      // The number of rows in the tolerance buffer is based on the number of
      // rows which can be visible. Update it.
      this.#calculateToleranceBufferSize();

      // There's not much point in reducing the number of rows on resize. Scroll
      // height remains the same and we can retain the extra rows in the buffer.
      if (this._height > previousHeight) {
        this.#ensureVisibleRowsAreDisplayed();
      } else {
        this.#dispatchRowBufferReadyEvent();
      }
    });
    this.#resizeObserver.observe(this);
  }

  disconnectedCallback() {
    this.#resetRowBuffer();
    this.#resizeObserver.disconnect();
  }

  attributeChangedCallback(attrName, oldValue, newValue) {
    this._rowElementName = newValue || "tree-view-table-row";
    this._rowElementClass = customElements.get(this._rowElementName);

    this.#calculateToleranceBufferSize();

    if (this._view) {
      this.reset();
    }
  }

  handleEvent(event) {
    switch (event.type) {
      case "click": {
        // This behaviour is only for BaseTreeView. TreeView replaces it.
        const row = event.target.closest("tr");
        if (
          row &&
          this._view.isContainer(row.index) &&
          event.target.closest(".twisty")
        ) {
          if (this._view.isContainerOpen(row.index)) {
            this.collapseRowAtIndex(row.index);
          } else {
            const addedRows = this.expandRowAtIndex(row.index);
            this.scrollExpandedRowIntoView(row.index, addedRows);
          }
        }
        break;
      }
      case "keydown": {
        // This behaviour is only for BaseTreeView. TreeView replaces it.
        const row = event.target.closest("tr");
        if (!row || event[otherKeyName]) {
          break;
        }

        if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault();
          const isArrowRight = event.key == "ArrowRight";
          const isRTL = this.matches(":dir(rtl)");
          if (isArrowRight == isRTL) {
            // Collapse action.
            if (this._view.isContainerOpen(row.index)) {
              this.collapseRowAtIndex(row.index);
            }
          } else if (this._view.isContainer(row.index)) {
            // Expand action.
            if (!this._view.isContainerOpen(row.index)) {
              const addedRows = this.expandRowAtIndex(row.index);
              this.scrollExpandedRowIntoView(row.index, addedRows, true);
            }
          }
        }
        break;
      }
      case "scroll":
        this.#ensureVisibleRowsAreDisplayed(true);
        break;
      case "mousedown":
        // If this happened on the empty space below the tree table, set or
        // keep the focus there.
        if (event.target == this) {
          this.ensureCorrectFocus();
          event.preventDefault();
        }
        break;
    }
  }

  /**
   * The current view for this list.
   *
   * @type {nsITreeView|TreeDataAdapter}
   */
  get view() {
    return this._view;
  }

  set view(view) {
    if (this._view) {
      this._view.setTree(null);
      this._view.selection = null;
    }

    this._view = view;
    if (view) {
      try {
        view.setTree(this);
      } catch (ex) {
        // This isn't a XULTreeElement, and we can't make it one, so if the
        // `setTree` call crosses XPCOM, an exception will be thrown.
        if (ex.result != Cr.NS_ERROR_XPC_BAD_CONVERT_JS) {
          throw ex;
        }
      }
    }

    // Clear the height of the top spacer to avoid confusing
    // `#ensureVisibleRowsAreDisplayed`.
    this.table.spacerTop.setHeight(0);
    this.reset();

    this.dispatchEvent(new CustomEvent("viewchange"));
  }

  get headerHidden() {
    return this.table.header.hidden;
  }

  set headerHidden(hidden) {
    this.table.header.hidden = hidden;
  }

  /**
   * Using a keyboard, navigate cells in a row left or right.
   *
   * @param {KeyboardEvent} event
   */
  navigateRowCells(event) {
    const row = this.querySelector("tr.current");

    // If direction is rtl, nextKey is "ArrowLeft" and prevKey is "ArrowRight".
    // If direction if ltr, nextKey is "ArrowRight" and prevKey is "ArrowLeft".
    const nextKey = document.dir === "rtl" ? "ArrowLeft" : "ArrowRight";

    // Find the next visible cell if there is already a current cell.
    const currentCell = row.querySelector("td.current-cell");
    if (currentCell) {
      const cell = this.adjacentVisibleSiblingCell(event, currentCell, nextKey);
      if (!cell) {
        return;
      }
      currentCell.classList.remove("current-cell");
      cell.classList.add("current-cell");
      cell.focus();
      this.table.body.ariaActiveDescendantElement = cell;
      return;
    }

    // Add IDs to columns.
    for (const rowCell of row.querySelectorAll("td")) {
      rowCell.setAttribute(
        `id`,
        `${row.id}-${rowCell.getAttribute("data-column-name")}`
      );
    }

    // Select the first visible cell.
    const cell = row.querySelector("td:not([hidden])");
    if (!cell) {
      return;
    }
    cell.classList.add("current-cell");
    cell.focus();
    this.table.body.ariaActiveDescendantElement = cell;
  }

  /**
   * Select sibling cell.
   *
   * @param {KeyboardEvent} event
   * @param {HTMLTableCellElement} currentCell - Cell HTML element.
   * @param {string} nextKey - Key used for moving to next cell.
   * @returns {?HTMLTableCellElement} Sibling cell or null.
   */
  adjacentSiblingCell(event, currentCell, nextKey) {
    return event.key == nextKey
      ? currentCell.nextElementSibling
      : currentCell.previousElementSibling;
  }

  /**
   * Select next or previous visible adjacent cell.
   *
   * @param {KeyboardEvent} event
   * @param {HTMLTableCellElement} currentCell - Cell HTML element.
   * @param {string} nextKey - Key used for moving to next cell.
   * @returns {?HTMLTableCellElement} Visible sibling cell or null.
   */
  adjacentVisibleSiblingCell(event, currentCell, nextKey) {
    const cell = this.adjacentSiblingCell(event, currentCell, nextKey);
    return cell?.hidden
      ? this.adjacentVisibleSiblingCell(event, cell, nextKey)
      : cell;
  }

  /**
   * Remove .current-cell class from any cells.
   */
  removeCurrentCellClass() {
    for (const cell of this.querySelectorAll("td.current-cell")) {
      cell.classList.remove("current-cell");
    }
  }

  /**
   * Set the colspan of the spacer row cells.
   *
   * @param {int} count - The amount of visible columns.
   */
  setSpacersColspan(count) {
    // Add an extra column if the table is editable to account for the column
    // picker column.
    if (this.parentNode.editable) {
      count++;
    }
    this.table.spacerTop.setColspan(count);
    this.table.spacerBottom.setColspan(count);
  }

  /**
   * Clear all rows from the buffer, empty the table body, and reset spacers.
   */
  #resetRowBuffer() {
    this.#cancelToleranceFillCallback();
    this.table.body.replaceChildren();
    this._rows.clear();
    this.#firstBufferRowIndex = 0;
    this.#lastBufferRowIndex = 0;
    this.#firstVisibleRowIndex = 0;

    // Set the height of the bottom spacer to account for the now-missing rows.
    // We want to ensure that the overall scroll height does not decrease.
    // Otherwise, we may lose our scroll position and cause unnecessary
    // scrolling. However, we don't always want to change the height of the top
    // spacer for the same reason.
    const rowCount = this._view?.rowCount ?? 0;
    this.table.spacerBottom.setHeight(
      rowCount * this._rowElementClass.ROW_HEIGHT
    );
  }

  /**
   * Clear all rows from the list and create them again.
   */
  reset() {
    this.#resetRowBuffer();
    this.#ensureVisibleRowsAreDisplayed();
  }

  /**
   * Updates all existing rows in place, without removing all the rows and
   * starting again. This can be used if the row element class hasn't changed
   * and its `index` setter is capable of handling any modifications required.
   */
  invalidate() {
    this.invalidateRange(this.#firstBufferRowIndex, this.#lastBufferRowIndex);
  }

  /**
   * Perform the actions necessary to invalidate the specified row. Implemented
   * separately to allow {@link invalidateRange} to handle testing event fires
   * on its own.
   *
   * @param {integer} index
   * @param {integer} [rowCount] - Pass this to avoid repeated calculation.
   */
  #doInvalidateRow(index, rowCount) {
    rowCount ??= this._view?.rowCount ?? 0;
    const row = this.getRowAtIndex(index);
    if (row) {
      if (index >= rowCount) {
        this.#removeRowAtIndex(index);
      } else {
        row.index = index;
        if (this._selection) {
          row.selected = this._selection.isSelected(index);
        }
      }
    } else if (
      index >= this.#firstBufferRowIndex &&
      index <= Math.min(rowCount - 1, this.#lastBufferRowIndex)
    ) {
      this._addRowAtIndex(index);
    }
  }

  /**
   * Invalidate the rows between `startIndex` and `endIndex`.
   *
   * @param {integer} startIndex
   * @param {integer} endIndex
   */
  invalidateRange(startIndex, endIndex) {
    if (this.#ignoreChanges) {
      return;
    }
    const rowCount = this._view?.rowCount ?? 0;
    for (
      let index = Math.max(startIndex, this.#firstBufferRowIndex),
        last = Math.min(endIndex, this.#lastBufferRowIndex);
      index <= last;
      index++
    ) {
      this.#doInvalidateRow(index, rowCount);
    }
    this.#ensureVisibleRowsAreDisplayed();
  }

  /**
   * Invalidate the row at `index` in place. If `index` refers to a row that
   * should exist but doesn't (because the row count increased), adds a row.
   * If `index` refers to a row that does exist but shouldn't (because the
   * row count decreased), removes it.
   *
   * @param {integer} index
   */
  invalidateRow(index) {
    if (this.#ignoreChanges) {
      return;
    }
    this.#doInvalidateRow(index);
    this.#dispatchRowBufferReadyEvent();
  }

  /**
   * A contiguous range, inclusive of both extremes.
   *
   * @typedef InclusiveRange
   * @property {integer} first - The inclusive start of the range.
   * @property {integer} last - The inclusive end of the range.
   */

  /**
   * Calculate the range of rows we wish to have in a filled tolerance buffer
   * based on a given range of visible rows.
   *
   * @param {integer} firstVisibleRow - The first visible row in the range.
   * @param {integer} lastVisibleRow - The last visible row in the range.
   * @param {integer} dataRowCount - The total number of available rows in the
   *   source data.
   * @returns {InclusiveRange} - The full range of the desired buffer.
   */
  #calculateDesiredBufferRange(firstVisibleRow, lastVisibleRow, dataRowCount) {
    const desiredRowRange = {};

    desiredRowRange.first = Math.max(firstVisibleRow - this._toleranceSize, 0);
    desiredRowRange.last = Math.min(
      lastVisibleRow + this._toleranceSize,
      dataRowCount - 1
    );

    return desiredRowRange;
  }

  #createToleranceFillCallback() {
    // Don't schedule a new buffer fill callback if we already have one.
    if (!this.#bufferFillIdleCallbackHandle) {
      this.#bufferFillIdleCallbackHandle = requestIdleCallback(deadline =>
        this.#fillToleranceBuffer(deadline)
      );
    }
  }

  #cancelToleranceFillCallback() {
    cancelIdleCallback(this.#bufferFillIdleCallbackHandle);
    this.#bufferFillIdleCallbackHandle = null;
  }

  /**
   * Fill the buffer with tolerance rows above and below the visible rows.
   *
   * As fetching data and modifying the DOM is expensive, this is intended to be
   * run within an idle callback and includes management of the idle callback
   * handle and creation of further callbacks if work is not completed.
   *
   * @param {IdleDeadline} deadline - A deadline object for fetching the
   *   remaining time in the idle tick.
   */
  #fillToleranceBuffer(deadline) {
    this.#bufferFillIdleCallbackHandle = null;

    const rowCount = this._view?.rowCount ?? 0;
    if (!rowCount) {
      return;
    }

    const bufferRange = this.#calculateDesiredBufferRange(
      this.#firstVisibleRowIndex,
      this.#lastVisibleRowIndex,
      rowCount
    );

    // Set the amount of time to leave in the deadline to fill another row. In
    // order to cooperatively schedule work, we shouldn't overrun the time
    // allotted for the idle tick. This value should be set such that it leaves
    // enough time to perform another row fill and adjust the relevant spacer
    // while doing the maximal amount of work per callback.
    const MS_TO_LEAVE_PER_FILL = 1.25;

    // Fill in the beginning of the buffer.
    if (bufferRange.first < this.#firstBufferRowIndex) {
      for (
        let i = this.#firstBufferRowIndex - 1;
        i >= bufferRange.first &&
        deadline.timeRemaining() > MS_TO_LEAVE_PER_FILL;
        i--
      ) {
        this._addRowAtIndex(i, this.table.body.firstElementChild);

        // Update as we go in case we need to wait for the next idle.
        this.#firstBufferRowIndex = i;
      }

      // Adjust the height of the top spacer to account for the new rows we've
      // added.
      this.table.spacerTop.setHeight(
        this.#firstBufferRowIndex * this._rowElementClass.ROW_HEIGHT
      );

      // If we haven't completed the work of filling the tolerance buffer,
      // schedule a new job to do so.
      if (this.#firstBufferRowIndex != bufferRange.first) {
        this.#createToleranceFillCallback();
        return;
      }
    }

    // Fill in the end of the buffer.
    if (bufferRange.last > this.#lastBufferRowIndex) {
      for (
        let i = this.#lastBufferRowIndex + 1;
        i <= bufferRange.last &&
        deadline.timeRemaining() > MS_TO_LEAVE_PER_FILL;
        i++
      ) {
        this._addRowAtIndex(i);

        // Update as we go in case we need to wait for the next idle.
        this.#lastBufferRowIndex = i;
      }

      // Adjust the height of the bottom spacer to account for the new rows
      // we've added.
      this.table.spacerBottom.setHeight(
        (rowCount - 1 - this.#lastBufferRowIndex) *
          this._rowElementClass.ROW_HEIGHT
      );

      // If we haven't completed the work of filling the tolerance buffer,
      // schedule a new job to do so.
      if (this.#lastBufferRowIndex != bufferRange.last) {
        this.#createToleranceFillCallback();
        return;
      }
    }

    // Notify tests that we have finished work.
    this.#dispatchRowBufferReadyEvent();
  }

  /**
   * The calculated ranges which determine the shape of the row buffer at
   * various stages of processing.
   *
   * @typedef RowBufferRanges
   * @property {InclusiveRange} visibleRows - The range of rows which should be
   *   displayed to the user.
   * @property {integer?} pruneBefore - The index of the row before which any
   *   additional rows should be discarded.
   * @property {integer?} pruneAfter - The index of the row after which any
   *   additional rows should be discarded.
   * @property {InclusiveRange} finalizedRows - The range of rows which should
   *   exist in the row buffer after any additions and removals have been made.
   */

  /**
   * Calculate the values necessary for building the list of visible rows and
   * retaining any rows in the buffer which fall inside the desired tolerance
   * and form a contiguous range with the visible rows.
   *
   * WARNING: This function makes calculations based on existing DOM dimensions.
   * Do not use it after you have modified the DOM.
   *
   * @param {integer} dataRowCount - The total number of rows in the view.
   * @returns {RowBufferRanges}
   */
  #calculateRowBufferRanges(dataRowCount) {
    /** @type {RowBufferRanges} */
    const ranges = {
      visibleRows: {},
      pruneBefore: null,
      pruneAfter: null,
      finalizedRows: {},
    };

    // We adjust the row buffer in several stages. First, we'll use the new
    // scroll position to determine the boundaries of the buffer. Then, we'll
    // create and add any new rows which are necessary to fit the new
    // boundaries. Next, we prune rows added in previous scrolls which now fall
    // outside the boundaries. Finally, we recalculate the height of the spacers
    // which position the visible rows within the rendered area.
    ranges.visibleRows.first = Math.min(
      Math.max(
        Math.floor(this.scrollTop / this._rowElementClass.ROW_HEIGHT),
        0
      ),
      dataRowCount - 1
    );

    const lastPossibleVisibleRow = Math.ceil(
      (this.scrollTop + this.#calculateVisibleHeight()) /
        this._rowElementClass.ROW_HEIGHT
    );

    ranges.visibleRows.last = Math.max(
      ranges.visibleRows.first,
      Math.min(lastPossibleVisibleRow, dataRowCount) - 1
    );

    // Determine the number of rows desired in the tolerance buffer in order to
    // determine whether there are any that we can save.
    const desiredRowRange = this.#calculateDesiredBufferRange(
      ranges.visibleRows.first,
      ranges.visibleRows.last,
      dataRowCount
    );

    // Determine which rows are no longer wanted in the buffer. If we've
    // scrolled past the previous visible rows, it's possible that the tolerance
    // buffer will still contain some rows we'd like to have in the buffer. Note
    // that we insist on a contiguous range of rows in the buffer to simplify
    // determining which rows exist and appropriately spacing the viewport.
    if (this.#lastBufferRowIndex < ranges.visibleRows.first) {
      // There is a discontiguity between the visible rows and anything that's
      // in the buffer. Prune everything before the visible rows.
      ranges.pruneBefore = ranges.visibleRows.first;
      ranges.finalizedRows.first = ranges.visibleRows.first;
    } else if (this.#firstBufferRowIndex < desiredRowRange.first) {
      // The range of rows in the buffer overlaps the start of the visible rows,
      // but there are rows outside of the desired buffer as well. Prune them.
      ranges.pruneBefore = desiredRowRange.first;
      ranges.finalizedRows.first = desiredRowRange.first;
    } else {
      // Determine the beginning of the finalized buffer based on whether the
      // buffer contains rows before the start of the visible rows.
      ranges.finalizedRows.first = Math.min(
        ranges.visibleRows.first,
        this.#firstBufferRowIndex
      );
    }

    if (this.#firstBufferRowIndex > ranges.visibleRows.last) {
      // There is a discontiguity between the visible rows and anything that's
      // in the buffer. Prune everything after the visible rows.
      ranges.pruneAfter = ranges.visibleRows.last;
      ranges.finalizedRows.last = ranges.visibleRows.last;
    } else if (this.#lastBufferRowIndex > desiredRowRange.last) {
      // The range of rows in the buffer overlaps the end of the visible rows,
      // but there are rows outside of the desired buffer as well. Prune them.
      ranges.pruneAfter = desiredRowRange.last;
      ranges.finalizedRows.last = desiredRowRange.last;
    } else {
      // Determine the end of the finalized buffer based on whether the buffer
      // contains rows after the end of the visible rows.
      ranges.finalizedRows.last = Math.max(
        ranges.visibleRows.last,
        this.#lastBufferRowIndex
      );
    }

    return ranges;
  }

  /**
   * Display the table rows which should be shown in the visible area and
   * request filling of the tolerance buffer when idle.
   *
   * @param {boolean} [fillImmediately=false] - If true, any rows added are
   *   filled immediately instead of waiting for an animation frame.
   */
  #ensureVisibleRowsAreDisplayed(fillImmediately = false) {
    this.#cancelToleranceFillCallback();

    const rowCount = this._view?.rowCount ?? 0;
    this.table.ariaRowCount = this.table.body.ariaRowCount = rowCount;
    if (!rowCount) {
      this.dispatchEvent(new CustomEvent("showplaceholder"));
    }
    this.placeholder?.classList.toggle("show", !rowCount);

    if (!rowCount || this._calculateVisibleRowCount() == 0) {
      return;
    }

    if (this.scrollTop > rowCount * this._rowElementClass.ROW_HEIGHT) {
      // Beyond the end of the list. We're about to scroll anyway, so clear
      // everything out and wait for it to happen. Don't call `invalidate` here,
      // or you'll end up in an infinite loop.
      this.table.spacerTop.setHeight(0);
      this.#resetRowBuffer();
      return;
    }

    const ranges = this.#calculateRowBufferRanges(rowCount);

    // *WARNING: Do not request any DOM dimensions after this point. Modifying
    // the DOM will invalidate existing calculations and any additional requests
    // will cause synchronous reflow.

    // Add a row if the table is empty. Either we're initializing or have
    // invalidated the tree, and the next two steps pass over row zero if there
    // are no rows already in the buffer.
    if (
      this.#lastBufferRowIndex == 0 &&
      this.table.body.childElementCount == 0 &&
      ranges.visibleRows.first == 0
    ) {
      this._addRowAtIndex(0, undefined, fillImmediately);
    }

    // Expand the row buffer to include newly-visible rows which weren't already
    // visible or preloaded in the tolerance buffer.

    const earliestMissingEndRowIdx = Math.max(
      this.#lastBufferRowIndex + 1,
      ranges.visibleRows.first
    );
    for (let i = earliestMissingEndRowIdx; i <= ranges.visibleRows.last; i++) {
      // We are missing rows at the end of the buffer. Either the last row of
      // the existing buffer lies within the range of visible rows and we begin
      // there, or the entire range of visible rows occurs after the end of the
      // buffer and we fill in from the start.
      this._addRowAtIndex(i, undefined, fillImmediately);
    }

    const latestMissingStartRowIdx = Math.min(
      this.#firstBufferRowIndex - 1,
      ranges.visibleRows.last
    );
    for (let i = latestMissingStartRowIdx; i >= ranges.visibleRows.first; i--) {
      // We are missing rows at the start of the buffer. We'll add them working
      // backwards so that we can prepend. Either the first row of the existing
      // buffer lies within the range of visible rows and we begin there, or the
      // entire range of visible rows occurs before the end of the buffer and we
      // fill in from the end.
      this._addRowAtIndex(
        i,
        this.table.body.firstElementChild,
        fillImmediately
      );
    }

    // Prune the buffer of any rows outside of our desired buffer range.
    if (
      (ranges.pruneBefore !== null &&
        !this.getRowAtIndex(ranges.pruneBefore)) ||
      (ranges.pruneAfter !== null && !this.getRowAtIndex(ranges.pruneAfter))
    ) {
      // The row buffer should be contiguous. If it isn't, rebuild it before
      // pruning so the cached range does not preserve a gap in the DOM.
      this.#resetRowBuffer();
      this.#ensureVisibleRowsAreDisplayed(fillImmediately);
      return;
    }

    if (ranges.pruneBefore !== null) {
      const pruneBeforeRow = this.getRowAtIndex(ranges.pruneBefore);
      let rowToPrune = pruneBeforeRow.previousElementSibling;
      while (rowToPrune) {
        this.#removeRowAtIndex(rowToPrune.index);
        rowToPrune = pruneBeforeRow.previousElementSibling;
      }
    }

    if (ranges.pruneAfter !== null) {
      const pruneAfterRow = this.getRowAtIndex(ranges.pruneAfter);
      let rowToPrune = pruneAfterRow.nextElementSibling;
      while (rowToPrune) {
        this.#removeRowAtIndex(rowToPrune.index);
        rowToPrune = pruneAfterRow.nextElementSibling;
      }
    }

    // Set the indices of the new first and last rows in the DOM. They may come
    // from the tolerance buffer if we haven't exhausted it.
    this.#firstBufferRowIndex = ranges.finalizedRows.first;
    this.#lastBufferRowIndex = ranges.finalizedRows.last;

    this.#firstVisibleRowIndex = ranges.visibleRows.first;
    this.#lastVisibleRowIndex = ranges.visibleRows.last;

    // Adjust the height of the spacers to ensure that visible rows fall within
    // the visible space and the overall scroll height is correct.
    this.table.spacerTop.setHeight(
      this.#firstBufferRowIndex * this._rowElementClass.ROW_HEIGHT
    );

    this.table.spacerBottom.setHeight(
      (rowCount - this.#lastBufferRowIndex - 1) *
        this._rowElementClass.ROW_HEIGHT
    );

    // The row buffer ideally contains some tolerance on either end to avoid
    // creating rows and fetching data for them during short scrolls. However,
    // actually creating those rows can be expensive, and during a long scroll
    // we may throw them away very quickly. To save the expense, only fill the
    // buffer while idle.

    this.#createToleranceFillCallback();
  }

  /**
   * Index of the first visible or partly visible row.
   *
   * @returns {integer}
   */
  getFirstVisibleIndex() {
    return this.#firstVisibleRowIndex;
  }

  /**
   * Index of the last visible or partly visible row.
   *
   * @returns {integer}
   */
  getLastVisibleIndex() {
    return this.#lastVisibleRowIndex;
  }

  /**
   * Ensures that the row at `index` is on the screen.
   *
   * @param {integer} index
   * @param {boolean} [instant=false] - If true, avoid smooth scrolling.
   */
  scrollToIndex(index, instant = false) {
    const rowCount = this._view.rowCount;
    if (rowCount == 0) {
      // If there are no rows, make sure we're scrolled to the top.
      this.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (index < 0 || index >= rowCount) {
      // Bad index. Report, and do nothing.
      console.error(
        `<${this.localName} id="${this.id}"> tried to scroll to a row that doesn't exist: ${index}`
      );
      return;
    }

    const topOfRow = this._rowElementClass.ROW_HEIGHT * index;
    const scrollTop = this.scrollTop;
    const visibleHeight = this.#calculateVisibleHeight();
    const behavior = instant ? "instant" : "auto";

    // Scroll up to the row.
    if (topOfRow < scrollTop) {
      this.scrollTo({ top: topOfRow, behavior });
      return;
    }

    // Scroll down to the row.
    const bottomOfRow = topOfRow + this._rowElementClass.ROW_HEIGHT;
    if (bottomOfRow > scrollTop + visibleHeight) {
      this.scrollTo({ top: bottomOfRow - visibleHeight, behavior });
      return;
    }

    // Call `scrollTo` even if the row is in view, to stop any earlier smooth
    // scrolling that might be happening.
    this.scrollTo({ top: this.scrollTop, behavior });
  }

  /**
   * Updates the list to reflect added or removed rows.
   *
   * @param {integer} index - The position in the existing list where rows were
   *   added or removed.
   * @param {integer} _delta - The change in number of rows; positive if rows
   *   were added and negative if rows were removed.
   */
  rowCountChanged(index, _delta) {
    if (this.#ignoreChanges) {
      return;
    }
    this.invalidateRange(index, this.view.rowCount - 1);
    this.dispatchEvent(new CustomEvent("rowcountchange"));
  }

  /**
   * Clamps `index` to a value between 0 and `rowCount - 1`.
   *
   * @protected
   * @param {integer} index
   * @returns {integer}
   */
  _clampIndex(index) {
    if (!this._view.rowCount) {
      return null;
    }
    if (index < 0) {
      return 0;
    }
    if (index >= this._view.rowCount) {
      return this._view.rowCount - 1;
    }
    return index;
  }

  /**
   * Creates a new row element and adds it to the DOM.
   *
   * @param {integer} index
   * @param {HTMLTableRowElement} [before] - If given, the added row will be
   *   inserted before this row.
   * @param {boolean} [fillImmediately=false] - The row will be filled
   *   immediately instead of waiting for an animation frame.
   * @returns {HTMLTableRowElement}
   */
  _addRowAtIndex(index, before = null, fillImmediately = false) {
    const row = document.createElement("tr", { is: this._rowElementName });
    row.setAttribute("is", this._rowElementName);
    this.table.body.insertBefore(row, before);

    row.style.height = `${this._rowElementClass.ROW_HEIGHT}px`;
    row.index = index;
    if (fillImmediately) {
      row.fillRow();
    }

    this._rows.set(index, row);
    return row;
  }

  /**
   * Set a row's a11y attributes based on its position in the heirarchy.
   *
   * @param {HTMLTableRowElement} row
   */
  _setRowAriaAttributes(row) {
    if (!Services.appinfo.accessibilityEnabled && !Cu.isInAutomation) {
      // Avoid doing any of this (potentially expensive) calculation if
      // there's nothing enabled to use it.
      return;
    }

    row.ariaRowIndex = row.index + 1;
    // If this._view is a `TreeDataAdapter`, we should be able to get the view
    // row object, and that'll be much faster than the other method below.
    const viewRow = this._view.rowAt?.(row.index);
    if (viewRow) {
      row.ariaLevel = viewRow.level + 1;
      row.ariaSetSize = viewRow.setSize;
      row.ariaPosInSet = viewRow.posInSet + 1;
      return;
    }

    const index = row.index;
    const level = this._view.getLevel(index);
    const rowCount = this._view.rowCount;

    let topCount = 1;
    for (let i = index - 1; i >= 0; i--) {
      const l = this._view.getLevel(i);
      if (l < level) {
        break;
      }
      if (l == level) {
        topCount++;
      }
    }

    let bottomCount = 0;
    for (let i = index + 1; i < rowCount; i++) {
      const l = this._view.getLevel(i);
      if (l < level) {
        break;
      }
      if (l == level) {
        bottomCount++;
      }
    }

    row.ariaLevel = level + 1;
    row.ariaSetSize = topCount + bottomCount;
    row.ariaPosInSet = topCount;
  }

  /**
   * Removes the row element at `index` from the DOM and map of rows.
   *
   * @param {integer} index
   */
  #removeRowAtIndex(index) {
    const row = this._rows.get(index);
    row?.remove();
    this._rows.delete(index);
  }

  /**
   * Returns the row element at `index` or null if `index` is out of range.
   *
   * @param {integer} index
   * @returns {HTMLTableRowElement}
   */
  getRowAtIndex(index) {
    return this._rows.get(index) ?? null;
  }

  /**
   * Collapses the row at `index` if it can be collapsed. If the selected
   * row is a descendant of the collapsing row, selection is moved to the
   * collapsing row.
   *
   * @param {integer} index
   */
  collapseRowAtIndex(index) {
    if (!this._view.isContainerOpen(index)) {
      return;
    }

    // Mark this row so that the twisty animates (AutoTreeView only).
    // The property is cleared when the row is invalidated and filled.
    const row = this.getRowAtIndex(index);
    if (row) {
      row._twistyAnimating = true;
    }

    if (this._selection) {
      // If the selected row is going to be collapsed, move the selection.
      // Even if the row to be collapsed is already selected, set
      // selectIndex to ensure currentIndex also points to the correct row.
      let selectedIndex = this.selectedIndex;
      while (selectedIndex >= index) {
        if (selectedIndex == index) {
          this.selectedIndex = index;
          break;
        }
        selectedIndex = this._view.getParentIndex(selectedIndex);
      }
    }

    // Check if the view calls rowCountChanged. If it didn't, we'll have to
    // call it. This can happen if the view has no reference to the tree.
    let rowCountDidChange = false;
    const rowCountChangeListener = () => {
      rowCountDidChange = true;
    };

    const countBefore = this._view.rowCount;
    this.addEventListener("rowcountchange", rowCountChangeListener);
    this._view.toggleOpenState(index);
    this.removeEventListener("rowcountchange", rowCountChangeListener);
    const countAdded = this._view.rowCount - countBefore;

    // Call rowCountChanged, if it hasn't already happened.
    if (countAdded && !rowCountDidChange) {
      this.invalidateRow(index);
      this.rowCountChanged(index + 1, countAdded);
    }

    this.dispatchEvent(
      new CustomEvent("collapsed", { bubbles: true, detail: index })
    );
  }

  /**
   * Expands the row at `index` if it can be expanded.
   *
   * @param {integer} index
   * @returns {integer} - the number of rows that were added
   */
  expandRowAtIndex(index) {
    if (!this._view.isContainer(index) || this._view.isContainerOpen(index)) {
      return 0;
    }

    // Mark this row so that the twisty animates (AutoTreeView only).
    // The property is cleared when the row is invalidated and filled.
    const row = this.getRowAtIndex(index);
    if (row) {
      row._twistyAnimating = true;
    }

    // Check if the view calls rowCountChanged. If it didn't, we'll have to
    // call it. This can happen if the view has no reference to the tree.
    let rowCountDidChange = false;
    const rowCountChangeListener = () => {
      rowCountDidChange = true;
    };

    const countBefore = this._view.rowCount;
    this.addEventListener("rowcountchange", rowCountChangeListener);
    this._view.toggleOpenState(index);
    this.removeEventListener("rowcountchange", rowCountChangeListener);
    const countAdded = this._view.rowCount - countBefore;

    // Call rowCountChanged, if it hasn't already happened.
    if (countAdded && !rowCountDidChange) {
      this.invalidateRow(index);
      this.rowCountChanged(index + 1, countAdded);
    }

    this.dispatchEvent(
      new CustomEvent("expanded", { bubbles: true, detail: index })
    );

    return countAdded;
  }

  /**
   * Scrolls to show rows of an expanded branch.
   * Keeps the row at `index` visible.
   *
   * @param {integer} index - The index of the row to keep visible.
   * @param {integer} rowCount - The number of rows in the expanded branch,
   *   not including the root row.
   * @param {boolean} [dummyScrollNeeded=false] - Reset the scroll destination
   *   before scrolling to reveal rows at the end of the branch.
   * @param {integer} [rootIndex=index] - The index of the root row in the
   *   branch.
   * @param {integer} [visibleTop=this.scrollTop] - The scroll position to use
   *   when calculating if we need to scroll (or the current scroll position
   *   if not given). This can be used if something else might cause
   *   scrolling immediately before calling this function.
   */
  scrollExpandedRowIntoView(
    index,
    rowCount,
    dummyScrollNeeded = false,
    rootIndex = index,
    visibleTop = this.scrollTop
  ) {
    const rowHeight = this._rowElementClass.ROW_HEIGHT;
    const visibleHeight = this.#calculateVisibleHeight();
    const visibleBottom = visibleTop + visibleHeight;

    const topOfFirstRow = rowHeight * rootIndex;
    const topOfRow = rowHeight * index;
    const bottomOfRow = topOfRow + rowHeight;
    const bottomOfLastRow =
      rowHeight *
        (index +
          Math.min(
            rowCount - index + rootIndex,
            this._calculateVisibleRowCount() - 1
          )) +
      rowHeight;

    // The position we will scroll to at the end of the function.
    let newScrollTop;

    if (
      topOfRow >= visibleTop &&
      bottomOfRow <= visibleBottom &&
      topOfFirstRow <= visibleTop &&
      bottomOfLastRow >= visibleBottom
    ) {
      // The row is visible and the branch doesn't fit, do nothing.
      return;
    }

    if (topOfRow >= visibleTop && bottomOfLastRow > visibleBottom) {
      // We need to scroll down.
      if (dummyScrollNeeded) {
        // Expanding a thread near the bottom of the view right
        // after collapsing results in the exact same scrolling
        // destination, which is then discarded by
        // nsHTMLScrollFrame::ApzSmoothScrollTo
        // So we reset it by doing a dummy scroll before.
        this.scrollTo({ top: 0 });
      }

      // Scroll so the bottom row is at the bottom, but keep the root row and the
      // selected row visible. If they don't both fit, scroll no further than the
      // selected row at the top.
      newScrollTop = Math.min(
        bottomOfLastRow - visibleHeight,
        bottomOfRow - topOfFirstRow <= visibleHeight ? topOfFirstRow : topOfRow
      );
    } else if (topOfFirstRow < visibleTop) {
      // We need to scroll up. Scroll so both the top row and the selected row
      // are visible. If that's not possible, scroll so the selected row is at
      // the bottom.
      newScrollTop = Math.max(topOfFirstRow, bottomOfRow - visibleHeight);
    }

    if (newScrollTop !== undefined) {
      this.scrollTo({ top: newScrollTop, behavior: "auto" });
    }
  }

  /**
   * Collapse all top-level rows. Other rows are not changed. This function
   * requires the view to be a TreeDataAdapter, not just nsITreeView.
   */
  collapseAll() {
    this.#ignoreChanges = true;
    try {
      // Shift the selection up to the top level of any selected row.
      const getRootIndex = index => {
        if (index == -1) {
          return index;
        }
        let parentIndex = this.view.getParentIndex(index);
        while (parentIndex > -1) {
          index = parentIndex;
          parentIndex = this.view.getParentIndex(index);
        }
        return index;
      };

      if (this._selection) {
        const selectedIndices = new Set();
        for (const index of this.selectedIndices) {
          selectedIndices.add(getRootIndex(index));
        }
        const currentIndex = getRootIndex(this.currentIndex);

        this.setSelectedIndices(selectedIndices, true);
        this.currentIndex = currentIndex;
      }

      // Collect the indices of the rows to close.
      const openIndices = [];
      for (let i = 0; i < this._view.rowCount; i++) {
        const row = this._view.rowAt(i);
        if (row && row.level == 0 && row.children.length > 0 && row.open) {
          openIndices.push(i);
        }
      }

      // Close the rows from the bottom upwards.
      for (let i = openIndices.length - 1; i >= 0; i--) {
        this._view.toggleOpenState(openIndices[i]);
      }
    } finally {
      this.#ignoreChanges = false;
      this.invalidate();
      if (this._selection) {
        if (this.currentIndex != -1) {
          this.scrollToIndex(this.currentIndex);
        }
        this.onSelectionChanged();
      }
    }
  }

  /**
   * Expand all top-level rows. Other rows are not changed. This function
   * requires the view to be a TreeDataAdapter, not just nsITreeView.
   */
  expandAll() {
    // Collect the indices of the rows to open, adjusting for all the opened
    // rows above them.
    const closedIndices = [];
    let addedRowCount = 0;
    for (let i = 0; i < this._view.rowCount; i++) {
      const row = this._view.rowAt(i);
      if (row && row.level == 0 && row.children.length > 0 && !row.open) {
        closedIndices.push(i + addedRowCount);
        addedRowCount += row.rowCount;
      }
    }

    this.#ignoreChanges = true;
    try {
      // Open the rows from the top downwards.
      for (let i = 0; i < closedIndices.length; i++) {
        this._view.toggleOpenState(closedIndices[i]);
      }
    } finally {
      this.#ignoreChanges = false;
      this.invalidate();
      if (this._selection) {
        if (this.currentIndex != -1) {
          this.scrollToIndex(this.currentIndex);
        }
        this.onSelectionChanged();
      }
    }
  }

  /**
   * Loop through all available child elements of the placeholder slot and
   * show those that are needed.
   *
   * @param {Array} idsToShow - Array of ids to show.
   */
  updatePlaceholders(idsToShow) {
    for (const element of this.placeholder.children) {
      element.hidden = !idsToShow.includes(element.id);
    }
  }

  /**
   * Move the focus back to the widget that is in charge of accessibility.
   */
  ensureCorrectFocus() {
    this.table.body.focus();
  }
}
customElements.define("base-tree-view", BaseTreeView);

/**
 * Tree view container with selection and keyboard interaction support.
 *
 * @augments {BaseTreeView}
 */
export class TreeView extends BaseTreeView {
  /**
   * The function storing the timeout callback for the delayed select feature in
   * order to clear it when not needed.
   *
   * @type {integer}
   */
  #selectTimeout = null;

  connectedCallback() {
    super.connectedCallback();
    this.addEventListener("keyup", this);
  }

  handleEvent(event) {
    switch (event.type) {
      case "keyup": {
        if (!event.target.closest(`[is="tree-view-table-body"]`)) {
          break;
        }
        if (
          ["Tab", "F6"].includes(event.key) &&
          this.currentIndex == -1 &&
          this.selectedIndex == -1 &&
          this._view?.rowCount
        ) {
          this.currentIndex = this.getFirstVisibleIndex();
        }
        break;
      }
      case "click": {
        // This completely replaces the "click" handler in BaseTreeView.
        if (!event.target.closest(`[is="tree-view-table-body"]`)) {
          break;
        }
        // Bail out on non primary or double clicks.
        if (event.button !== 0 || event.detail !== 1) {
          // Ensure the focus is not moved somewhere else.
          this.ensureCorrectFocus();
          return;
        }

        const row = event.target.closest(`tr[is="${this._rowElementName}"]`);
        if (!row) {
          return;
        }

        const index = row.index;

        if (event.target.classList.contains("tree-button-thread")) {
          if (this._view.isContainerOpen(index)) {
            let children = 0;
            for (
              let i = index + 1;
              i < this._view.rowCount && this._view.getLevel(i) > 0;
              i++
            ) {
              children++;
            }
            this._selectRange(index, index + children, event[accelKeyName]);
          } else {
            const addedRows = this.expandRowAtIndex(index);
            this._selectRange(index, index + addedRows, event[accelKeyName]);
          }
          this.ensureCorrectFocus();
          return;
        }

        if (this._view.isContainer(index) && event.target.closest(".twisty")) {
          if (this._view.isContainerOpen(index)) {
            this.collapseRowAtIndex(index);
          } else {
            const addedRows = this.expandRowAtIndex(index);
            this.scrollExpandedRowIntoView(index, addedRows);
          }
          this.ensureCorrectFocus();
          return;
        }

        // Handle the click as a CTRL extension if it happens on the checkbox
        // image inside the selection column.
        if (event.target.classList.contains("tree-view-row-select-checkbox")) {
          if (event.shiftKey) {
            this._selectRange(-1, index, event[accelKeyName]);
          } else {
            this._toggleSelected(index);
          }
          this.ensureCorrectFocus();
          return;
        }

        if (event.target.classList.contains("tree-button-request-delete")) {
          this.table.body.dispatchEvent(
            new CustomEvent("request-delete", {
              bubbles: true,
              detail: {
                index,
              },
            })
          );
          this.ensureCorrectFocus();
          return;
        }

        if (event.target.classList.contains("tree-button-flag")) {
          this.table.body.dispatchEvent(
            new CustomEvent("toggle-flag", {
              bubbles: true,
              detail: {
                isFlagged: row.dataset.properties.includes("flagged"),
                index,
              },
            })
          );
          this.ensureCorrectFocus();
          return;
        }

        if (event.target.classList.contains("tree-button-unread")) {
          this.table.body.dispatchEvent(
            new CustomEvent("toggle-unread", {
              bubbles: true,
              detail: {
                isUnread: row.dataset.properties.includes("unread"),
                index,
              },
            })
          );
          this.ensureCorrectFocus();
          return;
        }

        if (event.target.classList.contains("tree-button-spam")) {
          this.table.body.dispatchEvent(
            new CustomEvent("toggle-spam", {
              bubbles: true,
              detail: {
                isJunk: row.dataset.properties.split(" ").includes("junk"),
                index,
              },
            })
          );
          this.ensureCorrectFocus();
          return;
        }

        if (event[accelKeyName] && !event.shiftKey) {
          this._toggleSelected(index);
        } else if (event.shiftKey) {
          this._selectRange(-1, index, event[accelKeyName]);
        } else {
          this._selectSingle(index);
        }

        this.ensureCorrectFocus();
        break;
      }
      case "keydown": {
        // This completely replaces the "keydown" handler in BaseTreeView.
        if (
          !event.target.closest(`[is="tree-view-table-body"]`) ||
          event[otherKeyName]
        ) {
          break;
        }

        // Row and cell navigation on Windows. Supports JAWS and NVDA.
        // Row and cell navigation on Linux. Supports Orca.
        // TODO: Add navigation for macOS.
        // macOS VoiceOver uses the Caps Lock key or both Control + Option.
        const isA11yCellNavigation =
          (AppConstants.platform == "win" && event.altKey && event.ctrlKey) ||
          (AppConstants.platform == "linux" && event.altKey && event.shiftKey);

        const currentIndex = this.currentIndex == -1 ? 0 : this.currentIndex;
        let newIndex;
        switch (event.key) {
          case "ArrowUp":
            this.removeCurrentCellClass();
            newIndex = currentIndex - 1;
            break;
          case "ArrowDown":
            this.removeCurrentCellClass();
            newIndex = currentIndex + 1;
            break;
          case "ArrowLeft":
          case "ArrowRight": {
            event.preventDefault();
            if (isA11yCellNavigation) {
              this.navigateRowCells(event);
              return;
            }
            if (this.currentIndex == -1) {
              return;
            }
            const isArrowRight = event.key == "ArrowRight";
            const isRTL = this.matches(":dir(rtl)");
            if (isArrowRight == isRTL) {
              // Collapse action.
              const currentLevel = this._view.getLevel(this.currentIndex);
              if (this._view.isContainerOpen(this.currentIndex)) {
                this.collapseRowAtIndex(this.currentIndex);
                return;
              } else if (currentLevel == 0) {
                return;
              }

              const parentIndex = this._view.getParentIndex(this.currentIndex);
              if (parentIndex != -1) {
                newIndex = parentIndex;
              }
            } else if (this._view.isContainer(this.currentIndex)) {
              // Expand action.
              if (!this._view.isContainerOpen(this.currentIndex)) {
                const addedRows = this.expandRowAtIndex(this.currentIndex);
                this.scrollExpandedRowIntoView(
                  this.currentIndex,
                  addedRows,
                  true
                );
              } else {
                newIndex = this.currentIndex + 1;
              }
            }
            if (newIndex != undefined) {
              this._selectSingle(newIndex);
            }
            return;
          }
          case "Home":
            newIndex = 0;
            break;
          case "End":
            newIndex = this._view.rowCount - 1;
            break;
          case "PageUp":
            newIndex = Math.max(
              0,
              currentIndex - this._calculateVisibleRowCount()
            );
            break;
          case "PageDown":
            newIndex = Math.min(
              this._view.rowCount - 1,
              currentIndex + this._calculateVisibleRowCount()
            );
            break;
        }

        if (newIndex != undefined) {
          newIndex = this._clampIndex(newIndex);
          if (newIndex != null) {
            if (event[accelKeyName] && !event.shiftKey) {
              // Change focus, but not selection.
              this.currentIndex = newIndex;
            } else if (event.shiftKey) {
              this._selectRange(-1, newIndex, event[accelKeyName]);
            } else {
              this._selectSingle(newIndex, true);
            }
          }
          event.preventDefault();
          return;
        }

        // Space bar keystroke selection toggling.
        if (event.key == " " && this.currentIndex != -1) {
          // Don't do anything if we're on macOS and the target row is already
          // selected.
          if (
            AppConstants.platform == "macosx" &&
            this._selection.isSelected(this.currentIndex)
          ) {
            return;
          }

          // Handle the macOS exception of toggling the selection with only
          // the space bar since CMD+Space is captured by the OS.
          if (event[accelKeyName] || AppConstants.platform == "macosx") {
            this._toggleSelected(this.currentIndex);
            event.preventDefault();
          } else if (!this._selection.isSelected(this.currentIndex)) {
            // The target row is not currently selected.
            this._selectSingle(this.currentIndex, true);
            event.preventDefault();
          }
        }
        break;
      }
      default:
        // "scroll" and "mousedown" events are handled in BaseTreeView.
        super.handleEvent(event);
        break;
    }
  }

  /**
   * The current view for this list.
   *
   * @type {nsITreeView|TreeDataAdapter}
   */
  get view() {
    return this._view;
  }

  set view(view) {
    if (this._view) {
      this._view.setTree(null);
      this._view.selection = null;
    }
    if (this._selection) {
      this._selection.view = null;
      this._selection = null;
    }

    this._view = view;
    if (view) {
      this._selection = new TreeSelection();
      this._selection.tree = this;
      this._selection.view = view;

      view.selection = this._selection;
      try {
        view.setTree(this);
      } catch (ex) {
        // This isn't a XULTreeElement, and we can't make it one, so if the
        // `setTree` call crosses XPCOM, an exception will be thrown.
        if (ex.result != Cr.NS_ERROR_XPC_BAD_CONVERT_JS) {
          throw ex;
        }
      }
    }

    // Clear the height of the top spacer to avoid confusing
    // `#ensureVisibleRowsAreDisplayed`.
    this.table.spacerTop.setHeight(0);
    this.reset();

    this.dispatchEvent(new CustomEvent("viewchange"));
  }

  /**
   * Updates the list to reflect added or removed rows.
   *
   * @param {integer} index - The position in the existing list where rows were
   *   added or removed.
   * @param {integer} delta - The change in number of rows; positive if rows
   *   were added and negative if rows were removed.
   */
  rowCountChanged(index, delta) {
    if (!this._selection) {
      return;
    }

    this._selection.adjustSelection(index, delta);
    this._updateCurrentIndexClasses();
    this.dispatchEvent(new CustomEvent("rowcountchange"));
  }

  /**
   * Creates a new row element and adds it to the DOM.
   *
   * @param {integer} index
   * @param {HTMLTableRowElement} [before] - If given, the added row will be
   *   inserted before this row.
   * @param {boolean} [fillImmediately=false] - The row will be filled
   *   immediately instead of waiting for an animation frame.
   * @returns {HTMLTableRowElement}
   */
  _addRowAtIndex(index, before = null, fillImmediately = false) {
    const row = super._addRowAtIndex(index, before, fillImmediately);

    if (this._selection?.isSelected(index)) {
      row.selected = true;
    }
    if (this.currentIndex === index) {
      row.classList.add("current");
      this.table.body.ariaActiveDescendantElement = row;
    }

    return row;
  }

  /**
   * In a selection, index of the most-recently-selected row.
   *
   * @type {integer}
   */
  get currentIndex() {
    return this._selection ? this._selection.currentIndex : -1;
  }

  set currentIndex(index) {
    if (!this._view) {
      return;
    }

    this._selection.currentIndex = index;
    this._updateCurrentIndexClasses();
    if (index >= 0 && index < this._view.rowCount) {
      this.scrollToIndex(index);
    }
  }

  /**
   * Set the "current" class on the right row, and remove it from all other rows.
   */
  _updateCurrentIndexClasses() {
    const index = this.currentIndex;

    for (const row of this.querySelectorAll(
      `tr[is="${this._rowElementName}"].current`
    )) {
      row.classList.remove("current");
    }

    if (!this._view || index < 0 || index > this._view.rowCount - 1) {
      this.table.body.ariaActiveDescendantElement = null;
      return;
    }

    const row = this.getRowAtIndex(index);
    if (row) {
      // We need to clear the attribute in order to let screen readers know that
      // a new message has been selected even if the ID is identical. For
      // example when we delete the first message with ID 0, the next message
      // becomes ID 0 itself. Therefore the attribute wouldn't trigger the screen
      // reader to announce the new message without being cleared first.
      this.table.body.ariaActiveDescendantElement = null;
      row.classList.add("current");
      this.table.body.ariaActiveDescendantElement = row;
    }
  }

  /**
   * Select and focus the given index.
   *
   * @protected
   * @param {integer} index - The index to select.
   * @param {boolean} [delaySelect=false] - If the selection should be delayed.
   */
  _selectSingle(index, delaySelect = false) {
    const changeSelection =
      this._selection.count != 1 || !this._selection.isSelected(index);
    // Update the TreeSelection selection to trigger a tree reset().
    if (changeSelection) {
      this._selection.select(index);
    }
    this.currentIndex = index;
    if (changeSelection) {
      this.onSelectionChanged(delaySelect);
    }
  }

  /**
   * Start or extend a range selection to the given index and focus it.
   *
   * @protected
   * @param {number} start - Start index of selection. -1 for current index.
   * @param {number} end - End index of selection.
   * @param {boolean} [extend=false] - If the new selection range should extend
   *   the current selection.
   */
  _selectRange(start, end, extend = false) {
    this._selection.rangedSelect(start, end, extend);
    this.currentIndex = start == -1 ? end : start;
    this.onSelectionChanged();
  }

  /**
   * Toggle the selection state at the given index and focus it.
   *
   * @protected
   * @param {integer} index - The index to toggle.
   */
  _toggleSelected(index) {
    this._selection.toggleSelect(index);
    // We hack the internals of the TreeSelection to clear the
    // shiftSelectPivot.
    this._selection._shiftSelectPivot = null;
    this.currentIndex = index;
    this.onSelectionChanged();
  }

  /**
   * Select all rows.
   */
  selectAll() {
    this._selection.selectAll();
    this.onSelectionChanged();
  }

  /**
   * Toggle between selecting all rows or none, depending on the current
   * selection state.
   */
  toggleSelectAll() {
    if (!this.selectedIndices.length) {
      const index = this._view.rowCount - 1;
      this._selection.selectAll();
      this.currentIndex = index;
    } else {
      this._selection.clearSelection();
    }
    // Make sure the body is focused when the selection is changed as
    // clicking on the "select all" header button steals the focus.
    this.focus();

    this.onSelectionChanged();
  }

  /**
   * In a selection, index of the most-recently-selected row.
   *
   * @type {integer}
   */
  get selectedIndex() {
    if (!this._selection?.count) {
      return -1;
    }

    const min = {};
    this._selection.getRangeAt(0, min, {});
    return min.value;
  }

  set selectedIndex(index) {
    this._selectSingle(index);
  }

  /**
   * An array of the indices of all selected rows.
   *
   * @type {integer[]}
   */
  get selectedIndices() {
    const indices = [];
    const rangeCount = this._selection?.getRangeCount();

    for (let range = 0; range < rangeCount; range++) {
      const min = {};
      const max = {};
      this._selection.getRangeAt(range, min, max);

      if (min.value == -1) {
        continue;
      }

      for (let index = min.value; index <= max.value; index++) {
        indices.push(index);
      }
    }

    return indices;
  }

  set selectedIndices(indices) {
    this.setSelectedIndices(indices);
  }

  /**
   * An array of the indices of all selected rows.
   *
   * @param {integer[]} indices
   * @param {boolean} suppressEvent - Prevent a "select" event firing.
   */
  setSelectedIndices(indices, suppressEvent) {
    this._selection.clearSelection();
    for (const index of indices) {
      this._selection.toggleSelect(index);
    }
    this._updateCurrentIndexClasses();
    this.onSelectionChanged(false, suppressEvent);
  }

  /**
   * Changes the selection state of the row at `index`.
   *
   * @param {integer} index
   * @param {boolean?} selected - if set, set the selection state to this
   *   value, otherwise toggle the current state
   * @param {boolean?} suppressEvent - prevent a "select" event firing
   * @returns {boolean} - if the index is now selected
   */
  toggleSelectionAtIndex(index, selected, suppressEvent) {
    const wasSelected = this._selection.isSelected(index);
    if (selected === undefined) {
      selected = !wasSelected;
    }

    if (selected != wasSelected) {
      this._selection.toggleSelect(index);
      this.onSelectionChanged(false, suppressEvent);
    }

    return selected;
  }

  /**
   * Update the classes on the table element to reflect the current selection
   * state, and dispatch an event to allow implementations to handle the
   * change in the selection state.
   *
   * @param {boolean} [delaySelect=false] - If the selection should be delayed.
   * @param {boolean} [suppressEvent=false] - Prevent a "select" event firing.
   */
  onSelectionChanged(delaySelect = false, suppressEvent = false) {
    const selectedCount = this._selection.count;
    const allSelected = selectedCount == this._view.rowCount;

    this.table.classList.toggle("all-selected", allSelected);
    this.table.classList.toggle("some-selected", !allSelected && selectedCount);
    this.table.classList.toggle("multi-selected", selectedCount > 1);

    const selectButton = this.table.querySelector(".tree-view-header-select");
    // Some implementations might not use a select header.
    if (selectButton) {
      // Only mark the `select` button as "checked" if all rows are selected.
      selectButton.toggleAttribute("aria-checked", allSelected);
      // The default action for the header button is to deselect all messages
      // if even one message is currently selected.
      document.l10n.setAttributes(
        selectButton,
        selectedCount
          ? "threadpane-column-header-deselect-all"
          : "threadpane-column-header-select-all"
      );
    }

    if (suppressEvent) {
      return;
    }

    // No need to handle a delayed select if not required.
    if (!delaySelect) {
      // Clear the timeout in case something was still running.
      if (this.#selectTimeout) {
        window.clearTimeout(this.#selectTimeout);
      }
      this.dispatchEvent(new CustomEvent("select", { bubbles: true }));
      return;
    }

    const delay = this.dataset.selectDelay || 50;
    if (delay != -1) {
      if (this.#selectTimeout) {
        window.clearTimeout(this.#selectTimeout);
      }
      this.#selectTimeout = window.setTimeout(() => {
        this.dispatchEvent(new CustomEvent("select", { bubbles: true }));
        this.#selectTimeout = null;
      }, delay);
    }
  }
}
customElements.define("tree-view", TreeView);

/**
 * The main <table> element containing the thead and the TreeViewTableBody
 * tbody. This class is used to expose all those methods and custom events
 * needed at the implementation level.
 */
class TreeViewTable extends HTMLTableElement {
  /**
   * The array of objects containing the data to generate the needed columns.
   * Keep this public so child elements can access it if needed.
   *
   * @type {ColumnDef[]}
   */
  columns;

  /**
   * The header row for the table.
   *
   * @type {TreeViewTableHeader}
   */
  header;

  /**
   * Array containing the IDs of templates holding menu items to dynamically add
   * to the menupopup of the column picker.
   *
   * @type {Array}
   */
  popupMenuTemplates = [];

  /**
   * If the widget implementing the tree view table requires horizontal scroll.
   *
   * @type {boolean}
   */
  isHorizontalScroll = false;

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    this.setAttribute("is", "tree-view-table");
    this.classList.add("tree-table");

    // Use a fragment to append child elements to later add them all at once
    // to the DOM. Performance is important.
    const fragment = new DocumentFragment();

    this.header = document.createElement("thead", {
      is: "tree-view-table-header",
    });
    fragment.append(this.header);

    this.spacerTop = document.createElement("tbody", {
      is: "tree-view-table-spacer",
    });
    this.spacerTop.ariaHidden = "true";
    fragment.append(this.spacerTop);

    this.body = document.createElement("tbody", {
      is: "tree-view-table-body",
    });
    fragment.append(this.body);

    this.spacerBottom = document.createElement("tbody", {
      is: "tree-view-table-spacer",
    });
    this.spacerBottom.ariaHidden = "true";
    fragment.append(this.spacerBottom);

    this.append(fragment);
  }

  /**
   * If set to TRUE before generating the columns, the table will
   * automatically create a column picker in the table header.
   *
   * @type {boolean}
   */
  set editable(val) {
    this.dataset.editable = val;
  }

  get editable() {
    return this.dataset.editable === "true";
  }

  /**
   * Set the id attribute of the TreeViewTableBody for selection and styling
   * purpose.
   *
   * @param {string} id - The string ID to set.
   */
  setBodyID(id) {
    this.body.id = id;
  }

  setPopupMenuTemplates(array) {
    this.popupMenuTemplates = array;
  }

  /**
   * Set the columns array of the table. This should only be used during
   * initialization and any following change to the columns visibility should
   * be handled via the updateColumns() method.
   *
   * @param {ColumnDef[]} columns - The array of columns to generate.
   */
  setColumns(columns) {
    this.header.rememberColumnWidths(false);
    this.columns = columns;
    this.header.setColumns();
    this.#updateView();
    this.header.rememberColumnWidths(true);
  }

  /**
   * Update the currently visible columns.
   *
   * @param {ColumnDef[]} columns - The array of columns to update. It should match
   * the original array set via the setColumn() method since this method will
   * only update the column visibility without generating new elements.
   */
  updateColumns(columns) {
    for (const column of columns) {
      const headerCell = this.querySelector(`#${column.id}`);
      headerCell?.style.setProperty(`--${column.id}Splitter-width`, null);
    }
    this.columns = columns;
    this.#updateView();
    this.header.rememberColumnWidths(true);
  }

  /**
   * Store the newly resized column values in the xul store.
   *
   * @param {string} url - The document URL used to store the values.
   * @param {DOMEvent} event - The dom event bubbling from the resized action.
   */
  setColumnsWidths(url, event) {
    const width = event.detail.splitter.width;
    const column = event.detail.column;
    const newValue = `${column}:${width}`;
    let newWidths;

    // Check if we already have stored values and update it if so.
    let columnsWidths = XULStoreUtils.getValue(url, "columns", "widths");
    if (columnsWidths) {
      let updated = false;
      columnsWidths = columnsWidths.split(",");
      for (let index = 0; index < columnsWidths.length; index++) {
        const cw = columnsWidths[index].split(":");
        if (cw[0] == column) {
          cw[1] = width;
          updated = true;
          columnsWidths[index] = newValue;
          break;
        }
      }
      // Push the new value into the array if we didn't have an existing one.
      if (!updated) {
        columnsWidths.push(newValue);
      }
      newWidths = columnsWidths.join(",");
    } else {
      newWidths = newValue;
    }

    // Store the values as a plain string with the current format:
    //   columnID:width,columnID:width,...
    XULStoreUtils.setValue(url, "columns", "widths", newWidths);
  }

  /**
   * Restore the previously saved widths of the various columns if we have
   * any.
   *
   * @param {string} url - The document URL used to store the values.
   */
  restoreColumnsWidths(url) {
    const columnsWidths = XULStoreUtils.getValue(url, "columns", "widths");
    if (!columnsWidths) {
      return;
    }

    this.header.rememberColumnWidths(false);
    for (let column of columnsWidths.split(",")) {
      column = column.split(":");
      this.querySelector(`#${column[0]}`)?.style.setProperty(
        `--${column[0]}Splitter-width`,
        `${column[1]}px`
      );
    }
    this.header.rememberColumnWidths(true);
  }

  /**
   * Update the visibility of the currently available columns.
   */
  #updateView() {
    const lastColumn = this.columns.findLast(c => !c.hidden);
    const lastResizableColumn = this.columns.findLast(
      c => !c.hidden && (c.resizable ?? true)
    );

    for (const column of this.columns) {
      const headerCell = document.getElementById(column.id);
      headerCell.hidden = column.hidden;
      headerCell.classList.toggle("last-column", column == lastColumn);
      headerCell.classList.toggle(
        "last-resizable-column",
        column == lastResizableColumn
      );
      headerCell.resizable =
        column.resizable !== false &&
        (this.isHorizontalScroll || column != lastResizableColumn);

      if (column.width) {
        headerCell.style.setProperty(
          `--${column.id}Splitter-width`,
          `${column.width}px`
        );
      }
    }
  }
}
customElements.define("tree-view-table", TreeViewTable, { extends: "table" });

/**
 * Class used to generate the thead of the TreeViewTable. This class will take
 * care of handling columns sizing and sorting order, with bubbling events to
 * allow listening for those changes on the implementation level.
 */
class TreeViewTableHeader extends HTMLTableSectionElement {
  /**
   * The menu popup for column selection. This lives outside of the table.
   *
   * @type {XULMenuPopupElement}
   */
  #pickerContext;

  /**
   * @type {ResizeObserver}
   */
  #resizeObserver = null;

  /**
   * An array of all table header cells that can be reordered.
   *
   * @returns {HTMLTableCellElement[]}
   */
  get #orderableChildren() {
    return [...this.querySelectorAll("th[draggable]:not([hidden])")];
  }

  /**
   * Used to simulate a change in the order. The element remains in the same
   * DOM position.
   *
   * @param {HTMLTableRowElement} element - The row to animate.
   * @param {number} to - The new X position of the element after animation.
   */
  static #transitionTranslation(element, to) {
    element.style.transform = to ? `translateX(${to}px)` : null;
    element.classList.toggle("column-moved-by-dragging", to);
  }

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    this.setAttribute("is", "tree-view-table-header");
    this.classList.add("tree-table-header");
    this.row = document.createElement("tr");
    this.row.setAttribute("role", "toolbar"); // Roving tabindex is used.
    this.appendChild(this.row);

    this.addEventListener("keypress", this);
    this.addEventListener("dragstart", this);
    this.addEventListener("dragover", this);
    this.addEventListener("dragend", this);
    this.addEventListener("drop", this);
    this.addEventListener("splitter-resizing", this);
    this.addEventListener("splitter-resized", this);

    // Watch and remember the height of the header so we don't have to fetch
    // it every time TreeView's visible height calculation runs.
    this._height = this.clientHeight;
    this.#resizeObserver = new ResizeObserver(() => {
      // Ignore this change if the whole tree-view has been hidden, but not if
      // the header itself has been hidden (as we'd really want `_height` to
      // be 0 in that case).
      if (this.parentNode.clientHeight !== 0) {
        this._height = this.clientHeight;
      }

      this.rememberColumnWidths(true);
    });
    this.#resizeObserver.observe(this);

    this.#pickerContext = document.createXULElement("menupopup");
    this.#pickerContext.classList.add("menupopup-column-picker");
    this.#pickerContext.setAttribute("position", "bottomleft topleft");
    this.#pickerContext.addEventListener("popupshowing", event => {
      // Bail out if we're opening a submenu.
      if (event.target != this.#pickerContext) {
        return;
      }

      const table = this.closest("table");
      const columns = table.columns;
      const items = new DocumentFragment();
      for (const column of columns) {
        const menuitem = document.createXULElement("menuitem");
        items.append(menuitem);
        menuitem.setAttribute("type", "checkbox");
        menuitem.setAttribute("name", "toggle");
        menuitem.setAttribute("value", column.id);
        menuitem.setAttribute("closemenu", "none");
        if (column.l10n?.menuitem) {
          document.l10n.setAttributes(menuitem, column.l10n.menuitem);
        } else if (column.name) {
          menuitem.label = column.name;
        }

        menuitem.toggleAttribute("checked", !column.hidden);

        // Disable those columns we don't want to allow hiding.
        if (column.picker === false) {
          menuitem.disabled = true;
          continue;
        }

        menuitem.addEventListener("command", () => {
          this.dispatchEvent(
            new CustomEvent("columns-changed", {
              bubbles: true,
              detail: {
                target: menuitem,
                value: column.id,
              },
            })
          );
        });
      }

      items.append(document.createXULElement("menuseparator"));
      const restoreItem = document.createXULElement("menuitem");
      restoreItem.id = "restoreColumnOrder";
      restoreItem.addEventListener("command", () =>
        this.dispatchEvent(
          new CustomEvent("restore-columns", { bubbles: true })
        )
      );
      document.l10n.setAttributes(
        restoreItem,
        "tree-list-view-column-picker-restore-default-columns"
      );
      items.append(restoreItem);

      for (const templateID of table.popupMenuTemplates) {
        items.append(
          document.getElementById(templateID).content.cloneNode(true)
        );
      }

      this.#pickerContext.replaceChildren(items);
    });

    // The menu elements live outside of the table.
    const treeView = this.closest(".tree-view-scrollable-container");
    treeView.appendChild(this.#pickerContext);

    this.addEventListener("contextmenu", event => {
      event.stopPropagation();
      event.preventDefault();
      const table = this.closest("table");
      if (table.editable) {
        this.#pickerContext.openPopup(event.target, { triggerEvent: event });
      }
    });
    this.addEventListener("click", event => {
      const button = event.target.closest(".button-column-picker");
      if (button) {
        event.stopPropagation();
        event.preventDefault();
        const table = this.closest("table");
        if (table.editable) {
          this.#pickerContext.openPopup(button, {
            position: "after_end",
            triggerEvent: event,
          });
        }
      }
    });
  }

  disconnectedCallback() {
    this.#resizeObserver.disconnect();
  }

  handleEvent(event) {
    switch (event.type) {
      case "keypress":
        this.#onKeyPress(event);
        break;
      case "dragstart":
        this.#onDragStart(event);
        break;
      case "dragover":
        this.#onDragOver(event);
        break;
      case "dragend":
        this.#onDragEnd();
        break;
      case "drop":
        this.#onDrop(event);
        break;
      case "splitter-resizing":
        this.rememberColumnWidths(false);
        break;
      case "splitter-resized":
        this.rememberColumnWidths(true);
        break;
    }
  }

  #onKeyPress(event) {
    if (!event.altKey || !["ArrowRight", "ArrowLeft"].includes(event.key)) {
      this.triggerTableHeaderRovingTab(event);
      return;
    }

    const column = event.target.closest(`th[is="tree-view-table-header-cell"]`);
    if (!column) {
      return;
    }

    const visibleColumns = this.parentNode.columns.filter(c => !c.hidden);
    const forward =
      event.key == (document.dir === "rtl" ? "ArrowLeft" : "ArrowRight");

    // Bail out if the user is trying to shift backward the first column, or
    // shift forward the last column.
    if (
      (!forward && visibleColumns.at(0)?.id == column.id) ||
      (forward && visibleColumns.at(-1)?.id == column.id)
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.dispatchEvent(
      new CustomEvent("shift-column", {
        bubbles: true,
        detail: {
          column: column.id,
          forward,
        },
      })
    );
  }

  #onDragStart(event) {
    if (!event.target.closest("th[draggable]")) {
      // This shouldn't be necessary, but is?!
      event.preventDefault();
      return;
    }

    const orderable = this.#orderableChildren;
    if (orderable.length < 2) {
      return;
    }

    const headerCell = orderable.find(th => th.contains(event.target));
    const rect = headerCell.getBoundingClientRect();

    this._dragInfo = {
      cell: headerCell,
      // How far can we move `headerCell` horizontally.
      min: orderable.at(0).getBoundingClientRect().left - rect.left,
      max: orderable.at(-1).getBoundingClientRect().right - rect.right,
      // Where is the drag event starting.
      startX: event.clientX,
      offsetX: event.clientX - rect.left,
    };

    headerCell.classList.add("column-dragging");
    // Prevent `headerCell` being used as the drag image. We don't
    // really want any drag image, but there's no way to not have one.
    event.dataTransfer.setDragImage(document.createElement("img"), 0, 0);
  }

  #onDragOver(event) {
    if (!this._dragInfo) {
      return;
    }

    const { cell, min, max, startX, offsetX } = this._dragInfo;
    // Move `cell` with the mouse pointer.
    const dragX = Math.min(max, Math.max(min, event.clientX - startX));
    cell.style.transform = `translateX(${dragX}px)`;

    const thisRect = this.getBoundingClientRect();

    // How much space is there before the `cell`? We'll see how many cells fit
    // in the space and put the `cell` in after them.
    const spaceBefore = Math.max(
      0,
      event.clientX + this.scrollLeft - offsetX - thisRect.left
    );
    // The width of all cells seen in the loop so far.
    let totalWidth = 0;
    // If we've looped past the cell being dragged.
    let afterDraggedTh = false;
    // The cell before where a drop would take place. If null, drop would
    // happen at the start of the table header.
    let header = null;

    for (const headerCell of this.#orderableChildren) {
      if (headerCell == cell) {
        afterDraggedTh = true;
        continue;
      }

      const rect = headerCell.getBoundingClientRect();
      const enoughSpace = spaceBefore > totalWidth + rect.width / 2;

      let multiplier = 0;
      if (enoughSpace) {
        if (afterDraggedTh) {
          multiplier = -1;
        }
        header = headerCell;
      } else if (!afterDraggedTh) {
        multiplier = 1;
      }
      TreeViewTableHeader.#transitionTranslation(
        headerCell,
        multiplier * cell.clientWidth
      );

      totalWidth += rect.width;
    }

    this._dragInfo.dropTarget = header;

    event.preventDefault();
  }

  #onDragEnd() {
    if (!this._dragInfo) {
      return;
    }

    this._dragInfo.cell.classList.remove("column-dragging");
    delete this._dragInfo;

    for (const headerCell of this.#orderableChildren) {
      headerCell.style.transform = null;
      headerCell.style.transition = null;
      headerCell.classList.remove("column-moved-by-dragging");
    }
  }

  #onDrop(event) {
    if (!this._dragInfo) {
      return;
    }

    const { cell, dropTarget } = this._dragInfo;
    if (
      !Array.from(this.row.children).some(c => c != cell && c.style.transform)
    ) {
      // Nothing moved. Stop.
      return;
    }

    let targetCell;
    if (!dropTarget) {
      // Get the first visible cell.
      targetCell = this.querySelector("th:not([hidden])");
    } else {
      // Get the next sibling.
      targetCell = dropTarget.nextElementSibling;
    }

    this.querySelector("tr").insertBefore(cell, targetCell);
    const newColumns = [];
    for (const newCell of this.row.children) {
      const column = this.parentNode.columns.find(c => c.id == newCell.id);
      if (column) {
        newColumns.push({
          ...column,
          ordinal: newColumns.length, // Only for old implementation.
        });
      }
    }

    this.dispatchEvent(
      new CustomEvent("reorder-columns", {
        bubbles: true,
        detail: {
          columns: newColumns,
        },
      })
    );
    // If the "reorder-columns" handler rebuilt the header, `cell` is no longer
    // in the document and the "dragend" event fired at it won't reach us.
    if (!cell.isConnected) {
      this.#onDragEnd();
    }
    event.preventDefault();
  }

  /**
   * Ensure every column header cell (except the one for the last resizable
   * column) has a width set. This avoids the layout engine redistributing
   * free space when columns are being resized. Instead, it will all be added
   * to the last resizable column.
   *
   * Unless a column is being resized or the columns are being rearranged,
   * widths should be remembered as percentage values, so that when resizing
   * occurs, widths are already known relative to the total width.
   *
   * The values set here are temporarily set on the header cells, not saved to
   * `column.width` or persisted in the XUL store.
   *
   * @param {boolean} relativeWidths - If true, widths will be stored as
   *   percentage values instead of pixel values. This should be used where
   *   all columns are being resized at once (i.e. the widget is resizing).
   */
  rememberColumnWidths(relativeWidths) {
    if (!this.parentNode.columns || this.clientWidth == 0) {
      return;
    }
    if (relativeWidths && this.parentNode.isHorizontalScroll) {
      return;
    }

    const totalWidth = this.clientWidth;
    for (const column of this.parentNode.columns) {
      if (column.hidden || column.resizable === false) {
        continue;
      }

      const headerCell = this.parentNode.querySelector(`#${column.id}`);
      const splitterVar = `--${column.id}Splitter-width`;
      if (
        !relativeWidths ||
        // Don't overwrite a percentage value with another percentage value.
        !headerCell.style.getPropertyValue(splitterVar).endsWith("%")
      ) {
        headerCell.style.setProperty(
          splitterVar,
          relativeWidths
            ? `${(headerCell.clientWidth / totalWidth) * 100}%`
            : `${headerCell.clientWidth}px`
        );
      }

      if (
        !this.parentNode.isHorizontalScroll &&
        headerCell.classList.contains("last-resizable-column")
      ) {
        headerCell.style.width = null;
      }
    }
  }

  /**
   * Create all the table header cells based on the currently set columns.
   */
  setColumns() {
    this.row.replaceChildren();

    for (const column of this.parentNode.columns) {
      /** @type {TreeViewTableHeaderCell} */
      const cell = document.createElement("th", {
        is: "tree-view-table-header-cell",
      });
      this.row.appendChild(cell);
      cell.setColumn(column);
    }

    this.updateRovingTab();
  }

  /**
   * Get all currently visible column buttons of the table header, and the
   * currently visible column picker button.
   *
   * @returns {Array} An array of buttons.
   */
  get headerColumns() {
    return this.row.querySelectorAll(
      `th:not([hidden]) button:not(.button-column-picker), th.last-column .button-column-picker`
    );
  }

  /**
   * Update the `tabindex` attribute of the currently visible columns.
   */
  updateRovingTab() {
    for (const button of this.headerColumns) {
      button.tabIndex = -1;
    }
    // Allow focus on the first available button.
    if (this.headerColumns.length) {
      this.headerColumns[0].tabIndex = 0;
    }
  }

  /**
   * Handles the keypress event on the table header.
   *
   * @param {Event} event - The keypress DOMEvent.
   */
  triggerTableHeaderRovingTab(event) {
    if (!["ArrowRight", "ArrowLeft"].includes(event.key)) {
      return;
    }

    const headerColumns = [...this.headerColumns];
    const focusableButton = headerColumns.find(b => b.tabIndex != -1);
    let elementIndex = headerColumns.indexOf(focusableButton);

    // Find the adjacent focusable element based on the pressed key.
    const isRTL = document.dir == "rtl";
    if (
      (isRTL && event.key == "ArrowLeft") ||
      (!isRTL && event.key == "ArrowRight")
    ) {
      elementIndex++;
      if (elementIndex > headerColumns.length - 1) {
        elementIndex = 0;
      }
    } else if (
      (!isRTL && event.key == "ArrowLeft") ||
      (isRTL && event.key == "ArrowRight")
    ) {
      elementIndex--;
      if (elementIndex == -1) {
        elementIndex = headerColumns.length - 1;
      }
    }

    // Move the focus to a new column and update the tabindex attribute.
    const newFocusableButton = headerColumns[elementIndex];
    if (newFocusableButton) {
      focusableButton.tabIndex = -1;
      newFocusableButton.tabIndex = 0;
      newFocusableButton.focus();
    }
  }
}
customElements.define("tree-view-table-header", TreeViewTableHeader, {
  extends: "thead",
});

/**
 * Class to generated the TH elements for the TreeViewTableHeader.
 */
class TreeViewTableHeaderCell extends HTMLTableCellElement {
  /**
   * The div needed to handle the header button in an absolute position.
   *
   * @type {HTMLElement}
   */
  #container;

  /**
   * The clickable button to change the sorting of the table.
   *
   * @type {HTMLButtonElement}
   */
  #button;

  /**
   * If this cell is resizable.
   *
   * @type {boolean}
   */
  #resizable = true;

  /**
   * If this cell can be clicked to affect the sorting order of the tree.
   *
   * @type {boolean}
   */
  #sortable = true;

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    this.setAttribute("is", "tree-view-table-header-cell");
    this.draggable = true;

    this.#container = document.createElement("div");
    this.#container.classList.add(
      "tree-table-cell",
      "tree-table-cell-container"
    );

    this.#button = document.createElement("button");
    this.#container.appendChild(this.#button);
    if (this.closest("table").editable) {
      const pickerButton = document.createElement("button");
      document.l10n?.setAttributes(
        pickerButton,
        "tree-list-view-column-picker"
      );
      pickerButton.classList.add("button-flat", "button-column-picker");
      pickerButton.tabIndex = -1;
      pickerButton.appendChild(document.createElement("img"));
      this.#container.appendChild(pickerButton);
    }
    this.appendChild(this.#container);
  }

  /**
   * Set the proper data to the newly generated table header cell and create
   * the needed child elements.
   *
   * @param {ColumnDef} column - The column object with all the data to generate
   *   the correct header cell.
   */
  setColumn(column) {
    // Set a public ID so parent elements can loop through the available
    // columns after they're created.
    this.id = column.id;
    this.#button.id = `${column.id}Button`;

    if (column.l10n?.a11y) {
      document.l10n.setAttributes(this, column.l10n.a11y);
    }
    if (column.l10n?.header) {
      document.l10n.setAttributes(this.#button, column.l10n.header);
    } else if (column.name && !column.icon) {
      this.#button.textContent = column.name;
    }

    // Add an image if this is a table header that needs to display an icon,
    // and set the column as icon.
    if (column.icon) {
      this.dataset.type = "icon";
      const img = document.createElement("img");
      img.src = column.custom && column.icon ? column.iconHeaderUrl : "";
      img.alt = "";
      this.#button.appendChild(img);
    }

    this.resizable = column.resizable ?? true;

    this.hidden = column.hidden;

    this.#sortable = column.sortable ?? true;
    // Make the button clickable if the column can trigger a sorting of rows.
    if (this.#sortable) {
      this.#button.addEventListener("click", () => {
        if (this.closest("thead")._dragInfo) {
          // We're dragging. Do not sort.
          return;
        }
        this.dispatchEvent(
          new CustomEvent("sort-changed", {
            bubbles: true,
            detail: {
              column: column.id,
            },
          })
        );
      });
    }

    // This is the column handling the thread toggling.
    if (column.thread) {
      this.#button.classList.add("tree-view-header-thread");
      this.#button.addEventListener("click", () => {
        this.dispatchEvent(
          new CustomEvent("thread-changed", {
            bubbles: true,
          })
        );
      });
    }

    // This is the column handling bulk selection.
    if (column.select) {
      this.#button.classList.add("tree-view-header-select");
      this.#button.addEventListener("click", () => {
        this.closest(".tree-view-scrollable-container").toggleSelectAll();
      });
    }

    // This is the column handling delete actions.
    if (column.delete) {
      this.#button.classList.add("tree-view-header-delete");
    }
  }

  /**
   * If this current column can be resized.
   *
   * @type {boolean}
   */
  set resizable(val) {
    this.#resizable = val;
    this.dataset.resizable = val;

    let splitter = this.querySelector("hr");

    // Add a splitter if we don't have one already.
    if (!splitter) {
      splitter = document.createElement("hr", { is: "pane-splitter" });
      splitter.setAttribute("is", "pane-splitter");
      this.appendChild(splitter);
      splitter.resizeDirection = "horizontal";
      splitter.resizeElement = this;
      splitter.id = `${this.id}Splitter`;
      // Emit a custom event after a resize action. Methods at implementation
      // level should listen to this event if the edited column size needs to
      // be stored or used.
      splitter.addEventListener("splitter-resized", () => {
        this.dispatchEvent(
          new CustomEvent("column-resized", {
            bubbles: true,
            detail: {
              splitter,
              column: this.id,
            },
          })
        );
      });
    }

    // Use CSS variables to set the width, except for icon columns, which
    // have their own width already set by CSS.
    this.style.setProperty(
      "width",
      this.dataset.type == "icon" ? null : `var(--${splitter.id}-width)`
    );
    // Disable the splitter if this is not a resizable column.
    splitter.isDisabled = !val;
  }

  get resizable() {
    return this.#resizable;
  }

  /**
   * If the current column can trigger a sorting of rows.
   *
   * @type {boolean}
   */
  set sortable(val) {
    this.#sortable = val;
    this.#button.disabled = !val;
  }

  get sortable() {
    return this.#sortable;
  }
}
customElements.define("tree-view-table-header-cell", TreeViewTableHeaderCell, {
  extends: "th",
});

/**
 * A powerful list designed to be used with a view (nsITreeView or
 * TreeDataAdapter) and be scalable to a very large number of items if
 * necessary. Multiple selections are possible and changes in the connected
 * view are cause updates to the list (provided `rowCountChanged`/
 * `invalidate` are called as appropriate).
 *
 * Rows are provided by a custom element that inherits from
 * TreeViewTableRow below. Set the name of the custom element as the "rows"
 * attribute.
 *
 * Include tree-listbox.css for appropriate styling.
 */
class TreeViewTableBody extends HTMLTableSectionElement {
  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    this.tabIndex = 0;
    this.setAttribute("is", "tree-view-table-body");
    this.setAttribute("role", "treegrid");
    this.setAttribute("aria-multiselectable", "true");

    const treeView = this.closest(".tree-view-scrollable-container");
    if (treeView.dataset.labelId) {
      this.setAttribute("aria-labelledby", treeView.dataset.labelId);
    }
  }
}
customElements.define("tree-view-table-body", TreeViewTableBody, {
  extends: "tbody",
});

/**
 * Base class for rows in a TreeViewTableBody. Rows have a fixed height and
 * their position on screen is managed by the owning list.
 *
 * Sub-classes should override ROW_HEIGHT, styles, and fragment to suit the
 * intended layout. The index getter/setter should be overridden to fill the
 * layout with values.
 */
export class TreeViewTableRow extends HTMLTableRowElement {
  /**
   * Fixed height of this row. Rows in the list will be spaced this far
   * apart. This value must not change at runtime.
   *
   * @type {integer}
   */
  static ROW_HEIGHT = 50;

  /**
   * A `requestAnimationFrame` identifier that fills the table row one frame
   * after `index` is set.
   *
   * @protected
   * @type {?number}
   */
  _animationFrame = null;

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    this.tabIndex = -1;
    this.list = this.closest(".tree-view-scrollable-container");
    this.view = this.list.view;
  }

  /**
   * The 0-based position of this row in the list. Override this setter to
   * fill layout based on values from the list's view. Always call back to
   * this class's getter/setter when inheriting.
   *
   * Setting the index doesn't instantly fill the row. That happens at the
   * next animation frame using the most recently set index. Tests that set
   * the index will also need to wait for an animation frame before checking
   * the row's content.
   *
   * NOTE: Don't short-circuit the setter if the given index is equal to the
   * existing index. Rows can be reused to display new data at the same index.
   *
   * @type {integer}
   */
  get index() {
    return this._index;
  }

  set index(index) {
    this._index = index;

    // Wait before filling the row. This setter could be called many times
    // before it even appears on the screen, and calling (potentially very
    // expensive) code each time would be a waste.
    if (!this._animationFrame) {
      this._animationFrame = requestAnimationFrame(() => {
        this._animationFrame = null;
        // The row may no longer be attached to the tree. Don't waste time
        // filling it in that case.
        if (this.parentNode) {
          this.fillRow();
        }
      });
    }
  }

  /**
   * Fill out the row with content based on the current value of `this._index`.
   * Subclasses should override this and call back to it.
   */
  fillRow() {
    if (this._animationFrame) {
      cancelAnimationFrame(this._animationFrame);
      this._animationFrame = null;
    }

    this.list._setRowAriaAttributes(this);
    this.setAttribute(
      "role",
      this.list.table.body.getAttribute("role") === "treegrid"
        ? "row"
        : "option"
    );
    this.id = `${this.list.id}-row${this._index}`;

    const isGroup = this.view.isContainer(this._index);
    this.classList.toggle("children", isGroup);

    const isGroupOpen = this.view.isContainerOpen(this._index);
    if (isGroup) {
      this.setAttribute("aria-expanded", isGroupOpen);
    } else {
      this.removeAttribute("aria-expanded");
    }
    this.classList.toggle("collapsed", !isGroupOpen);

    const table = this.closest("table");
    for (const column of table.columns) {
      const cell = this.querySelector(`.${column.id.toLowerCase()}-column`);
      // No need to do anything if this cell doesn't exist. This can happen
      // for non-table layouts.
      if (!cell) {
        continue;
      }

      // Set role as gridcell for keyboard navigation
      if (this.getAttribute("role") == "row") {
        cell.setAttribute("role", "gridcell");
      }

      // No need to do anything if this column is hidden.
      if (cell.hidden) {
        continue;
      }

      // Handle the special case for the selectable checkbox column.
      if (column.select) {
        let img = cell.firstElementChild;
        if (!img) {
          cell.classList.add("tree-view-row-select");
          img = document.createElement("img");
          img.src = "";
          img.tabIndex = -1;
          img.classList.add("tree-view-row-select-checkbox");
          cell.replaceChildren(img);
        }
        document.l10n.setAttributes(
          img,
          this.list._selection.isSelected(this._index)
            ? "tree-list-view-row-deselect"
            : "tree-list-view-row-select"
        );
        continue;
      }

      // No need to do anything if an earlier call to this function already
      // added the cell contents.
      if (cell.firstElementChild) {
        continue;
      }
    }
  }

  /**
   * Tracks the selection state of the current row.
   *
   * @type {boolean}
   */
  get selected() {
    return this.classList.contains("selected");
  }

  set selected(selected) {
    this.setAttribute("aria-selected", !!selected);
    this.classList.toggle("selected", !!selected);
    for (const cell of this.querySelectorAll("td")) {
      cell.setAttribute("aria-selected", !!selected);
    }
  }
}
customElements.define("tree-view-table-row", TreeViewTableRow, {
  extends: "tr",
});

/**
 * Simple tbody spacer used above and below the main tbody for space
 * allocation and ensuring the correct scrollable height.
 */
class TreeViewTableSpacer extends HTMLTableSectionElement {
  connectedCallback() {
    if (this.hasConnected) {
      return;
    }
    this.hasConnected = true;

    this.cell = document.createElement("td");
    const row = document.createElement("tr");
    row.appendChild(this.cell);
    this.appendChild(row);
  }

  /**
   * Set the cell colspan to reflect the number of visible columns in order
   * to generate a correct HTML markup.
   *
   * @param {int} count - The columns count.
   */
  setColspan(count) {
    this.cell.setAttribute("colspan", count);
  }

  /**
   * Set the height of the cell in order to occupy the empty area that will
   * be filled by new rows on demand when needed.
   *
   * @param {int} val - The pixel height the row should occupy.
   */
  setHeight(val) {
    this.cell.style.height = `${val}px`;
  }
}
customElements.define("tree-view-table-spacer", TreeViewTableSpacer, {
  extends: "tbody",
});

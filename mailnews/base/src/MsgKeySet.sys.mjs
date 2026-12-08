/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * A structure to represent a set of articles. This is usually for lines from
 * the newsrc, which have article lists like
 *
 * 1-29627,29635,29658,32861-32863
 *
 * so the data has these properties:
 *
 * - strictly increasing
 * - large subsequences of monotonically increasing ranges
 * - gaps in the set are usually small, but not always
 * - consecutive ranges tend to be large
 */
export class MsgKeySet {
  QueryInterface = ChromeUtils.generateQI(["nsIMsgKeySet"]);

  /**
   * @param {string} [str] - The raw string to represent a set of articles.
   *   See init().
   */
  constructor(str) {
    this.init(str);
  }

  /**
   * Replace the content of the set.
   *
   * @param {string} [str] - The raw string to represent a set of articles.
   *   Items are separated by commas or whitespace. An inverted range such as
   *   "5-3" is read as its start. Parsing stops at the first invalid
   *   character, keeping what was parsed before it. The ranges are sorted and
   *   merged.
   */
  init(str) {
    // An array of tuples, each tuple contains the start and end value of a sub
    // range. Kept sorted, without overlapping or adjacent ranges.
    // @type {Array<[integer, integer]>}
    this._ranges = Array.from(
      (str ?? "").matchAll(/[\s,]*(\d+)(?:\s*-\s*(\d+))?[\s,]*/gy),
      ([, start, end = start]) => [+start, Math.max(+start, +end)]
    ).sort((a, b) => a[0] - b[0]);
    this._rebuild();
  }

  /**
   * Add a value to the set.
   *
   * @param {integer} value - The value to add.
   */
  add(value) {
    this.addRange(value, value);
  }

  /**
   * Add a range to the set. An inverted range, with high smaller than low, is
   * ignored.
   *
   * @param {integer} low - The smallest value of the range.
   * @param {integer} high - The largest value of the range.
   */
  addRange(low, high) {
    if (high < low) {
      return;
    }
    // Only the sub ranges from first to last overlap or touch the new range.
    let first = this._findIndex(low);
    if (first == -1 || this._ranges[first][1] < low - 1) {
      first++;
    }
    const last = this._findIndex(high + 1);
    if (first <= last) {
      low = Math.min(low, this._ranges[first][0]);
      high = Math.max(high, this._ranges[last][1]);
    }
    this._ranges.splice(first, last - first + 1, [low, high]);
  }

  /**
   * Remove a value from the set.
   *
   * @param {integer} value - The value to remove.
   */
  remove(value) {
    const index = this._findIndex(value);
    const [start, end] = this._ranges[index] ?? [];
    if (index == -1 || value > end) {
      return;
    }
    this._ranges.splice(
      index,
      1,
      ...[
        [start, value - 1],
        [value + 1, end],
      ].filter(([low, high]) => low <= high)
    );
  }

  /**
   * Check if a value is in the set.
   *
   * @param {integer} value - The value to check.
   * @returns {boolean}
   */
  has(value) {
    return value <= this._ranges[this._findIndex(value)]?.[1];
  }

  /**
   * Count the values of an inclusive range that are not in the set.
   *
   * @param {integer} low - The smallest value of the input range.
   * @param {integer} high - The largest value of the input range.
   * @returns {integer} The number of missing values, or -1 if the input range
   *   is invalid.
   */
  countMissingInRange(low, high) {
    if (low < 0 || high < low) {
      return -1;
    }
    let count = high - low + 1;
    for (const [start, end] of this._ranges) {
      if (start > high) {
        break;
      }
      count -= Math.max(0, Math.min(end, high) - Math.max(start, low) + 1);
    }
    return count;
  }

  /**
   * Get the last range that is in the input range, but not in the key set.
   *
   * @param {integer} low - The smallest value of the input range.
   * @param {integer} high - The largest value of the input range.
   * @returns {[integer, integer]|[]} The last missing range, or an empty
   *   array if the whole input range is in the key set.
   */
  getLastMissingRange(low, high) {
    for (let i = this._findIndex(high); i >= 0; i--) {
      const [start, end] = this._ranges[i];
      if (end < high) {
        return [Math.max(low, end + 1), high];
      }
      if (start <= low) {
        return [];
      }
      high = start - 1;
    }
    return [low, high];
  }

  /**
   * Get the string representation of the key set, as saved in the newsrc
   * file: sorted and merged ranges without spaces, like "1-3,5,7-9".
   *
   * @returns {string}
   */
  toString() {
    return this._ranges
      .map(([start, end]) => (start == end ? start : `${start}-${end}`))
      .join(",");
  }

  /**
   * Find the last sub range starting at or before a value.
   *
   * @param {integer} value
   * @returns {integer} The index of the sub range, or -1 if there is none.
   */
  _findIndex(value) {
    let low = 0;
    let high = this._ranges.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      if (this._ranges[mid][0] <= value) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return high;
  }

  /**
   * Merge overlapping or adjacent sub ranges, as parsed from a string. The sub
   * ranges must be sorted by start value.
   */
  _rebuild() {
    const merged = [];
    for (const [start, end] of this._ranges) {
      const last = merged.at(-1);
      if (last && start <= last[1] + 1) {
        last[1] = Math.max(last[1], end);
      } else {
        merged.push([start, end]);
      }
    }
    this._ranges = merged;
  }
}

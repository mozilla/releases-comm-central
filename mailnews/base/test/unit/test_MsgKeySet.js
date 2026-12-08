/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { MsgKeySet } = ChromeUtils.importESModule(
  "resource:///modules/MsgKeySet.sys.mjs"
);

/**
 * Apply a list of operations to a set, checking the set after each one.
 *
 * @param {string} initial - The string to create the set from.
 * @param {Array<[string, integer, string]>} operations - Tuples of "+" (add) or
 *   "-" (remove), the value, and the expected string representation.
 */
function checkOperations(initial, operations) {
  const keySet = new MsgKeySet(initial);
  for (const [op, value, expected] of operations) {
    if (op == "+") {
      keySet.add(value);
    } else {
      keySet.remove(value);
    }
    Assert.equal(
      keySet.toString(),
      expected,
      `"${initial}" should be "${expected}" after ${op}${value}`
    );
  }
}

/**
 * Test parsing strings into a MsgKeySet.
 */
add_task(function testParse() {
  for (const [input, expected] of [
    ["", ""],
    [" ", ""],
    ["0", "0"],
    ["1", "1"],
    ["123", "123"],
    [" 123 ", "123"],
    [" 123 4", "4,123"],
    [" 1,2, 3, 4", "1-4"],
    ["0-70,72-99,100,101", "0-70,72-101"],
    [" 0-70 , 72 - 99 ,100,101 ", "0-70,72-101"],
    ["0 - 268435455", "0-268435455"],
    ["1-5,,7", "1-5,7"],
    ["5-3", "5"],
    ["1-3,abc,7", "1-3"],
    ["x1-3", ""],
    ["10-20,1-5,4-12", "1-20"],
    ["1-3\n", "1-3"],
  ]) {
    Assert.equal(
      new MsgKeySet(input).toString(),
      expected,
      `"${input}" should parse as "${expected}"`
    );
  }
});

/**
 * Test MsgKeySet.add and MsgKeySet.remove work correctly.
 */
add_task(function testAddRemove() {
  checkOperations("0-70,72-99,105,107,110-111,117-200", [
    ["+", 205, "0-70,72-99,105,107,110-111,117-200,205"],
    ["+", 206, "0-70,72-99,105,107,110-111,117-200,205-206"],
    ["+", 207, "0-70,72-99,105,107,110-111,117-200,205-207"],
    ["+", 208, "0-70,72-99,105,107,110-111,117-200,205-208"],
    ["+", 208, "0-70,72-99,105,107,110-111,117-200,205-208"],
    ["+", 109, "0-70,72-99,105,107,109-111,117-200,205-208"],
    ["+", 72, "0-70,72-99,105,107,109-111,117-200,205-208"],
    ["-", 205, "0-70,72-99,105,107,109-111,117-200,206-208"],
    ["-", 206, "0-70,72-99,105,107,109-111,117-200,207-208"],
    ["-", 207, "0-70,72-99,105,107,109-111,117-200,208"],
    ["-", 208, "0-70,72-99,105,107,109-111,117-200"],
    ["-", 208, "0-70,72-99,105,107,109-111,117-200"],
    ["-", 109, "0-70,72-99,105,107,110-111,117-200"],
    ["-", 72, "0-70,73-99,105,107,110-111,117-200"],
    ["+", 100, "0-70,73-100,105,107,110-111,117-200"],
    ["+", 101, "0-70,73-101,105,107,110-111,117-200"],
    ["+", 102, "0-70,73-102,105,107,110-111,117-200"],
    ["+", 103, "0-70,73-103,105,107,110-111,117-200"],
    ["+", 106, "0-70,73-103,105-107,110-111,117-200"],
    ["+", 104, "0-70,73-107,110-111,117-200"],
    ["+", 109, "0-70,73-107,109-111,117-200"],
    ["+", 108, "0-70,73-111,117-200"],
  ]);

  checkOperations("1-6", [["-", 7, "1-6"]]);
  checkOperations("1-6", [["-", 6, "1-5"]]);
  checkOperations("1-6", [["-", 5, "1-4,6"]]);
  checkOperations("1-6", [["-", 4, "1-3,5-6"]]);
  checkOperations("1-6", [["-", 3, "1-2,4-6"]]);
  checkOperations("1-6", [["-", 2, "1,3-6"]]);
  checkOperations("1-6", [["-", 1, "2-6"]]);
  checkOperations("1-6", [["-", 0, "1-6"]]);

  checkOperations("1-3", [["-", 1, "2-3"]]);
  checkOperations("1-3", [["-", 2, "1,3"]]);
  checkOperations("1-3", [["-", 3, "1-2"]]);

  checkOperations("1,3,5-7,9,10", [["-", 5, "1,3,6-7,9-10"]]);
  checkOperations("1,3,5-7,9,10", [["-", 6, "1,3,5,7,9-10"]]);
  checkOperations("1,3,5-7,9,10", [
    ["-", 7, "1,3,5-6,9-10"],
    ["+", 7, "1,3,5-7,9-10"],
    ["+", 8, "1,3,5-10"],
    ["+", 4, "1,3-10"],
    ["-", 2, "1,3-10"],
    ["+", 2, "1-10"],
    ["-", 4, "1-3,5-10"],
    ["-", 5, "1-3,6-10"],
    ["-", 6, "1-3,7-10"],
    ["-", 7, "1-3,8-10"],
    ["-", 8, "1-3,9-10"],
    ["-", 9, "1-3,10"],
    ["-", 10, "1-3"],
    ["-", 3, "1-2"],
    ["-", 2, "1"],
    ["-", 1, ""],
    ["-", 1, ""],
    ["-", 0, ""],
  ]);
});

/**
 * Test MsgKeySet.addRange works correctly.
 */
add_task(function testAddRange() {
  // Init an empty set.
  let keySet = new MsgKeySet();
  ok(!keySet.has(1));

  // Add two ranges.
  keySet.addRange(90, 99);
  keySet.addRange(2, 19);

  // Test members.
  ok(!keySet.has(1));
  ok(keySet.has(2));
  ok(keySet.has(16));
  ok(!keySet.has(20));
  ok(keySet.has(99));
  equal(keySet.toString(), "2-19,90-99");

  // Init a set from a string.
  keySet = new MsgKeySet("102,199");
  ok(!keySet.has(22));
  ok(keySet.has(199));

  // Add two ranges.
  keySet.addRange(2, 19);
  keySet.addRange(12, 29);

  // Test members.
  ok(keySet.has(2));
  ok(keySet.has(22));
  ok(keySet.has(199));
  equal(keySet.toString(), "2-29,102,199");

  // Add overlapping ranges.
  keySet.addRange(20, 40);
  equal(keySet.toString(), "2-40,102,199");
  keySet.addRange(10, 30);
  equal(keySet.toString(), "2-40,102,199");
  keySet.addRange(1, 20);
  equal(keySet.toString(), "1-40,102,199");
  keySet.addRange(1, 150);
  equal(keySet.toString(), "1-150,199");

  // An inverted range should be ignored.
  keySet.addRange(300, 200);
  equal(keySet.toString(), "1-150,199");

  keySet = new MsgKeySet("20-40,72-99,105,107,110-111,117-200");
  for (const [low, high, expected] of [
    [205, 208, "20-40,72-99,105,107,110-111,117-200,205-208"],
    [50, 70, "20-40,50-70,72-99,105,107,110-111,117-200,205-208"],
    [0, 10, "0-10,20-40,50-70,72-99,105,107,110-111,117-200,205-208"],
    [112, 113, "0-10,20-40,50-70,72-99,105,107,110-113,117-200,205-208"],
    [101, 101, "0-10,20-40,50-70,72-99,101,105,107,110-113,117-200,205-208"],
    [5, 75, "0-99,101,105,107,110-113,117-200,205-208"],
    [103, 109, "0-99,101,103-113,117-200,205-208"],
    [2, 20, "0-99,101,103-113,117-200,205-208"],
    [1, 9999, "0-9999"],
  ]) {
    keySet.addRange(low, high);
    Assert.equal(
      keySet.toString(),
      expected,
      `Set should be "${expected}" after adding ${low}-${high}`
    );
  }
});

/**
 * Test MsgKeySet.has works correctly.
 */
add_task(function testHas() {
  let keySet = new MsgKeySet("1-70,72-99,105,107,110-111,117-200");
  for (const [value, expected] of [
    [-1, false],
    [0, false],
    [1, true],
    [20, true],
  ]) {
    Assert.equal(
      keySet.has(value),
      expected,
      `has(${value}) should be ${expected}`
    );
  }

  keySet = new MsgKeySet("0-70,72-99,105,107,110-111,117-200");
  for (const [value, expected] of [
    [-1, false],
    [0, true],
    [1, true],
    [20, true],
    [69, true],
    [70, true],
    [71, false],
    [72, true],
    [73, true],
    [74, true],
    [104, false],
    [105, true],
    [106, false],
    [107, true],
    [108, false],
    [109, false],
    [110, true],
    [111, true],
    [112, false],
    [116, false],
    [117, true],
    [118, true],
    [119, true],
    [200, true],
    [201, false],
    [65535, false],
  ]) {
    Assert.equal(
      keySet.has(value),
      expected,
      `has(${value}) should be ${expected}`
    );
  }

  ok(!new MsgKeySet().has(0), "An empty set should have no members");
});

/**
 * Test MsgKeySet.countMissingInRange works correctly.
 */
add_task(function testCountMissingInRange() {
  const keySet = new MsgKeySet("2-9,12-29");
  for (const [low, high, expected] of [
    [1, 30, 4],
    [12, 29, 0],
    [5, 15, 2],
    [0, 0, 1],
    [30, 40, 11],
    [7, 7, 0],
    [5, 3, -1],
    [-1, 5, -1],
  ]) {
    Assert.equal(
      keySet.countMissingInRange(low, high),
      expected,
      `countMissingInRange(${low}, ${high}) should be ${expected}`
    );
  }
  equal(new MsgKeySet().countMissingInRange(1, 10), 10);
});

/**
 * Test MsgKeySet.add works correctly.
 */
add_task(function testAdd() {
  // Init an empty set.
  const keySet = new MsgKeySet();
  ok(!keySet.has(1));

  // Add three values.
  keySet.add(1);
  keySet.add(2);
  keySet.add(4);

  // Test members.
  ok(keySet.has(1));
  ok(keySet.has(2));
  ok(!keySet.has(3));
  ok(keySet.has(4));
  equal(keySet.toString(), "1-2,4");
});

/**
 * Test MsgKeySet.getLastMissingRange works correctly.
 */
add_task(function testGetLastMissingRange() {
  // Init a set.
  const keySet = new MsgKeySet("2-9,12-29");

  // Test `start` should be a value not already in keySet.
  let [start, end] = keySet.getLastMissingRange(2, 33);
  equal(start, 30);
  equal(end, 33);

  // Test `start` should be the lowest input value.
  [start, end] = keySet.getLastMissingRange(33, 33);
  equal(start, 33);
  equal(end, 33);

  // Test get missing old messages range works.
  [start, end] = keySet.getLastMissingRange(3, 23);
  equal(start, 10);
  equal(end, 11);

  for (const [set, low, high, expected] of [
    ["2-9,12-29", 10, 11, [10, 11]],
    ["2-9,12-29", 10, 12, [10, 11]],
    ["2-9,12-29", 3, 12, [10, 11]],
    ["2-9,12-29", 1, 5, [1, 1]],
    ["2-9,12-29", 3, 9, []],
    ["2-9,12-29", 12, 29, []],
    ["5-9", 3, 5, [3, 4]],
    ["9-20", 3, 9, [3, 8]],
    ["", 3, 9, [3, 9]],
  ]) {
    Assert.deepEqual(
      new MsgKeySet(set).getLastMissingRange(low, high),
      expected,
      `Last missing range of ${low}-${high} in "${set}" should be [${expected}]`
    );
  }
});

/**
 * Test random operations against a plain Set of the same keys.
 */
add_task(function testRandomOperations() {
  let seed = 1;
  const random = max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 16) % max;
  };
  for (let round = 0; round < 10; round++) {
    const keySet = new MsgKeySet();
    const expected = new Set();
    for (let i = 0; i < 200; i++) {
      const low = random(100);
      const high = low + random(8) - 1;
      if (random(4) == 0) {
        keySet.remove(low);
        expected.delete(low);
      } else {
        keySet.addRange(low, high);
        for (let key = low; key <= high; key++) {
          expected.add(key);
        }
      }
      const members = [];
      for (let key = 0; key < 110; key++) {
        if (keySet.has(key)) {
          members.push(key);
        }
      }
      const expectedMembers = [...expected].sort((a, b) => a - b);
      if (members.join() != expectedMembers.join()) {
        Assert.deepEqual(
          members,
          expectedMembers,
          `Round ${round} should match`
        );
      }
      const merged = new MsgKeySet(expectedMembers.join()).toString();
      if (keySet.toString() != merged) {
        Assert.equal(
          keySet.toString(),
          merged,
          `Round ${round} should be merged`
        );
      }
    }
  }
});

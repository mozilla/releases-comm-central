/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { repairMbox } = ChromeUtils.importESModule(
  "resource:///modules/MboxRepair.sys.mjs"
);

const gRepairPath = PathUtils.join(PathUtils.tempDir, "classicMacOS");

function bytesEqual(a, b) {
  return a.length == b.length && a.every((v, i) => v == b[i]);
}

/** Test bare CR line endings are changed to LF */
add_task(async function testRepairClassicMacOS() {
  const testDataPath = do_get_file("../../../data/bugmail10").path;
  const data = await IOUtils.read(testDataPath);
  Assert.ok(data.includes(0x0a), "should include LF at start");
  const lf = new Uint8Array([
    ...new TextEncoder().encode("From - Mon Jan 01 00:00:00 2001\n"),
    ...data.filter(b => b != 0x0d),
  ]);
  const cr = lf.map(b => (b == 0x0a ? 0x0d : b));
  await IOUtils.write(gRepairPath, cr);

  await repairMbox(gRepairPath);
  const dataAfter = await IOUtils.read(gRepairPath);
  Assert.ok(!dataAfter.includes(0x0d), "should not contain CR after repair");
  Assert.ok(bytesEqual(dataAfter, lf), "should have converted CR to LF");
  await IOUtils.remove(gRepairPath);
});

/** Test a classic MacOS mbox with newer messages appended to it. */
add_task(async function testRepairMixed() {
  const enc = s => new TextEncoder().encode(s);
  const oldPart =
    "From - Mon Jan 01 00:00:00 2001\rSubject: old\r\rold body\r\r";
  const newPart =
    "From - Mon Dec 07 10:00:00 2026\r\n" +
    "Subject: new\r\n\r\n" +
    "text\rFrom x@example.net Sat Jan 1 00:00:00 2000\r" +
    "X-Mozilla-Status: 0045\r\rphantom\r\n\r\n";
  await IOUtils.write(gRepairPath, enc(oldPart + newPart));
  await repairMbox(gRepairPath);
  Assert.ok(
    bytesEqual(
      await IOUtils.read(gRepairPath),
      enc(oldPart.replaceAll("\r", "\n") + newPart)
    ),
    "should convert only the classic MacOS message"
  );
  await IOUtils.remove(gRepairPath);
});

/** Test an unaffected mbox is left untouched. */
add_task(async function testRepairOkMbox() {
  const testDataPath = do_get_file("../../../data/bugmail10").path;
  const data = await IOUtils.read(testDataPath);
  // Data has CRLF. Should not be changed.
  Assert.ok(data.includes(0x0d), "should include CR at start");
  Assert.ok(data.includes(0x0a), "should include LF at start");
  await IOUtils.write(gRepairPath, data);
  await repairMbox(gRepairPath);
  Assert.ok(
    bytesEqual(await IOUtils.read(gRepairPath), data),
    "data should not be changed"
  );
  await IOUtils.remove(gRepairPath);
});

/** Test bare CRs inside messages of an LF or CRLF mbox are left alone. */
add_task(async function testBareCRInBody() {
  for (const eol of ["\n", "\r\n"]) {
    const mbox = new TextEncoder().encode(
      `From - Mon Dec 07 10:00:00 2026${eol}` +
        `From: mallory@example.net${eol}` +
        `Subject: bare CR${eol}` +
        eol +
        "text\rFrom x@example.net Sat Jan 1 00:00:00 2000\r" +
        "From: Phantom\rX-Mozilla-Status: 0045\r\rphantom" +
        eol +
        eol
    );
    await IOUtils.write(gRepairPath, mbox);
    await repairMbox(gRepairPath);
    Assert.ok(
      bytesEqual(await IOUtils.read(gRepairPath), mbox),
      `mbox with ${JSON.stringify(eol)} line endings should not be changed`
    );
  }
  await IOUtils.remove(gRepairPath);
});

/** Test files larger than one read chunk. */
add_task(async function testMultipleChunks() {
  const CHUNK_SIZE = 1024 * 1024;
  const testData = new Uint8Array(3 * CHUNK_SIZE);
  testData.fill(0x3f); // Fill with "?"
  testData.set(new TextEncoder().encode("From - Mon Jan 01 00:00:00 2001\r"));
  for (let i = 1000; i < testData.length; i += 1000) {
    testData[i] = 0x0d;
  }
  // A newer message, its separator CRLF straddling the second chunk boundary.
  const sep = new TextEncoder().encode("\rFrom - Mon Dec 07 10:00:00 2026\r\n");
  const newStart = 2 * CHUNK_SIZE + 1 - sep.length;
  testData.set(sep, newStart);
  await IOUtils.write(gRepairPath, testData);
  await repairMbox(gRepairPath);
  const data = await IOUtils.read(gRepairPath);

  Assert.equal(data.length, testData.length, "data length should not change");
  Assert.ok(
    data
      .subarray(0, newStart + 1)
      .every((b, i) => b == (testData[i] == 0x0d ? 0x0a : testData[i])),
    "should convert bare CRs of the old message"
  );
  Assert.ok(
    bytesEqual(data.subarray(newStart + 1), testData.subarray(newStart + 1)),
    "should keep the straddled CRLF and not change the newer message"
  );

  await IOUtils.remove(gRepairPath);
});

/** Test a classic MacOS "From " line straddling a chunk boundary. */
add_task(async function testFromLineStraddlingChunks() {
  const CHUNK_SIZE = 1024 * 1024;
  const enc = s => new TextEncoder().encode(s);
  const testData = new Uint8Array(2 * CHUNK_SIZE);
  testData.fill(0x3f); // Fill with "?"
  testData.set(enc("From - Mon Dec 07 10:00:00 2026\r\nSubject: new\r\n\r\n"));
  for (let i = 1000; i < testData.length; i += 1000) {
    testData[i] = 0x0d;
  }
  // An appended classic MacOS message, its "From " split as "Fr" + "om ".
  const oldStart = CHUNK_SIZE - 3;
  testData.set(enc("\nFrom - Mon Jan 01 00:00:00 2001\r"), oldStart);
  await IOUtils.write(gRepairPath, testData);
  await repairMbox(gRepairPath);
  const data = await IOUtils.read(gRepairPath);

  Assert.ok(
    bytesEqual(data.subarray(0, oldStart), testData.subarray(0, oldStart)),
    "should not change the newer message"
  );
  Assert.ok(
    data
      .subarray(oldStart)
      .every(
        (b, i) =>
          b == (testData[oldStart + i] == 0x0d ? 0x0a : testData[oldStart + i])
      ),
    "should convert bare CRs of the classic MacOS message"
  );
  await IOUtils.remove(gRepairPath);
});

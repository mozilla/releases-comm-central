/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

self.onmessage = async event => {
  const fixed = await mac2unix(event.data.path, percent => {
    self.postMessage({ msg: "progress", percent });
  });
  self.postMessage({ msg: "success", percent: 100, fixed });
  self.close();
};

/**
 * Convert bare CR line (classic MacOS) line endings to LF line endings,
 * for the provided input file. If the data doesn't contain bare CR lines, the
 * input data will remain untouched.
 *
 * Only bare CRs after a "From " line ending with a bare CR are converted, up
 * to the next LF. In messages with LF or CRLF line endings a bare CR is
 * message content, and must stay as is so it can't turn into a new "From "
 * line.
 *
 * @param {string} inputPath - Path to the mbox file to convert.
 * @param {?function(number):void} onProgress - Called with progress percentage.
 * @returns {Promise<boolean>} whether repair was needed or not.
 */
async function mac2unix(inputPath, onProgress) {
  const CHUNK_SIZE = 1024 * 1024; // 1 MiB.
  const totalSize = (await IOUtils.stat(inputPath)).size;
  let offset = 0;

  const outputPath = await IOUtils.createUniqueFile(
    PathUtils.parent(inputPath),
    PathUtils.filename(inputPath) + ".tmp"
  );

  const CR = 0x0d;
  const LF = 0x0a;
  const FROM_BYTES = [...new TextEncoder().encode("From ")];
  let changed = false;
  let crMode = false;
  // Number of FROM_BYTES matched at the start of the line, or -1 on mismatch.
  let fromMatch = 0;

  while (true) {
    const chunk = await IOUtils.read(inputPath, {
      offset,
      maxBytes: CHUNK_SIZE,
    });
    if (!chunk.byteLength) {
      break; // End of file
    }
    offset += chunk.byteLength;

    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (b === LF) {
        crMode = false;
        fromMatch = 0;
        continue;
      }
      if (b === CR) {
        let next;
        if (i + 1 < chunk.length) {
          next = chunk[i + 1];
        } else {
          // CR was the last byte in chunk.
          next = (await IOUtils.read(inputPath, { offset, maxBytes: 1 }))[0];
        }
        if (next !== LF) {
          crMode ||= fromMatch == FROM_BYTES.length;
          if (crMode) {
            chunk[i] = LF;
            changed = true;
          }
        }
      }
      if (fromMatch >= 0 && fromMatch < FROM_BYTES.length) {
        fromMatch = b === FROM_BYTES[fromMatch] ? fromMatch + 1 : -1;
      }
    }
    await IOUtils.write(outputPath, chunk, { mode: "append" });
    onProgress?.((offset / totalSize) * 100);
  }
  if (changed) {
    await IOUtils.move(outputPath, inputPath);
  } else {
    // Line endings repair not needed. Just remove the temp file.
    await IOUtils.remove(outputPath);
  }
  return changed;
}

/**
 * @manifest_version 3
 */
function decodeBinaryString(binaryString, inputEncoding = "utf-8") {
  const buffer = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    // Each character of a binary string represents one byte.
    buffer[i] = binaryString.charCodeAt(i) & 0xff;
  }
  const decoder = new TextDecoder(inputEncoding);
  return decoder.decode(buffer);
}

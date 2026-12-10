/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

export var EnigmailSingletons = {
  // information about the last PGP/MIME decrypted message (mimeDecrypt)
  lastDecryptedMessage: {},
  lastMessageDecryptTime: 0,

  clearLastDecryptedMessage() {
    const lm = this.lastDecryptedMessage;
    lm.lastMessageData = "";
    lm.lastMessageSpec = null;
    lm.mimePartNumber = "";
    lm.lastStatus = {};
    lm.gossip = [];
  },

  /**
   * @param {?string} normalizedSpec - Message URL spec, as returned by
   *   EnigmailURIs.normalizedUrlSpec().
   * @param {string} mimePartNumber
   * @returns {boolean} true if normalizedSpec and mimePartNumber refer to the
   *   last decrypted message part.
   */
  isLastDecryptedMessagePart(normalizedSpec, mimePartNumber) {
    const reval =
      !!normalizedSpec &&
      this.lastDecryptedMessage.lastMessageSpec == normalizedSpec &&
      this.lastDecryptedMessage.mimePartNumber == mimePartNumber;
    return reval;
  },

  urisWithNestedEncryptedParts: [],
  urisWithNestedSignedParts: [],

  maxRecentSubEncryptionUrisToRemember: 10,

  addUriWithNestedEncryptedPart(uri) {
    if (
      this.urisWithNestedEncryptedParts.length >
      this.maxRecentSubEncryptionUrisToRemember
    ) {
      this.urisWithNestedEncryptedParts.shift(); // remove oldest
    }
    this.urisWithNestedEncryptedParts.push(uri);
  },

  isRecentUriWithNestedEncryptedPart(uri) {
    return this.urisWithNestedEncryptedParts.includes(uri);
  },

  /**
   * Remember the given uri in our list of recently seen uris that
   * contain a nested signed part.
   *
   * @param {string} uri - The URI spec to remember.
   */
  addUriWithNestedSignedPart(uri) {
    if (
      this.urisWithNestedSignedParts.length >
      this.maxRecentSubEncryptionUrisToRemember
    ) {
      this.urisWithNestedSignedParts.shift(); // remove oldest
    }
    this.urisWithNestedSignedParts.push(uri);
  },

  /**
   * Check if the given uri was recently remembered as an uri with a
   * nested signed part.
   *
   * @param {string} uri - The URI spec to remember.
   */
  isRecentUriWithNestedSignedPart(uri) {
    return this.urisWithNestedSignedParts.includes(uri);
  },
};

EnigmailSingletons.clearLastDecryptedMessage();

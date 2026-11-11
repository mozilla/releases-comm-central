/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests to ensure signed and/or encrypted S/MIME messages are
 * processed correctly, and the signature status is treated as good
 * or bad as expected.
 */

var { MessageInjection } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageInjection.sys.mjs"
);
var { PromiseTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/PromiseTestUtils.sys.mjs"
);
var { SmimeUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/SmimeUtils.sys.mjs"
);

add_setup(function () {
  const messageInjection = new MessageInjection({ mode: "local" });
  gInbox = messageInjection.getInboxFolder();
  SmimeUtils.ensureNSS();

  SmimeUtils.loadPEMCertificate(
    do_get_file(smimeDataDirectory + "TestCA.pem"),
    Ci.nsIX509Cert.CA_CERT
  );
  SmimeUtils.loadCertificateAndKey(
    do_get_file(smimeDataDirectory + "Alice.p12"),
    "nss"
  );
  SmimeUtils.loadCertificateAndKey(
    do_get_file(smimeDataDirectory + "Bob.p12"),
    "nss"
  );
  SmimeUtils.loadCertificateAndKey(
    do_get_file(smimeDataDirectory + "Dave.p12"),
    "nss"
  );
  SmimeUtils.loadCertificateAndKey(
    do_get_file(smimeDataDirectory + "../smime-interop/Fran.p12"),
    "nss"
  );
  SmimeUtils.loadCertificateAndKey(
    do_get_file(smimeDataDirectory + "../smime-interop/Fran-ec.p12"),
    "nss"
  );
});

add_task(async function verifyTestCertsStillValid() {
  // implementation of nsIDoneFindCertForEmailCallback
  var doneFindCertForEmailCallback = {
    findCertDone(email, cert) {
      Assert.notEqual(cert, null);
      if (!cert) {
        Assert.ok(
          false,
          "The S/MIME test certificates are invalid today.\n" +
            "Please look at the expiration date in file comm/mailnews/test/data/smime/expiration.txt\n" +
            "If that date is in the past, new certificates need to be generated and committed.\n" +
            "Follow the instructions in comm/mailnews/test/data/smime/README.md\n" +
            "If that date is in the future, the test failure is unrelated to expiration and indicates " +
            "an error in certificate validation."
        );
      }
    },

    QueryInterface: ChromeUtils.generateQI(["nsIDoneFindCertForEmailCallback"]),
  };

  const composeSecure = Cc[
    "@mozilla.org/messengercompose/composesecure;1"
  ].createInstance(Ci.nsIMsgComposeSecure);
  composeSecure.asyncFindCertByEmailAddr(
    "Alice@example.com",
    doneFindCertForEmailCallback
  );
});

var gInbox;

var smimeDataDirectory = "../../../data/smime/";

/**
 * @implements {nsIMsgSMIMESink}
 */
const smimeSink = {
  expectResults(messageNumber, maxLen) {
    // dump("Restarting for next test\n");
    this._deferred = Promise.withResolvers();
    this._expectedEvents = maxLen;
    this._expectedMessageNumber = messageNumber;
    this.countReceived = 0;
    this._ignoreStatusFromMimePart = null;
    this._results = [];
    // Ensure checkFinished() only produces results once.
    this._resultsProduced = false;
    this.haveSignedBad = false;
    this.haveEncryptionBad = false;
    this.resultSig = null;
    this.resultEnc = null;
    return this._deferred.promise;
  },
  _getMessageNumberFromUrl(url) {
    const lastEqualSign = url.lastIndexOf("=");
    Assert.notEqual(lastEqualSign, -1);
    const messageNumber = url.substring(lastEqualSign + 1);
    Assert.ok(!!messageNumber);
    return messageNumber;
  },
  signedStatus(
    aNestingLevel,
    aSignedStatus,
    aReason,
    aSignerCert,
    url,
    mimePart
  ) {
    console.log(
      "signedStatus " +
        aSignedStatus +
        "reason" +
        aReason?.enumString +
        " level " +
        aNestingLevel +
        " mimePart: " +
        mimePart +
        " url: " +
        url
    );
    Assert.equal(
      this._getMessageNumberFromUrl(url),
      this._expectedMessageNumber
    );
    if (
      !!mimePart &&
      !!this._ignoreStatusFromMimePart &&
      mimePart == this._ignoreStatusFromMimePart
    ) {
      // no action, but we'll count the event below
    } else {
      // dump("Signed message\n");
      Assert.equal(aNestingLevel, 1);
      if (!this.haveSignedBad) {
        // override with newer allowed
        this.resultSig = {
          type: "signed",
          status: aSignedStatus,
          certificate: aSignerCert,
        };
        if (aSignedStatus != 0) {
          this.haveSignedBad = true;
        }
      }
    }
    this.countReceived++;
    this.checkFinished();
  },
  ignoreStatusFrom(mimePart) {
    console.log("ignoreStatusFrom");
    Assert.ok(!this._ignoreStatusFromMimePart);
    Assert.ok(!!mimePart);
    this._ignoreStatusFromMimePart = mimePart;
  },
  resetSignedStatus(url) {
    console.log("resetSignedStatus");
    Assert.equal(
      this._getMessageNumberFromUrl(url),
      this._expectedMessageNumber
    );
    // We must have at most one status produced yet
    Assert.lessOrEqual(this._results.length, 1);
    this.resultSig = null;
    this.countReceived++;
    this.checkFinished();
  },
  encryptionStatus(
    aNestingLevel,
    aEncryptedStatus,
    aRecipientCert,
    url,
    mimePart
  ) {
    console.log(
      "encryptionStatus " +
        aEncryptedStatus +
        " level " +
        aNestingLevel +
        " mimePart: " +
        mimePart
    );
    Assert.equal(
      this._getMessageNumberFromUrl(url),
      this._expectedMessageNumber
    );
    if (
      !!mimePart &&
      !!this._ignoreStatusFromMimePart &&
      mimePart == this._ignoreStatusFromMimePart
    ) {
      // no action, but we'll count the event below
    } else {
      // dump("Encrypted message\n");
      Assert.equal(aNestingLevel, 1);
      if (!this.haveEncryptionBad) {
        // override with newer allowed
        this.resultEnc = {
          type: "encrypted",
          status: aEncryptedStatus,
          certificate: aRecipientCert,
        };
        if (aEncryptedStatus != 0) {
          this.haveEncryptionBad = true;
        }
      }
    }
    this.countReceived++;
    this.checkFinished();
  },
  checkFinished() {
    if (!this._resultsProduced && this.countReceived == this._expectedEvents) {
      this._resultsProduced = true;
      if (this.resultEnc != null) {
        this._results.push(this.resultEnc);
      }
      if (this.resultSig != null) {
        this._results.push(this.resultSig);
      }

      this._deferred.resolve(this._results);
    }
  },
  signatureProcessingStarted() {},
  QueryInterface: ChromeUtils.generateQI(["nsIMsgSMIMESink"]),
};

const gTextAliceBob = "This is a test message from Alice to Bob.";
const gTextFran = "This is a test message to Fran.";

const gCertBob = "bob@example.com";
const gCertFran = "fran@example.com";
const gCertFranEc = "fran-ec@example.com";

/**
 * Note on FILENAMES taken from the NSS test suite:
 * - env: CMS enveloped (encrypted)
 * - dsig: CMS detached signature (with multipart MIME)
 * - sig: CMS opaque signature (content embedded inside signature)
 * - bad: message text does not match signature
 * - mismatch: embedded content is different
 *
 * Control variables used for checking results:
 * - env: If true, we expect a report to encryptionStatus() that message
 *        is encrypted.
 * - sig: If true, we expect a report to signedStatus() that message
 *        is signed.
 * - sig_good: If true, we expect that the reported signature has a
 *             good status.
 *             If false, we expect a report of bad status.
 *             Because of the sequential processing caused by nested
 *             messages, additional calls to signedStatus() might
 *             override an earlier decision.
 *             (An earlier bad status report cannot be overridden by a
 *              later report of a good status.)
 * - sig_status: If set, the status we expect for a bad signature.
 * - extra: If set to a number > 0, we expect that nested processing of
 *          MIME parts will trigger the given number of additional
 *          status calls.
 *          (default is 0.)
 * - dave: If true, we expect that the outermost message was done by
 *         Dave's certificate.
 *         (default is false, which means we expect Alice's cert.)
 * - enc_cert: The email address of the certificate that we expect to be
 *             reported as the recipient certificate of an encrypted
 *             message.
 *             (default is Bob's address.)
 */

var gMessages = [
  {
    filename: "alice.env.eml",
    enc: true,
    sig: false,
    sig_good: false,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.dsig.SHA1.multipart.bad.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA1.multipart.env.eml",
    enc: true,
    sig: true,
    sig_good: false,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.dsig.SHA1.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.dsig.SHA1.multipart.mismatch-econtent.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA256.multipart.bad.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.future.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    sig_status: Ci.nsICMSMessageErrors.VERIFY_TIME_MISMATCH,
  },
  {
    filename: "alice.baddatefirst.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    sig_status: Ci.nsICMSMessageErrors.VERIFY_TIME_MISMATCH,
  },
  {
    filename: "alice.baddatefirst.sig.SHA256.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    sig_status: Ci.nsICMSMessageErrors.VERIFY_TIME_MISMATCH,
  },
  {
    filename: "alice.baddatesecond.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.splitdate.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    sig_status: Ci.nsICMSMessageErrors.VERIFY_TIME_MISMATCH,
  },
  {
    filename: "alice.groupfrom.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.bobfrom.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.bobsender.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.bobfrom.carolsender.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA256.multipart.env.eml",
    enc: true,
    sig: true,
    sig_good: true,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.dsig.SHA256.multipart.mismatch-econtent.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA384.multipart.bad.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA384.multipart.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.dsig.SHA384.multipart.env.eml",
    enc: true,
    sig: true,
    sig_good: true,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.dsig.SHA384.multipart.mismatch-econtent.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA512.multipart.bad.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.dsig.SHA512.multipart.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.dsig.SHA512.multipart.env.eml",
    enc: true,
    sig: true,
    sig_good: true,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.dsig.SHA512.multipart.mismatch-econtent.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },
  {
    filename: "alice.sig.SHA1.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.sig.SHA1.opaque.env.eml",
    enc: true,
    sig: true,
    sig_good: false,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.sig.SHA256.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.sig.SHA256.opaque.env.eml",
    enc: true,
    sig: true,
    sig_good: true,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.sig.SHA384.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.sig.SHA384.opaque.env.eml",
    enc: true,
    sig: true,
    sig_good: true,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.sig.SHA512.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
  },
  {
    filename: "alice.sig.SHA512.opaque.env.eml",
    enc: true,
    sig: true,
    sig_good: true,
    check_text: gTextAliceBob,
  },

  // encrypt-then-sign
  // An outer signature layer, around encryption, is considered bad practice.
  // However, it may happen when a MTA adds a transport-level signature
  // to a message, in addition to whatever the message author might
  // have already done.
  // Bug 1806161 introduced an exception, where we ignore the outer
  // signature, if the second layer is encryption. (This could result
  // an inner signature layer, directly inside the encryption layer,
  // to be interpreted as the message content's signature.)
  // The following set of files has an outer signature, around an
  // encryption layer, but there is no additional signature inside,
  // so while our test code technically sees a signature, we ignore
  // them, and as a result, they are treated as invalid.
  {
    filename: "alice.env.sig.SHA1.opaque.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 2,
  },
  {
    filename: "alice.env.dsig.SHA1.multipart.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 2,
    // Because the signature uses SHA1, we get an earlier bad signature
    // status than in following multipart tests, and see an +1 extra call.
  },
  {
    filename: "alice.env.sig.SHA256.opaque.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 2,
  },
  {
    filename: "alice.env.dsig.SHA256.multipart.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 1,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.env.sig.SHA384.opaque.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 2,
  },
  {
    filename: "alice.env.dsig.SHA384.multipart.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 1,
    check_text: gTextAliceBob,
  },
  {
    filename: "alice.env.sig.SHA512.opaque.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 2,
  },
  {
    filename: "alice.env.dsig.SHA512.multipart.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 1,
    check_text: gTextAliceBob,
  },

  // encrypt (innermost), wrapped inside multipart/mixed, then signed (outermost)
  // The exception from bug 1806161 must not become active, the encryption
  // layer must be rejected, and the signature must not be ignored.
  {
    filename: "../smime-manual/alice.env.mixed.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
  },

  // good signature (innermost), wrapped in encryption layer,
  // then wrapped by another signature layer.
  // The outer signature layer should be ignored, per bug 1806161.
  {
    filename: "../smime-manual/alice.dsig.SHA256.multipart.env.dsig.eml",
    enc: true,
    sig: true,
    sig_good: true,
    extra: 1,
    check_text: gTextAliceBob,
  },

  // This is the same structure as
  // alice.dsig.SHA256.multipart.env.dsig.eml
  // One of these tests (and files) could get removed.
  // The outer signature layer should be ignored, per bug 1806161.
  {
    filename: "../smime-manual/outer-smime-bad-sig-inner-smime-enc-sig.eml",
    enc: true,
    sig: true,
    sig_good: true,
    extra: 1,
    check_text: gTextAliceBob,
  },

  // This is similar as above, but there is no inner signature.
  // The outer signature layer should be ignored, per bug 1806161.
  {
    filename: "../smime-manual/outer-smime-bad-sig-inner-smime-enc.eml",
    enc: true,
    sig: false,
    sig_good: false,
    extra: 1,
    check_text: gTextAliceBob,
  },
  // encrypt-then-sign, then sign again
  {
    filename: "alice.env.sig.SHA1.opaque.dave.sig.SHA1.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
  },
  {
    filename: "alice.env.dsig.SHA1.multipart.dave.sig.SHA1.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.env.sig.SHA256.opaque.dave.sig.SHA256.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
    dave: 1,
  },
  {
    filename: "alice.env.dsig.SHA256.multipart.dave.sig.SHA256.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.env.sig.SHA384.opaque.dave.sig.SHA384.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
    dave: 1,
  },
  {
    filename: "alice.env.dsig.SHA384.multipart.dave.sig.SHA384.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.env.sig.SHA512.opaque.dave.sig.SHA512.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
    dave: 1,
  },
  {
    filename: "alice.env.dsig.SHA512.multipart.dave.sig.SHA512.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },

  // sign, then sign again
  {
    filename: "alice.plain.sig.SHA1.opaque.dave.sig.SHA1.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
  },
  {
    filename: "alice.plain.dsig.SHA1.multipart.dave.sig.SHA1.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.plain.sig.SHA256.opaque.dave.sig.SHA256.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
    dave: 1,
  },
  {
    filename: "alice.plain.dsig.SHA256.multipart.dave.sig.SHA256.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.plain.sig.SHA384.opaque.dave.sig.SHA384.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
    dave: 1,
  },
  {
    filename: "alice.plain.dsig.SHA384.multipart.dave.sig.SHA384.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.plain.sig.SHA512.opaque.dave.sig.SHA512.opaque.eml",
    enc: false,
    sig: true,
    sig_good: true,
    dave: 1,
  },
  {
    filename: "alice.plain.dsig.SHA512.multipart.dave.sig.SHA512.opaque.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },

  {
    filename: "alice.plain.sig.SHA1.opaque.dave.dsig.SHA1.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
  },
  {
    filename: "alice.plain.dsig.SHA1.multipart.dave.dsig.SHA1.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.plain.sig.SHA256.opaque.dave.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename:
      "alice.plain.dsig.SHA256.multipart.dave.dsig.SHA256.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.plain.sig.SHA384.opaque.dave.dsig.SHA384.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename:
      "alice.plain.dsig.SHA384.multipart.dave.dsig.SHA384.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "alice.plain.sig.SHA512.opaque.dave.dsig.SHA512.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename:
      "alice.plain.dsig.SHA512.multipart.dave.dsig.SHA512.multipart.eml",
    enc: false,
    sig: true,
    sig_good: false,
    dave: 1,
    extra: 1,
  },
  {
    filename: "../smime-interop/fran-oaep_ossl.env",
    enc: true,
    check_text: gTextFran,
    enc_cert: gCertFran,
  },
  {
    filename: "../smime-interop/fran-oaep-label_ossl.env",
    enc: true,
    check_text: gTextFran,
    enc_cert: gCertFran,
  },
  {
    filename: "../smime-interop/fran-oaep-sha256hash_ossl.env",
    enc: true,
    check_text: gTextFran,
    enc_cert: gCertFran,
  },
  {
    filename: "../smime-interop/fran-oaep-sha256hash-sha256mgf_ossl.env",
    enc: true,
    check_text: gTextFran,
    enc_cert: gCertFran,
  },
  {
    filename: "../smime-interop/fran-ec_ossl-aes128-sha256.env",
    enc: true,
    check_text: gTextFran,
    enc_cert: gCertFranEc,
  },
  {
    filename: "../smime-interop/fran-ec_ossl-aes256-sha512.env",
    enc: true,
    check_text: gTextFran,
    enc_cert: gCertFranEc,
  },
];

const gCopyWaiter = Promise.withResolvers();

add_task(async function copy_messages() {
  for (const msg of gMessages) {
    let promiseCopyListener = new PromiseTestUtils.PromiseCopyListener();

    MailServices.copy.copyFileMessage(
      do_get_file(smimeDataDirectory + msg.filename),
      gInbox,
      null,
      true,
      0,
      "",
      promiseCopyListener,
      false
    );

    await promiseCopyListener.promise;
    promiseCopyListener = null;
  }
  gCopyWaiter.resolve();
});

add_task(async function check_smime_message() {
  await gCopyWaiter.promise;

  let hdrIndex = 0;

  for (const msg of gMessages) {
    console.log("checking " + msg.filename);

    let numExpected = 1;
    if (msg.enc && msg.sig) {
      numExpected++;
    }

    let eventsExpected = numExpected;
    if ("extra" in msg) {
      eventsExpected += msg.extra;
    }

    const hdr = mailTestUtils.getMsgHdrN(gInbox, hdrIndex);
    const uri = hdr.folder.getUriForMsg(hdr);

    const messageNumber = uri.split("#").at(-1);
    const sinkPromise = smimeSink.expectResults(messageNumber, eventsExpected);

    const conversion = apply_mime_conversion(uri, smimeSink);
    const contents = await conversion.promise;
    // dump("contents: " + contents + "\n");

    if (
      !msg.sig ||
      (msg.sig_good && ((!"check_text") in msg || msg.check_text)) ||
      ("check_text" in msg && msg.check_text)
    ) {
      Assert.ok(
        contents.includes("check_text" in msg ? msg.check_text : gTextAliceBob)
      );
    }

    // Check that we're also using the display output.
    Assert.ok(contents.includes("<html>"));

    await sinkPromise;

    const r = smimeSink._results;

    Assert.equal(r.length, numExpected);

    let sigIndex = 0;

    if (msg.enc) {
      Assert.equal(r[0].type, "encrypted");
      Assert.equal(r[0].status, 0);
      const encCert = r[0].certificate;
      Assert.notEqual(encCert, null, "should have reported a recipient cert");
      Assert.equal(encCert.emailAddress, msg.enc_cert || gCertBob);
      sigIndex = 1;
    } else {
      Assert.notEqual(r[0].type, "encrypted");
    }
    if (msg.sig) {
      Assert.equal(r[sigIndex].type, "signed");
      const cert = r[sigIndex].certificate;
      if (msg.sig_good) {
        Assert.notEqual(cert, null);
      }
      if (cert) {
        if ("dave" in msg) {
          Assert.equal(cert.emailAddress, "dave@example.com");
        } else {
          Assert.equal(cert.emailAddress, "alice@example.com");
        }
      }
      if (msg.sig_good) {
        Assert.equal(r[sigIndex].status, 0);
      } else if ("sig_status" in msg) {
        Assert.equal(
          r[sigIndex].status,
          msg.sig_status,
          `signature status should be ${msg.sig_status} for ${msg.filename}`
        );
      } else {
        Assert.notEqual(r[sigIndex].status, 0);
      }
    }

    hdrIndex++;
  }
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that S/MIME recipient certificates are only found for the e-mail
 * addresses that issuing CAs' rfc822Name name constraints apply to.
 */

var { SmimeUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/SmimeUtils.sys.mjs"
);

const certDB = Cc["@mozilla.org/security/x509certdb;1"].getService(
  Ci.nsIX509CertDB
);
const certs = new Map();

async function addCert(name, trust) {
  const pem = await IOUtils.readUTF8(
    do_get_file(`../../../data/smime/email-identity/${name}.pem`).path
  );
  return certDB.addCertFromBase64(
    pem.replace(/-----(BEGIN|END) CERTIFICATE-----|\s/g, ""),
    trust
  );
}

function findCert(email) {
  const { promise, resolve } = Promise.withResolvers();
  Cc["@mozilla.org/messengercompose/composesecure;1"]
    .createInstance(Ci.nsIMsgComposeSecure)
    .asyncFindCertByEmailAddr(email, {
      findCertDone(foundEmail, cert) {
        resolve(cert);
      },
      QueryInterface: ChromeUtils.generateQI([
        "nsIDoneFindCertForEmailCallback",
      ]),
    });
  return promise;
}

add_setup(async function () {
  SmimeUtils.ensureNSS();
  await addCert("root", "C,C,C");
  for (const name of [
    "san-and-subject-email",
    "san-directoryname-email",
    "subject-email-only",
  ]) {
    const cert = await addCert(name, ",,");
    certs.set(name, cert);
    if (name != "subject-email-only") {
      Assert.ok(
        cert.getEmailAddresses().includes("ceo@victim.example"),
        `NSS should report ceo@victim.example for ${name}`
      );
    }
  }
});

add_task(async function test_subjectAltNameAddresses() {
  Assert.equal(
    (await findCert("a@example.com"))?.commonName,
    "SAN and subject email",
    "certificate should be found for its subjectAltName rfc822Name"
  );
  Assert.equal(
    (await findCert("b@example.com"))?.commonName,
    "SAN directoryName email",
    "certificate should be found for its subjectAltName rfc822Name"
  );
});

add_task(async function test_subjectAddressWithoutSubjectAltName() {
  Assert.equal(
    (await findCert("subject-only@victim.example"))?.commonName,
    "Subject email only",
    "certificate without subjectAltName should be found for its subject emailAddress"
  );
});

add_task(async function test_unconstrainedAddresses() {
  Assert.equal(
    await findCert("ceo@victim.example"),
    null,
    "no certificate should be found for an address only present in the subject of a certificate with a subjectAltName, or in a subjectAltName directoryName"
  );
});

add_task(function test_getIdentityEmailAddresses() {
  const secureMessage = Cc["@mozilla.org/nsCMSSecureMessage;1"].getService(
    Ci.nsICMSSecureMessage
  );
  Assert.deepEqual(
    secureMessage.getIdentityEmailAddresses(certs.get("san-and-subject-email")),
    ["a@example.com"],
    "only the subjectAltName rfc822Name should be returned"
  );
  Assert.deepEqual(
    secureMessage.getIdentityEmailAddresses(
      certs.get("san-directoryname-email")
    ),
    ["b@example.com"],
    "only the subjectAltName rfc822Name should be returned"
  );
  Assert.deepEqual(
    secureMessage.getIdentityEmailAddresses(certs.get("subject-email-only")),
    ["subject-only@victim.example"],
    "the subject emailAddress should be returned without a subjectAltName"
  );
});

#!/bin/bash

# Creates the signed messages used by test_smime_cert_email_identity.js.
# The certificates in this directory use the default key of pycert, which
# is derived here with pykey.py.
#
# Run from inside this directory, with openssl in the PATH.

set -e

if ! test -e generate-signed.sh; then
  echo "you must run this script from inside the directory that contains generate-signed.sh"
  exit 1
fi

TOOLS="../../../../../../security/manager/tools"
PY="../../../../../../third_party/python"
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

echo default |
  PYTHONPATH="$PY/pyasn1:$PY/pyasn1_modules:$PY/rsa:$PY/ecdsa:$PY/six" \
    python3 "$TOOLS/pykey.py" >"$TMPDIR/default.key"

EMAILDATE=$(date --rfc-email --utc)

# sign <cert> <from address> <output file>
sign() {
  printf 'Content-Type: text/plain; charset=UTF-8\r\n\r\nSigned by %s.\r\n' \
    "$1" >"$TMPDIR/body"
  {
    printf 'Date: %s\n' "$EMAILDATE"
    printf 'From: %s\n' "$2"
    printf 'To: bob@example.com\n'
    printf 'Subject: Signed by %s, From %s\n' "$1" "$2"
    openssl smime -sign -md sha256 -signer "$1.pem" -inkey "$TMPDIR/default.key" \
      -in "$TMPDIR/body"
  } >"$3"
}

sign san-and-subject-email a@example.com san-and-subject-email.from-san.eml
sign san-and-subject-email ceo@victim.example san-and-subject-email.from-subject.eml
sign san-directoryname-email ceo@victim.example san-directoryname-email.from-dirname.eml
sign subject-email-only subject-only@victim.example subject-email-only.from-subject.eml

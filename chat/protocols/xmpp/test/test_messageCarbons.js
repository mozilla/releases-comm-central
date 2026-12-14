/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

var { XMPPAccountPrototype } = ChromeUtils.importESModule(
  "resource:///modules/xmpp-base.sys.mjs"
);
var { Stanza } = ChromeUtils.importESModule(
  "resource:///modules/xmpp-xml.sys.mjs"
);

function makeAccount(carbonsEnabled = true) {
  const warnings = [];
  const bareJid = "romeo@montague.example";
  return {
    account: {
      __proto__: XMPPAccountPrototype,
      _jid: bareJid,
      _bareJid: bareJid,
      _isCarbonsEnabled: carbonsEnabled,
      WARN(msg) {
        warnings.push(msg);
      },
      LOG() {},
    },
    warnings,
  };
}

function carbonMessage({ isSent, from, carbonsEnabled = true }) {
  // Set the carbon info based on incoming vs. outgoing message.
  const direction = isSent ? "sent" : "received";
  let carbonFrom = "juliet@capulet.example/balcony";
  let carbonTo = "romeo@montague.example/garden";
  if (isSent) {
    [carbonFrom, carbonTo] = [carbonTo, carbonFrom];
  }

  const { account, warnings } = makeAccount(carbonsEnabled);
  const stanza = Stanza.node(
    "message",
    null,
    { from, to: "romeo@montague.example/home" },
    [
      Stanza.node(direction, Stanza.NS.carbons, null, [
        Stanza.node("forwarded", "urn:xmpp:forward:0", null, [
          Stanza.node(
            "message",
            null,
            {
              from: carbonFrom,
              to: carbonTo,
              type: "chat",
            },
            [Stanza.node("body", null, null, "What man art thou?")]
          ),
        ]),
      ]),
    ]
  );

  const [result, isSentResult] = account._maybeUnpackCarbonStanza(stanza);
  return { stanza: result, isSent: isSentResult, warnings };
}

add_task(function test_received_carbon_from_own_bare_jid() {
  const { stanza, isSent, warnings } = carbonMessage({
    isSent: false,
    from: "romeo@montague.example",
  });
  Assert.ok(stanza, "forwarded stanza should be truth-y");
  Assert.equal(
    stanza.localName,
    "message",
    "forwarded stanza should be a message"
  );
  Assert.equal(
    stanza.attributes.from,
    "juliet@capulet.example/balcony",
    "forwarded message sender should be preserved"
  );
  Assert.equal(isSent, false, "received carbon should not be marked as sent");
  Assert.deepEqual(warnings, [], "a valid carbon should not cause warnings");
});

add_task(function test_sent_carbon_from_own_bare_jid() {
  const { stanza, isSent, warnings } = carbonMessage({
    isSent: true,
    from: "romeo@montague.example",
  });
  Assert.ok(stanza, "forwarded message should be truth-y");
  Assert.equal(
    stanza.localName,
    "message",
    "forwarded stanza should be a message"
  );
  Assert.equal(isSent, true, "sent carbon should be marked as sent");
  Assert.deepEqual(warnings, [], "a valid carbon should not cause warnings");
});

add_task(function test_forged_received_carbon_from_other_jid() {
  const { stanza, isSent, warnings } = carbonMessage({
    isSent: false,
    from: "tybalt@capulet.example",
  });
  Assert.equal(stanza, null, "forged carbon should be dropped");
  Assert.equal(isSent, false, "dropped carbon should not be marked as sent");
  Assert.equal(warnings.length, 1, "forged carbon should emit a warning");
  Assert.ok(
    warnings[0].includes("tybalt@capulet.example"),
    "warning should include the forged sender"
  );
});

add_task(function test_forged_sent_carbon_from_other_jid() {
  const { stanza, isSent, warnings } = carbonMessage({
    isSent: true,
    from: "tybalt@capulet.example",
  });
  Assert.equal(stanza, null, "forged carbon should be dropped");
  Assert.equal(isSent, false, "dropped carbon should not be marked as sent");
  Assert.equal(warnings.length, 1, "forged carbon should emit a warning");
  Assert.ok(
    warnings[0].includes("tybalt@capulet.example"),
    "warning should include the forged sender"
  );
});

/**
 * Ensure that the <received> element's from isn't used as fallback.
 */
add_task(function test_forged_received_carbon_from_other_jid_2() {
  const { account, warnings } = makeAccount();
  const stanza = Stanza.node(
    "message",
    null,
    { from: "tybalt@capulet.example", to: "romeo@montague.example/home" },
    [
      Stanza.node(
        "received",
        Stanza.NS.carbons,
        { from: "romeo@montague.example/home" },
        [
          Stanza.node("forwarded", "urn:xmpp:forward:0", null, [
            Stanza.node(
              "message",
              null,
              {
                from: "juliet@capulet.example/balcony",
                to: "romeo@montague.example/garden",
                type: "chat",
              },
              [Stanza.node("body", null, null, "What man art thou?")]
            ),
          ]),
        ]
      ),
    ]
  );
  const [result, isSent] = account._maybeUnpackCarbonStanza(stanza);
  Assert.equal(result, null, "forged carbon should be dropped");
  Assert.equal(isSent, false, "dropped carbon should not be marked as sent");
  Assert.equal(warnings.length, 1, "forged carbon should emit a warning");
  Assert.ok(
    warnings[0].includes("tybalt@capulet.example"),
    "warning should include the forged sender"
  );
});

add_task(function test_carbon_from_own_full_jid() {
  const { stanza, isSent, warnings } = carbonMessage({
    isSent: false,
    from: "romeo@montague.example/garden",
  });
  Assert.ok(stanza, "carbon from own full JID should be accepted");
  Assert.equal(
    stanza.localName,
    "message",
    "forwarded stanza should be a message"
  );
  Assert.equal(isSent, false, "received carbon should not be marked as sent");
  Assert.deepEqual(warnings, [], "a valid carbon should not cause warnings");
});

add_task(function test_carbon_missing_from_is_rejected() {
  // XEP-0280 §11 requires carbons to be from the user's bare JID; a missing
  // from attribute is not that, so reject it literally.
  const { stanza, isSent, warnings } = carbonMessage({
    isSent: false,
    from: undefined,
  });
  Assert.equal(stanza, null, "carbon with missing from should be dropped");
  Assert.equal(isSent, false, "dropped carbon should not be marked as sent");
  Assert.equal(warnings.length, 1, "missing-from carbon should emit a warning");
});

add_task(function test_non_carbon_message_passes_through() {
  const { account, warnings } = makeAccount();
  const original = Stanza.message(
    "romeo@montague.example/garden",
    "Hello",
    null,
    {
      from: "juliet@capulet.example/balcony",
      type: "chat",
    }
  );
  const [stanza, isSent] = account._maybeUnpackCarbonStanza(original);
  Assert.equal(stanza, original, "non-carbon message should pass through");
  Assert.equal(
    isSent,
    false,
    "non-carbon message should not be marked as sent"
  );
  Assert.deepEqual(
    warnings,
    [],
    "a non-carbon message should not cause warnings"
  );
});

add_task(function test_carbon_disabled_is_rejected() {
  const { stanza, isSent, warnings } = carbonMessage({
    isSent: false,
    from: "romeo@montague.example",
    carbonsEnabled: false,
  });
  Assert.equal(stanza, null, "carbon should be dropped when disabled");
  Assert.equal(isSent, false, "dropped carbon should not be marked as sent");
  Assert.equal(
    warnings.length,
    1,
    "receiving a carbon when disabled should emit a warning"
  );
  Assert.ok(
    warnings[0].includes("not enabled"),
    "warning should explain carbons are disabled"
  );
});

add_task(function test_carbon_wrong_namespace_is_rejected() {
  const { account, warnings } = makeAccount();
  const stanza = Stanza.node(
    "message",
    null,
    { to: "romeo@montague.example/home" },
    [
      Stanza.node(
        "received",
        "urn:xmpp:carbons:1",
        { from: "romeo@montague.example" },
        [
          Stanza.node("forwarded", "urn:xmpp:forward:0", null, [
            Stanza.node(
              "message",
              null,
              {
                from: "juliet@capulet.example/balcony",
                to: "romeo@montague.example/garden",
                type: "chat",
              },
              [Stanza.node("body", null, null, "Old carbons")]
            ),
          ]),
        ]
      ),
    ]
  );
  const [result, isSent] = account._maybeUnpackCarbonStanza(stanza);
  Assert.equal(result, null, "wrong-namespace carbon should be dropped");
  Assert.equal(isSent, false, "dropped carbon should not be marked as sent");
  Assert.equal(
    warnings.length,
    1,
    "wrong-namespace carbon should emit a warning"
  );
  Assert.ok(
    warnings[0].includes("does not use the 'urn:xmpp:carbons:2' namespace"),
    "warning should refer to incorrect namespace"
  );
});

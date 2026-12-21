/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

var { ircAccount } = ChromeUtils.importESModule(
  "resource:///modules/ircAccount.sys.mjs"
);
var { isupportBase } = ChromeUtils.importESModule(
  "resource:///modules/ircISUPPORT.sys.mjs"
);

function makeAccount() {
  const warnings = [];
  return {
    account: {
      __proto__: ircAccount.prototype,
      WARN(msg) {
        warnings.push(msg);
      },
    },
    warnings,
  };
}

/**
 * Create a fake parsed ISUPPORT message.
 *
 * @param {string} value - The casemapping value
 * @param {boolean} useDefault - True if there's no value
 * @returns {{isupport: {parameter: string, useDefault: boolean, value: string|undefined}}}
 */
function makeCasemappingMessage(value, useDefault = false) {
  return {
    isupport: {
      parameter: "CASEMAPPING",
      useDefault,
      value: useDefault ? undefined : value,
    },
  };
}

add_task(function test_casemapping_ascii() {
  const { account, warnings } = makeAccount();
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("ascii")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5a]",
    "ascii should normalize A-Z only"
  );

  // ascii maps A-Z to lowercase equivalents.
  equal(
    account.normalize("AZ[]\\^{}|~az"),
    "az[]\\^{}|~az",
    `ascii should normalize properly`
  );
  Assert.deepEqual(warnings, [], "valid casemapping should not cause warnings");
});

add_task(function test_casemapping_rfc1459() {
  const { account, warnings } = makeAccount();
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("rfc1459")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5e]",
    "rfc1459 should normalize A-Z plus [\\]^"
  );

  // rfc1459 maps A-Z, [, ], \, ^ to lowercase equivalents.
  equal(
    account.normalize("AZ[]\\^{}|~az"),
    "az{}|~{}|~az",
    `rfc1459 should normalize properly`
  );
  Assert.deepEqual(warnings, [], "valid casemapping should not cause warnings");
});

add_task(function test_casemapping_strictRfc1459() {
  const { account, warnings } = makeAccount();
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("strict-rfc1459")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5d]",
    "strict-rfc1459 should normalize A-Z plus [\\]"
  );

  // strict-rfc1459 maps A-Z, [, ], \ to lowercase equivalents.
  equal(
    account.normalize("AZ[]\\^{}|~az"),
    "az{}|^{}|~az",
    `rfc1459 should normalize properly`
  );
  Assert.deepEqual(warnings, [], "valid casemapping should not cause warnings");
});

add_task(function test_casemapping_rfc1459Strict() {
  const { account, warnings } = makeAccount();
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("rfc1459-strict")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5d]",
    "rfc1459-strict should normalize A-Z plus [\\]"
  );
  Assert.deepEqual(warnings, [], "valid casemapping should not cause warnings");
});

add_task(function test_casemapping_useDefault() {
  const { account, warnings } = makeAccount();
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage(undefined, true)
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5e]",
    "Default should fall back to rfc1459"
  );
  Assert.deepEqual(
    warnings,
    [],
    "default casemapping should not cause warnings"
  );
});

add_task(function test_casemapping_unknownFallBack() {
  const { account, warnings } = makeAccount();
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("rfc8265")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5a]",
    "unknown casemapping should fall back to ascii"
  );
  Assert.deepEqual(
    warnings,
    ["Unexpected ISUPPORT casemapping: rfc8265"],
    "unknown casemapping should cause a warning"
  );
});

add_task(function test_casemapping_unset() {
  const { account, warnings } = makeAccount();
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5E]",
    "never configured casemapping should default to rfc1459"
  );
  Assert.deepEqual(warnings, [], "unset casemapping should not cause warnings");
});

add_task(function test_casemapping_multiple() {
  const { account } = makeAccount();
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("ascii")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5a]",
    "ascii should be recognized as a valid casemapping"
  );

  // Setting it a 2nd time should work.
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("strict-rfc1459")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5d]",
    "strict-rfc1459 should be recognized as a valid casemapping"
  );

  // Setting an unknown should fallback.
  isupportBase.commands.CASEMAPPING.call(
    account,
    makeCasemappingMessage("rfc8265")
  );
  equal(
    account.normalizeExpression.source,
    "[\\x41-\\x5a]",
    "unknown casemapping should fall back to ascii"
  );
});

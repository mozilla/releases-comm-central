/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests accountcreation/readFromXML.js , reading the XML files
 * containing a mail configuration.
 *
 * To allow forwards-compatibility (add new stuff in the future without
 * breaking old clients on the new files), we are now fairly tolerant when
 * reading and allow fallback mechanisms. This test checks whether that works,
 * and of course also whether we can read a normal config and get the proper
 * values.
 */

// Globals

var { AccountConfig } = ChromeUtils.importESModule(
  "resource:///modules/accountcreation/AccountConfig.sys.mjs"
);
var { readFromXML } = ChromeUtils.importESModule(
  "resource:///modules/accountcreation/readFromXML.sys.mjs"
);

var { JXON } = ChromeUtils.importESModule("resource:///modules/JXON.sys.mjs");

/*
 * UTILITIES
 */

/**
 * Test that two config entries are the same.
 */
function assert_equal_config(aA, aB, field) {
  Assert.equal(aA, aB, "Configured " + field + " is incorrect.");
}

/*
 * TESTS
 */

/**
 * Test that the xml reader returns a proper config and
 * is also forwards-compatible to new additions to the data format.
 */
add_task(function test_readFromXML_config1() {
  var clientConfigXML =
    "<clientConfig>" +
    '<emailProvider id="example.com">' +
    "<domain>example.com</domain>" +
    "<domain>example.net</domain>" +
    "<displayName>Example</displayName>" +
    "<displayShortName>Example Mail</displayShortName>" +
    // 1. - protocol not supported
    '<incomingServer type="imap5">' +
    "<hostname>badprotocol.example.com</hostname>" +
    "<port>993</port>" +
    "<socketType>SSL</socketType>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<authentication>ssl-client-cert</authentication>" +
    "</incomingServer>" +
    // 2. - socket type not supported
    '<incomingServer type="imap">' +
    "<hostname>badsocket.example.com</hostname>" +
    "<port>993</port>" +
    "<socketType>key-from-DNSSEC</socketType>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<authentication>password-cleartext</authentication>" +
    "</incomingServer>" +
    // 3. - first supported incoming server
    '<incomingServer type="imap">' +
    "<hostname>imapmail.example.com</hostname>" +
    "<port>993</port>" +
    "<socketType>SSL</socketType>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<authentication>password-cleartext</authentication>" +
    "</incomingServer>" +
    // 4. - auth method not supported
    '<incomingServer type="imap">' +
    "<hostname>badauth.example.com</hostname>" +
    "<port>993</port>" +
    "<socketType>SSL</socketType>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<authentication>ssl-client-cert</authentication>" +
    // Throw in some elements we don"t support yet
    "<imap>" +
    '<rootFolder path="INBOX."/>' +
    '<specialFolder id="sent" path="INBOX.Sent Mail"/>' +
    "</imap>" +
    "</incomingServer>" +
    // 5. - second supported incoming server
    '<incomingServer type="pop3">' +
    "<hostname>popmail.example.com</hostname>" +
    // alternative hostname, not yet supported, should be ignored
    "<hostname>popbackup.example.com</hostname>" +
    "<port>110</port>" +
    "<port>7878</port>" +
    // unsupported socket type
    "<socketType>GSSAPI2</socketType>" +
    // but fall back
    "<socketType>plain</socketType>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<username>%EMAILADDRESS%</username>" +
    // unsupported auth method
    "<authentication>GSSAPI2</authentication>" +
    // but fall back
    "<authentication>password-encrypted</authentication>" +
    "<pop3>" +
    "<leaveMessagesOnServer>true</leaveMessagesOnServer>" +
    "<daysToLeaveMessagesOnServer>999</daysToLeaveMessagesOnServer>" +
    "</pop3>" +
    "</incomingServer>" +
    // outgoing server with invalid auth method
    '<outgoingServer type="smtp">' +
    "<hostname>badauth.example.com</hostname>" +
    "<port>587</port>" +
    "<socketType>STARTTLS</socketType>" +
    "<username>%EMAILADDRESS%</username>" +
    "<authentication>smtp-after-imap</authentication>" +
    "</outgoingServer>" +
    // outgoing server - supported
    '<outgoingServer type="smtp">' +
    "<hostname>smtpout.example.com</hostname>" +
    "<hostname>smtpfallback.example.com</hostname>" +
    "<port>587</port>" +
    "<port>7878</port>" +
    "<socketType>GSSAPI2</socketType>" +
    "<socketType>STARTTLS</socketType>" +
    "<username>%EMAILADDRESS%</username>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<authentication>GSSAPI2</authentication>" +
    "<authentication>client-IP-address</authentication>" +
    "<smtp/>" +
    "</outgoingServer>" +
    // Throw in some more elements we don"t support yet
    '<enableURL url="http://foobar"/>' +
    '<instructionsURL url="http://foobar"/>' +
    "</emailProvider>" +
    "</clientConfig>";

  var domParser = new DOMParser();
  var config = readFromXML(
    JXON.build(domParser.parseFromString(clientConfigXML, "text/xml"))
  );

  Assert.equal(config instanceof AccountConfig, true);
  Assert.equal("example.com", config.id);
  Assert.equal("Example", config.displayName);
  Assert.notEqual(-1, config.domains.indexOf("example.com"));
  // 1. incoming server skipped because of an unsupported protocol
  // 2. incoming server skipped because of an so-far unknown auth method
  // 3. incoming server is fine for us: IMAP, SSL, cleartext password
  let server = config.incoming;
  Assert.equal("imapmail.example.com", server.hostname);
  Assert.equal("imap", server.type);
  Assert.equal(Ci.nsMsgSocketType.SSL, server.socketType);
  Assert.equal(3, server.auth); // cleartext password
  // only one more supported incoming server
  Assert.equal(1, config.incomingAlternatives.length);
  // 4. incoming server skipped because of an so-far unknown socketType
  // 5. server: POP
  server = config.incomingAlternatives[0];
  Assert.equal("popmail.example.com", server.hostname);
  Assert.equal("pop3", server.type);
  Assert.equal(Ci.nsMsgSocketType.plain, server.socketType);
  Assert.equal(4, server.auth); // encrypted password

  // SMTP server, most preferred
  server = config.outgoing;
  Assert.equal("smtpout.example.com", server.hostname);
  Assert.equal("smtp", server.type);
  Assert.equal(Ci.nsMsgSocketType.alwaysSTARTTLS, server.socketType);
  Assert.equal(1, server.auth); // no auth
  // no other SMTP servers
  Assert.equal(0, config.outgoingAlternatives.length);
});

/**
 * Test the replaceVariables method.
 */
add_task(function test_replaceVariables() {
  var clientConfigXML =
    "<clientConfig>" +
    '<emailProvider id="example.com">' +
    "<domain>example.com</domain>" +
    "<displayName>example.com</displayName>" +
    "<displayShortName>example.com</displayShortName>" +
    '<incomingServer type="pop3">' +
    "<hostname>pop.%EMAILDOMAIN%</hostname>" +
    "<port>995</port>" +
    "<socketType>SSL</socketType>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<authentication>plain</authentication>" +
    "<pop3>" +
    "<leaveMessagesOnServer>true</leaveMessagesOnServer>" +
    "<daysToLeaveMessagesOnServer>999</daysToLeaveMessagesOnServer>" +
    "</pop3>" +
    "</incomingServer>" +
    '<incomingServer type="imap">' +
    "<hostname>imap.%EMAILDOMAIN%</hostname>" +
    "<port>995</port>" +
    "<socketType>SSL</socketType>" +
    "<username>%EMAILLOCALPART%</username>" +
    "<authentication>plain</authentication>" +
    "<pop3>" +
    "<leaveMessagesOnServer>true</leaveMessagesOnServer>" +
    "<daysToLeaveMessagesOnServer>999</daysToLeaveMessagesOnServer>" +
    "</pop3>" +
    "</incomingServer>" +
    '<incomingServer type="pop3">' +
    "<hostname>%EMAILDOMAIN%</hostname>" +
    "<port>995</port>" +
    "<socketType>SSL</socketType>" +
    "<username>%EMAILADDRESS%</username>" +
    "<authentication>plain</authentication>" +
    "<pop3>" +
    "<leaveMessagesOnServer>true</leaveMessagesOnServer>" +
    "<daysToLeaveMessagesOnServer>999</daysToLeaveMessagesOnServer>" +
    "</pop3>" +
    "</incomingServer>" +
    '<outgoingServer type="smtp">' +
    "<hostname>smtp.example.com</hostname>" +
    "<port>587</port>" +
    "<socketType>STARTTLS</socketType>" +
    "<username>%EMAILADDRESS%</username>" +
    "<authentication>plain</authentication>" +
    "<useGlobalPreferredServer>false</useGlobalPreferredServer>" +
    "</outgoingServer>" +
    "</emailProvider>" +
    "</clientConfig>";

  var domParser = new DOMParser();
  var config = readFromXML(
    JXON.build(domParser.parseFromString(clientConfigXML, "text/xml"))
  );

  AccountConfig.replaceVariables(
    config,
    "Yamato Nadeshiko",
    "yamato.nadeshiko@example.com",
    "abc12345"
  );

  assert_equal_config(
    config.incoming.username,
    "yamato.nadeshiko",
    "incoming server username"
  );
  assert_equal_config(
    config.incoming.password,
    "abc12345",
    "incoming server username"
  );
  assert_equal_config(
    config.outgoing.password,
    "abc12345",
    "incoming server username"
  );
  assert_equal_config(
    config.outgoing.username,
    "yamato.nadeshiko@example.com",
    "outgoing server username"
  );
  assert_equal_config(
    config.incoming.hostname,
    "pop.example.com",
    "incoming server hostname"
  );
  assert_equal_config(
    config.outgoing.hostname,
    "smtp.example.com",
    "outgoing server hostname"
  );
  assert_equal_config(
    config.identity.realname,
    "Yamato Nadeshiko",
    "user real name"
  );
  assert_equal_config(
    config.identity.emailAddress,
    "yamato.nadeshiko@example.com",
    "user email address"
  );
  assert_equal_config(
    config.incomingAlternatives[0].username,
    "yamato.nadeshiko",
    "incoming alternative server username 0"
  );
  assert_equal_config(
    config.incomingAlternatives[1].username,
    "yamato.nadeshiko@example.com",
    "incoming alternative server username 1"
  );
  assert_equal_config(
    config.incomingAlternatives[0].hostname,
    "imap.example.com",
    "incoming alternative server hostname 0"
  );
  assert_equal_config(
    config.incomingAlternatives[1].hostname,
    "example.com",
    "incoming alternative server hostname 1"
  );
  assert_equal_config(
    config.incomingAlternatives[0].password,
    "abc12345",
    "incoming server alternative password"
  );
  assert_equal_config(
    config.incomingAlternatives[1].password,
    "abc12345",
    "incoming server alternative password"
  );
});

add_task(function test_unsupported_OAuth_with_alternative_auth() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>imap.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported -->
      <authentication>OAuth2</authentication>
      <!-- supported -->
      <authentication>password-cleartext</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>smtp.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported -->
      <authentication>OAuth2</authentication>
      <!-- supported -->
      <authentication>password-cleartext</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  const result = readFromXML(configJXON);

  Assert.equal(result.incoming.auth, Ci.nsMsgAuthMethod.passwordCleartext);
  Assert.equal(result.outgoing.auth, Ci.nsMsgAuthMethod.passwordCleartext);
});

add_task(function test_unsupported_OAuth_with_alternative_servers() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>imap-modern.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported -->
      <authentication>OAuth2</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>imap-legacy.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>password-cleartext</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>smtp-modern.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported -->
      <authentication>OAuth2</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>smtp-legacy.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>password-cleartext</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  const result = readFromXML(configJXON);

  Assert.equal(result.incoming.hostname, "imap-legacy.domain.example");
  Assert.equal(result.incoming.auth, Ci.nsMsgAuthMethod.passwordCleartext);
  Assert.equal(result.outgoing.hostname, "smtp-legacy.domain.example");
  Assert.equal(result.outgoing.auth, Ci.nsMsgAuthMethod.passwordCleartext);
});

add_task(function test_unsupported_OAuth_without_alternatives() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>imap.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported -->
      <authentication>OAuth2</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>smtp.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported -->
      <authentication>OAuth2</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  try {
    readFromXML(configJXON);
    do_throw("readFromXML should throw");
  } catch (e) {
    Assert.equal(e.message, "Lacking OAuth2 config for imap.domain.example");
  }
});

add_task(function test_supported_OAuth() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>mochi.test</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>OAuth2</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>mochi.test</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>OAuth2</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  const result = readFromXML(configJXON);

  Assert.equal(result.incoming.auth, Ci.nsMsgAuthMethod.OAuth2);
  Assert.equal(result.outgoing.auth, Ci.nsMsgAuthMethod.OAuth2);
});

add_task(function test_supported_OAuth_in_alternative_servers() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>imap.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>password-cleartext</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>mochi.test</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>OAuth2</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>smtp.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>password-cleartext</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>mochi.test</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- supported -->
      <authentication>OAuth2</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  const result = readFromXML(configJXON);

  Assert.equal(result.incomingAlternatives[0].hostname, "mochi.test");
  Assert.equal(result.incomingAlternatives[0].auth, Ci.nsMsgAuthMethod.OAuth2);
  Assert.equal(result.outgoingAlternatives[0].hostname, "mochi.test");
  Assert.equal(result.outgoingAlternatives[0].auth, Ci.nsMsgAuthMethod.OAuth2);
});

add_task(function test_supported_auth_methods_for_incoming_server() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- deprecated, but still supported -->
      <authentication>plain</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-encrypted</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- deprecated, but still supported -->
      <authentication>secure</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>GSSAPI</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>NTLM</authentication>
    </incomingServer>

    <!-- OAuth2 support is checked in separate tests -->

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported for incoming server -->
      <authentication>none</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported for incoming server -->
      <authentication>client-IP-address</authentication>
    </incomingServer>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- unsupported for incoming server -->
      <authentication>smtp-after-pop</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  const result = readFromXML(configJXON);

  Assert.equal(result.incoming.auth, Ci.nsMsgAuthMethod.passwordCleartext);
  Assert.equal(
    result.incomingAlternatives[0].auth,
    Ci.nsMsgAuthMethod.passwordCleartext
  );
  Assert.equal(
    result.incomingAlternatives[1].auth,
    Ci.nsMsgAuthMethod.passwordEncrypted
  );
  Assert.equal(
    result.incomingAlternatives[2].auth,
    Ci.nsMsgAuthMethod.passwordEncrypted
  );
  Assert.equal(result.incomingAlternatives[3].auth, Ci.nsMsgAuthMethod.GSSAPI);
  Assert.equal(result.incomingAlternatives[4].auth, Ci.nsMsgAuthMethod.NTLM);
  Assert.equal(result.incomingAlternatives.length, 5);
});

add_task(function test_supported_auth_methods_for_outgoing_server() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>none</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>client-IP-address</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>smtp-after-pop</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- deprecated, but still supported -->
      <authentication>plain</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-encrypted</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <!-- deprecated, but still supported -->
      <authentication>secure</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>GSSAPI</authentication>
    </outgoingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>NTLM</authentication>
    </outgoingServer>

    <!-- OAuth2 support is checked in separate tests -->

  </emailProvider>
</clientConfig>`);

  const result = readFromXML(configJXON);

  Assert.equal(result.outgoing.auth, Ci.nsMsgAuthMethod.none);
  Assert.equal(result.outgoingAlternatives[0].auth, Ci.nsMsgAuthMethod.none);
  Assert.equal(result.outgoingAlternatives[1].auth, Ci.nsMsgAuthMethod.none);
  Assert.equal(
    result.outgoingAlternatives[2].auth,
    Ci.nsMsgAuthMethod.passwordCleartext
  );
  Assert.equal(
    result.outgoingAlternatives[3].auth,
    Ci.nsMsgAuthMethod.passwordCleartext
  );
  Assert.equal(
    result.outgoingAlternatives[4].auth,
    Ci.nsMsgAuthMethod.passwordEncrypted
  );
  Assert.equal(
    result.outgoingAlternatives[5].auth,
    Ci.nsMsgAuthMethod.passwordEncrypted
  );
  Assert.equal(result.outgoingAlternatives[6].auth, Ci.nsMsgAuthMethod.GSSAPI);
  Assert.equal(result.outgoingAlternatives[7].auth, Ci.nsMsgAuthMethod.NTLM);
  Assert.equal(result.outgoingAlternatives.length, 8);
});

add_task(function test_ews_exchange_config() {
  const ewsJXON = parseToJXON(`
<clientConfig version="1.1">
  <emailProvider id="office365.com">
    <!-- Office365 customer domains -->
    <domain>office365.com</domain>
    <domain>onmicrosoft.com</domain>
    <!-- MX e.g. example.mail.protection.outlook.com -->
    <domain>mail.protection.outlook.com</domain>
    <displayName>Microsoft 365</displayName>
    <displayShortName>Microsoft 365</displayShortName>
    <incomingServer type="exchange">
      <hostname>outlook.office365.com</hostname>
      <port>443</port>
      <username>%EMAILADDRESS%</username>
      <socketType>SSL</socketType>
      <authentication>OAuth2</authentication>
      <owaURL>https://outlook.office365.com/owa/</owaURL>
      <ewsURL>https://outlook.office365.com/ews/exchange.asmx</ewsURL>
      <useGlobalPreferredServer>true</useGlobalPreferredServer>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.office365.com</hostname>
      <port>587</port>
      <socketType>STARTTLS</socketType>
      <authentication>OAuth2</authentication>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>
  </emailProvider>

  <oAuth2>
    <issuer>login.microsoftonline.com</issuer>
    <scope>https://outlook.office365.com/IMAP.AccessAsUser.All https://outlook.office365.com/POP.AccessAsUser.All https://outlook.office365.com/SMTP.Send offline_access</scope>
    <!-- https://docs.microsoft.com/en-us/azure/active-directory/develop/active-directory-v2-protocols#endpoints -->
    <authURL>https://login.microsoftonline.com/common/oauth2/v2.0/authorize</authURL>
    <tokenURL>https://login.microsoftonline.com/common/oauth2/v2.0/token</tokenURL>
  </oAuth2>

</clientConfig>`);

  const result = readFromXML(ewsJXON);

  Assert.equal(
    result.incoming.exchangeURL,
    "https://outlook.office365.com/ews/exchange.asmx",
    "EWS URL should be correct."
  );
  Assert.equal(
    result.incoming.owaURL,
    "https://outlook.office365.com/owa/",
    "OWA URL should be correct."
  );
});

add_task(function test_graph_exchange_config() {
  Services.prefs.setBoolPref("mail.graph.enabled", true);
  const graphJXON = parseToJXON(`
<clientConfig version="1.1">
  <emailProvider id="office365.com">
    <!-- Office365 customer domains -->
    <domain>office365.com</domain>
    <domain>onmicrosoft.com</domain>
    <!-- MX e.g. example.mail.protection.outlook.com -->
    <domain>mail.protection.outlook.com</domain>
    <displayName>Microsoft 365</displayName>
    <displayShortName>Microsoft 365</displayShortName>
    <incomingServer type="graph">
      <username>%EMAILADDRESS%</username>
      <authentication>OAuth2</authentication>
      <url>https://graph.microsoft.com</url>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.office365.com</hostname>
      <port>587</port>
      <socketType>STARTTLS</socketType>
      <authentication>OAuth2</authentication>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>
  </emailProvider>

  <oAuth2>
    <issuer>login.microsoftonline.com</issuer>
    <scope>https://outlook.office365.com/IMAP.AccessAsUser.All https://outlook.office365.com/POP.AccessAsUser.All https://outlook.office365.com/SMTP.Send offline_access</scope>
    <!-- https://docs.microsoft.com/en-us/azure/active-directory/develop/active-directory-v2-protocols#endpoints -->
    <authURL>https://login.microsoftonline.com/common/oauth2/v2.0/authorize</authURL>
    <tokenURL>https://login.microsoftonline.com/common/oauth2/v2.0/token</tokenURL>
  </oAuth2>

</clientConfig>`);

  const result = readFromXML(graphJXON);

  Assert.equal(
    result.incoming.url,
    "https://graph.microsoft.com/",
    "Should have the correct URL"
  );
  Assert.equal(
    result.incoming.hostname,
    "graph.microsoft.com",
    "Should have the correct hostname."
  );
  Assert.equal(
    result.incoming.socketType,
    Ci.nsMsgSocketType.SSL,
    "Should have the correct socket type."
  );
  Assert.equal(
    result.incoming.username,
    "%EMAILADDRESS%",
    "Username should be correct."
  );
  Assert.equal(
    result.incoming.auth,
    Ci.nsMsgAuthMethod.OAuth2,
    "Authentication method should be correct."
  );
  Services.prefs.setBoolPref("mail.graph.enabled", false);
});

add_task(function test_missing_auth_method_for_incoming_server() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>invalid.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  try {
    readFromXML(configJXON);
    do_throw("readFromXML should throw");
  } catch (e) {
    Assert.equal(e.message, "need proper <authentication> in XML");
  }
});

add_task(function test_missing_auth_method_for_outgoing_server() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>invalid.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  try {
    readFromXML(configJXON);
    do_throw("readFromXML should throw");
  } catch (e) {
    Assert.equal(e.message, "need proper <authentication> in XML");
  }
});

add_task(function test_skipping_unsupported_auth_methods() {
  const configJXON = parseToJXON(`
<clientConfig>
  <emailProvider id="domain.example">
    <domain>domain.example</domain>

    <incomingServer type="imap">
      <hostname>incoming.domain.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>unsupported</authentication>
      <authentication>password-cleartext</authentication>
    </incomingServer>

    <outgoingServer type="smtp">
      <hostname>outgoing.domain.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>unsupported</authentication>
      <authentication>password-cleartext</authentication>
    </outgoingServer>

  </emailProvider>
</clientConfig>`);

  const result = readFromXML(configJXON);

  Assert.equal(result.incoming.auth, Ci.nsMsgAuthMethod.passwordCleartext);
  Assert.equal(result.outgoing.auth, Ci.nsMsgAuthMethod.passwordCleartext);
});

add_task(function test_proto_element_does_not_replace_prototype() {
  const configJXON = parseToJXON(`
<clientConfig version="1.1">
  <emailProvider id="example.com">
    <domain>example.com</domain>
    <incomingServer type="imap">
      <hostname>imap.example.com</hostname>
      <port>993</port>
      <username>%EMAILADDRESS%</username>
      <__proto__>
        <socketType>plain</socketType>
        <authentication>password-cleartext</authentication>
      </__proto__>
    </incomingServer>
  </emailProvider>
</clientConfig>`);

  const incoming = configJXON.clientConfig.emailProvider.incomingServer;
  Assert.ok(
    !("socketType" in incoming),
    "socketType from <__proto__> should not be reachable"
  );
  Assert.equal(
    incoming.__proto___.socketType,
    "plain",
    "<__proto__> element should be stored as __proto___"
  );
  Assert.throws(
    () => readFromXML(configJXON),
    /need proper <socketType> in XML/,
    "Config without own socketType should be rejected"
  );
});

add_task(function test_hasOwnProperty_element() {
  const jxon = parseToJXON(
    "<root><hasOwnProperty>x</hasOwnProperty><a>1</a><a>2</a></root>"
  );
  Assert.equal(
    jxon.root.hasOwnProperty,
    "x",
    "<hasOwnProperty> should be stored as a property"
  );
  Assert.equal(jxon.root.a, 1, "First <a> should be the property value");
  Assert.deepEqual(jxon.root.$a, [1, 2], "All <a> should be in the list");
});

function parseToJXON(xmlString) {
  const domParser = new DOMParser();
  const xmlDocument = domParser.parseFromString(xmlString, "text/xml");
  return JXON.build(xmlDocument);
}

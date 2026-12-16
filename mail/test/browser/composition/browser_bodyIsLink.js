/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that a link body, as used when replying to a feed article, is inserted
 * into the HTML composer as inert link text.
 */

var { promise_new_window } = ChromeUtils.importESModule(
  "resource://testing-common/mail/WindowHelpers.sys.mjs"
);
var { close_compose_window, compose_window_ready, get_compose_body } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/ComposeHelpers.sys.mjs"
  );

async function openComposeWithLinkBody(url) {
  const fields = Cc[
    "@mozilla.org/messengercompose/composefields;1"
  ].createInstance(Ci.nsIMsgCompFields);
  fields.body = url;
  const params = Cc[
    "@mozilla.org/messengercompose/composeparams;1"
  ].createInstance(Ci.nsIMsgComposeParams);
  params.identity = MailServices.accounts.defaultAccount.defaultIdentity;
  params.composeFields = fields;
  params.format = Ci.nsIMsgCompFormat.HTML;
  params.bodyIsLink = true;

  const composePromise = promise_new_window("msgcompose");
  MailServices.compose.OpenComposeWindowWithParams(null, params);
  return compose_window_ready(composePromise);
}

add_task(async function testLinkBodyIsEscaped() {
  const injected =
    '</a><a id="private-link" href="nntp://127.0.0.1/secret/42"></a><a href="';
  const url = "https://example.com/post/" + encodeURI(injected);
  const cwc = await openComposeWithLinkBody(url);
  Assert.ok(cwc.gMsgCompose.composeHTML, "Composer should be in HTML mode");

  const body = get_compose_body(cwc);
  const links = body.querySelectorAll("a");
  Assert.equal(links.length, 1, "Body should contain exactly one link");
  Assert.ok(
    !body.querySelector("#private-link"),
    "No injected element should be created"
  );
  Assert.equal(links[0].href, url, "Link href should be the URL");
  Assert.equal(
    links[0].textContent,
    "https://example.com/post/" + injected,
    "Link text should be the decoded URL as plain text"
  );

  await close_compose_window(cwc);
});

add_task(async function testLinkBodyWithAmpersand() {
  const url = "https://example.com/post?a=1&b=%C3%A9";
  const cwc = await openComposeWithLinkBody(url);

  const links = get_compose_body(cwc).querySelectorAll("a");
  Assert.equal(links.length, 1, "Body should contain exactly one link");
  Assert.equal(links[0].href, url, "Link href should be the URL");
  Assert.equal(
    links[0].textContent,
    "https://example.com/post?a=1&b=é",
    "Link text should be the decoded URL"
  );

  await close_compose_window(cwc);
});

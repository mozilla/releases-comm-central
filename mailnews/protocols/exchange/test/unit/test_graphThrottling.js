/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test that a throttled request is retried after the delay specified by the
 * server's `Retry-After` header, rather than the default exponential backoff.
 *
 * @param {number} retryAfterSeconds How many seconds to send for the Retry-After header.
 *
 * @returns {number} The number of seconds the request took.
 */
async function subtest(retryAfterSeconds) {
  const [graphServer, incomingGraphServer] = setupBasicGraphTestServer({
    username: "throttled",
  });

  graphServer.throttledResponses = 1;
  graphServer.retryAfter = retryAfterSeconds;

  const start = Date.now();
  const root = incomingGraphServer.rootFolder;
  await syncFolder(incomingGraphServer, root);
  const elapsed = Date.now() - start;

  Assert.equal(
    graphServer.throttledResponses,
    0,
    "the server should have throttled a request"
  );
  Assert.ok(
    root.containsChildNamed("Inbox"),
    "sync should succeed after the throttled request is retried"
  );
  return elapsed;
}

add_task(async function test_retryAfterHonored() {
  const elapsed = await subtest(1);
  Assert.less(
    elapsed,
    10000,
    "the retry should follow Retry-After instead of the 30s minimum backoff"
  );
});

add_task(async function test_retryAfterMinimum() {
  const elapsed = await subtest(0);
  Assert.greater(
    elapsed,
    900,
    "the retry should have waited at least one second"
  );
});

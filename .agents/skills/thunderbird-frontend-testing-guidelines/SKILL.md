---
name: thunderbird-frontend-testing-guidelines
description: >-
  Use when writing, reviewing, or modifying Thunderbird frontend tests,
  especially browser mochitests, UI fixtures, chrome/content interaction,
  EventUtils usage, async waits, assertions, manifests, or cleanup.
---

# Thunderbird Frontend Testing Guidelines

## Overview

Use these conventions for Thunderbird frontend tests. Prefer nearby, recently
updated Thunderbird tests as examples before copying older patterns; the tree
contains both current and out-of-date styles.

## Running tests

If working from the 'comm' directory, to run tests, execute:

```
$ ../mach test --headless [file paths...]
```

Do NOT include the 'comm' directory in the path in this instance.

Also, note that on some systems, some tests don't execute properly in headless
mode. For example, dragging on Linux will fail if run headlessly. If a test is
continously failing, try running without the 'headless' flag, to see if it still
fails. Confirm with the user before taking this approach.

The Linux opt jobs on Try run browser tests with accessibility checks, which are
off by default in local runs. Run new or changed browser tests that click on
something with the checks enabled as well:

```
$ ../mach test --headless --enable-a11y-checks [file paths...]
```

See [Clicks And Accessibility Checks](#clicks-and-accessibility-checks) for how
to handle failures.

## Test Scope

- Add coverage for behavior that needs protection from regressions. Include
  edge cases that can break that behavior. Leave unrelated features and
  behavior already covered out of the test, even if they are easy to exercise.
- Start with one acceptance criterion for the use case. Keep each test
  focused on that specific behavior, with only the setup, actions, and
  assertions needed to verify it.
- Use a loop for variations of one acceptance criterion when only the input
  or expected value changes. Use the same steps and assertions for each
  case. Start each iteration in the state it needs and identify the case in
  failure messages.
- Write separate test cases for distinct acceptance criteria, even when they
  use the same setup. Share setup when useful and let each test establish
  the state it needs. Split cases when they need different actions or
  assertions to verify different behavior.
- Verify the current requirements. Prefer a manual check when the only
  purpose is to confirm that previous behavior is gone. For example, if a
  test needs to verify an element's Fluent ID, assert the new ID. Skip a
  separate assertion that the old ID is absent. Keep negative assertions
  when they verify a current requirement.
- Use existing product behavior and test helpers. Do not add product
  features solely to give a test something to exercise.

For example, loop over invalid email addresses to check that each keeps
Continue disabled. Use a separate test to check that correcting an invalid
address enables Continue.

## Test Verification

When writing a new test, prove the test can fail before treating it as useful:

- Break the code, fixture, or assertion in a targeted way and confirm the new
  test fails for the expected reason.
- Restore the code and confirm the test passes again.
- If you did not do this earlier, do it before finishing the test work.

After the test passes normally and is in a good state, periodically run the same
test with `--verify` to check for intermittent failures, race conditions, and
jankiness. `--verify` can take a long time, so use it after the focused test run
is already green, and confirm with the user before running.

## Local Pattern Check

Before writing or reviewing a frontend test:

- Inspect tests in the same directory or component first.
- Prefer newer files and recently modified patterns over older examples.
- Keep the test style consistent with the target directory unless this skill
  explicitly says to avoid an older pattern.
- Add new tests to the relevant manifest and preserve existing manifest
  defaults.

## Reference Documentation

Use the Firefox Source Docs browser chrome documentation to understand available
test helpers, command flags, and recommended mochitest structure. Thunderbird
tests can differ in local conventions, so use these docs as API and framework
reference, then apply Thunderbird-specific guidance from this skill and nearby
tests.

- Browser chrome mochitests:
  https://firefox-source-docs.mozilla.org/testing/browser-chrome/index.html
- Writing new browser mochitests:
  https://firefox-source-docs.mozilla.org/testing/browser-chrome/writing.html
- BrowserTestUtils:
  https://firefox-source-docs.mozilla.org/testing/browser-chrome/
- Assert:
  https://firefox-source-docs.mozilla.org/testing/assert.html
- TestUtils:
  https://firefox-source-docs.mozilla.org/testing/testutils.html
- SimpleTest:
  https://firefox-source-docs.mozilla.org/testing/simpletest.html
- EventUtils:
  https://firefox-source-docs.mozilla.org/testing/eventutils.html
- Test Verification:
  https://firefox-source-docs.mozilla.org/testing/test-verification/index.html

## Browser Test Shape

Browser tests usually use `browser_*.js`, `add_setup` for shared setup, and
`add_task(async function test_nameCamelCase() {})` for test cases. Tests that
open UI in a tab should close it in cleanup.

Common tab fixture shape:

```js
"use strict";

const tabmail = document.getElementById("tabmail");
let browser;
let view;

add_setup(async function () {
  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/path/to/files/fixture.xhtml",
  });

  await BrowserTestUtils.browserLoaded(tab.browser);
  tab.browser.focus();

  browser = tab.browser;
  view = browser.contentWindow.document.querySelector("custom-element-name");

  registerCleanupFunction(() => {
    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
  });
});
```

Guidelines:

- Put `"use strict";` at the top of every test file, immediately after the
  license header and before declarations.
- Use `add_setup` for shared fixture, service, or window setup.
- Use named `add_task` functions.
- Do not use `defineESModuleGetter` in frontend tests. Import modules normally:
  tests should load the modules they use, even when a particular test path does
  not exercise every imported module.
- Store stable fixture-wide references in module-level variables.
- Re-query elements after rerendering, insertion, navigation, or DOM
  replacement.
- Close opened tabs, windows, popups, dialogs, and panels in fail-safe cleanup.

## Test Naming

Use names that describe the tested behavior or state transition. Use the
standard `test_` prefix with lower camel case after the underscore. Apply this
rule when adding or renaming tests, even if nearby older tests use snake case.

Guidelines:

- Use named `add_task` functions:
  `add_task(async function test_captureState() {})`.
- Keep names concise and focused on the general behavior. Avoid implementation
  details and long descriptions of the setup or internal state. For example,
  use `test_backNavResetsSubview`, not
  `test_replacingRouteWithActiveDescriptionSubviewResetsImmediately`.
- Flag new or renamed snake-case test names. Do not preserve them only to match
  older local tests.
- Name method-contract tests after the public API being exercised:
  `test_setState`, `test_captureState`, `test_setErrorState`.
- Add the tested condition after the base behavior:
  `test_captureStateWithUsername`.
- Use `With...` for enabled conditions or additional state:
  `test_captureStateWithRememberPasswordPref`.
- Use `No...` for disabled or absent condition variants:
  `test_switchBetweenIMAPAndEWSNoPref`.
- Use `ByPref` for behavior controlled by a preference:
  `test_graphIsEnabledByPref`.
- Use `switchBetweenXAndY` for bidirectional UI transition scenarios:
  `test_switchBetweenIMAPAndGraph`.
- Use outcome-focused names for DOM wiring, localization, and accessibility
  checks: `test_correctlyAppliesL10nAttributes`,
  `test_idsCorrectlyAppliedToElements`.
- Do not repeat the component or filename context in every test name when the
  file already provides that scope.
- Avoid `smoke` unless the test is intentionally broad contract coverage.

Example renames:

| Avoid                                      | Prefer                                |
| ------------------------------------------ | ------------------------------------- |
| `test_tb_banner_loads_fixture`             | `test_loadsFixture`                   |
| `test_tb_banner_smoke_default_and_variant` | `test_defaultVariantAndUpdateVariant` |
| `test_tb_banner_smoke_expand_and_collapse` | `test_expandAndCollapse`              |

## Fixtures

Frontend fixtures should be focused but production-like:

- Use `<!DOCTYPE html>` and the XHTML namespace for XHTML fixtures.
- Include the CSS and Fluent localization links needed by the UI under test.
- Import custom element modules with `<script type="module">`.
- Define templates expected by the component when the production component needs
  them.
- Instantiate the element or UI under test in the fixture body.
- Keep fixture simplification honest: omit unrelated product UI, not
  dependencies that affect behavior under test.

## Element Access

Use content document access for content-loaded fixtures:

```js
const doc = browser.contentWindow.document;
const view = doc.querySelector("custom-element-name");
const input = view.querySelector("input");
```

Guidelines:

- Use `browser.contentWindow.document.querySelector(...)` or
  `browser.contentWindow.document.getElementById(...)` for content documents.
- Use `element.querySelector(...)` for light DOM inside the tested element.
- Use `element.shadowRoot.querySelector(...)` when the component's public test
  surface includes shadow DOM or when no light-DOM API exists.
- Prefer public component APIs for behavior when practical.
- Re-query dynamic nodes after UI updates that may replace DOM.

## Implementation Goal Patterns

Use these concrete patterns when they match the test's purpose:

| Goal                                                                   | Implementation                                                                                      |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Access the fixture content window                                      | `const { contentWindow } = tab.browser;`                                                            |
| Access the fixture document from the content window                    | `const { document } = contentWindow;`                                                               |
| Select the top-level component under test                              | `const subview = document.querySelector("email-authentication-form");`                              |
| Select an element for interaction and assertion                        | `const password = subview.querySelector("#authenticationPassword");`                                |
| Query controls from the component root, not the whole document         | `const protocolSelector = subview.querySelector("#incomingProtocol");`                              |
| Query popup menu items after the popup is open                         | `const items = popup.querySelectorAll("menuitem");`                                                 |
| Initialize component state before interaction                          | `subview.setState(config);`                                                                         |
| Reset component state after mutation-heavy tests                       | `subview.resetState();`                                                                             |
| Capture public component state for assertions                          | `const state = subview.captureState();`                                                             |
| Wait for component state updates                                       | `const update = BrowserTestUtils.waitForEvent(subview, "config-updated");`                          |
| Wait for a specific completed form update                              | `BrowserTestUtils.waitForEvent(subview, "config-updated", false, event => event.detail.completed);` |
| Wait for input-driven updates using an observable condition            | `BrowserTestUtils.waitForEvent(subview, "config-updated", false, () => password.value === "test");` |
| Target synthetic input to fixture-owned content                        | `EventUtils.sendString("test", contentWindow);`                                                     |
| Target synthetic keyboard navigation to fixture-owned content          | `EventUtils.synthesizeKey("KEY_Tab", {}, contentWindow);`                                           |
| Target synthetic mouse interaction to fixture-owned content            | `EventUtils.synthesizeMouseAtCenter(protocolSelector, {}, contentWindow);`                          |
| Wait for a select popup before reading menu items                      | `const popup = await BrowserTestUtils.waitForSelectPopupShown(window);`                             |
| Select a popup item after opening the select                           | `popup.activateItem(popup.querySelectorAll("menuitem")[2]);`                                        |
| Wait for popup cleanup after selection                                 | `await BrowserTestUtils.waitForPopupEvent(popup, "hidden");`                                        |
| Wait for mutation-driven rendering                                     | `await BrowserTestUtils.waitForMutationCondition(node, options, condition);`                        |
| Stabilize semantic state only when no event or mutation can observe it | `await TestUtils.waitForCondition(() => condition, "condition should have been met");`                            |
| Prefer event/render waits over arbitrary delays                        | `await BrowserTestUtils.waitForEvent(subview, "config-updated");`                                   |
| Temporarily enable a pref for one test and restore it on scope exit      | `await using _prefs = await SpecialPowers.prefEnv({ set: [["mail.graph.enabled", true]] });`         |
| Verify visible rendered state                                          | `Assert.ok(BrowserTestUtils.isVisible(exchangeURLField), "Exchange URL should be visible");`        |
| Verify hidden rendered state                                           | `Assert.ok(BrowserTestUtils.isHidden(exchangeURLField), "Exchange URL should be hidden");`          |
| Check localized attributes                                             | `document.l10n.getAttributes(label).id;`                                                            |
| Check ARIA element linkage                                             | `Assert.deepEqual(input.ariaLabelledByElements, [label]);`                                          |
| Assert serialized component state                                      | `Assert.deepEqual(subview.captureState(), expectedState);`                                          |
| Assert event payload state                                             | `Assert.ok(configUpdatedEvent.completed, "The form should be complete");`                           |
| Assert exact selected values                                           | `Assert.equal(incomingAuthMethod.value, Ci.nsMsgAuthMethod.OAuth2);`                                |
| Reset subview state between tests                                      | `subview.resetState();`                                                                             |
| Close content-tab fixtures from shared setup cleanup                   | `registerCleanupFunction(() => tabmail.closeOtherTabs(tabmail.tabInfo[0]));`                        |
| Clean up UI or state at task end                                       | `registerCleanupFunction(() => cleanup());`                                                         |

## Interaction

Use `EventUtils` with the correct content global:

```js
EventUtils.synthesizeMouseAtCenter(element, {}, browser.contentWindow);
EventUtils.sendString("test", browser.contentWindow);
EventUtils.synthesizeKey("KEY_Tab", {}, element.ownerGlobal);
```

Guidelines:

- Pass a content global for content element clicks, key events, and typing.
- When useful, add short comments before groups of steps to explain the test
  flow from the user's perspective. For example:
  `// The user returns to the form to correct the address.`
- Avoid the chrome `window` unless intentionally interacting with chrome UI.
- Focus the relevant browser, document, or input before focus-sensitive typing.
- For headless-sensitive user-like clicks, wait for visible/enabled state and
  call `scrollIntoView()` before clicking.
- Programmatic `.click()` is acceptable for known controls when the test does
  not need native pointer behavior.

### Clicks And Accessibility Checks

The accessibility checks expect a clicked element to be accessible and focusable
itself. Rows in tree views, such as the message list, get their keyboard access
through the tree instead. A plain `EventUtils.synthesizeMouseAtCenter()` on a
row, or on something inside it, can therefore fail with "Node is not focusable
via the accessibility API" or "Node is not accessible via accessibility API".

Use a helper that handles this, and pass it the test's `AccessibilityUtils`:

```js
// In tests that use FolderDisplayHelpers.sys.mjs:
await select_click_row(0, AccessibilityUtils);

// For direct clicks, from MailViewHelpers.sys.mjs:
synthesize_managed_row_click(
  row.querySelector(".subject-line"),
  {},
  about3Pane,
  EventUtils,
  AccessibilityUtils
);
```

Only relax the checks for elements whose keyboard access is managed elsewhere,
as in tree views. For any other element, treat a failure as a possible
accessibility bug in the product code, and fix it there.

## Async Waiting

Create event wait promises before triggering the action when the event could
fire synchronously or quickly:

```js
const update = BrowserTestUtils.waitForEvent(target, "updated");
EventUtils.synthesizeMouseAtCenter(button, {}, browser.contentWindow);
const event = await update;
```

Popup waits with `BrowserTestUtils.waitForPopupEvent()` are the exception; see
[Selects, Popups, And Panels](#selects-popups-and-panels).

Use deterministic waits:

- `BrowserTestUtils.browserLoaded(browser)` for page load.
- `BrowserTestUtils.waitForEvent(target, eventName, false, condition)` for DOM
  or custom events.
- `BrowserTestUtils.waitForAttribute(...)` and
  `BrowserTestUtils.waitForAttributeRemoval(...)` for attribute transitions.
- `BrowserTestUtils.waitForMutationCondition(node, options, condition)` for DOM
  mutation-driven state.
- Prefer `BrowserTestUtils.waitForMutationCondition(...)` over
  `TestUtils.waitForCondition(...)` when a DOM mutation can express the wait.
- `TestUtils.waitForCondition(() => condition, "message")` only for semantic
  state that is not observable as an event, attribute change, or DOM mutation.
- `TestUtils.waitForTick()` or `requestAnimationFrame` only when a specific
  event, mutation, or condition is unavailable and the tested behavior depends
  on a later tick or frame.

Avoid arbitrary sleeps. If a delay is unavoidable, document why, keep it local,
and prefer replacing it with a specific event, mutation, or state condition.
Do not add a tick, `requestAnimationFrame`, or layout wait before reading
`getBoundingClientRect()` when the element is already in the document and CSS is
already loaded.

## Selects, Popups, And Panels

Use native popup helpers for `<select>`-style popups:

```js
const popupPromise = BrowserTestUtils.waitForSelectPopupShown(window);
EventUtils.synthesizeMouseAtCenter(select, {}, browser.contentWindow);
const popup = await popupPromise;

popup.activateItem(popup.querySelectorAll("menuitem")[2]);
await BrowserTestUtils.waitForPopupEvent(popup, "hidden");
```

For XUL popups, menus, and panels, trigger the action first, then directly
await `BrowserTestUtils.waitForPopupEvent(popup, "shown")` or `"hidden"`:

```js
EventUtils.synthesizeMouseAtCenter(button, {}, window);
await BrowserTestUtils.waitForPopupEvent(menu, "shown");

menu.activateItem(menu.querySelector("#menuItem"));
await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
```

Guidelines:

- `waitForPopupEvent()` checks `popup.state` and resolves immediately if the
  popup is already open or closed, so do not register its promise before the
  action.
- Create the wait promise before the action for `waitForSelectPopupShown()` and
  for plain `waitForEvent(popup, "popupshown")` or `"popuphidden"` waits, which
  do not check the popup state.
- `BrowserTestUtils.activateMenuItem(item)` activates an item in an open menu
  and waits for it to close; `BrowserTestUtils.selectMenulistItem(item)` also
  opens the item's menulist first.
- Always wait for popups, panels, and dialogs to hide after selection or closing
  when later assertions depend on that state.
- Use the chrome `window` for native select popup helpers and content globals
  for content element interaction.
- Directly setting `.value` and dispatching a `change` event is fine when the
  test does not need to exercise native dropdown behavior.

## Visibility And Assertions

Prefer rendered visibility helpers for rendered element visibility:

```js
Assert.ok(BrowserTestUtils.isVisible(element), "Element should be visible");
Assert.ok(BrowserTestUtils.isHidden(element), "Element should be hidden");
```

Use `Assert` APIs consistently. Do not use mochitest assertion globals in new or
modified Thunderbird frontend tests, even though they are available.

| Avoid                                | Use                                            |
| ------------------------------------ | ---------------------------------------------- |
| `ok(condition, message)`             | `Assert.ok(condition, message)`                |
| `is(actual, expected, message)`      | `Assert.equal(actual, expected, message)`      |
| `isnot(actual, unexpected, message)` | `Assert.notEqual(actual, unexpected, message)` |

Common assertion APIs:

- `Assert.equal(actual, expected, message)`
- `Assert.notEqual(actual, unexpected, message)`
- `Assert.strictEqual(actual, expected, message)` when exact type matters
- `Assert.deepEqual(actual, expected, message)`
- `Assert.ok(condition, message)`
- `Assert.rejects(promise, matcher, message)`
- `Assert.throws(fn, matcher, message)`

Assertion guidelines:

- Messages should describe expected behavior and match the assertion polarity.
- Use expectant tense: describe what should happen. For example, write "The
  main subview should be visible", not "The main subview is visible".
- Use "should have a" for required UI elements. For example, write "The dialog
  should have a Back button", not "The dialog provides the Back button".
- Describe the user action or visible result in plain language. Do not expose
  implementation details unless they are the behavior under test.
- Never `await` inside an assertion. Keep assertions basic: await async work
  first, then assert its result or effects.
- `ok`, `is`, and `isnot` are valid mochitest globals, but they are older style
  here. Do not introduce or preserve them when touching Thunderbird frontend
  tests; convert touched assertions to `Assert`.
- Prefer black-box assertions about behavior and results the user can observe.
  Assert implementation details when they are part of the contract under test.
- Assert emitted event details when custom events are part of the contract.
- For accessibility, assert ARIA relationships, labels, roles, and focus
  behavior that the UI owns.
- Use `Assert.deepEqual(...)` for full object/state capture when comparing the
  complete state is the point of the test.
- Assert that a required element exists when establishing the fixture or
  component contract. Avoid repeating existence assertions when another test
  covers the same stable fixture or contract. Each test must set up the state it
  needs and must not depend on another test's execution or results. Avoid
  optional chaining when reading a required element's properties.
- Do not add a separate check for a condition that an assertion already checks,
  such as an `if` and `return` immediately after a throwing `Assert.ok` for the
  same value.

```js
const title = banner.querySelector("[slot='title']");
Assert.ok(title, "The banner should have a title");
Assert.equal(
  title.textContent,
  "Test banner",
  "The banner title should show the test banner",
);
```

Avoid:

```js
Assert.equal(
  (
    await save({
      transact: () => {
        calls++;
      },
    })
  ).status,
  "invalid",
);
```

Prefer:

```js
const result = await save({
  transact() {
    calls++;
  },
});

Assert.equal(result.status, "invalid");
Assert.equal(calls, 0);
```

## Localization

When a test must verify that an element has the correct Fluent ID, attributes,
or arguments, check those Fluent attributes instead of checking the translated
text.

```js
document.l10n.getAttributes(element).id;
component.l10n.getAttributes(element).args;
```

Guidelines:

- Use `document.l10n` for document-level localization state.
- Use a custom element's localization object when localized nodes belong to that
  component.
- Check literal text only when rendered text is intentionally the test contract.
- Prefer `getAttributes(...)` over raw `data-l10n-id` reads for Fluent wiring:
  use `document.l10n.getAttributes(actionText).id`, not
  `actionText.getAttribute("data-l10n-id")`.
- Include localization links in fixtures that depend on localization behavior.

## Test Preferences

- Set a preference only when its value is needed for the behavior or setup
  under test. Check what the preference controls before copying it from
  another test. If it has no effect on the scenario, omit it.
- Use `await using` with `SpecialPowers.prefEnv()` in the smallest scope that
  needs the preference. The previous value is restored when that scope ends,
  even if an assertion throws.

```js
await using _prefs = await SpecialPowers.prefEnv({
  set: [["mail.graph.enabled", true]],
});
```

Keep the actions and assertions that depend on the preference in that scope.
A declaration in `add_setup` is disposed when setup returns, before later
test tasks run.

## Cleanup

Use fail-safe cleanup for shared or persisted state:

- Tabs, windows, dialogs, popups, and panels.
- Prefs, using scoped `SpecialPowers.prefEnv()` for test-local changes.
- Mocked services, servers, proxy mappings, and registered handlers.
- Accounts, servers, address books, logins, OAuth objects, cert overrides, and
  telemetry state when the test mutates them.
- Outgoing servers, including those created through helpers such as
  `createSMTPAccount()` or `localAccountUtils.create_outgoing_server()`: call
  `MailServices.outgoingServer.deleteServer()` for each one, after
  `closeCachedConnections()` for SMTP. `removeAccount()` doesn't delete them.
  The harness resets prefs after each test file, but the service keeps the
  server objects, so a later test's new server gets the same key, and
  `getServerByKey()` returns the leftover object instead.
- Focus or window state when tests open additional windows.

Prefer `registerCleanupFunction` for UI or state that should be cleaned up at
task end. Register cleanup before an assertion or another operation that could
throw after creating state. In `add_setup`, prefer one callback for shared
fixture cleanup. Make registration the last step when earlier setup cannot
leave state behind on failure.

The callback must perform the cleanup. If cleanup is async, trigger it first
and then wait for the stable closed or restored state.

```js
add_task(async function test_opensPanel() {
  panel.openPopup(anchor);

  registerCleanupFunction(() => {
    panel.hidePopup();
  });

  Assert.ok(BrowserTestUtils.isVisible(panel), "Panel should be visible");
});
```

Use local `try/finally` only for temporary state that must be undone before the
task continues past the local block. Do not use `try/finally` only for task-end
cleanup that `registerCleanupFunction` can express.

## Manifests

Guidelines:

- Add browser tests to the nearest relevant `browser.toml` or specialized
  browser manifest.
- Preserve existing `[DEFAULT]` prefs and `support-files` conventions.
- Add support files explicitly when the manifest does not already include a
  broad fixture pattern.
- Use tags and `skip-if` only with precise reasons.
- Keep test names specific to the behavior under test.

## Common Pitfalls

- Copying old tests without checking newer local patterns.
- Waiting for an event after triggering it.
- Clicking or typing into content elements with the chrome window global.
- Clicking on a tree view row without a helper that handles the accessibility
  checks, which passes locally but can fail on Try.
- Silencing the accessibility checks for an element that can't be reached by
  keyboard.
- Forgetting to wait for popups or panels to hide.
- Assuming `.hidden` means rendered hidden; use `BrowserTestUtils.isHidden` for
  rendered visibility.
- Keeping stale references to elements that may be removed or recreated.
- Relying on arbitrary sleeps instead of event, mutation, or condition waits.
- Using `TestUtils.waitForCondition` when `waitForMutationCondition` can observe
  the DOM update directly.
- Adding `TestUtils.waitForTick()` or `requestAnimationFrame` before layout
  reads when no async rendering signal or local pattern requires it.
- Finishing a new test without proving it fails when the tested behavior is
  broken.
- Running `--verify` before the focused test is already passing, or never
  running `--verify` on a new test that is otherwise ready, or running
  `--verify` without first confirming from the user they want it run.
- Using `try/finally` for task-end cleanup when `registerCleanupFunction` can
  express that cleanup more clearly.
- Registering a cleanup function that only waits for cleanup instead of doing
  the cleanup.
- Copying preference overrides without checking whether the test needs them.
- Leaving prefs, windows, tabs, popups, services, proxies, accounts, outgoing
  servers, address books, logins, OAuth objects, cert overrides, or telemetry
  state behind.
- Testing localized text when the real contract is the Fluent ID or args.
- Introducing `ok`, `is`, or `isnot` instead of `Assert` APIs.
- Introducing too much complexity in tests. Keeping tests DRY is not a major
  goal. It's better to repeat the same code in a test, if it avoids adding
  conditional logic. Avoid needing to have tests for our test's logic.

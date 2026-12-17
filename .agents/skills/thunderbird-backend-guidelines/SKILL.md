---
name: thunderbird-backend-guidelines
description: >-
  Use when writing, reading, or reviewing Thunderbird back-end code: C++, Rust,
  backend JavaScript (*.sys.mjs), and XPCOM components, including mailnews,
  IMAP, POP3, SMTP, NNTP, EWS, Graph, message database (msgDB), folders, sync,
  nsIMsg* interfaces, comm/rust crates, fakeserver, xpcshell, and GTest tests.
---

# Thunderbird Back-End Guidelines

## Overview

Every Thunderbird patch is reviewed by a human. Write patches so a reviewer can
trace every hunk to one problem statement. Focused patches with tests get
reviewed; sprawling ones stall.

## 1. Scope gate (before writing code)

Write one problem statement sentence from the bug: current behavior, expected
behavior, and the cause, with the file and function where the cause lives.

| Situation | Action |
| --- | --- |
| Cause confirmed in code or by reproduction | Proceed. |
| Cannot find a code path that produces the reported behavior | **Stop and report.** |
| Found a different, nearby defect instead | **Stop and report.** Propose it as a separate bug. |
| Fix needs several concerns (e.g. protocol + auth + new UI) | **Stop and report.** Propose a split. |
| Scope grows while implementing | **Stop and report.** |
| Similar code in another protocol | **Stop and report.** |

Do not retarget the patch to a defect you found while investigating, even if
it is real and the fix is small. A patch whose subject does not match the
bug's reported symptom misleads the reviewer.

When you stop, report:

1. What you verified (files, functions, code paths) and what you could not.
2. The conflicting or additional concerns you found.
3. A proposed next step: needed evidence (logs, server response, STR) or a
   proposed split into bugs.

Do not make drive-by fixes in the same patch. Unrelated issues (noisy logging,
unrelated bugs discovered during analysis) go in a separate bug; propose good
first bugs with the `file-good-first-bug` skill.

## 2. One concern per patch, simplest change first

Trace the code path for the scoped issue and implement the happy path first: a
core fix or capability plus small updates at a few call sites. If no minimal
version of the change exists, the patch needs splitting. Then fill in edge
cases on the input and output paths.

Large line or file counts often signal mixed concerns, but they are not proof.
Check scope before and while writing code.

## 3. Minimal change

- Change only the lines required for the scoped issue.
- Do not duplicate code. Refactor existing code just enough to reuse it; do
  not build speculative abstractions (YAGNI).
- No speculative defensive code: if you cannot name an input or sequence that
  reaches a branch, do not add it. Checking and propagating errors from calls
  that can fail (`nsresult`, `Result`) is not speculative and is required.
- Fix root causes, not symptoms at callers. If the root cause is in a function
  shared by other callers, check every caller before changing it.
- Read the definition of every function, test helper, and mock server method
  you call.
- Do not add dependencies, prefs, or new XPCOM interfaces unless the patch
  cannot function without them.

## 4. Where code lives

| Area | Location |
| --- | --- |
| Core mail (folders, msgDB, accounts) | `mailnews/base/`, `mailnews/db/` |
| Protocols | `mailnews/imap/`, `mailnews/local/` (POP3, mbox, maildir), `mailnews/compose/` (SMTP), `mailnews/news/` |
| MIME parsing | `mailnews/mime/` |
| Exchange sync shared by EWS and Graph (C++) | `mailnews/protocols/exchange/` |
| Rust XPCOM components | `rust/ews_xpcom/`, `rust/graph_xpcom/` |
| Shared Rust glue | `rust/protocol_shared/`, `rust/xpcom_async_glue/`, `rust/moz_http/` |
| Pure Rust libraries | `rust/ms_graph_tb/`; vendored crates (e.g. `ews`) in `third_party/rust/` |
| Docs | `docs/cxx/`, `rust/docs/` (XPCOM in Rust), `docs/testing/` |

Code under `mailnews/protocols/exchange/` serves both EWS and Graph. Test a
change there against both servers where the test file supports it.

## 5. Language conventions

**C++** follows the Firefox C++ style (`docs/cxx/`).

- Propagate errors with `MOZ_TRY` or `NS_ENSURE_SUCCESS`; never ignore an
  `nsresult`.
- Use `RefPtr`/`nsCOMPtr` for refcounted objects; no raw owning pointers.
- Respect main-thread requirements of XPCOM interfaces.
- Log with `MOZ_LOG` and the module's existing log module.

**Rust** (see `rust/docs/`):

- Do not add `unwrap()`, `expect()`, or panics on data from the network or
  XPCOM. Return the crate's error type (e.g. `XpComEwsError`), which maps to
  `nsresult`.
- Use the `log` crate macros at the level existing code uses.
- Vendored crates are updated with `../mach tb-rust vendor`, in their own
  patch.

**Backend JavaScript** (`*.sys.mjs`): follow existing module and lazy-import
patterns in the file; see `writing-js-comments` for JSDoc.

## 6. Automated tests

- Add a regression test that fails without the fix and passes with it. Run it
  both ways.
- Prefer xpcshell tests through the narrowest XPCOM interface that reaches the
  code path. Add new test files to the directory's `xpcshell.toml`.
- Run: `../mach xpcshell-test <path>`; GTests: `../mach gtest <filter>`.
- C++ GTests live in `mailnews/{base,imap,mime}/test/gtest/`; Rust GTests in
  `rust/gtest/`.
- Do not write `#[cfg(test)]` unit tests for crates with XPCOM dependencies:
  `cargo test` cannot link XPCOM. Test them through xpcshell or `rust/gtest`.
  Pure crates like `ms_graph_tb` may use `#[cfg(test)]`.
- Fake servers in `mailnews/test/fakeserver/`: IMAP, POP3, SMTP, NNTP, LDAP,
  EWS (`EwsServer.sys.mjs`), and Graph (`GraphServer.sys.mjs`). Newer tests
  start servers with `ServerTestUtils`.
- Test helpers in `mailnews/test/resources/`: `MessageGenerator`,
  `MessageInjection`, `IMAPpump`, `POP3Pump`, `PromiseTestUtils`,
  `LocalAccountUtils`.
- Copy the pattern of a nearby existing test in the same file before writing
  new setup code.

## 7. Human review and readability

- Each change must visibly relate to the bug. If the relationship is not
  obvious, add a short comment saying why; otherwise keep comments minimal.
- Add a helper or named variable when it improves readability, e.g. a
  condition checked more than once.
- Do not list tests run or verification steps in the commit message. CI tests
  the patch before it lands.
- Run `../mach commlint <paths>` on changed files.
- Once human review has started, do not make significant new changes. Raise
  the issue and ask the reviewer how to proceed.

## 8. Reviewing back-end patches

Report a finding when:

- The patch does not fix the bug's stated symptom, or fixes something else.
- A hunk does not trace to the problem statement.
- New behavior has no regression test, or the test would pass without the fix.
- An `nsresult` or `Result` is ignored, or Rust code panics on external data.
- A shared function (e.g. in `mailnews/base/` or `mailnews/protocols/exchange/`)
  changed without considering other callers or both EWS and Graph.
- New prefs, dependencies, or XPCOM interfaces are added without need.

## Red flags: stop and reassess

- "I couldn't reproduce it, but I found a related bug I can fix."
- The commit subject would differ from the bug's summary of the problem.
- The commit message describes tests, fake-server changes, or verification.
- You are about to type a reviewer name you did not look up.
- You are touching a second protocol "while you're there".
- A `#[cfg(test)]` module in an `*_xpcom` crate.
- A test that you have not run without the fix.

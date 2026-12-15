---
name: thunderbird-frontend-guidelines
description: >-
  Use when reviewing, writing, or proposing Thunderbird front-end code,
  including JavaScript, HTML, CSS, custom elements, DOM visibility, state
  management, UI tests, JSDoc, lazy loading, dataset, classList, design tokens,
  and mail/base/docs guidance.
---

# Thunderbird Front-End Guidelines

## Overview

Use this skill before you review, write, or propose Thunderbird front-end code.
It is a checklist for common standards that are easy to miss under time
pressure.

## Required Gates

Before giving a review, patch, or proposal, check these gates:

| Area | Required check |
| --- | --- |
| Tests | Treat new code without tests as a red flag. |
| Docs | Search `mail/base/docs/` for docs for the affected feature. |
| Custom elements | Follow `mail/base/docs/custom_element_conventions.md`. |
| State | Follow `mail/base/docs/state_management.md`. |
| Front-end tests | Use `thunderbird-frontend-testing-guidelines` for test files. |
| Comments | Ensure JavaScript comments are accurate; use `reviewing-js-comments` to validate them. |
| Modern platform | Use new browser features when possible. |

Relevant docs include examples such as `quick_filter_bar.md` for Quick Filter
Bar work.

For reviews, report applicable gate failures as findings. Do not silently apply
only general style advice.

## Review Output Contract

When reviewing front-end code, include a finding when any of these conditions is
present:

- New behavior, markup, or UI state has no automated test.
- Code uses `setAttribute()` or `getAttribute()` for `data-*` attributes instead
  of `dataset`.
- Code assigns or appends to `className` instead of using `classList`.
- HTML has an `id` attribute that is not the first attribute.
- Work touches a documented feature but the related `mail/base/docs/` file was
  not checked or followed.
- CSS uses an ID selector, a generic selector, physical spacing, or a hard-coded
  value where a token or variable should be used.
- A Thunderbird CSS file uses a design token from Gecko.
- A Thunderbird CSS file uses `px` for `font-size`.
- Custom element work does not follow
  `mail/base/docs/custom_element_conventions.md`.
- State-management work does not follow `mail/base/docs/state_management.md`.

## General Standards

- Keep Thunderbird's look and feel independent of Firefox. Prefer Thunderbird
  UI components and design tokens so Firefox UI changes do not change
  Thunderbird's appearance or interactions.
- Reuse services, libraries, and backend components from Firefox or Gecko
  when they meet Thunderbird's needs.
- Allow exceptions for URLs, complex JavaScript selectors, and strings that are
  difficult to split cleanly.
- Prefer pure CSS for DOM visibility manipulation.

## JavaScript

- Flag `setAttribute("data-*", value)` and `getAttribute("data-*")` in review.
- Use `dataset` to read or modify custom `data-*` attributes.
- Flag direct `className` assignment, string concatenation, and string appends
  in review.
- Use `classList` to modify element class names.
- For selectors with attribute values, use single quotes for the JavaScript
  string and double quotes for the attribute value: `'slot[name="title"]'`.
- In JavaScript modules, prefer explicit access to globals through `window`
  or `globalThis`. This shows that the value comes from outside the module's
  scope. For example, use `window.browsingContext` for the current window's
  browsing context.
- Verify JavaScript comments. For JSDoc, also verify text, params, return
  values, types, side effects, and examples.
- When updating existing code, review related inline comments for additions,
  removal, or improvements. Preserve unrelated comments.

### Modules and imports

- Use `.mjs` ES modules with named exports by default for new production
  front-end controllers and features.
- Load modules using the mechanism appropriate to their host. Use a legacy
  script only for an explicit technical reason.
- Prefer lazy imports for optional dependencies or dependencies first needed
  after startup. Check when the getter is first read: a first read during
  startup does not defer the import past startup. Use eager imports for
  dependencies required during startup.
- Check host requirements before applying this default to workers, test
  harness files, or document entry points. Do not convert unrelated files
  solely to follow this rule.

### Readability

- Use blank lines between distinct function phases, such as getting input or
  state values, preparing data, updating the DOM, and handling focus.
- Group related actions together and separate distinct groups with blank lines.
- Use descriptive variable names, usually more than one word. Prefer
  `isFailureMode`, `selectedOption`, `messageCount`, and `sortOrder` over `fail`,
  `selected`, `count`, and `order`.
- Name boolean variables and boolean values with predicates. For example, use
  `isEditing` instead of `editing`, and use `callShouldFail` instead of `fail`
  for the values in `[true, false]`.
- Avoid overloaded words in names and comments when a clearer word exists.
  For example, use "Text for the event" instead of "Copy for the event", where
  "copy" can be read as a verb.
- Define collection literals in named variables before iterating over them,
  rather than putting them in loop headers.
- Use `for...of` instead of `.forEach()` or `.map()` for side effects. Use
  `.map()` when you need the array it returns.
- When each iteration must finish before the next begins, use `await` inside
  a `for...of` loop. `.forEach()` ignores promises returned by its callback,
  and `.map()` returns an array of promises when its callback is async.
- Compute conditional values in named variables before passing them as
  function arguments.
- Avoid excessive nesting. Extract nested expressions into named variables
  when that makes the code easier to follow.
- Flag a long function when its work cannot be described as one named
  responsibility or lifecycle operation, such as initialization, reset, or
  cleanup.
- Use a named boolean when it makes a compound condition clearer.
- Keep an `if` block focused on one decision. Prepare data before the block
  when this makes the decision easier to read.

For example, use names that identify the values and their purpose:

```js
// Less clear:
const limit = 5;
const count = messages.filter(message => !message.read).length;
const reached = count >= limit;

// Clearer:
const unreadMessageLimit = 5;
const unreadMessageCount = messages.filter(message => !message.read).length;
const isUnreadLimitReached = unreadMessageCount >= unreadMessageLimit;
```

## Components

- Prefer Thunderbird components. If a component is listed in Firefox
  Storybook, look for a Thunderbird alternative first. Use the Firefox
  component only when there is a specific reason it is a better fit.

### Custom element templates

- Keep new custom element templates in separate files with exactly one
  `<template>` element per file. Import the file as text with
  `with { type: "text" }` and use `getLazyTemplate` from `TemplateLoader.mjs`
  to parse and cache the markup on the first read of the class's `template`
  property. See the [template loading guide][template-loading] for setup and
  an example.

[template-loading]: https://source-docs.thunderbird.net/en/latest/frontend/custom_element_conventions.html#load-a-template-from-a-file

## HTML

- If an element has an `id` attribute, `id` must be the first attribute.
- Follow the 80 character limit.
- Split long elements across lines, one attribute per line.
- Put the closing `>` on its own line for multi-line elements.

Incorrect:

```html
<tb-banner id="exchangeTypeUnsupportedOAuthBanner" variant="warning" expanded="true" hidden="hidden" role="alert">
  <span slot="title" data-l10n-id="account-hub-oauth-unsupported-title"></span>
  <span slot="description" data-l10n-id="account-hub-oauth-unsupported-description">
    <a href="https://support.thunderbird.net/kb/tb-custom-oauth" data-l10n-name="oauth-support-link"></a>
    <input type="number" min="0" max="10000" step="100" class="oauth-text-input" />
  </span>
</tb-banner>
```

Correct:

```html
<tb-banner
  id="exchangeTypeUnsupportedOAuthBanner"
  variant="warning"
  expanded="true"
  hidden="hidden"
  role="alert"
>
  <span
    slot="title"
    data-l10n-id="account-hub-oauth-unsupported-title"
  ></span>
  <span
    slot="description"
    data-l10n-id="account-hub-oauth-unsupported-description"
  >
    <a
      href="https://support.thunderbird.net/kb/tb-custom-oauth"
      data-l10n-name="oauth-support-link"
    ></a>
    <input
      type="number"
      min="0"
      max="10000"
      step="100"
      class="oauth-text-input"
    />
  </span>
</tb-banner>
```

## CSS

- Do not use design tokens from Gecko in Thunderbird CSS files.
- Prefer Thunderbird design tokens or CSS variables defined in Thunderbird
  over hard-coded values.
- Use a Thunderbird font-size token or a relative unit such as `rem` or `em`.
  Do not use `px` for `font-size`.
- For spacing and positioning, use logical properties such as
  `margin-inline`, `margin-block`, `padding-inline`, and `padding-block`.
- Avoid generic selectors. Avoid IDs in selectors. Use classes when possible.
- Select a semantic class or custom element directly when it identifies the
  intended target. Use the child combinator (`>`) only when matching a direct
  child is part of the requirement.

## Quick Review Checklist

- Are tests added or updated for new behavior?
- Did you search `mail/base/docs/` for feature-specific guidance?
- If the patch uses a component from Firefox Storybook, did you check for a
  Thunderbird alternative?
- Does custom element work follow `custom_element_conventions.md`?
- Do new custom element templates use `getLazyTemplate`?
- Does state work follow `state_management.md`?
- Are lines under 80 characters unless there is a clear exception?
- Is visibility handled in CSS when possible?
- Do new production front-end controllers and features default to `.mjs`
  with named exports and use the loader appropriate to their host?
- Are startup dependencies eager, and are lazy getters first read after
  startup?
- Do modules access globals explicitly through `window` or `globalThis`?
- Are `dataset` and `classList` used instead of attribute/class strings?
- Did you flag every `setAttribute("data-*")`, `getAttribute("data-*")`,
  and `className` mutation?
- Do long functions use blank lines between distinct phases?
- Are related actions grouped and distinct groups separated by blank lines?
- Are variable names descriptive and free of confusing overloaded words?
- Are collection literals defined before loops and conditional arguments
  computed before calls?
- Do loops with side effects use `for...of`, with `await` inside the loop
  when each iteration must finish before the next begins?
- Can nested expressions be extracted into named variables for clarity?
- Were relevant existing inline comments checked for addition, removal, or
  improvement?
- Can each long function be described as one responsibility or lifecycle
  operation?
- Would a named boolean make any compound condition clearer?
- Does each `if` block make one decision?
- Are HTML `id` attributes first?
- Are long HTML attributes split across lines?
- Do CSS files use Thunderbird design tokens and avoid Gecko design tokens?
- Do `font-size` declarations avoid `px`?
- Are logical properties, classes, and low specificity used in CSS?
- Does each child combinator (`>`) enforce a required direct-child match?

## Common Mistakes

- Calling a UI change test-free because it is small: ask for a test or explain
  why no automated test is practical.
- Using `setAttribute("data-name", value)`: use
  `element.dataset.name = value`.
- Appending to `className`: use `element.classList.add/remove/toggle()`.
- Using `margin-left` or `padding-top` by default: use logical inline/block
  properties.
- Adding `#id` selectors: prefer class selectors.
- Hard-coding colors or spacing: check for a Thunderbird design token or CSS
  variable defined in Thunderbird.
- Copying a similar JavaScript comment: update and validate it with
  `reviewing-js-comments`.
- Editing Quick Filter UI without reading docs: check
  `mail/base/docs/quick_filter_bar.md`.

## Red Flags

- New front-end code has no test coverage.
- A JavaScript comment is copied from nearby code without verification.
- JavaScript controls visibility that CSS can control.
- A dependency meant to load later is first read during startup.
- HTML has `id` after other attributes.
- CSS uses IDs, generic selectors, physical spacing, or hard-coded tokens.

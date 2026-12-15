---
name: thunderbird-add-icon
description: Use when adding an SVG icon and its CSS icon token to Thunderbird's shared theme, including requests about chrome packaging, the Storybook icon gallery, or third-party icon attribution.
---

# Add a Thunderbird icon

Use the SVG and any token name from the request. Package the SVG, register
its token, and ask the user to verify it in Storybook. Paths below are
relative to `comm/` unless specified otherwise.

## Check the inputs

1. Read `mail/base/docs/icons.md`. Inspect the SVG and its dimensions.
   Choose the documented size directory (`xs`: 12, `sm`: 16, `md`: 20,
   `lg`: 24), or follow a comparable asset for a documented exception.
2. Use an explicitly supplied `--icon-…` token as written. For a supplied
   bare name, form `--icon-<name>-<size>`. If no name is supplied, derive a
   candidate from the filename and size. If a supplied size suffix conflicts
   with the SVG size, ask which is intended. Check the destination,
   packaged path, and token for collisions before editing. Ask before
   replacing an existing icon or token.
3. Check the artwork's origin and license. If either is unclear, ask for
   the source and license before importing it. Preserve required notices.
   For confirmed first-party artwork, use the usual MPL header.

## Confirm before importing

- **No token name supplied:** Show the full proposed CSS token and ask the
  user to confirm it or provide a different name. A name the user supplies
  does not need separate confirmation.
- **Third-party artwork:** Tell the user that original Thunderbird icons
  are preferred when possible. Ask whether they want to proceed with the
  third-party icon. Import it if they explicitly approve and its license
  permits the import.

If both apply, ask both questions in one message. Get the required answers
before copying the SVG or editing any files.

## Register and verify

1. **Asset:** Copy the SVG into `mail/themes/shared/mail/icons/<size>/`,
   using a lowercase, hyphenated filename. Match nearby icons for
   theme-controlled fill and stroke where appropriate. Keep intentional
   colors, geometry, and license notices.
2. **Packaging:** Add a row in the matching size group in
   `mail/themes/shared/jar.inc.mn`. This manifest is shared by Linux,
   macOS, and Windows. Use the packaged destination to derive the URL:
   `skin/classic/messenger/icons/<size>/<file>.svg` becomes
   `chrome://messenger/skin/icons/<size>/<file>.svg`.
3. **Token:** Add one declaration in the matching `:root` group in
   `mail/themes/shared/mail/icons.css`. Use the packaged URL as a quoted
   `url("…")` value.
4. **Third-party attribution:** Add the exact SVG path, with the `comm/`
   prefix, to `tools/lint/ThirdPartyPaths.txt`. In the nearest `moz.build`
   reached by the build (currently `mail/themes/moz.build` for shared
   icons), add the SVG to `LICENSED_UNDER["<notice-id>"].paths`. The path
   is relative to that `moz.build`. Register the ID in `LICENSED_UNDER`
   once and reuse an existing `LICENSES` notice if it covers the artwork.
   If it does not, declare a notice with the applicable license text, SPDX
   expression, and required attribution. Follow the
   [Mozilla licensing documentation](https://firefox-source-docs.mozilla.org/mozbuild/vendor/licensing.html#declaring-a-license).
   First-party icons stay under normal linting and MPL coverage.
5. **Storybook:** `mail/components/storybook/stories/icons.stories.mjs`
   imports `icons.css` and discovers image-valued custom properties
   automatically. The CSS registration adds the gallery entry; it needs no
   separate story row. Ask the user to verify that the token appears and
   the SVG renders correctly in **Design System → Icons**. If Storybook is
   not running, give the user the command `../mach tb-storybook` and ask
   whether they want to run it themselves or have you run it. Run it only
   if they explicitly ask you to. The command refreshes the ChromeMap, can
   install npm dependencies, and opens a local Thunderbird build by default.
   Use `--no-open` if the user wants only the server. Complete the other
   checks without waiting for the visual check.
6. **Checks:** Run `git diff --check` and `../mach commlint` on the changed
   paths. Check that the manifest source exists and that the token URL
   matches its packaged destination. For third-party icons, use
   `../mach licenses` with a configured Thunderbird build to verify the
   notice and covered file. Report checks you could not run.

## Example: `waypoint.svg`, `--icon-waypoint-sm`

For a 16×16 SVG, use `mail/themes/shared/mail/icons/sm/waypoint.svg`.

```text
skin/classic/messenger/icons/sm/waypoint.svg  (../shared/mail/icons/sm/waypoint.svg)
```

```css
--icon-waypoint-sm: url("chrome://messenger/skin/icons/sm/waypoint.svg");
```

For third-party artwork, the lint exclusion is
`comm/mail/themes/shared/mail/icons/sm/waypoint.svg`; the `LICENSED_UNDER`
path in `mail/themes/moz.build` is `shared/mail/icons/sm/waypoint.svg`.

## Common mistakes

- Using the source directory in the `chrome://` URL. Use the manifest's
  packaged destination.
- Adding another gallery entry by hand. The story reads the CSS token.
- Adding a whole-directory lint exclusion or license assignment. Scope both
  to the imported file.

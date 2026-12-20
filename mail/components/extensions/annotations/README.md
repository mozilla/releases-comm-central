This folder contains additional information which is not available through the
schema files. The annotation files have the same structure as the schema files
and the entries which should get annotated are identified through hierarchy.

The additional information is provided in `annotations` arrays of annotation
objects. Each annotation object must contain exactly one of the following
properties:

- `text` - paragraph string
- `list` - array of list/paragraph strings
- `code` - path to a code snippet
- `image` - path to an image
- `hint` - hint string
- `note` - note string
- `warning` - warning string
- `version_added` - a boolean value indicating whether the specified API or property
is supported by Thunderbird, overriding automatically generated compat data from
the schema files (schemas read from mail/ default to `true`, schemas read from
browser/ and toolkit/ default to `false`), can also be a string with a version
number to override the automatically calculated first supporting version.

Annotation objects may also include `min_manifest_version` and `max_manifest_version`
properties to specify for which manifest version the annotated information is valid.

Manifest keys are annotated inside a `$extend: "WebExtensionManifest"` block of the
`manifest` namespace, like they are defined in the schema files. Besides `annotations`,
such a manifest key may have a `permissions` array of permission names, which states
that the key only takes effect if the add-on has at least one of them (the same meaning
as `permissions` of a namespace, function or event in the schema files). The schema
cannot express this for manifest keys. The names must be permissions known to the
manifest. `permissions` is not supported anywhere else:

```json
{
  "namespace": "manifest",
  "types": [
    {
      "$extend": "WebExtensionManifest",
      "properties": {
        "compose_scripts": {
          "permissions": ["compose"]
        }
      }
    }
  ]
}
```

Annotation objects may also include `min_strict_version` and `max_strict_version`
properties to specify for which Thunderbird versions the annotated information is
valid, for example for a behavior which changed in a release. Both are strings with
a Thunderbird major version number (like `"154"`) and include the specified version.

Annotation objects may also include a `description` string, which adds context
to the annotation for readers of the annotation file, for example why a
`version_added` value was chosen. It can be added to any annotation object and is
not used for the documentation.

```
{
  "version_added": "66",
  "description": "This is an enum which was added in Thunderbird 124 to explicitly spell out built-in commands, but as they are just strings they have been supported since Thunderbird 66."
}
```

Annotation `note` objects can include a boolean `bcd` property, to indicate that
the provided annotation should be added to the browser_compat_data [3] repository
(as `__compat.support.thunderbird.notes`).

The annotation files can also provide `enums` objects with `annotations` arrays
for the supported enum values.

Annotation objects can also be `additional_properties` objects, which provide
additional structured metadata which may be used for the documentation. The
following additional properties are supported:

- `readOnly` - a boolean value (`true`) on a `types.Setting` property, indicating
that this setting is read-only. Read-only settings will only document the `get()`
method, the `set()` and `clear()` methods will be omitted.

Entries can also have an `examples` array next to their `annotations` array. It has
the same shape as the `annotations` array and is rendered by the documentation
as a single collapsible section after the regular annotations. Its objects follow
the same rules as annotation objects (including the optional
`min_manifest_version`, `max_manifest_version`, `min_strict_version`,
`max_strict_version` and `description` properties), but
only `text`, `list`, `code`, `image`, `hint`, `note` and `warning` are allowed.
`version_added` and `additional_properties` are not supported, because they
describe the annotated entry and not an example.

Code snippets (`code` paths ending in `.js`) must start with a header comment,
which states the manifest version the snippet is written for, and nothing else:

```
/**
 * @manifest_version 3
 */
```

The snippets are printed as they are in the documentation, so what a snippet
does must be explained by `text` objects of the annotation referencing it and
not by comments in the snippet. The test verifies that all APIs used in a snippet
exist in the stated manifest version.

```
"examples": [
  { "text": "List the attachments, then fetch the first file:" },
  { "code": "examples/compose/getAttachmentFile.js" },
  { "hint": "The returned File object can be passed to FileReader." }
]
```

The annotation and example information is used by the webext-schema-generator [1], which is
providing a post-processed set of authoritative schema files for the Thunderbird
project at [2]. These files can be used as the single source of truth for the
WebExtension API documentation and consumers like TypeScript definition generators
or WebExtension linters.

[1] : https://github.com/thunderbird/webext-schemas-generator
[2] : https://github.com/thunderbird/webext-schemas
[3] : https://github.com/mdn/browser-compat-data/tree/main/webextensions

Example:

```
[
  {
    "namespace": "windows",
    "annotations": [
      {
        "note": "This API can be used with Thunderbird's main window and popup windows."
      }
    ],
    "types": [
      {
        "id": "WindowType",
        "enums": {
          "messageCompose": {
            "annotations": [
              {
                "text": "A non-modal stand-alone message compose window."
              }
            ]
          }
        }
      }
    ]
  }
]

```

## url-placeholders.json

List of URL placeholders and their correct URL entries. The placeholders can be
used in schemas files and annotation files through:

    $(url:<placeholder>)

or

    $(url:<placeholder>)[Title]

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Verifies that the WebExtension schema files and their annotation files follow
 * the conventions required by the documentation generator and by the schema
 * callback checks (see Bug 2088167).
 */

// Tags supported by Writer.convertMarkupToRst() of the webext-docs-generator.
const SUPPORTED_TAGS = new Set([
  "a",
  "b",
  "br",
  "code",
  "em",
  "li",
  "ol",
  "p",
  "permission",
  "strong",
  "ul",
  "var",
]);

// Annotation properties holding a string with markup.
const ANNOTATION_TEXT_KEYS = ["text", "note", "hint", "warning"];
const EXAMPLE_TEXT_KEYS = ANNOTATION_TEXT_KEYS;

// Properties of which an annotation object must contain exactly one.
const ANNOTATION_KEYS = [
  ...ANNOTATION_TEXT_KEYS,
  "list",
  "code",
  "image",
  "version_added",
  "additional_properties",
];
// Examples do not support version_added, which describes the annotated entry,
// and additional_properties, which are metadata of the annotated entry.
const EXAMPLE_KEYS = ANNOTATION_KEYS.filter(
  k => k != "version_added" && k != "additional_properties"
);

// Properties allowed in addition to the one property of an annotation object.
// A description is not used for the documentation, it adds context to the
// annotation for readers of the annotation file.
const ANNOTATION_MODIFIER_KEYS = [
  "min_manifest_version",
  "max_manifest_version",
  "min_strict_version",
  "max_strict_version",
  "bcd",
  "description",
];
const EXAMPLE_MODIFIER_KEYS = ANNOTATION_MODIFIER_KEYS;

const SCHEMAS_DIR = "../../schemas";
const ANNOTATIONS_DIR = "../../annotations";
const SNIPPETS_DIR = `${ANNOTATIONS_DIR}/includes`;

/**
 * Assert that there are no problems and list each problem on its own line, if
 * there are any.
 *
 * @param {string[]} problems
 */
function assertNoProblems(problems) {
  Assert.equal(
    problems.length,
    0,
    `Found ${problems.length} problem(s):\n  ${problems.join("\n  ")}\n`
  );
}

/**
 * Read a JSON file, which may contain //-style comment lines.
 *
 * @param {string} path - Absolute path of the file.
 * @returns {object}
 */
async function readJSON(path) {
  const text = await IOUtils.readUTF8(path);
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
}

/**
 * Get the sorted file names of all json files in the given directory.
 *
 * @param {string} dir - Directory relative to this test.
 * @returns {Promise<string[]>}
 */
async function getJsonFileNames(dir) {
  const children = await IOUtils.getChildren(do_get_file(dir).path);
  return children
    .filter(p => p.endsWith(".json"))
    .map(p => PathUtils.filename(p))
    .sort();
}

/**
 * Read all schema files and their annotation files (if any).
 *
 * @returns {Promise<Map<string, {schema: object[], annotations: object[]}>>}
 */
async function readAllFiles() {
  const files = new Map();
  for (const name of await getJsonFileNames(SCHEMAS_DIR)) {
    const schema = await readJSON(do_get_file(`${SCHEMAS_DIR}/${name}`).path);
    const annotationFile = do_get_file(`${ANNOTATIONS_DIR}/${name}`, true);
    const annotations = annotationFile.exists()
      ? await readJSON(annotationFile.path)
      : [];
    files.set(name, { schema, annotations });
  }
  return files;
}

/**
 * Return a suffix identifying a schema entry by its manifest version limits,
 * to be able to tell apart entries with the same name.
 *
 * @param {object} entry
 * @returns {string} Like ` [min_manifest_version: 3]`, or an empty string.
 */
function versionSuffix(entry) {
  const parts = ["min_manifest_version", "max_manifest_version"]
    .filter(key => key in entry)
    .map(key => `${key}: ${entry[key]}`);
  return parts.length ? ` [${parts.join(", ")}]` : "";
}

/**
 * Yield all functions of a namespace, including functions of types.
 *
 * @param {object} namespace
 * @yields {{func: object, name: string}}
 */
function* iterFunctions(namespace) {
  for (const func of namespace.functions ?? []) {
    yield { func, name: func.name };
  }
  for (const type of namespace.types ?? []) {
    for (const func of type.functions ?? []) {
      yield { func, name: `${type.id}.${func.name}` };
    }
  }
}

/**
 * Yield all strings with markup found in a schema or annotation tree.
 *
 * @param {object|Array} node
 * @param {string} where - Location used in problem messages.
 * @yields {{text: string, where: string}}
 */
function* iterTexts(node, where) {
  if (Array.isArray(node)) {
    for (const item of node) {
      yield* iterTexts(item, where);
    }
    return;
  }
  if (!node || typeof node != "object") {
    return;
  }
  const name = node.name ?? node.id ?? node.namespace;
  let here = where;
  if (name) {
    here = where ? `${where}.${name}` : name;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key == "description" && typeof value == "string") {
      yield { text: value, where: here };
    } else if (key == "annotations" || key == "examples") {
      const textKeys =
        key == "annotations" ? ANNOTATION_TEXT_KEYS : EXAMPLE_TEXT_KEYS;
      for (const annotation of value) {
        for (const textKey of textKeys) {
          if (typeof annotation[textKey] == "string") {
            yield { text: annotation[textKey], where: `${here} (${textKey})` };
          }
        }
        for (const entry of annotation.list ?? []) {
          yield { text: entry, where: `${here} (list)` };
        }
      }
    } else if (value && typeof value == "object") {
      yield* iterTexts(value, here);
    }
  }
}

/**
 * Run a check on all texts of all schema and annotation files and assert that
 * no problems are found.
 *
 * @param {Function} check - Takes a string and returns an array of problems.
 */
async function checkAllTexts(check) {
  const problems = [];
  for (const [name, { schema, annotations }] of await readAllFiles()) {
    for (const [kind, data] of [
      ["schemas", schema],
      ["annotations", annotations],
    ]) {
      for (const { text, where } of iterTexts(data, "")) {
        for (const problem of check(text)) {
          problems.push(`${kind}/${name}: ${where}: ${problem}`);
        }
      }
    }
  }
  assertNoProblems(problems);
}

add_task(async function test_no_line_breaks_and_note_prefix() {
  // A line break in the JSON strings is not rendered as such by the docs
  // generator.
  await checkAllTexts(text => {
    const problems = [];
    // The docs generator prints a line break as a literal "\n", which is used
    // intentionally inside <var> tags to document line break characters.
    if (text.replace(/<var>[^<]*<\/var>/g, "").includes("\n")) {
      problems.push("must not contain a line break");
    }
    if (/\bNote:/.test(text)) {
      problems.push("must not contain 'Note:', use a note annotation");
    }
    return problems;
  });
});

add_task(async function test_only_supported_html_tags() {
  await checkAllTexts(text => {
    const problems = [];
    // Literal text inside <var> tags may contain angle brackets, for example
    // mailbox strings like <var>Name <user@domain.org></var>.
    const markup = text.replace(/<var>.*?<\/var>/gs, "<var></var>");
    for (const [, tag] of markup.matchAll(/<\/?\s*([A-Za-z][A-Za-z0-9_-]*)/g)) {
      if (!SUPPORTED_TAGS.has(tag.toLowerCase())) {
        problems.push(`unsupported HTML tag <${tag}>`);
      }
    }
    if (/<a\b(?!\s+href=(["']).*?\1\s*>)/i.test(markup)) {
      problems.push('<a> must use the form <a href="...">');
    }
    return problems;
  });
});

/**
 * Yield all `annotations` and `examples` arrays found in a tree.
 *
 * @param {object|Array} node
 * @param {string} where - Location used in problem messages.
 * @yields {{key: string, items: Array, where: string}}
 */
function* iterAnnotationArrays(node, where) {
  if (Array.isArray(node)) {
    for (const item of node) {
      yield* iterAnnotationArrays(item, where);
    }
    return;
  }
  if (!node || typeof node != "object") {
    return;
  }
  const name = node.name ?? node.id ?? node.namespace;
  let here = where;
  if (name) {
    here = where ? `${where}.${name}` : name;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key == "annotations" || key == "examples") {
      yield { key, items: value, where: here };
    } else if (value && typeof value == "object") {
      yield* iterAnnotationArrays(value, here);
    }
  }
}

add_task(async function test_annotations_structure() {
  // `annotations` and `examples` are arrays of objects, each having exactly one
  // of the supported properties (see the README of the annotations folder).
  // This includes annotation files of APIs which have no schema file in this
  // directory.
  const problems = [];
  const files = [];
  for (const name of await getJsonFileNames(ANNOTATIONS_DIR)) {
    if (name != "url-placeholders.json") {
      const path = do_get_file(`${ANNOTATIONS_DIR}/${name}`).path;
      files.push([name, await readJSON(path)]);
    }
  }
  for (const [fileName, data] of files) {
    for (const { key, items, where } of iterAnnotationArrays(data, "")) {
      const prefix = `annotations/${fileName}: ${where} (${key})`;
      if (!Array.isArray(items) || !items.length) {
        problems.push(`${prefix}: must be a non-empty array`);
        continue;
      }
      const allowedKeys = key == "examples" ? EXAMPLE_KEYS : ANNOTATION_KEYS;
      const modifierKeys =
        key == "examples" ? EXAMPLE_MODIFIER_KEYS : ANNOTATION_MODIFIER_KEYS;
      for (const item of items) {
        const keys = Object.keys(item ?? {});
        if (keys.filter(k => allowedKeys.includes(k)).length != 1) {
          problems.push(
            `${prefix}: each object must contain exactly one of ${allowedKeys.join(", ")}`
          );
        }
        const unknown = keys.filter(
          k => !allowedKeys.includes(k) && !modifierKeys.includes(k)
        );
        if (unknown.length) {
          problems.push(
            `${prefix}: unsupported properties: ${unknown.join(", ")}`
          );
        }
        if (
          "list" in item &&
          !(
            Array.isArray(item.list) &&
            item.list.every(entry => typeof entry == "string")
          )
        ) {
          problems.push(`${prefix}: list must be an array of strings`);
        }
        for (const versionKey of ["min_strict_version", "max_strict_version"]) {
          if (
            versionKey in item &&
            !/^[1-9]\d*$/.test(String(item[versionKey]))
          ) {
            problems.push(
              `${prefix}: ${versionKey} must be a Thunderbird major version like "154"`
            );
          }
        }
        for (const fileKey of ["code", "image"]) {
          if (
            fileKey in item &&
            !do_get_file(`${ANNOTATIONS_DIR}/${item[fileKey]}`, true).exists()
          ) {
            problems.push(
              `${prefix}: missing ${fileKey} file ${item[fileKey]}`
            );
          }
        }
      }
    }
  }

  assertNoProblems(problems);
});

/**
 * Yield all objects which have a `permissions` property.
 *
 * @param {object|Array} node
 * @param {string} where - Location used in problem messages.
 * @yields {{node: object, where: string}}
 */
function* iterPermissionNodes(node, where) {
  if (!node || typeof node != "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      yield* iterPermissionNodes(item, where);
    }
    return;
  }
  const name = node.name ?? node.id ?? node.$extend ?? node.namespace;
  let here = where;
  if (name) {
    here = where ? `${where}.${name}` : name;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key == "permissions") {
      yield { node, where: here };
    } else {
      yield* iterPermissionNodes(value, here);
    }
  }
}

let schemaRoot;
let schemaExtension;

add_setup(async function setup_schema_root() {
  // The schemas are registered once an extension has been started.
  schemaExtension = ExtensionTestUtils.loadExtension({
    manifest: { manifest_version: 3 },
    background() {
      browser.test.sendMessage("started");
    },
  });
  // A failing test aborts the test file, the extension must be unloaded anyway.
  registerCleanupFunction(() => schemaExtension.unload());
  await schemaExtension.startup();
  await schemaExtension.awaitMessage("started");
  const { Schemas } = ChromeUtils.importESModule(
    "resource://gre/modules/Schemas.sys.mjs"
  );
  schemaRoot = Schemas.rootSchema;
});

/**
 * Get the names of all permissions known to the manifest, which are the string
 * enums of the permission types, each API extends with its own permissions.
 *
 * @returns {Set<string>}
 */
function getPermissionNames() {
  const names = new Set();
  const manifest = schemaRoot.get("manifest");
  for (const typeName of [
    "PermissionNoPrompt",
    "OptionalPermissionNoPrompt",
    "OptionalPermission",
  ]) {
    for (let type = manifest.get(typeName); type; type = type.fallbackEntry) {
      for (const choice of type.choices ?? []) {
        for (const name of choice.enumeration ?? []) {
          names.add(name);
        }
      }
    }
  }
  return names;
}

add_task(async function test_annotations_manifest_permissions() {
  // A manifest key (a property inside a $extend: "WebExtensionManifest" block)
  // may state the permissions it requires, as a non-empty array of strings.
  // The schema cannot express this for manifest keys. The permissions must be
  // known to the manifest. The property is not supported anywhere else in the
  // annotation files.
  const problems = [];
  const permissionNames = getPermissionNames();
  for (const name of await getJsonFileNames(ANNOTATIONS_DIR)) {
    if (name == "url-placeholders.json") {
      continue;
    }
    const data = await readJSON(do_get_file(`${ANNOTATIONS_DIR}/${name}`).path);
    const allowed = new Set();
    for (const namespace of data) {
      if (namespace.namespace != "manifest") {
        continue;
      }
      for (const type of namespace.types ?? []) {
        if (type.$extend == "WebExtensionManifest") {
          for (const property of Object.values(type.properties ?? {})) {
            allowed.add(property);
          }
        }
      }
    }
    for (const { node, where } of iterPermissionNodes(data, "")) {
      const prefix = `annotations/${name}: ${where}`;
      if (!allowed.has(node)) {
        problems.push(
          `${prefix}: permissions is only supported on the manifest keys of a "$extend": "WebExtensionManifest" block`
        );
      } else if (
        !Array.isArray(node.permissions) ||
        !node.permissions.length ||
        node.permissions.some(p => typeof p != "string" || !p)
      ) {
        problems.push(
          `${prefix}: permissions must be a non-empty array of permission names`
        );
      } else {
        for (const permission of node.permissions) {
          if (!permissionNames.has(permission)) {
            problems.push(`${prefix}: unknown permission ${permission}`);
          }
        }
      }
    }
  }
  assertNoProblems(problems);
});

add_task(async function test_async_functions_declare_callback() {
  // Async functions either use `"async": true`, which declares that they
  // resolve no value, or `"async": "<name>"` and a callback parameter of that
  // name, which declares what they resolve with (and which debug builds
  // verify). A callback which does not resolve a value (void callback) is only
  // allowed, if it has a description.
  const problems = [];
  for (const [fileName, { schema }] of await readAllFiles()) {
    for (const namespace of schema) {
      for (const { func, name } of iterFunctions(namespace)) {
        if (!func.async) {
          continue;
        }
        const where = `schemas/${fileName}: ${namespace.namespace}.${name}${versionSuffix(func)}`;
        const callbackName = func.async === true ? "callback" : func.async;
        const callbacks = (func.parameters ?? []).filter(
          p => p.type == "function" && p.name == callbackName
        );
        if (func.async === true) {
          if (callbacks.length) {
            problems.push(
              `${where}: "async": true must not declare a callback parameter, use "async": "callback" if it resolves a value`
            );
          }
        } else if (!callbacks.length) {
          problems.push(
            `${where}: "async" has no matching callback parameter, add one or use "async": true`
          );
        } else if (
          !callbacks[0].parameters?.length &&
          !callbacks[0].description
        ) {
          problems.push(
            `${where}: void callback without description, replace by "async": true and remove the callback parameter, or add a description to the callback`
          );
        }
      }
    }
  }
  assertNoProblems(problems);
});

/**
 * Get the relative paths of all JavaScript files below a directory, sorted.
 *
 * @param {nsIFile} dir
 * @param {string} prefix
 * @returns {string[]}
 */
function getSnippetNames(dir, prefix = "") {
  const names = [];
  for (const file of dir.directoryEntries) {
    const name = `${prefix}${file.leafName}`;
    if (file.isDirectory()) {
      names.push(...getSnippetNames(file, `${name}/`));
    } else if (name.endsWith(".js")) {
      names.push(name);
    }
  }
  return names.sort();
}

/**
 * Yield all `code` paths of the annotation objects found in a tree.
 *
 * @param {object|Array} node
 * @yields {string}
 */
function* iterCodePaths(node) {
  if (Array.isArray(node)) {
    for (const item of node) {
      yield* iterCodePaths(item);
    }
  } else if (node && typeof node == "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key == "code" && typeof value == "string") {
        yield value;
      } else {
        yield* iterCodePaths(value);
      }
    }
  }
}

add_task(async function test_snippets_are_referenced() {
  // A code snippet which is not referenced by an annotation is never shown in
  // the documentation.
  const referenced = new Set();
  for (const name of await getJsonFileNames(ANNOTATIONS_DIR)) {
    const path = do_get_file(`${ANNOTATIONS_DIR}/${name}`).path;
    for (const codePath of iterCodePaths(await readJSON(path))) {
      referenced.add(codePath);
    }
  }
  const problems = getSnippetNames(do_get_file(SNIPPETS_DIR))
    .filter(name => !referenced.has(`includes/${name}`))
    .map(name => `includes/${name}: is not referenced by an annotation`);
  assertNoProblems(problems);
});

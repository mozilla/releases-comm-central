/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const parser = Cc["@mozilla.org/parserutils;1"].getService(Ci.nsIParserUtils);

const lazy = {};
ChromeUtils.defineLazyGetter(
  lazy,
  "l10n",
  () => new Localization(["messenger/calendarDialog.ftl"], true)
);

const CONFERENCE_DIVIDER = "────────────────────";
const CONFERENCE_TEXT_PROPERTY = "X-MOZ-CONFERENCE-DESCRIPTION";
const CONFERENCE_HTML_START = "<!-- calendar conference details -->";
const CONFERENCE_HTML_END = "<!-- /calendar conference details -->";
const CONFERENCE_HTML_PATTERN = new RegExp(
  `${CONFERENCE_HTML_START}[\\s\\S]*?${CONFERENCE_HTML_END}`,
  "g"
);
const DESCRIPTION_HTML_PREFIX = "data:text/html,";

/**
 * Returns sanitized description markup with inline formatting.
 *
 * @param {string} html - The description HTML.
 * @param {Document} doc - The document that will receive the fragment.
 * @returns {DocumentFragment} The sanitized description.
 */
export function parseDescriptionHTML(html, doc) {
  const fragment = parser.parseFragment(
    html,
    parser.SanitizerDropForms |
      parser.SanitizerDropMedia |
      parser.SanitizerAllowStyle,
    false,
    null,
    doc.createElement("div")
  );

  // Remove stylesheets so description rules cannot style the editor controls.
  for (const style of fragment.querySelectorAll("style")) {
    style.remove();
  }

  return fragment;
}

/**
 * Returns the link address if the HTML sanitizer keeps it.
 *
 * @param {string} value - The address entered in the link form.
 * @returns {string} The accepted address, or an empty string.
 */
export function descriptionLinkURL(value) {
  const address = value.trim();

  if (!address) {
    return "";
  }

  const doc = new DOMParser().parseFromString("", "text/html");
  const link = doc.createElement("a");

  link.setAttribute("href", address);

  return (
    parseDescriptionHTML(link.outerHTML, doc).firstElementChild?.getAttribute(
      "href"
    ) ?? ""
  );
}

/**
 * Returns the stored HTML description, or an empty string if the event has no
 * decodable HTML description.
 *
 * @param {calIEvent} event - The saved event.
 * @returns {string} The formatted description.
 */
function getStoredDescriptionHTML(event) {
  const alternateDescription = event.getPropertyParameter(
    "DESCRIPTION",
    "ALTREP"
  );

  if (alternateDescription?.startsWith(DESCRIPTION_HTML_PREFIX)) {
    try {
      return decodeURIComponent(
        alternateDescription.slice(DESCRIPTION_HTML_PREFIX.length)
      );
    } catch {
      // Use DESCRIPTION when the ALTREP value cannot be decoded.
    }
  }

  return "";
}

/**
 * Returns the plain description without the last generated join section.
 *
 * @param {calIEvent} event - The saved event.
 * @returns {string} The organizer's description text.
 */
function descriptionTextWithoutConference(event) {
  const text = event.descriptionText ?? "";
  const section = event.getProperty(CONFERENCE_TEXT_PROPERTY);

  if (
    typeof section != "string" ||
    !section.startsWith(`${CONFERENCE_DIVIDER}\n`)
  ) {
    return text;
  }

  // Use the exact saved text so a change of language or conference links
  // does not affect the match. The organizer may also have copied the section
  // into their notes, so remove only the last complete match.
  const pattern = new RegExp(
    `(?:^|\\n\\n)${RegExp.escape(section)}(?=\\n|$)`,
    "g"
  );
  const match = [...text.matchAll(pattern)].at(-1);

  if (!match) {
    return text;
  }

  return text.slice(0, match.index) + text.slice(match.index + match[0].length);
}

/**
 * Returns the HTML string to store in the draft. Excludes the generated
 * conference details, which Save adds from the event's conference properties.
 * If the stored HTML has no text after sanitizing, uses the plain description.
 *
 * @param {calIEvent} event - The saved event.
 * @returns {string} Safe HTML for the draft.
 */
export function descriptionFromSource(event) {
  const html = getStoredDescriptionHTML(event).replace(
    CONFERENCE_HTML_PATTERN,
    ""
  );
  const text = descriptionTextWithoutConference(event);
  const doc = new DOMParser().parseFromString("", "text/html");

  if (html) {
    const fragment = parseDescriptionHTML(html, doc);

    if (fragment.textContent.trim()) {
      doc.body.append(fragment);

      return doc.body.innerHTML;
    }
  }

  doc.body.textContent = text;

  return doc.body.innerHTML.replace(/\r?\n/g, "<br>");
}

/**
 * Returns the plain-text and HTML sections for the event's attendee join links.
 * Excludes private moderator links and preserves the order of the remaining
 * conference properties.
 *
 * @param {calIEvent} event - The event with the final conference properties.
 * @returns {{text: string, html: string}} The sections, both empty if there are
 *   no attendee join links.
 */
function conferenceDescription(event) {
  const links = [];

  for (const property of event.getIcalProperties("CONFERENCE")) {
    const features = String(property.getParameter("FEATURE") ?? "").split(",");
    const url = property.value?.trim() ?? "";
    const isModerator = features.some(
      feature => feature.trim().toUpperCase() == "MODERATOR"
    );

    if (isModerator || !URL.canParse(url) || /[\r\n]/.test(url)) {
      continue;
    }

    const label = String(property.getParameter("LABEL") ?? "").replace(
      /[\r\n]+/g,
      " "
    );
    links.push({ label, url });
  }

  if (!links.length) {
    return { text: "", html: "" };
  }

  const title = lazy.l10n.formatValueSync(
    "calendar-event-conference-join-details"
  );
  const lines = [CONFERENCE_DIVIDER, title];
  const doc = new DOMParser().parseFromString("", "text/html");
  const section = doc.createElement("div");
  section.append(CONFERENCE_DIVIDER, doc.createElement("br"), title);

  for (const { label, url } of links) {
    section.append(doc.createElement("br"));
    if (label) {
      section.append(`${label}: `);
    }

    const address = descriptionLinkURL(url);
    if (address) {
      const link = doc.createElement("a");
      link.setAttribute("href", address);
      link.textContent = url;
      section.append(link);
    } else {
      section.append(url);
    }

    lines.push(label ? `${label}: ${url}` : url);
  }

  section.append(doc.createElement("br"), CONFERENCE_DIVIDER);
  lines.push(CONFERENCE_DIVIDER);

  return {
    text: lines.join("\n"),
    html: CONFERENCE_HTML_START + section.outerHTML + CONFERENCE_HTML_END,
  };
}

/**
 * Replaces the generated conference section in the saved description. Keeps
 * the original plain text and any formatted description independently.
 *
 * @param {calIEvent} event - The mutable event after the fields are saved.
 */
export function updateConferenceDescription(event) {
  const oldText = event.descriptionText ?? "";
  const oldHTML = getStoredDescriptionHTML(event);
  const oldSection = event.getProperty(CONFERENCE_TEXT_PROPERTY) ?? "";
  let text = descriptionTextWithoutConference(event);
  let html = oldHTML.replace(CONFERENCE_HTML_PATTERN, "");
  const section = conferenceDescription(event);

  if (section.text) {
    text = text ? `${text}\n\n${section.text}` : section.text;
    if (html) {
      html += section.html;
    }
  }

  if (text == oldText && html == oldHTML && section.text == oldSection) {
    return;
  }

  // Keep the exact plain-text join addresses even when HTML has links.
  event.setProperty("DESCRIPTION", text);
  if (oldHTML && text) {
    event.setPropertyParameter(
      "DESCRIPTION",
      "ALTREP",
      html ? DESCRIPTION_HTML_PREFIX + encodeURIComponent(html) : null
    );
  }

  // Keep the exact generated lines so Save can find them even when the
  // organizer's notes also contain the divider or a join URL.
  if (section.text) {
    event.setProperty(CONFERENCE_TEXT_PROPERTY, section.text);
    event.setPropertyParameter(CONFERENCE_TEXT_PROPERTY, "VALUE", "TEXT");
  } else {
    event.deleteProperty(CONFERENCE_TEXT_PROPERTY);
  }
}

/**
 * Converts description markup to plain text and preserves preformatted lines.
 *
 * @param {string} html - The description HTML.
 * @returns {string} The plain-text description.
 */
export function descriptionToPlainText(html) {
  const flags =
    Ci.nsIDocumentEncoder.OutputDropInvisibleBreak |
    Ci.nsIDocumentEncoder.OutputLFLineBreak |
    Ci.nsIDocumentEncoder.OutputPreformatted;

  return parser.convertToPlainText(html, flags, 0);
}

/**
 * Stores the description as plain text when the markup can be dropped. If
 * formatting must be kept, the HTML setter also writes the plain fallback.
 *
 * @param {calIEvent} event - The event being saved.
 * @param {string} [html=""] - The final editor document.
 */
export function applyDescription(event, html = "") {
  const doc = new DOMParser().parseFromString("", "text/html");
  const compose = Cc["@mozilla.org/messengercompose/compose;1"].createInstance(
    Ci.nsIMsgCompose
  );

  doc.body.append(parseDescriptionHTML(html, doc));

  // The editor supplies the organizer's text. A copy of the old join section
  // in that text belongs to the organizer too.
  if (event.hasProperty(CONFERENCE_TEXT_PROPERTY)) {
    event.deleteProperty(CONFERENCE_TEXT_PROPERTY);
  }

  if (compose.nodeTreeConvertible(doc.body) != Ci.nsIMsgCompConvertible.Plain) {
    event.descriptionHTML = doc.body.innerHTML;

    return;
  }

  event.descriptionText = descriptionToPlainText(doc.body.innerHTML);
}

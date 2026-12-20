/**
 * @manifest_version 3
 */
// ical.min.js is the ical.js library (https://www.npmjs.com/package/ical.js), which
// parses and creates vCards. It is not part of Thunderbird and has to be bundled
// with the add-on.
import ICAL from "./ical.min.js";

// Registering the listener adds a read-only address book, which answers the
// search requests of the user.
messenger.addressBooks.provider.onSearchRequest.addListener(
  async (node, searchString, query) => {
    const response = await fetch(
      "https://people.acme.com/?query=" + encodeURIComponent(searchString ?? "")
    );
    const json = await response.json();
    return {
      isCompleteResult: true,
      // Return an array of vCards as results.
      results: json.map(contact => {
        const vCard = new ICAL.Component("vcard");
        vCard.addPropertyWithValue("version", "4.0");
        vCard.addPropertyWithValue("fn", contact.name);
        vCard.addPropertyWithValue("email", contact.email);
        return vCard.toString();
      }),
    };
  },
  {
    addressBookName: "ACME employees",
    isSecure: true,
  }
);

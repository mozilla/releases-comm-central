/**
 * @manifest_version 3
 */
// ical.min.js is the ical.js library (https://www.npmjs.com/package/ical.js), which
// parses and creates vCards. It is not part of Thunderbird and has to be bundled
// with the add-on.
import ICAL from "./ical.min.js";

async function addNoteToContacts(searchString, note) {
  // Search the writable address books.
  const contacts = await messenger.addressBooks.contacts.query({
    searchString,
    includeReadOnly: false,
  });
  for (const contact of contacts) {
    const vCard = new ICAL.Component(ICAL.parse(contact.vCard));
    // Replace an existing note.
    vCard.removeAllProperties("note");
    vCard.addPropertyWithValue("note", note);
    await messenger.addressBooks.contacts.update(contact.id, vCard.toString());
  }
  return contacts.length;
}

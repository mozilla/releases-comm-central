/**
 * @manifest_version 2
 */
async function addNoteToContacts(searchString, note) {
  // Search the writable address books.
  const contacts = await messenger.contacts.quickSearch({
    searchString,
    includeReadOnly: false,
  });
  for (const contact of contacts) {
    // Notes is the legacy property for the note of a contact.
    await messenger.contacts.update(contact.id, { Notes: note });
  }
  return contacts.length;
}

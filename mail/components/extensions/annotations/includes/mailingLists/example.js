/**
 * @manifest_version 3
 */
// ical.min.js is the ical.js library (https://www.npmjs.com/package/ical.js), which
// parses and creates vCards. It is not part of Thunderbird and has to be bundled
// with the add-on.
import ICAL from "./ical.min.js";

// Read the email addresses of a contact from its vCard.
function getEmails(contact) {
  return new ICAL.Component(ICAL.parse(contact.vCard))
    .getAllProperties("email")
    .map(property => property.getFirstValue());
}

async function createDomainList(addressBookId, name, domain) {
  const listId = await messenger.addressBooks.mailingLists.create(
    addressBookId,
    { name }
  );

  // The search finds contacts with the domain somewhere in their fields, the
  // email addresses are checked afterwards.
  const contacts = await messenger.addressBooks.contacts.query({
    parentId: addressBookId,
    searchString: `@${domain}`,
  });
  for (const contact of contacts) {
    if (getEmails(contact).some(email => email.endsWith(`@${domain}`))) {
      await messenger.addressBooks.mailingLists.addMember(listId, contact.id);
    }
  }
  return messenger.addressBooks.mailingLists.listMembers(listId);
}

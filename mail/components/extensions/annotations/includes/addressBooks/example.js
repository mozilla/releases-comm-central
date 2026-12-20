/**
 * @manifest_version 3
 */
// ical.min.js is the ical.js library (https://www.npmjs.com/package/ical.js), which
// parses and creates vCards. It is not part of Thunderbird and has to be bundled
// with the add-on.
import ICAL from "./ical.min.js";

async function createAddressBook(name, people) {
  const id = await messenger.addressBooks.create({ name });
  for (const person of people) {
    // Build the vCard of the contact.
    const vCard = new ICAL.Component("vcard");
    vCard.addPropertyWithValue("version", "4.0");
    vCard.addPropertyWithValue("fn", person.name);
    vCard.addPropertyWithValue("email", person.email);
    await messenger.addressBooks.contacts.create(id, vCard.toString());
  }
  await messenger.addressBooks.openUI();
  // Return the address book including its contacts.
  return messenger.addressBooks.get(id, true);
}

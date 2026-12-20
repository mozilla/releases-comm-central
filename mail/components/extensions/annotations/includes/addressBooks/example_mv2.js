/**
 * @manifest_version 2
 */
async function createAddressBook(name, people) {
  const id = await messenger.addressBooks.create({ name });
  for (const person of people) {
    // Create the contact from its properties.
    await messenger.contacts.create(id, {
      DisplayName: person.name,
      PrimaryEmail: person.email,
    });
  }
  await messenger.addressBooks.openUI();
  // Return the address book including its contacts.
  return messenger.addressBooks.get(id, true);
}

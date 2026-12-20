/**
 * @manifest_version 2
 */
async function createDomainList(addressBookId, name, domain) {
  const listId = await messenger.mailingLists.create(addressBookId, { name });

  // The search finds contacts with the domain somewhere in their fields, the
  // email addresses are checked afterwards.
  const contacts = await messenger.contacts.quickSearch(
    addressBookId,
    `@${domain}`
  );
  for (const contact of contacts) {
    // The legacy properties for the email addresses.
    const { PrimaryEmail, SecondEmail } = contact.properties;
    if ([PrimaryEmail, SecondEmail].some(e => e?.endsWith(`@${domain}`))) {
      await messenger.mailingLists.addMember(listId, contact.id);
    }
  }
  return messenger.mailingLists.listMembers(listId);
}

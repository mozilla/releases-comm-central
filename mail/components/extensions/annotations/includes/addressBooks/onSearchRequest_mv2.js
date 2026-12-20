/**
 * @manifest_version 2
 */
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
      // Return an array of contact properties as results.
      results: json.map(contact => ({
        DisplayName: contact.name,
        PrimaryEmail: contact.email,
      })),
    };
  },
  {
    addressBookName: "ACME employees",
    isSecure: true,
  }
);

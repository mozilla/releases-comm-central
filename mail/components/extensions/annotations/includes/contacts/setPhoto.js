/**
 * @manifest_version 3
 */
async function setPhotoFromUrl(contactId, url) {
  const response = await fetch(url);
  const blob = await response.blob();
  // setPhoto() requires a File, a Blob is not accepted.
  const file = new File([blob], "photo", { type: blob.type });
  await messenger.addressBooks.contacts.setPhoto(contactId, file);

  // The photo is returned as a File, or null if there is no photo.
  return messenger.addressBooks.contacts.getPhoto(contactId);
}

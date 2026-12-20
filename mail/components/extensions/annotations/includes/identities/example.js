/**
 * @manifest_version 3
 */
async function addDefaultIdentity(accountId, name, email) {
  const identity = await messenger.identities.create(accountId, {
    name,
    email,
    label: "Work",
  });
  // Make the new identity the default of the account.
  await messenger.identities.setDefault(accountId, identity.id);
  return messenger.identities.getDefault(accountId);
}

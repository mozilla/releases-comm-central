/**
 * @manifest_version 3
 */
async function tagNewsletters(author) {
  // Look for an existing tag first, its key may differ from the one we would
  // create, and messages must be updated with the key of the tag.
  const tags = await messenger.messages.tags.list();
  const existingTag = tags.find(
    tag => tag.tag == "Newsletter" || tag.key == "newsletter"
  );
  const key = existingTag?.key ?? "newsletter";
  if (!existingTag) {
    await messenger.messages.tags.create(key, "Newsletter", "#2e7d32");
  }

  // Tag all messages of the author which do not have the tag yet.
  let page = await messenger.messages.query({ author });
  while (page) {
    for (const message of page.messages) {
      if (!message.tags.includes(key)) {
        await messenger.messages.update(message.id, {
          tags: [...message.tags, key],
        });
      }
    }
    // A query may return its result in multiple pages.
    page = page.id ? await messenger.messages.continueList(page.id) : null;
  }
}

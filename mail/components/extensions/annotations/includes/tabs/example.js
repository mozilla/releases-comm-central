/**
 * @manifest_version 3
 */
async function openOrActivate(url) {
  const [existing] = await messenger.tabs.query({ url });
  if (existing) {
    // Switch to the tab and bring its window to the front.
    await messenger.tabs.update(existing.id, { active: true });
    await messenger.windows.update(existing.windowId, { focused: true });
    return existing;
  }
  return messenger.tabs.create({ url });
}

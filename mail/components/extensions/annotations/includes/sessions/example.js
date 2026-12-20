/**
 * @manifest_version 3
 */
async function openMarkedTab(url, source) {
  const tab = await messenger.tabs.create({ url });
  // The value is stored with the tab.
  await messenger.sessions.setTabValue(tab.id, "source", source);
  return tab;
}

// The id of a tab changes after a restart, its stored values are restored.
async function findTabsBySource(source) {
  const tabs = await messenger.tabs.query({});
  const values = await Promise.all(
    tabs.map(tab => messenger.sessions.getTabValue(tab.id, "source"))
  );
  return tabs.filter((tab, index) => values[index] == source);
}

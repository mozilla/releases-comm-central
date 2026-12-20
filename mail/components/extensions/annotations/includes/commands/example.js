/**
 * @manifest_version 3
 */
async function showShortcut(shortcut) {
  await messenger.action.setTitle({
    title: shortcut ? `Toggle feature (${shortcut})` : "Toggle feature",
  });
}

messenger.commands.onCommand.addListener(async name => {
  if (name == "toggle-feature") {
    // Survives the suspension of the background page, but not a restart.
    const { enabled = false } = await messenger.storage.session.get("enabled");
    await messenger.storage.session.set({ enabled: !enabled });
    // enabled is the state before the toggle.
    await messenger.action.setBadgeText({ text: enabled ? null : "on" });
  }
});

messenger.commands.onChanged.addListener(({ name, newShortcut }) => {
  if (name == "toggle-feature") {
    showShortcut(newShortcut);
  }
});

// The user may have changed the shortcut.
async function init() {
  const commands = await messenger.commands.getAll();
  await showShortcut(commands.find(c => c.name == "toggle-feature")?.shortcut);
}
init();

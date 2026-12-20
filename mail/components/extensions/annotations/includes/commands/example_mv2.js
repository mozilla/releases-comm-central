/**
 * @manifest_version 2
 */
let enabled = false;

async function showShortcut(shortcut) {
  await messenger.browserAction.setTitle({
    title: shortcut ? `Toggle feature (${shortcut})` : "Toggle feature",
  });
}

messenger.commands.onCommand.addListener(async name => {
  if (name == "toggle-feature") {
    enabled = !enabled;
    await messenger.browserAction.setBadgeText({ text: enabled ? "on" : null });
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

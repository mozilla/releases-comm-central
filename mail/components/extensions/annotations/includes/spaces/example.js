/**
 * @manifest_version 3
 */
async function ensureDashboard() {
  // Space names are not unique, so look for an existing space first.
  const [existing] = await messenger.spaces.query({ name: "dashboard" });
  return (
    existing ??
    messenger.spaces.create(
      "dashboard",
      messenger.runtime.getURL("dashboard.html"),
      { title: "Dashboard", defaultIcons: "icons/dashboard.svg" }
    )
  );
}

messenger.action.onClicked.addListener(async () => {
  const space = await ensureDashboard();
  await messenger.spaces.open(space.id);
});

async function init() {
  // The flag is cleared by a restart, but survives the suspension of the
  // background page. Only after a restart the space has to be created.
  const { started } = await messenger.storage.session.get("started");
  if (started) {
    return;
  }
  await messenger.storage.session.set({ started: true });
  await ensureDashboard();
}
init();

/**
 * @manifest_version 2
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

messenger.browserAction.onClicked.addListener(async () => {
  const space = await ensureDashboard();
  await messenger.spaces.open(space.id);
});
ensureDashboard();

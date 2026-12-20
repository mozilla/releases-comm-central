/**
 * @manifest_version 3
 */
messenger.windows.onCreated.addListener(async window => {
  // Only compose windows get their own theme.
  if (window.type != "messageCompose") {
    return;
  }
  await messenger.theme.update(window.id, {
    // Only the color of the toolbar icons is changed.
    colors: {
      icons: "#d70022",
    },
  });
});

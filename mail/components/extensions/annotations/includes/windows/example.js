/**
 * @manifest_version 3
 */
messenger.windows.onFocusChanged.addListener(async windowId => {
  const { popupId } = await messenger.storage.session.get("popupId");
  // WINDOW_ID_NONE is reported while Thunderbird as a whole has no focus.
  if (
    popupId == null ||
    windowId == messenger.windows.WINDOW_ID_NONE ||
    windowId == popupId
  ) {
    return;
  }
  await messenger.storage.session.remove("popupId");
  await messenger.windows.remove(popupId);
});

messenger.windows.onRemoved.addListener(async windowId => {
  const { popupId } = await messenger.storage.session.get("popupId");
  if (windowId == popupId) {
    await messenger.storage.session.remove("popupId");
  }
});

async function showPopup() {
  // Place the popup over the right edge of the window which has the focus.
  const parent = await messenger.windows.getLastFocused();
  const popup = await messenger.windows.create({
    url: messenger.runtime.getURL("popup.html"),
    type: "popup",
    width: 400,
    height: 300,
    left: parent.left + parent.width - 420,
    top: parent.top + 80,
  });
  // Survives the suspension of the background page.
  await messenger.storage.session.set({ popupId: popup.id });
}
messenger.action.onClicked.addListener(showPopup);

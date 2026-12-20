/**
 * @manifest_version 2
 */
let popupId = null;

messenger.windows.onFocusChanged.addListener(async windowId => {
  // WINDOW_ID_NONE is reported while Thunderbird as a whole has no focus.
  if (
    popupId == null ||
    windowId == messenger.windows.WINDOW_ID_NONE ||
    windowId == popupId
  ) {
    return;
  }
  const id = popupId;
  popupId = null;
  await messenger.windows.remove(id);
});

messenger.windows.onRemoved.addListener(windowId => {
  if (windowId == popupId) {
    popupId = null;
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
  popupId = popup.id;
}
messenger.browserAction.onClicked.addListener(showPopup);

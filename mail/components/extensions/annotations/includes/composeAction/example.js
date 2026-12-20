/**
 * @manifest_version 3
 */
async function updateButton(tab, state) {
  const { id: tabId } = tab;
  await messenger.composeAction.setBadgeText({
    tabId,
    text: state.canSendNow ? null : "!",
  });
  await messenger.composeAction.setBadgeBackgroundColor({
    tabId,
    color: "#d70022",
  });
  await messenger.composeAction.setPopup({
    tabId,
    popup: state.canSendNow ? null : "popup/cannot_send.html",
  });
}

// Mark the button while the message cannot be sent.
messenger.compose.onComposeStateChanged.addListener(updateButton);

// The event only fires on changes, so initialize newly opened compose windows.
messenger.tabs.onCreated.addListener(async tab => {
  if (tab.type == "messageCompose") {
    updateButton(tab, await messenger.compose.getComposeState(tab.id));
  }
});

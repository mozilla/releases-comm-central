/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Test menu icon sources (relative, remote, data:, blob:) in WebExtension
// action button menus across all hosting documents, and verify that data: and
// blob: icons are not blocked by Content Security Policy.

"use strict";

// Load subscript shared with all menu tests.
Services.scriptloader.loadSubScript(
  new URL("head_menus.js", gTestPath).href,
  this
);

const ENCODED_IMAGE_DATA =
  "iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAAC4klEQVRYhdWXLWzbQBSADQtDAwsHC1tUhUxqfL67lk2tdn+OJg0ODU0rLByqgqINBY6tmlbn7LMTJ5FaFVVBk1G0oUGjG2jT2Y7jxmmcbU/6iJ+f36fz+e5sGP9riCGm9hB37RG+scd4Yo/wsDXCZyIE2xuXsce4bY+wXkAsQtzYmExrfFgvkJkRbkzo1ehoxx5iXcgI/9iYUGt8WH9MqDXEcmNChmEYrRCf2SHWeYgQx3x0tLNRIeKQLTtEFyJEep4NTuhk8BC+yMrwEE3+iozo42d8gK7FAOkMsRiiN8QhW2ttSK5QTfRRV4QoymVeJMvPvDp7gCZigD613MN6yRFA3SWarow9QB9LCfG+NeF9qCtjAKOSQjCqVKhfVsiHEQ+grgx/lRGqUihAc1uL8EFD+KCRO+GrF4J61phcoRoPoEzkYhZYpykh5sMb7kOdIeY+jHKur4QI4Feh4AFX1nVeLxrAvQchGsBz5ls6wa2QdwcvIcE2863bTH79KOvsz/uUYJsp+J0pSzNlDckVqqVGUAF+n6uS7txcOl6wot4JVy70ufDLy4pWLUQVPE81pRI0mGe9oxLMHSeohHvMs/STUNaUK6vDPCvOyxMFDx4achehRDJmHnydnkPww5OFfLxrGIZBFDyYl4LpMzlTQFIP6AQx86w2UeYBccFpJrcKv5L9eGDtUAU6RIELqsB74uynjy/UBRF1gS5BTFxwQT1wTiXoUg9MH7m/3NZRRoi5IJytUbMgzv4Wc832+oQkiKgEehmyMkkpKsFkQV11QsRJL5rJYBLItQgRaUZEmnoZXsomz3vGiWw+I9KMF9SVFOqZEemZekli1jN3U/UOqhHHvC6oWWGElhfSpGdOk6+O9prdwvtLj5BjRsQxdRnot+Zeifpy/2/0stktKTRNLmbk0mwXyl8253fyojj+8rxOHNAhjjm5n0/5OOCGOKBzkrMO0Z75lvSAzKlrF32Z/3z8BqLAn+yMV7VhAAAAAElFTkSuQmCC";

function imageBufferFromDataURI(encodedImageData) {
  const decodedImageData = atob(encodedImageData);
  return Uint8Array.from(decodedImageData, byte => byte.charCodeAt(0)).buffer;
}

let gAccount, gMessage;

add_setup(async () => {
  gAccount = createAccount();
  addIdentity(gAccount);
  const [folder] = gAccount.incomingServer.rootFolder.subFolders;
  await createMessages(folder, {
    count: 1,
    body: {
      contentType: "text/html",
      body: await IOUtils.readUTF8(getTestFilePath("data/content.html")),
    },
  });
  gMessage = [...folder.messages][0];

  const about3Pane = document.getElementById("tabmail").currentAbout3Pane;
  about3Pane.restoreState({
    folderPaneVisible: true,
    folderURI: folder.URI,
    messagePaneVisible: true,
  });
  about3Pane.threadTree.selectedIndex = 0;
  await awaitBrowserLoaded(
    about3Pane.messageBrowser.contentWindow.getMessagePaneBrowser()
  );
});

async function subtest_action_menu_icons(
  testWindow,
  elementSelector,
  context,
  manifest,
  description
) {
  info(`Testing menu icons: ${description}`);

  const extension = ExtensionTestUtils.loadExtension({
    manifest: {
      manifest_version: 3,
      browser_specific_settings: {
        gecko: { id: "menus-icons@mochi.test" },
      },
      permissions: ["menus"],
      ...manifest,
    },
    files: {
      "icon.png": imageBufferFromDataURI(ENCODED_IMAGE_DATA),
    },
    background() {
      async function run() {
        // Create blob: and data: URLs from the bundled icon.
        const response = await fetch(browser.runtime.getURL("icon.png"));
        const blob = await response.blob();
        const blobIcon = URL.createObjectURL(blob);
        const dataIcon = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });

        const REMOTE_ICON =
          "http://mochi.test:8888/browser/comm/mail/components/extensions/test/browser/data/tb-logo.png";

        const contexts = [
          "action_menu",
          "message_display_action_menu",
          "compose_action_menu",
        ];

        for (const menuContext of contexts) {
          await new Promise(resolve =>
            browser.menus.create(
              {
                id: `relative_${menuContext}`,
                title: `Relative icon (${menuContext})`,
                contexts: [menuContext],
                icons: "icon.png",
              },
              resolve
            )
          );
          await new Promise(resolve =>
            browser.menus.create(
              {
                id: `remote_${menuContext}`,
                title: `Remote icon (${menuContext})`,
                contexts: [menuContext],
                icons: REMOTE_ICON,
              },
              resolve
            )
          );
          await new Promise(resolve =>
            browser.menus.create(
              {
                id: `data_${menuContext}`,
                title: `Data icon (${menuContext})`,
                contexts: [menuContext],
                icons: dataIcon,
              },
              resolve
            )
          );
          await new Promise(resolve =>
            browser.menus.create(
              {
                id: `blob_${menuContext}`,
                title: `Blob icon (${menuContext})`,
                contexts: [menuContext],
                icons: blobIcon,
              },
              resolve
            )
          );
        }

        browser.test.sendMessage("menus-created");
      }
      run();
    },
    useAddonManager: "temporary",
  });

  const remoteIconsLoaded = waitForRemoteIconsOnStartup(
    "menus-icons@mochi.test",
    [
      "remote_action_menu",
      "remote_message_display_action_menu",
      "remote_compose_action_menu",
    ]
  );
  await extension.startup();
  await extension.awaitMessage("menus-created");
  await remoteIconsLoaded;

  const element = testWindow.document.querySelector(elementSelector);
  Assert.ok(element, `Action button should exist: ${elementSelector}`);
  const menu = element.querySelector("menupopup");
  Assert.ok(menu, "menupopup should exist in action button");

  // Collect CSP violations during the test.
  const ownerDoc = menu.ownerDocument;
  const cspViolations = [];
  const cspListener = event => {
    cspViolations.push({
      violatedDirective: event.violatedDirective,
      blockedURI: event.blockedURI,
    });
  };
  ownerDoc.addEventListener("securitypolicyviolation", cspListener);

  try {
    await openMenuPopup(menu, element);

    // Check icon which was specified as a relative url.
    const relativeItem = menu.querySelector(
      `#menus-icons_mochi_test-menuitem-_relative_${context}`
    );
    Assert.ok(
      relativeItem,
      `Menu item with relative icon should exist for ${context}`
    );
    Assert.equal(
      relativeItem.image,
      `moz-extension://${extension.uuid}/icon.png`,
      `Relative icon should be resolved correctly for ${context}`
    );

    // Check icon which was specified as a remote url. Remote icons are
    // converted to data: URLs by the framework.
    const remoteItem = menu.querySelector(
      `#menus-icons_mochi_test-menuitem-_remote_${context}`
    );
    Assert.ok(
      remoteItem,
      `Menu item with remote icon should exist for ${context}`
    );
    Assert.ok(
      remoteItem.image.startsWith("data:image/png;base64,"),
      `Remote icon should be converted to data: URL for ${context}`
    );

    // Check icon which was specified as a data: url.
    const dataItem = menu.querySelector(
      `#menus-icons_mochi_test-menuitem-_data_${context}`
    );
    Assert.ok(
      dataItem,
      `Menu item with data: icon should exist for ${context}`
    );
    Assert.ok(
      dataItem.image.startsWith("data:image/png;base64,"),
      `data: icon should be set correctly for ${context}`
    );

    // Check icon which was specified as a blob: url.
    const blobItem = menu.querySelector(
      `#menus-icons_mochi_test-menuitem-_blob_${context}`
    );
    Assert.ok(
      blobItem,
      `Menu item with blob: icon should exist for ${context}`
    );
    Assert.ok(
      blobItem.image.startsWith("blob:"),
      `blob: icon should be set correctly for ${context}`
    );

    // Wait for any async CSP violation events to be dispatched.
    await new Promise(resolve => requestAnimationFrame(resolve));

    Assert.deepEqual(
      cspViolations,
      [],
      `No CSP violations should occur for data: and blob: icons (${description})`
    );

    await closeMenuPopup(menu);
  } finally {
    ownerDoc.removeEventListener("securitypolicyviolation", cspListener);
  }

  await extension.unload();
}

add_task(async function test_action_menu_icons() {
  await subtest_action_menu_icons(
    window,
    `.unified-toolbar [extension="menus-icons@mochi.test"]`,
    "action_menu",
    { action: { default_title: "Action Menu", type: "menu" } },
    "action in main window (messenger.xhtml)"
  );
});

add_task(async function test_mda_menu_icons_pane() {
  const tabmail = document.getElementById("tabmail");
  const aboutMessage = tabmail.currentAboutMessage;
  await SimpleTest.promiseFocus(aboutMessage);

  await subtest_action_menu_icons(
    aboutMessage,
    "#menus-icons_mochi_test-messageDisplayAction-toolbarbutton",
    "message_display_action_menu",
    {
      message_display_action: { default_title: "MDA Menu", type: "menu" },
    },
    "message_display_action in mail tab pane (aboutMessage in about3Pane)"
  );
});

add_task(async function test_mda_menu_icons_tab() {
  const tab = await openMessageInTab(gMessage);
  await subtest_action_menu_icons(
    tab.chromeBrowser.contentWindow,
    "#menus-icons_mochi_test-messageDisplayAction-toolbarbutton",
    "message_display_action_menu",
    {
      message_display_action: { default_title: "MDA Menu", type: "menu" },
    },
    "message_display_action in message tab (aboutMessage.xhtml)"
  );
  document.getElementById("tabmail").closeTab(tab);
});

add_task(async function test_mda_menu_icons_window() {
  const testWindow = await openMessageInWindow(gMessage);
  await focusWindow(testWindow);
  await subtest_action_menu_icons(
    testWindow.messageBrowser.contentWindow,
    "#menus-icons_mochi_test-messageDisplayAction-toolbarbutton",
    "message_display_action_menu",
    {
      message_display_action: { default_title: "MDA Menu", type: "menu" },
    },
    "message_display_action in standalone message window (aboutMessage.xhtml)"
  );
  await BrowserTestUtils.closeWindow(testWindow);
});

add_task(async function test_compose_action_menu_icons() {
  const testWindow = await openComposeWindow(gAccount);
  await focusWindow(testWindow);
  await subtest_action_menu_icons(
    testWindow,
    "#menus-icons_mochi_test-composeAction-toolbarbutton",
    "compose_action_menu",
    { compose_action: { default_title: "Compose Menu", type: "menu" } },
    "compose_action in compose window (messengercompose.xhtml)"
  );
  await BrowserTestUtils.closeWindow(testWindow);
  await SimpleTest.promiseFocus(window);
});

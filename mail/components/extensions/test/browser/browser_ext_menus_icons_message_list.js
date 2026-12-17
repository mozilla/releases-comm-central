/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const lazy = XPCOMUtils.declareLazy({
  SearchService: "moz-src:///toolkit/components/search/SearchService.sys.mjs",
});

const { ensure_table_view } = ChromeUtils.importESModule(
  "resource://testing-common/MailViewHelpers.sys.mjs"
);

// Load subscript shared with all menu tests.
Services.scriptloader.loadSubScript(
  new URL("head_menus.js", gTestPath).href,
  this
);

let gAccount, gMessage;

add_setup(async () => {
  await lazy.SearchService.init();

  gAccount = createAccount();
  addIdentity(gAccount);
  const [folder] = gAccount.incomingServer.rootFolder.subFolders;
  await createMessages(folder, {
    count: 1,
    body: {
      contentType: "text/html",
      body: await IOUtils.readUTF8(getTestFilePath(`data/content.html`)),
    },
  });
  gMessage = [...folder.messages][0];

  document.getElementById("tabmail").currentAbout3Pane.restoreState({
    folderPaneVisible: true,
    messagePaneVisible: true,
    folderURI: folder.URI,
  });

  await ensure_table_view(document);
});

function imageBufferFromDataURI(encodedImageData) {
  const decodedImageData = atob(encodedImageData);
  return Uint8Array.from(decodedImageData, byte => byte.charCodeAt(0)).buffer;
}

add_task(async function test_root_icon() {
  const encodedImageData =
    "iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAAC4klEQVRYhdWXLWzbQBSADQtDAwsHC1tUhUxqfL67lk2tdn+OJg0ODU0rLByqgqINBY6tmlbn7LMTJ5FaFVVBk1G0oUGjG2jT2Y7jxmmcbU/6iJ+f36fz+e5sGP9riCGm9hB37RG+scd4Yo/wsDXCZyIE2xuXsce4bY+wXkAsQtzYmExrfFgvkJkRbkzo1ehoxx5iXcgI/9iYUGt8WH9MqDXEcmNChmEYrRCf2SHWeYgQx3x0tLNRIeKQLTtEFyJEep4NTuhk8BC+yMrwEE3+iozo42d8gK7FAOkMsRiiN8QhW2ttSK5QTfRRV4QoymVeJMvPvDp7gCZigD613MN6yRFA3SWarow9QB9LCfG+NeF9qCtjAKOSQjCqVKhfVsiHEQ+grgx/lRGqUihAc1uL8EFD+KCRO+GrF4J61phcoRoPoEzkYhZYpykh5sMb7kOdIeY+jHKur4QI4Feh4AFX1nVeLxrAvQchGsBz5ls6wa2QdwcvIcE2863bTH79KOvsz/uUYJsp+J0pSzNlDckVqqVGUAF+n6uS7txcOl6wot4JVy70ufDLy4pWLUQVPE81pRI0mGe9oxLMHSeohHvMs/STUNaUK6vDPCvOyxMFDx4achehRDJmHnydnkPww5OFfLxrGIZBFDyYl4LpMzlTQFIP6AQx86w2UeYBccFpJrcKv5L9eGDtUAU6RIELqsB74uynjy/UBRF1gS5BTFxwQT1wTiXoUg9MH7m/3NZRRoi5IJytUbMgzv4Wc832+oQkiKgEehmyMkkpKsFkQV11QsRJL5rJYBLItQgRaUZEmnoZXsomz3vGiWw+I9KMF9SVFOqZEemZekli1jN3U/UOqhHHvC6oWWGElhfSpGdOk6+O9prdwvtLj5BjRsQxdRnot+Zeifpy/2/0stktKTRNLmbk0mwXyl8253fyojj+8rxOHNAhjjm5n0/5OOCGOKBzkrMO0Z75lvSAzKlrF32Z/3z8BqLAn+yMV7VhAAAAAElFTkSuQmCC";

  const extension = ExtensionTestUtils.loadExtension({
    manifest: {
      name: "menus icons",
      permissions: ["menus", "http://mochi.test/*"],
      browser_specific_settings: { gecko: { id: "menu-icons@mochi.test" } },
      icons: {
        18: "extension.png",
      },
    },

    files: {
      "extension.png": imageBufferFromDataURI(encodedImageData),
    },

    background() {
      async function run() {
        // Create blob: and data: URLs from the bundled icon.
        const response = await fetch(browser.runtime.getURL("extension.png"));
        const blob = await response.blob();
        const blobIcon = URL.createObjectURL(blob);
        const dataIcon = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });

        const menuitemId = browser.menus.create(
          {
            id: "extensionMenu",
            title: "IconTest",
            contexts: ["message_list"],
          },
          () => browser.test.sendMessage("menu ready")
        );
        browser.menus.create(
          {
            id: "relativeUrl",
            title: "Entry with relative-url icon",
            parentId: menuitemId,
            contexts: ["message_list"],
            icons: "extension.png",
          },
          () => browser.test.sendMessage("menu ready")
        );
        browser.menus.create(
          {
            id: "remoteUrl",
            title: "Entry with remote-url icon",
            parentId: menuitemId,
            contexts: ["message_list"],
            icons:
              "http://mochi.test:8888/browser/comm/mail/components/extensions/test/browser/data/tb-logo.png",
          },
          () => browser.test.sendMessage("menu ready")
        );
        browser.menus.create(
          {
            id: "dataUrl",
            title: "Entry with data-url icon",
            parentId: menuitemId,
            contexts: ["message_list"],
            icons: dataIcon,
          },
          () => browser.test.sendMessage("menu ready")
        );
        browser.menus.create(
          {
            id: "blobUrl",
            title: "Entry with blob-url icon",
            parentId: menuitemId,
            contexts: ["message_list"],
            icons: blobIcon,
          },
          () => browser.test.sendMessage("menu ready")
        );
      }
      run();
    },
  });

  await extension.startup();
  for (let i = 0; i < 5; i++) {
    await extension.awaitMessage("menu ready");
  }

  const tabmail = document.getElementById("tabmail");
  const about3Pane = tabmail.currentAbout3Pane;
  const threadTree = about3Pane.document.getElementById("threadTree");
  const menu = about3Pane.document.getElementById("mailContext");
  threadTree.selectedIndex = 0;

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

  // Open the context menu of the thread pane.
  await openMenuPopup(menu, threadTree.getRowAtIndex(0), {
    type: "contextmenu",
  });

  // Verify and open the extension menu.
  const extensionMenu = menu.querySelector(
    "#menu-icons_mochi_test-menuitem-_extensionMenu"
  );
  Assert.ok(extensionMenu, "The extension menu entry should exist.");
  Assert.equal(
    extensionMenu.image,
    `moz-extension://${extension.uuid}/extension.png`,
    "The icon of the extension menu should be correct"
  );
  await openSubMenuPopup(extensionMenu);

  // Check icon which was specified as a relative url.
  const relativeUrlMenuEntry = menu.querySelector(
    "#menu-icons_mochi_test-menuitem-_relativeUrl"
  );
  Assert.ok(
    relativeUrlMenuEntry,
    "The menu with the relative-url icon should exists"
  );
  Assert.equal(
    relativeUrlMenuEntry.image,
    `moz-extension://${extension.uuid}/extension.png`,
    "The relative-url icon should be correct"
  );

  // Check icon which was specified as a remote url.
  const remoteUrlMenuEntry = menu.querySelector(
    "#menu-icons_mochi_test-menuitem-_remoteUrl"
  );
  Assert.ok(
    remoteUrlMenuEntry,
    "The menu with the remote-url icon should exists"
  );
  Assert.ok(
    remoteUrlMenuEntry.image.startsWith(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAATAAAABUCAMAAAAyN5s5AAAC91BMVEVMaXErLDVPU1wYFx1OT1RPT1RNT1MTExoFB"
    ),
    "The remote-url icon should be correct"
  );

  // Check icon which was specified as a data url.
  const dataUrlMenuEntry = menu.querySelector(
    "#menu-icons_mochi_test-menuitem-_dataUrl"
  );
  Assert.ok(dataUrlMenuEntry, "The menu with the data-url icon should exists");
  Assert.ok(
    dataUrlMenuEntry.image.startsWith("data:image/png;base64,"),
    "The data-url icon should be correct"
  );

  // Check icon which was specified as a blob url.
  const blobUrlMenuEntry = menu.querySelector(
    "#menu-icons_mochi_test-menuitem-_blobUrl"
  );
  Assert.ok(blobUrlMenuEntry, "The menu with the blob-url icon should exist");
  Assert.ok(
    blobUrlMenuEntry.image.startsWith("blob:"),
    "The blob-url icon should be correct"
  );

  // Wait for any async CSP violation events to be dispatched.
  await new Promise(resolve => requestAnimationFrame(resolve));

  Assert.deepEqual(
    cspViolations,
    [],
    "No CSP violations should occur for menu icons"
  );

  ownerDoc.removeEventListener("securitypolicyviolation", cspListener);
  await closeMenuPopup(menu);
  await extension.unload();
});

add_task(async function test_remote_icon_host_permissions() {
  const extension = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["menus", "http://mochi.test/*"],
    },
    async background() {
      const dataPath =
        "/browser/comm/mail/components/extensions/test/browser/data";
      const allowedIcon = `http://mochi.test:8888${dataPath}/tb-logo.png`;
      const deniedIcon = `https://example.org${dataPath}/redirect.sjs?hit`;
      const redirectedIcon = `http://mochi.test:8888${dataPath}/redirect.sjs?${deniedIcon}`;

      const create = createProperties =>
        new Promise(resolve => {
          browser.menus.create(createProperties, () =>
            resolve(browser.runtime.lastError?.message)
          );
        });

      browser.test.assertEq(
        `Missing host permission for url: ${deniedIcon}`,
        await create({ id: "denied", title: "denied", icons: deniedIcon }),
        "menus.create() should reject an icon url without host permission"
      );
      browser.test.assertEq(
        `Missing host permission for url: ${redirectedIcon}`,
        await create({
          id: "redirected",
          title: "redirected",
          icons: redirectedIcon,
        }),
        "menus.create() should reject an icon url redirecting to a host without host permission"
      );
      browser.test.assertEq(
        undefined,
        await create({ id: "allowed", title: "allowed", icons: allowedIcon }),
        "menus.create() should accept an icon url with host permission"
      );

      await browser.test.assertRejects(
        browser.menus.update("allowed", { icons: deniedIcon }),
        `Missing host permission for url: ${deniedIcon}`,
        "menus.update() should reject an icon url without host permission"
      );
      await browser.test.assertRejects(
        browser.menus.update("allowed", { icons: redirectedIcon }),
        `Missing host permission for url: ${redirectedIcon}`,
        "menus.update() should reject an icon url redirecting to a host without host permission"
      );
      await browser.menus.update("allowed", { icons: allowedIcon });

      const hits = await fetch(
        `http://mochi.test:8888${dataPath}/redirect.sjs?hits`,
        { cache: "no-store" }
      ).then(response => response.text());
      browser.test.assertEq(
        "0",
        hits,
        "A host without host permission should never be contacted"
      );

      browser.test.notifyPass("remoteIconHostPermissions");
    },
  });

  await extension.startup();
  await extension.awaitFinish("remoteIconHostPermissions");
  await extension.unload();
});

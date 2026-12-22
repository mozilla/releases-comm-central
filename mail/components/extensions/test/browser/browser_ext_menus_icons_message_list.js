/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const lazy = XPCOMUtils.declareLazy({
  ExtensionMenus: "resource://gre/modules/ExtensionMenus.sys.mjs",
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
      permissions: ["menus"],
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

  const remoteIconLoaded = waitForRemoteIconsOnStartup(
    "menu-icons@mochi.test",
    ["remoteUrl"]
  );
  await extension.startup();
  for (let i = 0; i < 5; i++) {
    await extension.awaitMessage("menu ready");
  }
  await remoteIconLoaded;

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

add_task(async function test_remote_icons() {
  const extension = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["menus"],
      browser_specific_settings: { gecko: { id: "remote-icons@mochi.test" } },
    },
    async background() {
      const iconUrl = query =>
        `https://example.org/browser/comm/mail/components/extensions/test/browser/data/icon.sjs?${query}`;

      await browser.menus.create({
        id: "first",
        title: "first",
        icons: iconUrl("shared"),
      });
      await browser.menus.create({
        id: "second",
        title: "second",
        icons: { 16: iconUrl("shared"), 32: iconUrl("large") },
      });
      await browser.menus.create({
        id: "missing",
        title: "missing",
        icons: iconUrl("missing"),
      });
      browser.test.succeed(
        "menus.create() should not fail for a remote icon which fails to load"
      );
      await browser.menus.create({
        id: "partial",
        title: "partial",
        icons: { 16: iconUrl("shared"), 32: iconUrl("missing-large") },
      });

      // Change the local icons while the remote icon is still loading.
      const redPixel =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAMSURBVBhXY3growIAAycBLhVrvukAAAAASUVORK5CYII=";
      const greenPixel =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAMSURBVBhXY5CeYAMAAbEA6ASxSWcAAAAASUVORK5CYII=";
      await browser.menus.create({
        id: "mixed",
        title: "mixed",
        icons: { 16: redPixel, 32: iconUrl("slow") },
      });
      await browser.menus.update("mixed", {
        icons: { 32: iconUrl("slow"), 64: greenPixel },
      });

      browser.test.onMessage.addListener(async message => {
        if (message == "update") {
          await browser.menus.update("first", { icons: iconUrl("shared") });
          browser.test.sendMessage("updated");
          return;
        }
        const counts = {};
        for (const name of [
          "shared",
          "large",
          "missing",
          "missing-large",
          "slow",
        ]) {
          counts[name] = await fetch(iconUrl(`count=${name}`), {
            cache: "no-store",
          }).then(response => response.text());
        }
        browser.test.sendMessage("counts", counts);
      });
      browser.test.sendMessage("created");
    },
  });

  const iconsLoaded = waitForRemoteIconsOnStartup("remote-icons@mochi.test", [
    "first",
    "second",
    "missing",
    "partial",
    "mixed",
  ]);
  await extension.startup();
  await extension.awaitMessage("created");
  const realExtension = await iconsLoaded;

  const menus = lazy.ExtensionMenus.getMenus(realExtension);
  Assert.stringMatches(
    menus.get("first").icons[16],
    /^data:image\/png;base64,/,
    "The remote icon should be replaced by a data url"
  );
  Assert.stringMatches(
    menus.get("second").icons[32],
    /^data:image\/png;base64,/,
    "All remote icon sizes should be replaced by data urls"
  );
  Assert.equal(
    menus.get("missing").icons,
    "https://example.org/browser/comm/mail/components/extensions/test/browser/data/icon.sjs?missing",
    "A remote icon which failed to load should be kept, to retry on the next start"
  );
  Assert.stringMatches(
    menus.get("partial").icons[16],
    /^data:image\/png;base64,/,
    "The loaded size of a partially loaded icon should be a data url"
  );
  Assert.equal(
    menus.get("partial").icons[32],
    "https://example.org/browser/comm/mail/components/extensions/test/browser/data/icon.sjs?missing-large",
    "The failed size of a partially loaded icon should be kept, to retry on the next start"
  );
  Assert.deepEqual(
    Object.keys(menus.get("mixed").icons),
    ["32", "64"],
    "Icons changed while a remote icon was loading should be kept"
  );
  Assert.stringMatches(
    menus.get("mixed").icons[32],
    /^data:image\/png;base64,/,
    "The remote icon should be added to the changed icons"
  );

  const updated = waitForRemoteIcons(realExtension, ["first"]);
  extension.sendMessage("update");
  await extension.awaitMessage("updated");
  await updated;

  extension.sendMessage("counts");
  Assert.deepEqual(
    await extension.awaitMessage("counts"),
    {
      shared: "1",
      large: "1",
      missing: "1",
      "missing-large": "1",
      slow: "1",
    },
    "Each remote icon url should only be requested once"
  );

  await extension.unload();
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

add_task(async function testQuery() {
  const extension = ExtensionTestUtils.loadExtension({
    files: {
      "background.js": async () => {
        // There should be a single mailtab at startup.
        let tabs = await browser.tabs.query({});

        browser.test.assertEq(1, tabs.length, "Found one tab at startup");
        browser.test.assertEq("mail", tabs[0].type, "Tab is mail tab");
        const mailTab = tabs[0];

        // Create a content tab.
        const contentTab = await browser.tabs.create({ url: "test.html" });
        browser.test.assertTrue(
          contentTab.id != mailTab.id,
          "Id of content tab is different from mail tab"
        );

        // Query spaces.
        const spaces = await browser.spaces.query({ id: mailTab.spaceId });
        browser.test.assertEq(1, spaces.length, "Found one matching space");
        browser.test.assertEq(
          "mail",
          spaces[0].name,
          "Space is the mail space"
        );

        // Query for all tabs.
        tabs = await browser.tabs.query({});
        browser.test.assertEq(2, tabs.length, "Found two tabs");

        // Query for the content tab.
        tabs = await browser.tabs.query({ type: "content" });
        browser.test.assertEq(1, tabs.length, "Found one content tab");
        browser.test.assertEq(
          contentTab.id,
          tabs[0].id,
          "Id of content tab should be correct"
        );

        // Query for the mail tab using spaceId.
        tabs = await browser.tabs.query({ spaceId: mailTab.spaceId });
        browser.test.assertEq(1, tabs.length, "Found one mail tab");
        browser.test.assertEq(
          mailTab.id,
          tabs[0].id,
          "Id of mail tab should be correct"
        );

        // Query for the mail tab using type.
        tabs = await browser.tabs.query({ type: "mail" });
        browser.test.assertEq(1, tabs.length, "Found one mail tab");
        browser.test.assertEq(
          mailTab.id,
          tabs[0].id,
          "Id of mail tab should be correct"
        );

        // Query for the mail tab using type array.
        tabs = await browser.tabs.query({ type: ["mail"] });
        browser.test.assertEq(1, tabs.length, "Found one mail tab");
        browser.test.assertEq(
          mailTab.id,
          tabs[0].id,
          "Id of mail tab should be correct"
        );

        // Query for the mail tab and the content tab using type array.
        tabs = await browser.tabs.query({ type: ["mail", "content"] });
        browser.test.assertEq(2, tabs.length, "Found two matching tabs");
        const foundMailTab = tabs.find(tab => tab.type == "mail");
        const foundContentTab = tabs.find(tab => tab.type == "content");
        browser.test.assertEq(
          mailTab.id,
          foundMailTab.id,
          "Id of mail tab should be correct"
        );
        browser.test.assertEq(
          contentTab.id,
          foundContentTab.id,
          "Id of content tab should be correct"
        );

        // Query for the mail tab using mailTab.
        tabs = await browser.tabs.query({ mailTab: true });
        browser.test.assertEq(1, tabs.length, "Found one mail tab");
        browser.test.assertEq(
          mailTab.id,
          tabs[0].id,
          "Id of mail tab should be correct"
        );

        // Query for the content tab but also using mailTab.
        tabs = await browser.tabs.query({ mailTab: true, type: "content" });
        browser.test.assertEq(1, tabs.length, "Found one mail tab");
        browser.test.assertEq(
          mailTab.id,
          tabs[0].id,
          "Id of mail tab should be correct"
        );

        // Query for active tab.
        tabs = await browser.tabs.query({ active: true });
        browser.test.assertEq(1, tabs.length, "Found one mail tab");
        browser.test.assertEq(
          contentTab.id,
          tabs[0].id,
          "Id of mail tab should be correct"
        );

        // Query for highlighted tab.
        tabs = await browser.tabs.query({ highlighted: true });
        browser.test.assertEq(1, tabs.length, "Found one mail tab");
        browser.test.assertEq(
          contentTab.id,
          tabs[0].id,
          "Id of mail tab should be correct"
        );

        // Query the content tab by its OWN moz-extension:// page URL. This must
        // succeed WITHOUT the "tabs" permission, because every extension has
        // implicit host permission for its own pages.
        const ownUrl = browser.runtime.getURL("test.html");
        tabs = await browser.tabs.query({ url: ownUrl });
        browser.test.assertEq(
          1,
          tabs.length,
          "Should have found the content tab by own-page url without tabs permission"
        );
        browser.test.assertEq(
          contentTab.id,
          tabs[0].id,
          "Id of content tab found by own-page url should be correct"
        );

        // currentWindow + own-page url (the exact pattern the reference add-on
        // uses) must also resolve without the "tabs" permission.
        tabs = await browser.tabs.query({ url: ownUrl, currentWindow: true });
        browser.test.assertEq(
          1,
          tabs.length,
          "Should have found the content tab by own-page url in current window"
        );

        // Querying a URL the extension has NO permission for must NOT throw. It
        // silently returns no matches (Firefox parity / silent filtering).
        tabs = await browser.tabs.query({ url: "https://example.com/*" });
        browser.test.assertEq(
          0,
          tabs.length,
          "An unpermitted url query should return no matches and should not throw"
        );

        // A malformed url pattern must still reject (input validation is
        // unchanged and independent of the tabs permission).
        await browser.test.assertRejects(
          browser.tabs.query({ url: "://bad pattern" }),
          /Invalid url pattern/,
          "Malformed url pattern should reject"
        );

        await browser.tabs.remove(contentTab.id);
        browser.test.notifyPass();
      },
      "test.html": "<html><body>I'm a real page!</body></html>",
      "utils.js": await getUtilsJS(),
    },
    manifest: {
      background: { scripts: ["utils.js", "background.js"] },
    },
  });

  await extension.startup();
  await extension.awaitFinish();
  await extension.unload();
});

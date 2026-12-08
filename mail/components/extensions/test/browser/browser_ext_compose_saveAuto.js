/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

var { ExtensionSupport } = ChromeUtils.importESModule(
  "resource:///modules/ExtensionSupport.sys.mjs"
);
var { localAccountUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/LocalAccountUtils.sys.mjs"
);
// Import the smtp server scripts
var { nsMailServer } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/Maild.sys.mjs"
);
var { SmtpDaemon, SMTP_RFC2821_handler } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/Smtpd.sys.mjs"
);
var { AuthPLAIN, AuthLOGIN, AuthCRAM } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/Auth.sys.mjs"
);
var { MessageSend } = ChromeUtils.importESModule(
  "resource:///modules/MessageSend.sys.mjs"
);

// Setup the daemon and server
function setupServerDaemon(handler) {
  if (!handler) {
    handler = function (d) {
      return new SMTP_RFC2821_handler(d);
    };
  }
  const server = new nsMailServer(handler, new SmtpDaemon());
  return server;
}

function getBasicSmtpServer(port = 1, hostname = "localhost") {
  const server = localAccountUtils.create_outgoing_server(
    "smtp",
    "user",
    "password",
    { port, hostname }
  );

  return server;
}

function getSmtpIdentity(senderName, smtpServer) {
  // Set up the identity.
  const identity = MailServices.accounts.createIdentity();
  identity.email = senderName;
  identity.smtpServerKey = smtpServer.key;

  return identity;
}

let gServer, gRootFolder, gPopAccount, gLocalAccount;

requestLongerTimeout(2);

add_setup(async () => {
  // Override the default greeting so we get something predictable
  // in the EHLO message.
  await SpecialPowers.pushPrefEnv({
    set: [["mail.smtpserver.default.hello_argument", "test"]],
  });

  gServer = setupServerDaemon();
  gServer.start();

  // Test needs a non-local default account.
  gPopAccount = createAccount("pop3");
  gLocalAccount = createAccount("local");
  MailServices.accounts.defaultAccount = gPopAccount;

  const identity = getSmtpIdentity(
    "identity@foo.invalid",
    getBasicSmtpServer(gServer.port)
  );
  gPopAccount.addIdentity(identity);
  gPopAccount.defaultIdentity = identity;

  // Test is using the Drafts folder of the local account.
  gRootFolder = gLocalAccount.incomingServer.rootFolder;
  identity.fccFolderURI = (await createSubfolder(gRootFolder, "Sent")).URI;
  identity.draftsFolderURI = (await createSubfolder(gRootFolder, "Drafts")).URI;
  MailServices.accounts.setSpecialFolders();

  // Reduce the autosave interval to the minimum.
  await SpecialPowers.pushPrefEnv({
    set: [["mail.compose.autosaveinterval", 1]],
  });
  registerCleanupFunction(async () => {
    gServer.stop();
  });
});

add_task(async function test_compose_action_status_after_save() {
  const files = {
    "background.js": async () => {
      const accounts = await browser.accounts.list();
      browser.test.assertEq(2, accounts.length, "number of accounts");
      const localAccount = accounts.find(a => a.type == "none");
      const draftsFolder = localAccount.folders.find(f =>
        f.specialUse.includes("drafts")
      );

      // Open a compose windows.
      const tab = await browser.compose.beginNew({
        to: ["test@test.invalid"],
        subject: "Test message",
        body: "Waiting for autosave to kick in (60s).",
      });

      await browser.composeAction.disable(tab.id);
      await window.sendMessage("checkStatus", tab.windowId);

      // Add onAfterSave listener
      await new Promise(resolve => {
        function listener(_tab, info) {
          const [msg] = info.messages;
          browser.test.log(
            `draftsFolder.id: ${draftsFolder.id}, folder.id: ${msg.folder.id}`
          );
          if (
            info.mode == "autoSave" &&
            msg.folder.id == draftsFolder.id &&
            msg.subject == "Test message"
          ) {
            browser.compose.onAfterSave.removeListener(listener);
            resolve();
          }
        }
        browser.compose.onAfterSave.addListener(listener);
      });

      await window.sendMessage("checkStatus", tab.windowId);
      await browser.tabs.remove(tab.id);

      // Remove all saved messages.
      await window.sendMessage("clearMessagesInFolder", draftsFolder.name);

      browser.test.notifyPass("finished");
    },
    "utils.js": await getUtilsJS(),
  };
  const extension = ExtensionTestUtils.loadExtension({
    files,
    manifest: {
      background: { scripts: ["utils.js", "background.js"] },
      compose_action: { default_title: "Test" },
      permissions: ["compose", "compose.save", "messagesRead", "accountsRead"],
    },
  });

  extension.onMessage("checkStatus", async () => {
    const composeWindow = Services.wm.getMostRecentWindow("msgcompose");
    const button = composeWindow.document.querySelector(
      "[id$=_-composeAction-toolbarbutton]"
    );
    Assert.ok(button.disabled, "button should be disabled");
    extension.sendMessage();
  });

  extension.onMessage("clearMessagesInFolder", async folderName => {
    const folder = gRootFolder.getChildNamed(folderName);
    const messages = [...folder.messages];
    await new Promise(resolve => {
      folder.deleteMessages(
        messages,
        false,
        true,
        false,
        { onStopCopy: resolve },
        false
      );
    });

    Assert.equal(0, [...folder.messages].length, "folder should be empty");
    extension.sendMessage();
  });

  await extension.startup();
  await extension.awaitFinish("finished");
  await extension.unload();
  gServer.resetTest();
});

/**
 * Tests that a send or save rejected while another one waits for an autosave
 * doesn't make onAfterSave report the autosave as failed.
 */
add_task(async function test_autoSaveWithRejectedRequest() {
  const files = {
    "background.js": async () => {
      const accounts = await browser.accounts.list();
      const localAccount = accounts.find(a => a.type == "none");
      const draftsFolder = localAccount.folders.find(f =>
        f.specialUse.includes("drafts")
      );

      const tab = await browser.compose.beginNew({
        to: ["test@test.invalid"],
        subject: "Test autosave with rejected request",
        body: "Body",
      });

      const results = [];
      const { promise: allSaved, resolve } = Promise.withResolvers();
      function listener(_tab, info) {
        results.push({ mode: info.mode, error: info.error });
        // The autosave and the waiting save succeed, the rejected save fails.
        if (results.length == 3) {
          browser.compose.onAfterSave.removeListener(listener);
          resolve();
        }
      }
      browser.compose.onAfterSave.addListener(listener);

      await window.sendMessage("autoSaveWithRejectedRequest");
      await allSaved;

      const autoSave = results.find(result => result.mode == "autoSave");
      browser.test.assertTrue(!!autoSave, "the autosave should be reported");
      browser.test.assertEq(
        undefined,
        autoSave.error,
        "the autosave should be reported as successful"
      );
      const drafts = results.filter(result => result.mode == "draft");
      browser.test.assertEq(
        1,
        drafts.filter(result => result.error).length,
        "the rejected save should be reported as failed"
      );
      browser.test.assertEq(
        1,
        drafts.filter(result => !result.error).length,
        "the waiting save should be reported as successful"
      );

      await browser.tabs.remove(tab.id);
      await window.sendMessage("clearMessagesInFolder", draftsFolder.name);

      browser.test.notifyPass("finished");
    },
    "utils.js": await getUtilsJS(),
  };
  const extension = ExtensionTestUtils.loadExtension({
    files,
    manifest: {
      background: { scripts: ["utils.js", "background.js"] },
      permissions: ["compose", "compose.save", "messagesRead", "accountsRead"],
    },
  });

  extension.onMessage("autoSaveWithRejectedRequest", async () => {
    const composeWindow = Services.wm.getMostRecentWindow("msgcompose");
    const copyStarted = Promise.withResolvers();
    const copyReleased = Promise.withResolvers();

    /** Holds the autosave in its copy to the Drafts folder until released. */
    class DelayedDraftSend extends MessageSend {
      async _mimeDoFcc(...args) {
        copyStarted.resolve();
        await copyReleased.promise;
        return super._mimeDoFcc(...args);
      }
    }
    function onSetSender(compose, topic, data) {
      const deliverMode = +data.split(",")[1];
      if (deliverMode == Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft) {
        compose.QueryInterface(Ci.nsIMsgCompose).messageSend =
          new DelayedDraftSend();
      }
    }
    Services.obs.addObserver(onSetSender, "mail-set-sender");

    try {
      composeWindow.gContentChanged = true;
      composeWindow.AutoSave();
      await copyStarted.promise;

      const waitingSave = composeWindow.GenericSendMessage(
        Ci.nsIMsgCompDeliverMode.SaveAsDraft
      );
      Assert.ok(
        composeWindow.gWaitingForAutoSave,
        "the first save should wait for the autosave"
      );
      const isRejectedSaveAccepted = await composeWindow.GenericSendMessage(
        Ci.nsIMsgCompDeliverMode.SaveAsDraft
      );
      Assert.ok(!isRejectedSaveAccepted, "the second save should be rejected");

      copyReleased.resolve();
      const isWaitingSaveAccepted = await waitingSave;
      Assert.ok(isWaitingSaveAccepted, "the waiting save should succeed");
    } finally {
      Services.obs.removeObserver(onSetSender, "mail-set-sender");
      copyReleased.resolve();
    }
    extension.sendMessage();
  });

  extension.onMessage("clearMessagesInFolder", async folderName => {
    const folder = gRootFolder.getChildNamed(folderName);
    const messages = [...folder.messages];
    await new Promise(resolve => {
      folder.deleteMessages(
        messages,
        false,
        true,
        false,
        { onStopCopy: resolve },
        false
      );
    });

    Assert.equal(0, [...folder.messages].length, "folder should be empty");
    extension.sendMessage();
  });

  await extension.startup();
  await extension.awaitFinish("finished");
  await extension.unload();
});

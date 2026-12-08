/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Tests that a message sent while an autosave is still saving to the Drafts
 * folder waits for the autosave to finish, instead of being aborted when it
 * does. Also tests that the backend keeps overlapping operations apart.
 */

const { MessageSend } = ChromeUtils.importESModule(
  "resource:///modules/MessageSend.sys.mjs"
);

let smtpServer, smtpIdentity, draftsFolder, sentFolder;

requestLongerTimeout(2);

add_setup(async function () {
  [smtpServer] = await ServerTestUtils.createServers([
    ServerTestUtils.serverDefs.smtp.plain,
  ]);

  let smtpAccount, smtpOutgoingServer;
  ({ smtpAccount, smtpIdentity, smtpOutgoingServer } = createSMTPAccount());
  await addLoginInfo("smtp://test.test", "user", "password");

  const localAccount = MailServices.accounts.createLocalMailAccount();
  const localRootFolder = localAccount.incomingServer.rootFolder;
  draftsFolder = localRootFolder.containsChildNamed("Drafts")
    ? localRootFolder.getChildNamed("Drafts")
    : await localRootFolder.createSubfolderAsync("Drafts");
  draftsFolder.setFlag(Ci.nsMsgFolderFlags.Drafts);
  smtpIdentity.draftsFolderURI = draftsFolder.URI;
  sentFolder = localRootFolder.containsChildNamed("Sent")
    ? localRootFolder.getChildNamed("Sent")
    : await localRootFolder.createSubfolderAsync("Sent");
  sentFolder.setFlag(Ci.nsMsgFolderFlags.SentMail);

  registerCleanupFunction(async function () {
    smtpOutgoingServer.closeCachedConnections();
    MailServices.accounts.removeAccount(smtpAccount, false);
    MailServices.accounts.removeAccount(localAccount, false);
    await Services.logins.removeAllLoginsAsync();
  });
});

/**
 * Holds autosaves in their copy to the Drafts folder, as a slow server would,
 * and records the operations of a compose window.
 *
 * @param {Window} composeWindow - The compose window.
 * @param {object} [options]
 * @param {boolean} [options.failCopy=false] - Whether the held copy fails.
 * @param {boolean} [options.afterCopy=false] - If true, let the copy to the
 *   Drafts folder complete and hold the autosave just before it notifies
 *   OnStopCopy, i.e. with the draft already saved but before the compose
 *   object gets ComposeProcessDone.
 * @returns {{
 *   events: string[],
 *   lockedAtProcessDone: boolean[],
 *   copyStarted: Promise<void>,
 *   release: function(): void,
 *   releaseOnLock: function(): void,
 *   cleanup: function(): Promise<void>
 * }} The recorded events, whether the window was locked at each
 *   ComposeProcessDone, a promise that resolves when the autosave is held,
 *   and functions to release it and to clean up.
 */
function holdAutoSave(
  composeWindow,
  { failCopy = false, afterCopy = false } = {}
) {
  const events = [];
  const lockedAtProcessDone = [];
  const copyStarted = Promise.withResolvers();
  const copyReleased = Promise.withResolvers();

  /** Holds the autosave in or after its copy until released. */
  class DelayedDraftSend extends MessageSend {
    async _mimeDoFcc(...args) {
      if (!afterCopy) {
        copyStarted.resolve();
        await copyReleased.promise;
        if (failCopy) {
          throw Components.Exception("Copy failed", Cr.NS_ERROR_FAILURE);
        }
      }
      return super._mimeDoFcc(...args);
    }
    async _doFcc2(...args) {
      if (afterCopy) {
        copyStarted.resolve();
        await copyReleased.promise;
      }
      return super._doFcc2(...args);
    }
  }
  function onSetSender(compose, topic, data) {
    const deliverMode = +data.split(",")[1];
    if (deliverMode == Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft) {
      compose.QueryInterface(Ci.nsIMsgCompose).messageSend =
        new DelayedDraftSend();
    } else {
      events.push("send started");
    }
  }
  Services.obs.addObserver(onSetSender, "mail-set-sender");

  const stateListener = {
    QueryInterface: ChromeUtils.generateQI(["nsIMsgComposeStateListener"]),
    NotifyComposeFieldsReady() {},
    NotifyComposeBodyReady() {},
    ComposeProcessDone(result) {
      events.push(`process done: ${result}`);
      // The compose window's own listener has already handled this.
      lockedAtProcessDone.push(composeWindow.gWindowLocked);
    },
    SaveInFolderDone() {},
  };
  composeWindow.gMsgCompose.RegisterStateListener(stateListener);

  return {
    events,
    lockedAtProcessDone,
    copyStarted: copyStarted.promise,
    release: copyReleased.resolve,
    /** Releases the copy as soon as a send or save locks the window. */
    releaseOnLock() {
      const subjectInput = composeWindow.document.getElementById("msgSubject");
      const lockObserver = new composeWindow.MutationObserver(() => {
        if (subjectInput.disabled) {
          lockObserver.disconnect();
          copyReleased.resolve();
        }
      });
      lockObserver.observe(subjectInput, { attributeFilter: ["disabled"] });
    },
    async cleanup() {
      Services.obs.removeObserver(onSetSender, "mail-set-sender");
      copyReleased.resolve();
      if (!composeWindow.closed) {
        composeWindow.gMsgCompose?.UnregisterStateListener(stateListener);
        await BrowserTestUtils.closeWindow(composeWindow);
      }
    },
  };
}

/**
 * Clicks the Send button and waits until the message has been sent and the
 * compose window has closed.
 *
 * @param {Window} composeWindow - The compose window.
 * @param {string} subject - The subject of the message.
 * @param {string[]} events - The events recorded by holdAutoSave().
 */
async function sendAndCheck(composeWindow, subject, events) {
  const composeClosedPromise = BrowserTestUtils.domWindowClosed(composeWindow);
  EventUtils.synthesizeMouseAtCenter(
    composeWindow.document.getElementById("button-send"),
    {},
    composeWindow
  );
  // A send waiting for an autosave that never finishes only starts after the
  // compose window's 5 s timeout, so wait well beyond that.
  await TestUtils.waitForCondition(
    () => events.includes("send started"),
    "waiting for the send to start",
    100,
    100
  );
  await composeClosedPromise;
  Assert.stringContains(
    smtpServer.lastSentMessage,
    `Subject: ${subject}`,
    "the server should have received the message"
  );
}

/**
 * Checks that the window stayed locked through the ComposeProcessDone
 * notifications of the autosave a send waited for.
 *
 * @param {object} hold - The result of holdAutoSave().
 */
function checkLockedWhileWaiting(hold) {
  const sendIndex = hold.events.indexOf("send started");
  Assert.ok(
    hold.lockedAtProcessDone.slice(0, sendIndex).every(Boolean),
    "the window should stay locked until the waiting send can proceed"
  );
}

add_task(async function test_sendDuringAutoSave() {
  const { composeWindow, subject } = await newComposeWindow(smtpIdentity);
  const hold = holdAutoSave(composeWindow);
  try {
    composeWindow.gContentChanged = true;
    composeWindow.AutoSave();
    await hold.copyStarted;
    hold.releaseOnLock();

    await sendAndCheck(composeWindow, subject, hold.events);
    Assert.deepEqual(
      hold.events.slice(0, 2),
      [`process done: ${Cr.NS_OK}`, "send started"],
      "the send should start only after the autosave has finished"
    );
    checkLockedWhileWaiting(hold);
  } finally {
    await hold.cleanup();
  }
});

/**
 * Tests that a send waiting for an autosave starts once the autosave has
 * failed, and only after the backend has reported all of the failure.
 */
add_task(async function test_sendAfterFailedAutoSave() {
  const { composeWindow, subject } = await newComposeWindow(smtpIdentity);
  const hold = holdAutoSave(composeWindow, { failCopy: true });
  try {
    composeWindow.gContentChanged = true;
    composeWindow.AutoSave();
    await hold.copyStarted;
    hold.releaseOnLock();

    const alertPromise = BrowserTestUtils.promiseAlertDialog("accept");
    await sendAndCheck(composeWindow, subject, hold.events);
    await alertPromise;

    const sendIndex = hold.events.indexOf("send started");
    Assert.greater(sendIndex, 0, "the autosave should have failed first");
    Assert.ok(
      hold.events
        .slice(0, sendIndex)
        .every(event => event != `process done: ${Cr.NS_OK}`),
      "the autosave should not have succeeded"
    );
    Assert.ok(
      hold.events
        .slice(sendIndex)
        .every(
          event =>
            event == "send started" || event == `process done: ${Cr.NS_OK}`
        ),
      "no autosave failure should be reported after the send started"
    );
    checkLockedWhileWaiting(hold);
  } finally {
    await hold.cleanup();
  }
});

/**
 * Tests that a second send or save requested while a send is waiting for an
 * autosave fails, and only the first one proceeds.
 */
add_task(async function test_secondRequestDuringAutoSave() {
  const { composeWindow, subject } = await newComposeWindow(smtpIdentity);
  const hold = holdAutoSave(composeWindow);
  try {
    composeWindow.gContentChanged = true;
    composeWindow.AutoSave();
    await hold.copyStarted;

    const composeClosedPromise =
      BrowserTestUtils.domWindowClosed(composeWindow);
    EventUtils.synthesizeMouseAtCenter(
      composeWindow.document.getElementById("button-send"),
      {},
      composeWindow
    );
    await TestUtils.waitForCondition(
      () => composeWindow.gWindowLocked,
      "waiting for the send to wait for the autosave"
    );

    const completedPromise = BrowserTestUtils.waitForEvent(
      composeWindow,
      "compose-prepare-message-completed"
    );
    await composeWindow.GenericSendMessage(
      Ci.nsIMsgCompDeliverMode.SaveAsDraft
    );
    const completed = await completedPromise;
    Assert.ok(
      completed.detail?.exception,
      "the second request should fail with an exception"
    );
    Assert.equal(
      completed.detail.msgType,
      Ci.nsIMsgCompDeliverMode.SaveAsDraft,
      "the failure should name the delivery mode of the second request"
    );
    Assert.ok(
      composeWindow.gWindowLocked,
      "the window should stay locked for the waiting send"
    );

    hold.release();
    await composeClosedPromise;
    Assert.stringContains(
      smtpServer.lastSentMessage,
      `Subject: ${subject}`,
      "the server should have received the message"
    );
    Assert.equal(
      hold.events.filter(event => event == "send started").length,
      1,
      "only the waiting send should have started"
    );
  } finally {
    await hold.cleanup();
  }
});

/**
 * Tests that an autosave canceled before it reached the backend doesn't hold
 * up a later send.
 */
add_task(async function test_sendAfterCanceledAutoSave() {
  const { composeWindow, subject } = await newComposeWindow(smtpIdentity);
  const hold = holdAutoSave(composeWindow);
  const onSendMessage = event => {
    if (event.detail.msgType == Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft) {
      event.preventDefault();
    }
  };
  composeWindow.addEventListener("compose-send-message", onSendMessage);
  try {
    composeWindow.gContentChanged = true;
    await composeWindow.AutoSave();
    Assert.ok(
      !composeWindow.gAutoSavingInProgress,
      "the canceled autosave should no longer be in progress"
    );

    await sendAndCheck(composeWindow, subject, hold.events);
  } finally {
    composeWindow.removeEventListener("compose-send-message", onSendMessage);
    await hold.cleanup();
  }
});

/**
 * Tests that no autosave starts while any of several manual saves is still
 * being prepared.
 */
add_task(async function test_autoSaveDuringManualSaves() {
  const { composeWindow } = await newComposeWindow(smtpIdentity);
  const { CompleteGenericSendMessage } = composeWindow;
  const calls = [];
  const gates = [];
  composeWindow.CompleteGenericSendMessage = async msgType => {
    calls.push(msgType);
    if (msgType != Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft) {
      const gate = Promise.withResolvers();
      gates.push(gate);
      await gate.promise;
    }
    return false;
  };

  try {
    const firstSave = composeWindow.GenericSendMessage(
      Ci.nsIMsgCompDeliverMode.SaveAsDraft
    );
    const secondSave = composeWindow.GenericSendMessage(
      Ci.nsIMsgCompDeliverMode.SaveAsTemplate
    );
    await TestUtils.waitForCondition(
      () => gates.length == 2,
      "waiting for both saves to be prepared"
    );

    gates[0].resolve();
    await firstSave;
    composeWindow.gContentChanged = true;
    await composeWindow.AutoSave();
    Assert.ok(
      !calls.includes(Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft),
      "no autosave should start while a manual save is being prepared"
    );

    gates[1].resolve();
    await secondSave;
    composeWindow.gContentChanged = true;
    await composeWindow.AutoSave();
    Assert.ok(
      calls.includes(Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft),
      "an autosave should start once the manual saves have finished"
    );
  } finally {
    composeWindow.CompleteGenericSendMessage = CompleteGenericSendMessage;
    for (const gate of gates) {
      gate.resolve();
    }
    await BrowserTestUtils.closeWindow(composeWindow);
  }
});

/**
 * Asks the compose window whether it can close, and checks that it offers to
 * wait for the operation in progress instead of offering to save.
 *
 * @param {Window} composeWindow - The compose window.
 * @param {string} l10nId - The ID of the expected prompt message.
 */
async function checkCloseOffersToWait(composeWindow, l10nId) {
  const brand = Services.strings
    .createBundle("chrome://branding/locale/brand.properties")
    .GetStringFromName("brandShortName");
  const expectedMessage = new Localization(
    ["messenger/messengercompose/messengercompose.ftl"],
    true
  ).formatValueSync(l10nId, { brand });

  let message;
  const promptPromise = BrowserTestUtils.promiseAlertDialog(null, undefined, {
    callback(win) {
      message = win.document.getElementById("infoBody").textContent;
      win.document.querySelector("dialog").getButton("accept").click();
    },
  });
  Assert.ok(
    !composeWindow.ComposeCanClose(),
    "the window should stay open when choosing to wait"
  );
  await promptPromise;
  Assert.equal(message, expectedMessage, "the prompt should offer to wait");
  Assert.ok(
    !composeWindow.gCloseWindowAfterSave,
    "no save should be set to close the window"
  );
}

/**
 * Tests that closing the window while an autosave is running offers to wait
 * for it, as a save on close couldn't start before it has finished.
 */
add_task(async function test_closeDuringAutoSave() {
  const { composeWindow } = await newComposeWindow(smtpIdentity);
  const hold = holdAutoSave(composeWindow);
  try {
    composeWindow.gContentChanged = true;
    composeWindow.AutoSave();
    await hold.copyStarted;

    await checkCloseOffersToWait(composeWindow, "compose-quit-saving-prompt");

    hold.release();
    await TestUtils.waitForCondition(
      () => !composeWindow.gAutoSavingInProgress,
      "waiting for the autosave to finish"
    );
  } finally {
    await hold.cleanup();
  }
});

/**
 * Tests that closing the window while a send is still being prepared offers
 * to wait for it.
 */
add_task(async function test_closeDuringSendPreparation() {
  const { composeWindow } = await newComposeWindow(smtpIdentity);
  const { CompleteGenericSendMessage } = composeWindow;
  const gate = Promise.withResolvers();
  composeWindow.CompleteGenericSendMessage = async () => {
    await gate.promise;
    return false;
  };

  try {
    const send = composeWindow.GenericSendMessage(Ci.nsIMsgCompDeliverMode.Now);
    composeWindow.gContentChanged = true;
    await checkCloseOffersToWait(composeWindow, "compose-quit-sending-prompt");
    gate.resolve();
    await send;
  } finally {
    composeWindow.CompleteGenericSendMessage = CompleteGenericSendMessage;
    gate.resolve();
    await BrowserTestUtils.closeWindow(composeWindow);
  }
});

/**
 * Tests that quitting while a send is still being prepared doesn't send the
 * message once the preparation can continue.
 */
add_task(async function test_quitDuringSendPreparation() {
  const { composeWindow } = await newComposeWindow(smtpIdentity);
  const beforeSend = Promise.withResolvers();
  composeWindow.addEventListener("beforesend", event => {
    event.preventDefault();
    beforeSend.resolve(event.detail);
  });
  const completed = BrowserTestUtils.waitForEvent(
    composeWindow,
    "compose-prepare-message-completed"
  );
  let sendStarted = false;
  const onSetSender = () => {
    sendStarted = true;
  };
  Services.obs.addObserver(onSetSender, "mail-set-sender");

  try {
    EventUtils.synthesizeMouseAtCenter(
      composeWindow.document.getElementById("button-send"),
      {},
      composeWindow
    );
    const { resolve } = await beforeSend.promise;

    const promptPromise = BrowserTestUtils.promiseAlertDialog("cancel");
    const closedPromise = BrowserTestUtils.domWindowClosed(composeWindow);
    Assert.ok(
      composeWindow.ComposeCanClose(),
      "the window should close when choosing to quit"
    );
    await promptPromise;
    composeWindow.close();
    await closedPromise;

    resolve();
    const { detail } = await completed;
    Assert.ok(detail?.exception, "the preparation should fail");
    Assert.ok(!sendStarted, "the message should not be sent");
  } finally {
    Services.obs.removeObserver(onSetSender, "mail-set-sender");
    if (!composeWindow.closed) {
      await BrowserTestUtils.closeWindow(composeWindow);
    }
  }
});

/**
 * Tests that a send waiting for an autosave doesn't wait forever if the
 * autosave's sender never reports that it has finished, and that the changes
 * the autosave might not have saved are still marked as unsaved.
 */
add_task(async function test_sendAfterAutoSaveNeverFinishes() {
  const { composeWindow, subject } = await newComposeWindow(smtpIdentity);

  /** Accepts the message without ever notifying the listeners. */
  class SilentDraftSend extends MessageSend {
    async createAndSendMessage() {}
  }
  const events = [];
  let autoSaveFinishedAtSend, contentChangedAtSend, saveInProgressAtSend;
  function onSetSender(compose, topic, data) {
    const deliverMode = +data.split(",")[1];
    if (deliverMode == Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft) {
      compose.QueryInterface(Ci.nsIMsgCompose).messageSend =
        new SilentDraftSend();
    } else {
      autoSaveFinishedAtSend = !composeWindow.gAutoSavingInProgress;
      contentChangedAtSend = composeWindow.gContentChanged;
      saveInProgressAtSend = composeWindow.gSaveOperationInProgress;
      events.push("send started");
    }
  }
  Services.obs.addObserver(onSetSender, "mail-set-sender");

  try {
    composeWindow.gContentChanged = true;
    await composeWindow.AutoSave();
    Assert.ok(
      composeWindow.gAutoSavingInProgress,
      "the autosave should still be in progress"
    );

    await sendAndCheck(composeWindow, subject, events);
    Assert.ok(
      autoSaveFinishedAtSend,
      "the send should start only after giving up on the autosave"
    );
    Assert.ok(
      contentChangedAtSend,
      "the changes should be marked as unsaved after giving up"
    );
    Assert.ok(
      saveInProgressAtSend,
      "no other autosave should start before the sender's progress stops"
    );
  } finally {
    Services.obs.removeObserver(onSetSender, "mail-set-sender");
    if (!composeWindow.closed) {
      await BrowserTestUtils.closeWindow(composeWindow);
    }
  }
});

/**
 * Checks that the compose fields point to the draft the autosave saved.
 *
 * @param {nsIMsgCompose} compose - The compose object.
 * @param {string} subject - The subject of the message.
 */
function checkSavedDraft(compose, subject) {
  const draftId = compose.compFields.draftId;
  Assert.ok(draftId, "the autosave should have recorded its draft");
  const draft =
    MailServices.messageServiceFromURI(draftId).messageURIToMsgHdr(draftId);
  Assert.equal(
    draft.folder.URI,
    draftsFolder.URI,
    "the recorded draft should be in the Drafts folder"
  );
  Assert.equal(
    draft.mime2DecodedSubject,
    subject,
    "the recorded draft should be the saved message"
  );
}

/**
 * Tests that when an autosave finishes while a send of the same compose object
 * is in flight, the autosave doesn't close the send's progress, abort the send,
 * or clear it from the compose object. This bypasses the compose window, which
 * would otherwise let the send wait for the autosave.
 */
add_task(async function test_overlappingBackendOperations() {
  const { composeWindow, subject } = await newComposeWindow(smtpIdentity);
  const compose = composeWindow.gMsgCompose;

  const autoSaveCopyStarted = Promise.withResolvers();
  const releaseAutoSaveCopy = Promise.withResolvers();
  /** Holds the autosave in its copy to the Drafts folder. */
  class DelayedDraftSend extends MessageSend {
    async _mimeDoFcc(...args) {
      autoSaveCopyStarted.resolve();
      await releaseAutoSaveCopy.promise;
      return super._mimeDoFcc(...args);
    }
  }

  const releaseDelivery = Promise.withResolvers();
  let sendAborted = false;
  /** Holds the send before delivery and records whether it is aborted. */
  class DelayedMailSend extends MessageSend {
    get wrappedJSObject() {
      return this;
    }
    async _deliverAsMail() {
      await releaseDelivery.promise;
      return super._deliverAsMail();
    }
    abort() {
      sendAborted = true;
      super.abort();
    }
  }
  const messageSend = new DelayedMailSend();

  function onSetSender(composeObject, topic, data) {
    const deliverMode = +data.split(",")[1];
    composeObject.QueryInterface(Ci.nsIMsgCompose).messageSend =
      deliverMode == Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft
        ? new DelayedDraftSend()
        : messageSend;
  }
  Services.obs.addObserver(onSetSender, "mail-set-sender");

  const autoSaveDone = Promise.withResolvers();
  const stateListener = {
    QueryInterface: ChromeUtils.generateQI(["nsIMsgComposeStateListener"]),
    NotifyComposeFieldsReady() {},
    NotifyComposeBodyReady() {},
    ComposeProcessDone(result) {
      autoSaveDone.resolve(result);
    },
    SaveInFolderDone() {},
  };

  const sendProgress = Cc["@mozilla.org/messenger/progress;1"].createInstance(
    Ci.nsIMsgProgress
  );
  let sendProgressStopped = false;
  const progressListener = {
    QueryInterface: ChromeUtils.generateQI([
      "nsIWebProgressListener",
      "nsISupportsWeakReference",
    ]),
    onStateChange(webProgress, request, stateFlags) {
      if (stateFlags & Ci.nsIWebProgressListener.STATE_STOP) {
        sendProgressStopped = true;
      }
    },
    onProgressChange() {},
    onLocationChange() {},
    onStatusChange() {},
    onSecurityChange() {},
    onContentBlockingEvent() {},
  };
  sendProgress.registerListener(progressListener);

  try {
    const accountKey = composeWindow.getCurrentAccountKey();
    const autoSavePromise = compose.sendMsg(
      Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft,
      smtpIdentity,
      accountKey,
      Cc["@mozilla.org/messenger/progress;1"].createInstance(Ci.nsIMsgProgress)
    );
    await autoSaveCopyStarted.promise;

    const sendPromise = compose.sendMsg(
      Ci.nsIMsgCompDeliverMode.Now,
      smtpIdentity,
      accountKey,
      sendProgress
    );
    compose.RegisterStateListener(stateListener);
    releaseAutoSaveCopy.resolve();
    await autoSavePromise;
    Assert.equal(
      await autoSaveDone.promise,
      Cr.NS_OK,
      "the autosave should succeed"
    );
    compose.UnregisterStateListener(stateListener);

    Assert.ok(!sendProgressStopped, "the send's progress should not stop");
    Assert.ok(!sendAborted, "the send should not be aborted");
    Assert.equal(
      compose.messageSend?.wrappedJSObject,
      messageSend,
      "the compose object should still hold the send"
    );
    checkSavedDraft(compose, subject);

    releaseDelivery.resolve();
    await sendPromise;
    Assert.stringContains(
      smtpServer.lastSentMessage,
      `Subject: ${subject}`,
      "the server should have received the message"
    );
  } finally {
    Services.obs.removeObserver(onSetSender, "mail-set-sender");
    releaseAutoSaveCopy.resolve();
    releaseDelivery.resolve();
    await BrowserTestUtils.closeWindow(composeWindow);
  }
});

/**
 * Tests that when a send of the same compose object, including its copy to the
 * Sent folder, finishes after an autosave's copy to the Drafts folder but
 * before the autosave has finished, the autosave still records the draft it
 * saved.
 */
add_task(async function test_sendFinishingDuringAutoSave() {
  smtpIdentity.doFcc = true;
  smtpIdentity.fccFolderURI = sentFolder.URI;
  const { composeWindow, subject } = await newComposeWindow(smtpIdentity);
  const compose = composeWindow.gMsgCompose;
  const hold = holdAutoSave(composeWindow, { afterCopy: true });
  const processDone = () =>
    hold.events.filter(event => event.startsWith("process done")).length;

  try {
    const accountKey = composeWindow.getCurrentAccountKey();
    const autoSavePromise = compose.sendMsg(
      Ci.nsIMsgCompDeliverMode.AutoSaveAsDraft,
      smtpIdentity,
      accountKey,
      Cc["@mozilla.org/messenger/progress;1"].createInstance(Ci.nsIMsgProgress)
    );
    await hold.copyStarted;

    await compose.sendMsg(
      Ci.nsIMsgCompDeliverMode.Now,
      smtpIdentity,
      accountKey,
      Cc["@mozilla.org/messenger/progress;1"].createInstance(Ci.nsIMsgProgress)
    );
    await TestUtils.waitForCondition(
      () => processDone() == 1,
      "waiting for the send to finish"
    );
    Assert.equal(
      sentFolder.getTotalMessages(false),
      1,
      "the send should have copied the message to the Sent folder"
    );

    hold.release();
    await autoSavePromise;
    await TestUtils.waitForCondition(
      () => processDone() == 2,
      "waiting for the autosave to finish"
    );
    checkSavedDraft(compose, subject);
  } finally {
    smtpIdentity.doFcc = false;
    smtpIdentity.fccFolderURI = "";
    await hold.cleanup();
  }
});

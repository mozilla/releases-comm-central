/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests that messages in subfolders of Drafts and Templates folders are
 * treated according to the nearest designated folder, also when a Drafts
 * folder is nested inside a Templates folder or vice versa.
 */

const { MessageGenerator } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/MessageGenerator.sys.mjs"
);

const { check_notification_displayed, wait_for_notification_to_show } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/NotificationBoxHelpers.sys.mjs"
  );

const tabmail = document.getElementById("tabmail");
const about3Pane = tabmail.currentAbout3Pane;
const { commandController, displayFolder, messageBrowser, threadPane } =
  about3Pane;
const { Drafts, Templates } = Ci.nsMsgFolderFlags;

let rootFolder;

add_setup(function () {
  const account = MailServices.accounts.createLocalMailAccount();
  rootFolder = account.incomingServer.rootFolder.QueryInterface(
    Ci.nsIMsgLocalMailFolder
  );
  registerCleanupFunction(() => {
    MailServices.accounts.removeAccount(account, false);
  });
});

/**
 * Create outer/inner/Project with the given flags on outer and inner, add a
 * message to Project, display Project and select the message.
 */
async function selectNestedMessage(name, outerFlags, innerFlags) {
  const outer = rootFolder
    .createLocalSubfolder(`${name} outer`)
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  outer.setFlag(outerFlags);
  const inner = outer
    .createLocalSubfolder(`${name} inner`)
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  inner.setFlag(innerFlags);
  const project = inner
    .createLocalSubfolder(`${name} project`)
    .QueryInterface(Ci.nsIMsgLocalMailFolder);
  project.addMessage(new MessageGenerator().makeMessage().toMessageString());

  displayFolder(project);
  await TestUtils.waitForCondition(
    () => about3Pane.gFolder == project && about3Pane.gDBView?.rowCount == 1,
    "the folder should be displayed"
  );
  const loaded = messageLoadedIn(messageBrowser);
  about3Pane.threadTree.selectedIndex = 0;
  await loaded;
}

/**
 * Activate the selected message (as by double-click or Enter) and return the
 * command this runs.
 */
function activatedCommand() {
  const original = commandController.doCommand;
  let command;
  commandController.doCommand = cmd => {
    command = cmd;
  };
  try {
    threadPane._onItemActivate(new about3Pane.Event("dblclick"));
  } finally {
    commandController.doCommand = original;
  }
  return command;
}

/**
 * Check how the selected message is treated.
 *
 * @param {object} expected
 * @param {boolean} expected.draft - Whether it is treated as a draft.
 * @param {boolean} expected.template - Whether it is treated as a template.
 * @param {string} expected.activate - The command activating it runs.
 */
async function checkSelectedMessage({ draft, template, activate }) {
  Assert.equal(
    commandController.isCommandEnabled("cmd_editDraftMsg"),
    draft,
    "Edit Draft should be enabled for drafts only"
  );
  Assert.equal(
    commandController.isCommandEnabled("cmd_newMsgFromTemplate"),
    template,
    "New Message from Template should be enabled for templates only"
  );
  Assert.equal(
    commandController.isCommandEnabled("cmd_editTemplateMsg"),
    template,
    "Edit Template should be enabled for templates only"
  );

  window.showCommandInSpecialFolder("cmd_editDraftMsg", Drafts);
  window.showCommandInSpecialFolder(
    ["cmd_newMsgFromTemplate", "cmd_editTemplateMsg"],
    Templates
  );
  Assert.equal(
    document.getElementById("cmd_editDraftMsg").hidden,
    !draft,
    "the Edit Draft menu item should be shown for drafts only"
  );
  Assert.equal(
    document.getElementById("cmd_newMsgFromTemplate").hidden,
    !template,
    "the New Message from Template menu item should be shown for templates only"
  );
  Assert.equal(
    document.getElementById("cmd_editTemplateMsg").hidden,
    !template,
    "the Edit Template menu item should be shown for templates only"
  );

  Assert.equal(
    activatedCommand(),
    activate,
    "activating the message should run the expected command"
  );

  const aboutMessage = messageBrowser.contentWindow;
  if (draft) {
    await wait_for_notification_to_show(
      aboutMessage,
      "mail-notification-top",
      "draftMsgContent"
    );
  } else {
    await TestUtils.waitForTick();
    Assert.ok(
      !check_notification_displayed(
        aboutMessage,
        "mail-notification-top",
        "draftMsgContent"
      ),
      "there should be no draft notification"
    );
  }
}

add_task(async function testDraftsInsideTemplates() {
  await selectNestedMessage("draftsInTemplates", Templates, Drafts);
  await checkSelectedMessage({
    draft: true,
    template: false,
    activate: "cmd_editDraftMsg",
  });
});

add_task(async function testTemplatesInsideDrafts() {
  await selectNestedMessage("templatesInDrafts", Drafts, Templates);
  await checkSelectedMessage({
    draft: false,
    template: true,
    activate: "cmd_newMsgFromTemplate",
  });
});

add_task(async function testBothFlags() {
  // A folder designated as both offers both, and opens messages as drafts.
  // (Only deleting them is restricted, see test_saveDraftSubfolder.js.)
  await selectNestedMessage("bothFlags", 0, Drafts | Templates);
  await checkSelectedMessage({
    draft: true,
    template: true,
    activate: "cmd_editDraftMsg",
  });
});

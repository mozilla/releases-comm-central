/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Tests the subject of new messages that are based on another message: The
 * "(was: Old topic)" part is only removed when replying, and not e.g. when a
 * saved draft is opened again. Reply prefixes are kept.
 */

const { Reply, ReplyAll, ReplyToSender, ReplyToGroup } = Ci.nsIMsgCompType;
const { ReplyToSenderAndGroup, ReplyToList } = Ci.nsIMsgCompType;
const { Draft, Template, EditTemplate, EditAsNew } = Ci.nsIMsgCompType;
const { Redirect, ForwardAsAttachment, ForwardInline } = Ci.nsIMsgCompType;

const REPLY_TYPES = {
  Reply,
  ReplyAll,
  ReplyToSender,
  ReplyToGroup,
  ReplyToSenderAndGroup,
  ReplyToList,
};
const EDIT_TYPES = { Draft, Template, EditTemplate, EditAsNew };
const FORWARD_TYPES = { ForwardAsAttachment, ForwardInline };

let gMessageCount = 0;

add_setup(function () {
  localAccountUtils.loadLocalMailAccount();
});

/**
 * Add a message to the inbox.
 *
 * @param {string} subject
 * @param {string} [reference] - Message ID for the References header.
 * @returns {nsIMsgDBHdr}
 */
function addMessage(subject, reference) {
  return localAccountUtils.inboxFolder
    .QueryInterface(Ci.nsIMsgLocalMailFolder)
    .addMessage(
      "From - Mon Jan 01 00:00:00 2024\r\n" +
        "From: sender@example.invalid\r\n" +
        "To: recipient@example.invalid\r\n" +
        `Subject: ${subject}\r\n` +
        `Message-ID: <message-${++gMessageCount}@example.invalid>\r\n` +
        (reference ? `References: <${reference}>\r\n` : "") +
        "\r\n" +
        "Body\r\n"
    );
}

/**
 * Start composing based on a message in a folder.
 *
 * @param {nsIMsgDBHdr} msgHdr
 * @param {MSG_ComposeType} type
 * @returns {string} The subject of the new message.
 */
function getComposeSubject(msgHdr, type) {
  return getComposeSubjectForURI(msgHdr.folder.getUriForMsg(msgHdr), type);
}

/**
 * Start composing based on a message.
 *
 * @param {string} uri - Message URI, or the file URL of an .eml file.
 * @param {MSG_ComposeType} type
 * @returns {string} The subject of the new message.
 */
function getComposeSubjectForURI(uri, type) {
  const fields = Cc[
    "@mozilla.org/messengercompose/composefields;1"
  ].createInstance(Ci.nsIMsgCompFields);
  if (type == Draft) {
    fields.draftId = uri;
  }

  const params = Cc[
    "@mozilla.org/messengercompose/composeparams;1"
  ].createInstance(Ci.nsIMsgComposeParams);
  params.type = type;
  params.originalMsgURI = uri;
  params.composeFields = fields;
  MailServices.compose.initCompose(params);
  return fields.subject;
}

add_task(function test_stripInReply() {
  const msgHdr = addMessage(
    "New topic (was: Old topic)",
    "missing@example.invalid"
  );
  for (const [name, type] of Object.entries(REPLY_TYPES)) {
    Assert.equal(
      getComposeSubject(msgHdr, type),
      "Re: New topic",
      `${name} should remove the old topic`
    );
  }
});

add_task(function test_keepInReply() {
  const firstHdr = addMessage("New topic (was: Old topic)");
  Assert.equal(
    getComposeSubject(firstHdr, Reply),
    "Re: New topic (was: Old topic)",
    "replying to the start of a thread should keep the old topic"
  );

  const secondHdr = addMessage(
    "Re: New topic (was: Old topic)",
    firstHdr.messageId
  );
  Assert.equal(
    getComposeSubject(secondHdr, Reply),
    "Re: New topic (was: Old topic)",
    "replying should keep the old topic if the thread started with it"
  );
});

add_task(function test_keepWhenEditing() {
  for (const subject of [
    "New topic (was: Old topic)",
    "Re: New topic (was: Old topic)",
    "New topic (was: Old topic) and more",
  ]) {
    const msgHdr = addMessage(subject, "missing@example.invalid");
    for (const [name, type] of Object.entries(EDIT_TYPES)) {
      Assert.equal(
        getComposeSubject(msgHdr, type),
        subject,
        `${name} should keep the subject unchanged`
      );
    }
  }
});

add_task(function test_keepWhenForwarding() {
  const msgHdr = addMessage(
    "New topic (was: Old topic)",
    "missing@example.invalid"
  );
  Assert.equal(
    getComposeSubject(msgHdr, Redirect),
    "New topic (was: Old topic)",
    "Redirect should keep the old topic"
  );
  for (const [name, type] of Object.entries(FORWARD_TYPES)) {
    Assert.equal(
      getComposeSubject(msgHdr, type),
      "Fwd: New topic (was: Old topic)",
      `${name} should keep the old topic`
    );
  }
});

add_task(function test_keepReplyPrefix() {
  for (const prefix of ["Re:", "RE:", "Re[2]:"]) {
    const msgHdr = addMessage(`${prefix} Topic`);
    Assert.equal(
      getComposeSubject(msgHdr, Redirect),
      "Re: Topic",
      `Redirect should keep the reply prefix "${prefix}"`
    );
    for (const [name, type] of Object.entries(FORWARD_TYPES)) {
      Assert.equal(
        getComposeSubject(msgHdr, type),
        "Fwd: Re: Topic",
        `${name} should keep the reply prefix "${prefix}"`
      );
    }
  }
});

add_task(function test_noReplyPrefixAdded() {
  const msgHdr = addMessage("Topic");
  Assert.equal(
    getComposeSubject(msgHdr, Redirect),
    "Topic",
    "Redirect should not add a reply prefix"
  );
  for (const [name, type] of Object.entries(FORWARD_TYPES)) {
    Assert.equal(
      getComposeSubject(msgHdr, type),
      "Fwd: Topic",
      `${name} should not add a reply prefix`
    );
  }
});

add_task(async function test_replyPrefixFromFile() {
  // The subject of an .eml file still includes the reply prefix.
  const path = PathUtils.join(PathUtils.profileDir, "reply.eml");
  await IOUtils.writeUTF8(
    path,
    "From: sender@example.invalid\r\n" +
      "To: recipient@example.invalid\r\n" +
      "Subject: Re: Topic\r\n" +
      "Message-ID: <file@example.invalid>\r\n" +
      "\r\n" +
      "Body\r\n"
  );
  const uri = PathUtils.toFileURI(path) + "?type=application/x-message-display";
  Assert.equal(
    getComposeSubjectForURI(uri, Redirect),
    "Re: Topic",
    "Redirect should not add a second reply prefix for an .eml file"
  );
  Assert.equal(
    getComposeSubjectForURI(uri, ForwardInline),
    "Fwd: Re: Topic",
    "ForwardInline should not add a second reply prefix for an .eml file"
  );
});

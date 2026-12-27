/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Tests that the "(was: Old topic)" part of a subject is only removed when
 * replying, and not e.g. when a saved draft is opened again.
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
 * Start composing based on a message.
 *
 * @param {nsIMsgDBHdr} msgHdr
 * @param {MSG_ComposeType} type
 * @returns {string} The subject of the new message.
 */
function getComposeSubject(msgHdr, type) {
  const uri = msgHdr.folder.getUriForMsg(msgHdr);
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

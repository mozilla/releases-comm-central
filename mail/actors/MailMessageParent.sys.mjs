/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { MailServices } from "resource:///modules/MailServices.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};
XPCOMUtils.defineLazyServiceGetter(
  lazy,
  "certDB",
  "@mozilla.org/security/x509certdb;1",
  Ci.nsIX509CertDB
);

export class MailMessageParent extends JSWindowActorParent {
  receiveMessage(message) {
    // `win` is the about:message window.
    const win = this.browsingContext.embedderElement?.documentGlobal;
    if (!win?.gMessageURI) {
      return;
    }
    // Check the message is for this message. File messages are always in
    // their own about:message, so no check is necessary.
    if (message.data?.uri && !win.gMessageURI.startsWith("file:")) {
      const messageDataURI = new URL(message.data.uri);
      if (message.data.uri.startsWith("mail-message:")) {
        const params = messageDataURI.searchParams;
        if (
          params.get("key") != win.gMessage.messageKey ||
          params.get("folder") != win.gFolder.URI
        ) {
          console.warn(
            `${message.name} for ${messageDataURI} but gMessageURI is ${win.gMessageURI}`
          );
          return;
        }
      } else {
        const messageService = MailServices.messageServiceFromURI(
          win.gMessageURI
        );
        let messageURL = messageService.getUrlForUri(win.gMessageURI);
        messageURL = messageURL.mutate().setUserPass("").finalize();
        messageDataURI.username = "";
        messageDataURI.password = "";
        if (messageDataURI != messageURL.spec) {
          console.warn(
            `${message.name} for ${messageDataURI} but gMessageURI is ${messageURL.spec}`
          );
          return;
        }
      }
    }

    switch (message.name) {
      // From MailMessageChild:
      case "MailMessage:VisibilityChange":
        win.autoMarkAsRead();
        break;

      // From ProgressListener:
      case "MailMessage:StartHeaders":
        win.messageProgressListener.onStartHeaders();
        break;
      case "MailMessage:HeadersComplete":
        win.msgLoading = true;
        win.dispatchEvent(
          new CustomEvent("MsgLoading", { detail: win.gMessage, bubbles: true })
        );
        win.messageProgressListener.processHeaders(
          message.data.headerNames,
          message.data.headerValues
        );
        break;
      case "MailMessage:BodyComplete":
        win.autoMarkAsRead();
        break;
      case "MailMessage:AttachmentsComplete":
        for (const attachment of message.data.attachments) {
          win.messageProgressListener.handleAttachment(
            attachment.contentType,
            attachment.url,
            attachment.displayName,
            attachment.uri,
            attachment.notDownloaded
          );
          for (const key of [
            "X-Mozilla-PartURL",
            "X-Mozilla-PartSize",
            "X-Mozilla-PartDownloaded",
            "Content-Description",
            "Content-Type",
            "Content-Encoding",
          ]) {
            if (Object.hasOwn(attachment, key)) {
              win.messageProgressListener.addAttachmentField(
                key,
                attachment[key]
              );
            }
          }
        }
        break;
      case "MailMessage:DOMContentLoaded": {
        if (!win.gMessageURI) {
          // The loaded message is no longer relevant.
          return;
        }
        win.currentCharacterSet = message.data.characterSet;
        const mimeHeaders = Cc[
          "@mozilla.org/messenger/mimeheaders;1"
        ].createInstance(Ci.nsIMimeHeaders);
        mimeHeaders.initialize(message.data.mimeHeaders);
        if (message.data.imipItemString) {
          const imipItem = Cc[
            "@mozilla.org/calendar/itip-item;1"
          ].createInstance(Ci.calIItipItem);
          imipItem.init(message.data.imipItemString);
          imipItem.sender = mimeHeaders.extractHeader("From", false);
          win.calImipBar.showImipBar(imipItem, message.data.imipMethod);
        }
        win.messageProgressListener.onEndAllAttachments();
        win.messageProgressListener.onEndMsgDownload(
          Services.io.newURI(message.data.uri),
          mimeHeaders
        );
        break;
      }

      // From OpenPGPSink:
      case "MailMessage:OpenPGPIgnoreStatusFrom":
        win.openpgpSink.ignoreStatusFrom(message.data.originMimePartNumber);
        break;
      case "MailMessage:HandleSMimeMessage":
        win.openpgpSink.handleSMimeMessage(
          message.data.uri,
          message.data.mimePartNumber,
          message.data.contentType
        );
        break;
      case "MailMessage:ModifyMessageHeaders":
        win.openpgpSink.modifyMessageHeaders(
          message.data.uri,
          message.data.headerData,
          message.data.mimePartNumber
        );
        break;
      case "MailMessage:UpdateSecurityStatus":
        win.openpgpSink.updateSecurityStatus(
          message.data.exitCode,
          message.data.statusFlags,
          message.data.extStatusFlags,
          message.data.keyId,
          message.data.userId,
          message.data.sigDetails,
          message.data.errorMsg,
          message.data.blockSeparation,
          message.data.uri,
          message.data.extraDetails,
          message.data.mimePartNumber
        );
        break;
      case "MailMessage:ProcessUnobtrusiveSignature":
        win.openpgpSink.processUnobtrusiveSignature(
          message.data.payload,
          message.data.sigHeaderLine,
          message.data.fromAddr,
          message.data.messageTime,
          Services.io.newURI(message.data.uri),
          message.data.mimePartNumber
        );
        break;

      // From SMIMESink:
      case "MailMessage:SMIMEIgnoreStatusFrom":
        win.smimeSink.ignoreStatusFrom(message.data.originMimePartNumber);
        break;
      case "MailMessage:SignatureProcessingStarted":
        win.smimeSink.signatureProcessingStarted(
          message.data.nestingLevel,
          message.data.uri
        );
        break;
      case "MailMessage:SignedStatus":
        win.smimeSink.signedStatus(
          message.data.nestingLevel,
          message.data.signatureStatus,
          message.data.reason,
          message.data.signerCert
            ? lazy.certDB.constructX509FromBase64(message.data.signerCert)
            : null,
          message.data.uri,
          message.data.originMimePartNumber,
          message.data.signatureAlgorithm,
          message.data.digestAlgorithm
        );
        break;
      case "MailMessage:ResetSignedStatus":
        win.smimeSink.resetSignedStatus(message.data.uri);
        break;
      case "MailMessage:EncryptionStatus":
        win.smimeSink.encryptionStatus(
          message.data.nestingLevel,
          message.data.encryptionStatus,
          message.data.receipientCert
            ? lazy.certDB.constructX509FromBase64(message.data.receipientCert)
            : null,
          message.data.uri,
          message.data.originMimePartNumber,
          message.data.contentEncAlgorithm,
          message.data.encryptionKeyBits,
          message.data.keyEncAlgorithm
        );
        break;
    }
  }
}

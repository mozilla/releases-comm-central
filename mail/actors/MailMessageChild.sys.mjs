/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { PhishingDetector } from "resource:///modules/PhishingDetector.sys.mjs";

export class MailMessageChild extends JSWindowActorChild {
  handleEvent(event) {
    switch (event.type) {
      case "click":
        this.onClick(event);
        break;
      case "resize":
        this.onResize(event);
        break;
      case "visibilitychange":
        this.onVisibilityChange(event);
        break;
    }
  }

  receiveMessage(message) {
    switch (message.name) {
      case "MailMessage:AnalyzeMessageBody":
        return PhishingDetector.analyzeMessageBody(this.document);
      case "MailMessage:GetSelectionForQuoting":
        return this.getSelectionForQuoting();
    }
    return undefined;
  }

  onClick(event) {
    const { button, target } = event;

    // Is this an image that we might want to scale?
    if (button == 0 && HTMLImageElement.isInstance(target) && target.src) {
      // Make sure it loaded successfully. No action if not or a broken link.
      const req = target.getRequest(Ci.nsIImageLoadingContent.CURRENT_REQUEST);
      if (!req || req.imageStatus & Ci.imgIRequest.STATUS_ERROR) {
        return;
      }

      // Is it an image?
      if (target.localName == "img" && target.hasAttribute("overflowing")) {
        event.preventDefault();
        target.toggleAttribute("shrinktofit");
      }
    }
  }

  onResize(event) {
    const win = event.target;
    const doc = win.document;
    // Bail out if it's http content or we don't have images.
    if (doc?.URL.startsWith("http") || !doc?.images) {
      return;
    }

    const availableWidth = Math.max(
      doc.body.scrollWidth,
      win.visualViewport.width
    );

    const adjustImg = img => {
      if (img.hasAttribute("shrinktofit")) {
        // overflowing: Whether the image is overflowing visible area.
        img.toggleAttribute("overflowing", img.naturalWidth > img.clientWidth);
      } else if (img.hasAttribute("overflowing")) {
        const isOverflowing = img.clientWidth >= availableWidth;
        img.toggleAttribute("overflowing", isOverflowing);
        img.toggleAttribute("shrinktofit", !isOverflowing);
      }
    };

    for (const img of doc.querySelectorAll(
      "img:is([shrinktofit],[overflowing])"
    )) {
      if (img.closest("[href]")) {
        continue;
      }
      if (!img.complete) {
        img.addEventListener("load", event => adjustImg(event.target), {
          once: true,
        });
      } else {
        adjustImg(img);
      }
    }
  }

  onVisibilityChange(event) {
    if (event.target.visibilityState == "visible") {
      this.sendAsyncMessage("MailMessage:VisibilityChange");
    }
  }

  /**
   * Returns the selection (as an HTML fragment) for quoting.
   *
   * @returns {string}
   */
  getSelectionForQuoting() {
    const selection = this.browsingContext.associatedWindow?.getSelection();
    if (!selection || selection.type != "Range") {
      return "";
    }

    const node = selection.focusNode;
    if (!node) {
      return "";
    }

    const requireMultipleWords = Services.prefs.getBoolPref(
      "mailnews.reply_quoting_selection.multi_word"
    );
    const charsOnlyIf = Services.prefs.getStringPref(
      "mailnews.reply_quoting_selection.only_if_chars"
    );

    if (requireMultipleWords || charsOnlyIf) {
      const plain = selection.toStringWithFormat(
        "text/plain",
        Ci.nsIDocumentEncoder.OutputRaw |
          Ci.nsIDocumentEncoder.SkipInvisibleContent,
        0
      );

      // If "mailnews.reply_quoting_selection.multi_word" is on, then there
      // must be at least two words selected in order to quote just the
      // selected text.
      if (requireMultipleWords) {
        if (!plain || !/\S\s+\S/.test(plain)) {
          return "";
        }
      }

      // If "mailnews.reply_quoting_selection.only_if_chars" has a value,
      // then at least one of the characters must be present in order to
      // quote just the selected text.
      if (charsOnlyIf) {
        let foundChar = false;
        for (const char of Array.from(charsOnlyIf)) {
          if (plain.includes(char)) {
            foundChar = true;
            break;
          }
        }
        if (!foundChar) {
          return "";
        }
      }
    }

    let html = selection.toStringWithFormat(
      "text/html",
      Ci.nsIDocumentEncoder.OutputRaw |
        Ci.nsIDocumentEncoder.SkipInvisibleContent,
      0
    );

    // Now remove <span class="moz-txt-citetags">&gt; </span>.
    let spanInd = html.indexOf(`<span class="moz-txt-citetags">`);
    while (spanInd != -1) {
      const endInd = html.indexOf("</span>", spanInd);
      if (endInd == -1) {
        break; // Oops, where is the closing tag gone?
      }
      html = html.substring(0, spanInd) + html.substring(endInd + 7);
      spanInd = html.indexOf(`<span class="moz-txt-citetags">`);
    }

    // Wrap in <pre> if it's an actual HTML <pre> block or a plain-text email.
    let isInPre = false;
    if (node.closest) {
      isInPre = node.closest("pre");
    } else {
      isInPre =
        node.parentNode.closest("pre") ||
        node.ownerDocument.querySelector(
          "body > div:first-of-type.moz-text-plain"
        );
    }
    if (isInPre) {
      return `<pre class="moz-quote-pre" wrap="">${html}</pre>`;
    }
    return html;
  }
}

/**
 * Process actor that listens for docShells being created or destroyed, and
 * sets up ProgressListeners on message pane docShells only.
 */
export class MailMessageObserverChild extends JSProcessActorChild {
  static #progressListeners = new Map();

  observe(subject, topic) {
    switch (topic) {
      case "webnavigation-create":
        this.onCreated(subject.QueryInterface(Ci.nsIDocShell));
        break;
      case "webnavigation-destroy":
        this.onDestroyed(subject.QueryInterface(Ci.nsIDocShell));
        break;
    }
  }

  onCreated(docShell) {
    if (docShell.name && docShell.name != "messagepane") {
      return;
    }

    if (
      MailMessageObserverChild.#progressListeners.has(docShell.outerWindowID)
    ) {
      return;
    }

    const listener = new ProgressListener();
    const webProgress = docShell
      .QueryInterface(Ci.nsIInterfaceRequestor)
      .getInterface(Ci.nsIWebProgress);
    webProgress.addProgressListener(
      listener,
      Ci.nsIWebProgress.NOTIFY_STATE_REQUEST
    );
    MailMessageObserverChild.#progressListeners.set(
      docShell.outerWindowID,
      listener
    );
  }

  onDestroyed(docShell) {
    const listener = MailMessageObserverChild.#progressListeners.get(
      docShell.outerWindowID
    );
    if (listener) {
      const webProgress = docShell
        .QueryInterface(Ci.nsIInterfaceRequestor)
        .getInterface(Ci.nsIWebProgress);
      webProgress.removeProgressListener(
        listener,
        Ci.nsIWebProgress.NOTIFY_STATE_REQUEST
      );
      MailMessageObserverChild.#progressListeners.delete(
        docShell.outerWindowID
      );
    }
  }
}

/**
 * Process actors aren't automatically run in the parent process. We'll do it
 * when this file is loaded (by importing the module in about:message).
 */
if (Services.appinfo.processType == Services.appinfo.PROCESS_TYPE_DEFAULT) {
  const observer = new MailMessageObserverChild();
  Services.obs.addObserver(
    (subject, topic) => observer.observe(subject, topic),
    "webnavigation-create"
  );
  Services.obs.addObserver(
    (subject, topic) => observer.observe(subject, topic),
    "webnavigation-destroy"
  );
}

/**
 * Receives a message's headers as we display the message through our mime converter.
 *
 * @see {nsIMailChannel}
 * @implements {nsIMailProgressListener}
 * @implements {nsIWebProgressListener}
 * @implements {nsISupportsWeakReference}
 */
class ProgressListener {
  QueryInterface = ChromeUtils.generateQI([
    "nsIMailProgressListener",
    "nsIWebProgressListener",
    "nsISupportsWeakReference",
  ]);

  /**
   * Step 1: A message has started loading (if the flags include STATE_START).
   *
   * @param {nsIWebProgress} webProgress
   * @param {nsIRequest} request
   * @param {integer} stateFlags
   * @param {nsresult} _status
   * @see {nsIWebProgressListener}
   */
  onStateChange(webProgress, request, stateFlags, _status) {
    if (
      !(request instanceof Ci.nsIChannel) ||
      !(request instanceof Ci.nsIMailChannel) ||
      !(stateFlags & Ci.nsIWebProgressListener.STATE_START)
    ) {
      return;
    }

    this.win = webProgress.DOMWindow;
    request.openpgpSink = new OpenPGPSink(this);
    request.smimeSink = new SMIMESink(this);
    request.listener = this;
    this.send("MailMessage:StartHeaders", { uri: request.URI.spec });
  }

  /**
   * Step 2: The message headers are available on the channel.
   *
   * @param {nsIMailChannel} mailChannel
   * @see {nsIMailProgressListener}
   */
  onHeadersComplete(mailChannel) {
    this.mailChannel = mailChannel;
    this.send("MailMessage:HeadersComplete", {
      uri: mailChannel.QueryInterface(Ci.nsIChannel).URI.spec,
      headerNames: mailChannel.headerNames,
      headerValues: mailChannel.headerValues,
    });

    this.win.addEventListener(
      "DOMContentLoaded",
      event => this.onDOMContentLoaded(event),
      { once: true }
    );
  }

  /**
   * Step 3: The parser has finished reading the body of the message.
   *
   * @param {nsIMailChannel} mailChannel
   * @see {nsIMailProgressListener}
   */
  onBodyComplete(mailChannel) {
    this.send("MailMessage:BodyComplete", {
      uri: mailChannel.QueryInterface(Ci.nsIChannel).URI.spec,
    });
  }

  /**
   * Step 4: The attachment information is available on the channel.
   *
   * @param {nsIMailChannel} mailChannel
   * @see {nsIMailProgressListener}
   */
  onAttachmentsComplete(mailChannel) {
    this.send("MailMessage:AttachmentsComplete", {
      uri: mailChannel.QueryInterface(Ci.nsIChannel).URI.spec,
      attachments: mailChannel.attachments.map(attachment => {
        const obj = {};
        for (const key of [
          // These properties always exist (see handleAttachmentFromMIME).
          "contentType",
          "url",
          "displayName",
          "uri",
          "notDownloaded",
          // These ones are optional (see addAttachmentFieldFromMIME).
          "X-Mozilla-PartURL",
          "X-Mozilla-PartSize",
          "X-Mozilla-PartDownloaded",
          "Content-Description",
          "Content-Type",
          "Content-Encoding",
        ]) {
          if (attachment.hasKey(key)) {
            obj[key] = attachment.getProperty(key);
          }
        }
        return obj;
      }),
    });
  }

  /**
   * Step 5: The message HTML is complete, but external resources such as
   * images may not have loaded yet. The docShell will handle them – for our
   * purposes, message loading has finished.
   */
  onDOMContentLoaded(event) {
    const doc = event.target;
    const win = doc.documentGlobal;
    if (!win.docShell.isTopLevelContentDocShell) {
      return;
    }
    const channel = win.docShell.currentDocumentChannel;
    channel.QueryInterface(Ci.nsIMailChannel);
    channel.openpgpSink = null;
    channel.smimeSink = null;

    this.send("MailMessage:DOMContentLoaded", {
      uri: this.win.location.href,
      characterSet: channel.mailCharacterSet,
      mimeHeaders: this.mailChannel.mimeHeaders.allHeaders,
      imipMethod: this.mailChannel.imipMethod,
      imipItemString: this.mailChannel.imipItemString,
    });

    // Rewrite any anchor elements' href attribute to reflect that the loaded
    // document is a mailnews url. This will cause docShell to scroll to the
    // element in the document rather than opening the link externally.
    for (const linkNode of doc.links) {
      if (!linkNode.hash) {
        continue;
      }

      // We have a ref fragment which may reference a node in this document.
      // Ensure html in mail anchors work as expected.
      const anchorId = linkNode.hash.replace("#", "");
      // Continue if an id (html5) or name attribute value for the ref is not
      // found in this document.
      try {
        if (
          !linkNode.ownerDocument.querySelector(
            `#${anchorId},[name='${anchorId}']`
          )
        ) {
          continue;
        }
      } catch (ex) {
        // invalid selector
        continue;
      }

      // Then check if the href url matches the document baseURL.
      if (
        Services.io.newURI(linkNode.href).specIgnoringRef !=
        Services.io.newURI(linkNode.baseURI).specIgnoringRef
      ) {
        continue;
      }

      // Finally, if the document url is a message url, and the anchor href is
      // http, it needs to be adjusted so docShell finds the node.
      const messageURI = Services.io.newURI(linkNode.ownerDocument.URL);
      if (
        messageURI instanceof Ci.nsIMsgMailNewsUrl &&
        linkNode.href.startsWith("http")
      ) {
        linkNode.href = messageURI.specIgnoringRef + linkNode.hash;
      }
    }

    // Scale any overflowing images, exclude http content.
    if (!doc.URL.startsWith("http") && doc.images.length) {
      doc.body.clientWidth; // Force layout.
      const adjustImg = img => {
        img.toggleAttribute("overflowing", img.naturalWidth > img.clientWidth);
      };
      for (const img of doc.images) {
        // No zooming for children of clickable links.
        if (img.closest("[href]")) {
          continue;
        }
        img.toggleAttribute("shrinktofit", true);
        if (!img.complete) {
          img.addEventListener("load", () => adjustImg(img), { once: true });
        } else {
          adjustImg(img);
        }
      }
    }
  }

  /**
   * Send a message to the parent actor.
   *
   * @param {string} name
   * @param {object} [data]
   */
  send(name, data) {
    const actor = this.win.windowGlobalChild.getActor("MailMessage");
    if (actor) {
      actor.sendAsyncMessage(name, data);
    }
  }
}

/**
 * @implements {nsIMsgOpenPGPSink}
 */
class OpenPGPSink {
  QueryInterface = ChromeUtils.generateQI(["nsIMsgOpenPGPSink"]);

  constructor(progressListener) {
    this.send = progressListener.send.bind(progressListener);
  }
  ignoreStatusFrom(originMimePartNumber) {
    this.send("MailMessage:OpenPGPIgnoreStatusFrom", { originMimePartNumber });
  }
  handleSMimeMessage(uri, mimePartNumber, contentType) {
    this.send("MailMessage:HandleSMimeMessage", {
      uri,
      mimePartNumber,
      contentType,
    });
  }
  modifyMessageHeaders(uri, headerData, mimePartNumber) {
    this.send("MailMessage:ModifyMessageHeaders", {
      uri,
      headerData,
      mimePartNumber,
    });
  }
  updateSecurityStatus(
    exitCode,
    statusFlags,
    extStatusFlags,
    keyId,
    userId,
    sigDetails,
    errorMsg,
    blockSeparation,
    uri,
    extraDetails,
    mimePartNumber
  ) {
    this.send("MailMessage:UpdateSecurityStatus", {
      exitCode,
      statusFlags,
      extStatusFlags,
      keyId,
      userId,
      sigDetails,
      errorMsg,
      blockSeparation,
      uri,
      extraDetails,
      mimePartNumber,
    });
  }
  processUnobtrusiveSignature(
    payload,
    sigHeaderLine,
    fromAddr,
    messageTime,
    uri,
    mimePartNumber
  ) {
    this.send("MailMessage:ProcessUnobtrusiveSignature", {
      payload,
      sigHeaderLine,
      fromAddr,
      messageTime,
      uri: uri.spec,
      mimePartNumber,
    });
  }
}

/**
 * @implements {nsIMsgSMIMESink}
 */
class SMIMESink {
  QueryInterface = ChromeUtils.generateQI(["nsIMsgSMIMESink"]);

  constructor(progressListener) {
    this.send = progressListener.send.bind(progressListener);
  }
  ignoreStatusFrom(originMimePartNumber) {
    this.send("MailMessage:SMIMEIgnoreStatusFrom", { originMimePartNumber });
  }
  signatureProcessingStarted(nestingLevel, msgNeckoURL) {
    this.send("MailMessage:SignatureProcessingStarted", {
      nestingLevel,
      uri: msgNeckoURL,
    });
  }
  signedStatus(
    nestingLevel,
    signatureStatus,
    reason,
    signerCert,
    msgNeckoURL,
    originMimePartNumber,
    signatureAlgorithm,
    digestAlgorithm
  ) {
    this.send("MailMessage:SignedStatus", {
      nestingLevel,
      signatureStatus,
      reason,
      signerCert: signerCert?.getBase64DERString(),
      uri: msgNeckoURL,
      originMimePartNumber,
      signatureAlgorithm,
      digestAlgorithm,
    });
  }
  resetSignedStatus(msgNeckoURL) {
    this.send("MailMessage:ResetSignedStatus", { uri: msgNeckoURL });
  }
  encryptionStatus(
    nestingLevel,
    encryptionStatus,
    receipientCert,
    msgNeckoURL,
    originMimePartNumber,
    contentEncAlgorithm,
    encryptionKeyBits,
    keyEncAlgorithm
  ) {
    this.send("MailMessage:EncryptionStatus", {
      nestingLevel,
      encryptionStatus,
      receipientCert: receipientCert?.getBase64DERString(),
      uri: msgNeckoURL,
      originMimePartNumber,
      contentEncAlgorithm,
      encryptionKeyBits,
      keyEncAlgorithm,
    });
  }
}

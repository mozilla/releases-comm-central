/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MailNewsTypes.h"
#include "msgCore.h"
#include "nsIChannel.h"
#include "nsParseMailbox.h"
#include "nsIMsgHdr.h"
#include "nsIMsgDatabase.h"
#include "nsMsgMessageFlags.h"
#include "nsIInputStream.h"
#include "nsMsgLocalFolderHdrs.h"
#include "nsNetUtil.h"
#include "nsMsgFolderFlags.h"
#include "nsIMsgFolder.h"
#include "nsIMsgFolderNotificationService.h"
#include "nsIMsgMailNewsUrl.h"
#include "nsIMsgFilter.h"
#include "nsIMsgFilterPlugin.h"
#include "nsIMsgFilterHitNotify.h"
#include "nsIMsgLocalMailFolder.h"
#include "nsMsgUtils.h"
#include "nsIScriptError.h"
#include "prprf.h"
#include "prmem.h"
#include "nsMsgSearchCore.h"
#include "nsMailHeaders.h"
#include "nsIMsgMailSession.h"
#include "nsIMsgComposeService.h"
#include "nsIMsgCopyService.h"
#include "nsICryptoHash.h"
#include "nsIMsgFilterCustomAction.h"
#include "nsIMsgPluggableStore.h"
#include "nsReadableUtils.h"
#include "nsURLHelper.h"  // For net_ParseContentType().
#include "HeaderReader.h"
#include "IHeaderBlock.h"
#include "nsIMimeConverter.h"
#include "mozilla/Components.h"
#include "mozilla/Preferences.h"
#include "mozilla/ScopeExit.h"
#include "mozilla/StaticPrefs_mail.h"
#include "mozilla/Utf8.h"
#include "mozilla/mailnews/MsgSubjectUtils.h"

using namespace mozilla;

extern LazyLogModule FILTERLOGMODULE;

NS_IMETHODIMP
nsParseMailMessageState::OnHdrPropertyChanged(
    nsIMsgDBHdr* aHdrToChange, const nsACString& property, bool aPreChange,
    uint32_t* aStatus, nsIDBChangeListener* aInstigator) {
  return NS_OK;
}

NS_IMETHODIMP
nsParseMailMessageState::OnHdrFlagsChanged(nsIMsgDBHdr* aHdrChanged,
                                           uint32_t aOldFlags,
                                           uint32_t aNewFlags,
                                           nsIDBChangeListener* aInstigator) {
  return NS_OK;
}

NS_IMETHODIMP
nsParseMailMessageState::OnHdrDeleted(nsIMsgDBHdr* aHdrChanged,
                                      nsMsgKey aParentKey, int32_t aFlags,
                                      nsIDBChangeListener* aInstigator) {
  return NS_OK;
}

NS_IMETHODIMP
nsParseMailMessageState::OnHdrAdded(nsIMsgDBHdr* aHdrAdded, nsMsgKey aParentKey,
                                    int32_t aFlags,
                                    nsIDBChangeListener* aInstigator) {
  return NS_OK;
}

/* void OnParentChanged (in nsMsgKey aKeyChanged, in nsMsgKey oldParent, in
 * nsMsgKey newParent, in nsIDBChangeListener aInstigator); */
NS_IMETHODIMP
nsParseMailMessageState::OnParentChanged(nsMsgKey aKeyChanged,
                                         nsMsgKey oldParent, nsMsgKey newParent,
                                         nsIDBChangeListener* aInstigator) {
  return NS_OK;
}

/* void OnAnnouncerGoingAway (in nsIDBChangeAnnouncer instigator); */
NS_IMETHODIMP
nsParseMailMessageState::OnAnnouncerGoingAway(
    nsIDBChangeAnnouncer* instigator) {
  if (m_backupMailDB && m_backupMailDB == instigator) {
    m_backupMailDB->RemoveListener(this);
    m_backupMailDB = nullptr;
  } else if (m_mailDB) {
    m_mailDB = nullptr;
    m_newMsgHdr = nullptr;
  }
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::OnEvent(nsIMsgDatabase* aDB,
                                               const char* aEvent) {
  return NS_OK;
}

/* void OnReadChanged (in nsIDBChangeListener instigator); */
NS_IMETHODIMP
nsParseMailMessageState::OnReadChanged(nsIDBChangeListener* instigator) {
  return NS_OK;
}

/* void OnJunkScoreChanged (in nsIDBChangeListener instigator); */
NS_IMETHODIMP
nsParseMailMessageState::OnJunkScoreChanged(nsIDBChangeListener* instigator) {
  return NS_OK;
}

NS_IMPL_ISUPPORTS(nsParseMailMessageState, nsIMsgParseMailMsgState,
                  nsIDBChangeListener)

nsParseMailMessageState::nsParseMailMessageState() {
  m_EnvDate = 0;
  m_position = 0;
  m_msgUid = 0;
  m_ignoreMozillaHeaders = false;
  m_state = nsIMsgParseMailMsgState::ParseHeadersState;

  // setup handling of custom db headers, headers that are added to .msf files
  // as properties of the nsMsgHdr objects, controlled by the
  // pref mailnews.customDBHeaders, a space-delimited list of headers.
  // E.g., if mailnews.customDBHeaders is "X-Spam-Score", and we're parsing
  // a mail message with the X-Spam-Score header, we'll set the
  // "x-spam-score" property of nsMsgHdr to the value of the header.
  nsCString customDBHeaders;  // not shown in search UI
  Preferences::GetCString("mailnews.customDBHeaders", customDBHeaders);
  ToLowerCase(customDBHeaders);
  if (customDBHeaders.Find("content-base") == -1)
    customDBHeaders.InsertLiteral("content-base ", 0);
  ParseString(customDBHeaders, ' ', m_customDBHeaders);

  // now add customHeaders
  nsCString customHeadersString;  // shown in search UI
  nsTArray<nsCString> customHeadersArray;
  Preferences::GetCString("mailnews.customHeaders", customHeadersString);
  ToLowerCase(customHeadersString);
  customHeadersString.StripWhitespace();
  ParseString(customHeadersString, ':', customHeadersArray);
  for (uint32_t i = 0; i < customHeadersArray.Length(); i++) {
    if (!m_customDBHeaders.Contains(customHeadersArray[i])) {
      m_customDBHeaders.AppendElement(customHeadersArray[i]);
    }
  }
  m_customDBHeaderData.SetLength(m_customDBHeaders.Length());

  Clear();
}

NS_IMETHODIMP nsParseMailMessageState::Clear() {
  m_EnvAddr.Truncate();
  m_EnvDate = 0;
  m_message_id.length = 0;
  m_references.length = 0;
  m_date.length = 0;
  m_delivery_date.length = 0;
  m_from.length = 0;
  m_sender.length = 0;
  m_newsgroups.length = 0;
  m_subject.length = 0;
  m_status.length = 0;
  m_mozstatus.length = 0;
  m_mozstatus2.length = 0;
  m_priority.length = 0;
  m_keywords = HeaderData();
  m_mdn_dnt.length = 0;
  m_return_path.length = 0;
  m_account_key.length = 0;
  m_in_reply_to.length = 0;
  m_replyTo.length = 0;
  m_content_type.length = 0;
  m_mdn_original_recipient.length = 0;
  m_bccList.length = 0;
  m_body_lines = 0;
  m_newMsgHdr = nullptr;
  m_envelope_pos = 0;
  m_msgUid = 0;
  m_toList.Clear();
  m_ccList.Clear();
  m_headers.clear();
  // Preallocate 16KB to avoid geometric growth overhead.
  (void)m_headers.reserve(16384);
  m_receivedTime = 0;
  m_receivedValue.Truncate();
  for (auto& headerData : m_customDBHeaderData) {
    headerData.value = nullptr;
    headerData.length = 0;
  };
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::SetState(nsMailboxParseState aState) {
  m_state = aState;
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::GetState(nsMailboxParseState* aState) {
  if (!aState) return NS_ERROR_NULL_POINTER;

  *aState = m_state;
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::GetNewMsgHdr(nsIMsgDBHdr** aMsgHeader) {
  NS_ENSURE_ARG_POINTER(aMsgHeader);
  NS_IF_ADDREF(*aMsgHeader = m_newMsgHdr);
  return m_newMsgHdr ? NS_OK : NS_ERROR_NULL_POINTER;
}

NS_IMETHODIMP nsParseMailMessageState::SetNewMsgHdr(nsIMsgDBHdr* aMsgHeader) {
  m_newMsgHdr = aMsgHeader;
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::ParseAFolderLine(const char* line,
                                                        uint32_t lineLength) {
  ParseFolderLine(line, lineLength);
  return NS_OK;
}

nsresult nsParseMailMessageState::ParseFolderLine(const char* line,
                                                  uint32_t lineLength) {
  // Always advance the byte offset.
  auto updatePosition =
      mozilla::MakeScopeExit([&] { m_position += lineLength; });

  if (m_state == nsIMsgParseMailMsgState::ParseHeadersState) {
    // A bare CR at the start of a line doesn't make it blank.
    if (lineLength == 0 || line[0] == '\0' || line[0] == '\n' ||
        (line[0] == '\r' && lineLength >= 2 && line[1] == '\n')) {
      /* End of headers.  Now parse them. */
      nsresult rv = ParseHeaders();
      NS_ASSERTION(NS_SUCCEEDED(rv), "error parsing headers parsing mailbox");

      if (NS_SUCCEEDED(rv)) {
        rv = FinalizeHeaders();
        NS_ASSERTION(NS_SUCCEEDED(rv),
                     "error finalizing headers parsing mailbox");
      }

      // Even if parsing fails, we must move to the body state. This prevents
      // infinite buffering of the body into m_headers.
      m_state = nsIMsgParseMailMsgState::ParseBodyState;

      NS_ENSURE_SUCCESS(rv, rv);
    } else {
      /* Otherwise, this line belongs to a header.  So append it to the
         header data, and stay in MBOX `MIME_PARSE_HEADERS' state.
      */
      NS_ENSURE_TRUE(m_headers.append(line, lineLength), NS_ERROR_FAILURE);
    }
  } else if (m_state == nsIMsgParseMailMsgState::ParseBodyState) {
    m_body_lines++;
  }

  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::SetMailDB(nsIMsgDatabase* mailDB) {
  m_mailDB = mailDB;
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::SetBackupMailDB(
    nsIMsgDatabase* aBackupMailDB) {
  m_backupMailDB = aBackupMailDB;
  if (m_backupMailDB) m_backupMailDB->AddListener(this);
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::SetMsgUid(ImapUid uid) {
  m_msgUid = uid;
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::GetIgnoreMozillaHeaders(bool* ignore) {
  NS_ENSURE_ARG_POINTER(ignore);
  *ignore = m_ignoreMozillaHeaders;
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::SetIgnoreMozillaHeaders(bool ignore) {
  m_ignoreMozillaHeaders = ignore;
  return NS_OK;
}

NS_IMETHODIMP nsParseMailMessageState::FinishHeader() {
  if (m_newMsgHdr) {
    m_newMsgHdr->SetMessageSize(m_position - m_envelope_pos);
    m_newMsgHdr->SetLineCount(m_body_lines);
  }
  return NS_OK;
}

// This method is only used by IMAP, for filtering.
NS_IMETHODIMP nsParseMailMessageState::GetAllHeaders(char** pHeaders,
                                                     int32_t* pHeadersSize) {
  if (!pHeaders || !pHeadersSize) return NS_ERROR_NULL_POINTER;
  *pHeaders = m_headers.begin();
  *pHeadersSize = static_cast<int32_t>(m_headers.length());
  return NS_OK;
}

/* largely lifted from mimehtml.c, which does similar parsing, sigh...
 */
nsresult nsParseMailMessageState::ParseHeaders() {
  char* buf = m_headers.begin();
  const uint32_t buf_length = m_headers.length();
  if (buf_length == 0) {
    // No header of an expected type is present. Consider this a successful
    // parse so email still shows on summary and can be accessed and deleted.
    return NS_OK;
  }
  char* const buf_end = buf + buf_length;
  if (!(buf_length > 1 &&
        (buf[buf_length - 1] == '\r' || buf[buf_length - 1] == '\n'))) {
    NS_WARNING("Header text should always end in a newline");
    MsgLogToConsole4(
        u"Missing trailing newline in header block. Proceeding message parsing."_ns,
        "nsParseMailbox.cpp"_ns, __LINE__, nsIScriptError::warningFlag);
  }
  while (buf < buf_end) {
    char* const colon = PL_strnchr(buf, ':', buf_end - buf);
    HeaderData* header = nullptr;
    HeaderData receivedBy;

    if (!colon) break;

    nsDependentCSubstring headerStr(buf, colon);
    ToLowerCase(headerStr);

    // Obtain firstChar in headerStr. But if headerStr is empty, just set it to
    // the colon. This is needed because First() asserts on an empty string.
    char firstChar = !headerStr.IsEmpty() ? headerStr.First() : *colon;

    // See RFC 5322 section 3.6 for min-max number for given header.
    // If multiple headers exist we need to make sure to use the first one.

    switch (firstChar) {
      case 'b':
        if (headerStr.EqualsLiteral("bcc") && !m_bccList.length)
          header = &m_bccList;
        break;
      case 'c':
        if (headerStr.EqualsLiteral("cc")) {  // XXX: RFC 5322 says it's 0 or 1.
          header = m_ccList.AppendElement(HeaderData());
        } else if (headerStr.EqualsLiteral("content-type")) {
          header = &m_content_type;
        }
        break;
      case 'd':
        if (headerStr.EqualsLiteral("date") && !m_date.length)
          header = &m_date;
        else if (headerStr.EqualsLiteral("disposition-notification-to"))
          header = &m_mdn_dnt;
        else if (headerStr.EqualsLiteral("delivery-date"))
          header = &m_delivery_date;
        break;
      case 'f':
        if (headerStr.EqualsLiteral("from") && !m_from.length) {
          header = &m_from;
        }
        break;
      case 'i':
        if (headerStr.EqualsLiteral("in-reply-to") && !m_in_reply_to.length)
          header = &m_in_reply_to;
        break;
      case 'm':
        if (headerStr.EqualsLiteral("message-id") && !m_message_id.length)
          header = &m_message_id;
        break;
      case 'n':
        if (headerStr.EqualsLiteral("newsgroups")) header = &m_newsgroups;
        break;
      case 'o':
        if (headerStr.EqualsLiteral("original-recipient"))
          header = &m_mdn_original_recipient;
        break;
      case 'p':
        // we could very well care what the priority header was when we
        // remember its value. If so, need to remember it here. Also,
        // different priority headers can appear in the same message,
        // but we only remember the last one that we see. Applies also to
        // x-priority checked below.
        if (headerStr.EqualsLiteral("priority")) header = &m_priority;
        break;
      case 'r':
        if (headerStr.EqualsLiteral("references") && !m_references.length)
          header = &m_references;
        else if (headerStr.EqualsLiteral("return-path"))
          header = &m_return_path;
        // treat conventional Return-Receipt-To as MDN
        // Disposition-Notification-To
        else if (headerStr.EqualsLiteral("return-receipt-to"))
          header = &m_mdn_dnt;
        else if (headerStr.EqualsLiteral("reply-to") && !m_replyTo.length)
          header = &m_replyTo;
        else if (headerStr.EqualsLiteral("received")) {
          header = &receivedBy;
        }
        break;
      case 's':
        if (headerStr.EqualsLiteral("subject") && !m_subject.length)
          header = &m_subject;
        else if (headerStr.EqualsLiteral("sender") && !m_sender.length)
          header = &m_sender;
        else if (headerStr.EqualsLiteral("status"))
          header = &m_status;
        break;
      case 't':
        if (headerStr.EqualsLiteral("to")) {  // XXX: RFC 5322 says it's 0 or 1.
          header = m_toList.AppendElement(HeaderData());
        }
        break;
      case 'x':
        if (m_ignoreMozillaHeaders &&
            (headerStr.EqualsIgnoreCase(X_MOZILLA_STATUS) ||
             headerStr.EqualsIgnoreCase(X_MOZILLA_STATUS2) ||
             headerStr.EqualsIgnoreCase(HEADER_X_MOZILLA_KEYWORDS) ||
             headerStr.EqualsIgnoreCase(HEADER_X_MOZILLA_ACCOUNT_KEY))) {
          break;
        }
        if (headerStr.EqualsIgnoreCase(X_MOZILLA_STATUS2) &&
            !m_mozstatus2.length)
          header = &m_mozstatus2;
        else if (headerStr.EqualsIgnoreCase(X_MOZILLA_STATUS) &&
                 !m_mozstatus.length)
          header = &m_mozstatus;
        else if (headerStr.EqualsIgnoreCase(HEADER_X_MOZILLA_ACCOUNT_KEY) &&
                 !m_account_key.length)
          header = &m_account_key;
        else if (headerStr.EqualsLiteral("x-priority"))  // See case 'p' above.
          header = &m_priority;
        // Our own X-Mozilla-Keys header comes first, and is blank when the
        // message has no keywords. A later one must not take its place.
        else if (headerStr.EqualsIgnoreCase(HEADER_X_MOZILLA_KEYWORDS) &&
                 !m_keywords.value)
          header = &m_keywords;
        break;
    }

    if (!header && m_customDBHeaders.Length()) {
      MOZ_ASSERT(m_customDBHeaders.Length() == m_customDBHeaderData.Length(),
                 "m_customDBHeaderData should be in sync.");
      size_t customHeaderIndex = m_customDBHeaders.IndexOf(headerStr);
      if (customHeaderIndex != nsTArray<nsCString>::NoIndex) {
        header = &m_customDBHeaderData[customHeaderIndex];
      }
    }

    buf = colon + 1;
    // We will be shuffling downwards, so this is our insertion point.
    char* bufWrite = buf;

  SEARCH_NEWLINE:
    // Move past any non terminating characters, rewriting them if folding white
    // space exists. A line ends at CRLF or LF only. A bare CR is not allowed in
    // a field body (RFC 5322 section 2.2), so turn it into a space rather than
    // letting it start a header that other software doesn't see.
    while (buf < buf_end && *buf != '\n' &&
           !(*buf == '\r' && (buf + 1 == buf_end || buf[1] == '\n'))) {
      *bufWrite = *buf == '\r' ? ' ' : *buf;
      buf++;
      bufWrite++;
    }

    // Look for folding, so CRLF or LF followed by space or tab.
    if ((buf + 2 < buf_end && (buf[0] == '\r' && buf[1] == '\n') &&
         (buf[2] == ' ' || buf[2] == '\t')) ||
        (buf + 1 < buf_end && buf[0] == '\n' &&
         (buf[1] == ' ' || buf[1] == '\t'))) {
      // Remove trailing spaces at the "write position" and add a single
      // folding space.
      while (*(bufWrite - 1) == ' ' || *(bufWrite - 1) == '\t') bufWrite--;
      *(bufWrite++) = ' ';

      // Skip CRLF or LF+space ...
      buf += 2;

      // ... and skip leading spaces in that line.
      while (buf < buf_end && (*buf == ' ' || *buf == '\t')) buf++;

      // If we get here, the message headers ended in an empty line, like:
      // To: blah blah blah<CR><LF>  <CR><LF>[end of buffer]. The code below
      // requires buf to land on a newline to properly null-terminate the
      // string, so back up a tad so that it is pointing to one.
      if (buf == buf_end) {
        --buf;
        MOZ_ASSERT(*buf == '\n' || *buf == '\r',
                   "Header text should always end in a newline.");
      }
      goto SEARCH_NEWLINE;
    }

    // Null out the remainder after all the white space contained in
    // the header has been folded.
    if (bufWrite < buf) {
      memset(bufWrite, '\0', buf - bufWrite);
    }

    if (header) {
      char* value = colon + 1;
      // eliminate trailing blanks after the colon
      while (value < bufWrite && (*value == ' ' || *value == '\t')) value++;

      if (value > bufWrite || value >= buf_end) {
        header->length = 0;
        header->value = nullptr;
      } else {
        header->length = bufWrite - value;
        header->value = value;
      }
    }
    if (buf < buf_end && (*buf == '\r' || *buf == '\n')) {
      char* last = bufWrite;
      char* saveBuf = buf;
      if (*buf == '\r' && buf + 1 < buf_end && buf[1] == '\n') buf++;
      buf++;
      // null terminate the left-over slop so we don't confuse msg filters.
      *saveBuf = 0;
      *last = 0; /* short-circuit const, and null-terminate header. */
    }

    if (header && header->value) {
      /* More const short-circuitry... */
      /* strip trailing whitespace */
      while (header->length > 0 && IS_SPACE(header->value[header->length - 1]))
        ((char*)header->value)[--header->length] = 0;
      if (header == &receivedBy) {
        if (m_receivedTime == 0) {
          // parse Received: header for date.
          // We trust the first header as that is closest to recipient,
          // and less likely to be spoofed.
          nsAutoCString receivedHdr(header->value, header->length);
          int32_t lastSemicolon = receivedHdr.RFindChar(';');
          if (lastSemicolon != -1) {
            nsAutoCString receivedDate;
            receivedDate = Substring(receivedHdr, lastSemicolon + 1);
            receivedDate.Trim(" \t\b\r\n");
            PRTime resultTime;
            if (PR_ParseTimeString(receivedDate.get(), false, &resultTime) ==
                    PR_SUCCESS &&
                PRTimeFitsInSeconds(resultTime))
              m_receivedTime = resultTime;
            else
              NS_WARNING("PR_ParseTimeString failed in ParseHeaders().");
          }
        }
        // Someone might want the received header saved.
        if (m_customDBHeaders.Length()) {
          if (m_customDBHeaders.Contains("received"_ns)) {
            if (!m_receivedValue.IsEmpty()) m_receivedValue.Append(' ');
            m_receivedValue.Append(header->value, header->length);
          }
        }
      }
    }
  }
  return NS_OK;
}

nsresult nsParseMailMessageState::InternSubject(HeaderData* header) {
  nsAutoCString rawSubject;
  if (header && header->length) {
    rawSubject.Assign(header->value, header->length);
  }

  nsAutoCString decodedSubject;
  nsresult rv = NS_OK;
  const bool panorama = StaticPrefs::mail_panorama_enabled_AtStartup();
  if (rawSubject.Find("=?") != kNotFound || (panorama && !IsUtf8(rawSubject))) {
    nsCOMPtr<nsIMimeConverter> mimeConverter =
        components::MimeConverter::Service();
    NS_ENSURE_TRUE(mimeConverter, NS_ERROR_FAILURE);
    rv = mimeConverter->DecodeMimeHeaderToUTF8(rawSubject, nullptr, false, true,
                                               decodedSubject);
    NS_ENSURE_SUCCESS(rv, rv);
  } else {
    decodedSubject = rawSubject;
  }

  bool hasRe = mailnews::StripSubjectReplyPrefixes(decodedSubject);

  nsAutoCString storedSubject;
  if (panorama) {
    storedSubject = decodedSubject;
  } else if (hasRe && rawSubject.Find("=?") != kNotFound) {
    rv = mailnews::EncodeSubjectForLegacyStorage(decodedSubject, storedSubject);
    NS_ENSURE_SUCCESS(rv, rv);
  } else if (hasRe) {
    storedSubject = decodedSubject;
  } else {
    // Keep an unchanged MIME subject byte-for-byte in a legacy database.
    storedSubject = rawSubject;
  }

  rv = m_newMsgHdr->SetSubject(storedSubject);
  NS_ENSURE_SUCCESS(rv, rv);

  // The parsed subject takes precedence over HasRe from X-Mozilla-Status.
  uint32_t flags;
  rv = m_newMsgHdr->GetFlags(&flags);
  NS_ENSURE_SUCCESS(rv, rv);
  flags = hasRe ? flags | nsMsgMessageFlags::HasRe
                : flags & ~nsMsgMessageFlags::HasRe;
  return m_newMsgHdr->SetFlags(flags);
}

// we've reached the end of the envelope, and need to turn all our accumulated
// header data into a single nsIMsgDBHdr to store in a database.
nsresult nsParseMailMessageState::FinalizeHeaders() {
  nsresult rv;
  HeaderData* sender;
  HeaderData* recipient;
  HeaderData* subject;
  HeaderData* id;
  HeaderData* inReplyTo;
  HeaderData* replyTo;
  HeaderData* references;
  HeaderData* date;
  HeaderData* deliveryDate;
  HeaderData* statush;
  HeaderData* mozstatus;
  HeaderData* mozstatus2;
  HeaderData* priority;
  HeaderData* keywords;
  HeaderData* account_key;
  HeaderData* ccList;
  HeaderData* bccList;
  HeaderData* mdn_dnt;
  HeaderData* content_type;

  uint32_t flags = 0;
  nsMsgPriorityValue priorityFlags = nsMsgPriority::notSet;

  if (!m_mailDB)  // if we don't have a valid db, skip the header.
    return NS_OK;

  // Unlike RFC 5322, we support multiple "Cc:" or "To:" header lines. In this
  // case, this function combines these lines into one and stores it in the
  // given nsCString, returning a HeaderData object pointing to it.
  auto getAggregateHeaderData = [](nsTArray<HeaderData>& list,
                                   nsCString& buffer) -> HeaderData {
    size_t size = list.Length();
    if (size < 1) {
      return {};
    }
    if (size == 1) {
      return list[0];
    }
    for (const auto& header : list) {
      if (!header.length) {
        continue;
      }
      if (buffer.Length()) {
        buffer.Append(",");
      }
      buffer.Append(header.value, header.length);
    }
    MOZ_ASSERT(strlen(buffer.get()) == buffer.Length(),
               "Aggregate header should have the correct length.");
    return {buffer.get(), buffer.Length()};
  };

  nsCString aggregateToHeaders;
  HeaderData to = getAggregateHeaderData(m_toList, aggregateToHeaders);
  nsCString aggregateCcHeaders;
  HeaderData cc = getAggregateHeaderData(m_ccList, aggregateCcHeaders);
  // we don't aggregate bcc, as we only generate it locally,
  // and we don't use multiple lines

  // clang-format off
  sender       = (m_from.length          ? &m_from          :
                  m_sender.length        ? &m_sender        : 0);
  recipient    = (to.length              ? &to              :
                  cc.length              ? &cc              :
                  m_newsgroups.length    ? &m_newsgroups    : 0);
  ccList       = (cc.length              ? &cc              : 0);
  bccList      = (m_bccList.length       ? &m_bccList       : 0);
  subject      = (m_subject.length       ? &m_subject       : 0);
  id           = (m_message_id.length    ? &m_message_id    : 0);
  references   = (m_references.length    ? &m_references    : 0);
  statush      = (m_status.length        ? &m_status        : 0);
  mozstatus    = (m_mozstatus.length     ? &m_mozstatus     : 0);
  mozstatus2   = (m_mozstatus2.length    ? &m_mozstatus2    : 0);
  date         = (m_date.length          ? &m_date          : 0);
  deliveryDate = (m_delivery_date.length ? &m_delivery_date : 0);
  priority     = (m_priority.length      ? &m_priority      : 0);
  keywords     = (m_keywords.length      ? &m_keywords      : 0);
  mdn_dnt      = (m_mdn_dnt.length       ? &m_mdn_dnt       : 0);
  inReplyTo    = (m_in_reply_to.length   ? &m_in_reply_to   : 0);
  replyTo      = (m_replyTo.length       ? &m_replyTo       : 0);
  content_type = (m_content_type.length  ? &m_content_type  : 0);
  account_key  = (m_account_key.length   ? &m_account_key   : 0);
  // clang-format on

  if (mozstatus) {
    if (mozstatus->length == 4) {
      NS_ASSERTION(MsgIsHex(mozstatus->value, 4),
                   "Expected 4 hex digits for X-Mozilla-Status.");
      flags = MsgUnhex(mozstatus->value, 4);
      // strip off and remember priority bits.
      flags &= ~nsMsgMessageFlags::RuntimeOnly;
      priorityFlags =
          (nsMsgPriorityValue)((flags & nsMsgMessageFlags::Priorities) >> 13);
      flags &= ~nsMsgMessageFlags::Priorities;
    }
  }

  if (mozstatus2) {
    if (mozstatus2->length == 8) {
      NS_ASSERTION(MsgIsHex(mozstatus2->value, 8),
                   "Expected 8 hex digits for X-Mozilla-Status2.");
      uint32_t flags2 = MsgUnhex(mozstatus2->value, 8);
      flags2 &= ~nsMsgMessageFlags::RuntimeOnly;
      flags |= flags2 & 0xFFFF0000;
    }
  }

  if (!(flags & nsMsgMessageFlags::Expunged))  // message was deleted, don't
                                               // bother creating a hdr.
  {
    // We'll need the message id first to recover data from the backup database
    nsAutoCString rawMsgId;
    if (id) {
      // Take off <> around message ID.
      if (MOZ_LIKELY(id->length > 0 && id->value[0] == '<')) {
        --id->length;
        ++id->value;
      }
      if (MOZ_LIKELY(id->length > 0 && id->value[id->length - 1] == '>')) {
        --id->length;
      }
      rawMsgId.Assign(id->value, id->length);
    }

    /*
     * Try to copy the data from the backup database, referencing the MessageID
     * If that fails, just create a new header
     */
    nsCOMPtr<nsIMsgDBHdr> oldHeader;
    nsresult ret = NS_OK;

    if (m_backupMailDB && !rawMsgId.IsEmpty())
      ret = m_backupMailDB->GetMsgHdrForMessageID(rawMsgId,
                                                  getter_AddRefs(oldHeader));

    // m_msgUid may have been set previously by IMAP code, in order to force
    // use of the server-assigned UID as the local database nsMsgKey. That of
    // course is extremely confusing, and we really need to clean that up. We
    // really should not conflate the meaning of nsMsgKey and UID.
    // See https://bugzilla.mozilla.org/show_bug.cgi?id=1806770
    nsMsgKey newKey = nsMsgKey_None;
    if (m_msgUid != 0) {
      newKey = (nsMsgKey)m_msgUid;
    }
    if (NS_SUCCEEDED(ret) && oldHeader) {
      ret = m_mailDB->CopyHdrFromExistingHdr(newKey, oldHeader, false,
                                             getter_AddRefs(m_newMsgHdr));
    } else if (!m_newMsgHdr) {
      // Should assert that this is not a local message
      if (newKey == nsMsgKey_None) {
        // Let the database assign the msgKey.
        ret = m_mailDB->CreateNewHdr(getter_AddRefs(m_newMsgHdr));
      } else {
        // Force the UID to be used as the key.
        ret = m_mailDB->CreateNewHdrWithSpecificMsgKey(
            newKey, getter_AddRefs(m_newMsgHdr));
      }
    }

    if (NS_SUCCEEDED(ret) && m_newMsgHdr) {
      uint32_t origFlags;
      (void)m_newMsgHdr->GetFlags(&origFlags);
      if (origFlags & nsMsgMessageFlags::HasRe)
        flags |= nsMsgMessageFlags::HasRe;
      else
        flags &= ~nsMsgMessageFlags::HasRe;

      flags &=
          ~nsMsgMessageFlags::Offline;  // don't keep nsMsgMessageFlags::Offline
                                        // for local msgs
      if (mdn_dnt && !(origFlags & nsMsgMessageFlags::Read) &&
          !(origFlags & nsMsgMessageFlags::MDNReportSent) &&
          !(flags & nsMsgMessageFlags::MDNReportSent))
        flags |= nsMsgMessageFlags::MDNReportNeeded;

      m_newMsgHdr->SetFlags(flags);
      if (priorityFlags != nsMsgPriority::notSet)
        m_newMsgHdr->SetPriority(priorityFlags);

      // if we have a reply to header, and it's different from the from: header,
      // set the "replyTo" attribute on the msg hdr.
      if (replyTo && (!sender || replyTo->length != sender->length ||
                      strncmp(replyTo->value, sender->value, sender->length)))
        m_newMsgHdr->SetStringProperty(
            "replyTo", nsCString(replyTo->value, replyTo->length));

      if (sender) {
        m_newMsgHdr->SetAuthor(nsCString(sender->value, sender->length));
      }

      if (recipient) {
        m_newMsgHdr->SetRecipients(
            nsCString(recipient->value, recipient->length));
      }
      if (ccList) {
        m_newMsgHdr->SetCcList(nsCString(ccList->value, ccList->length));
      }

      if (bccList) {
        m_newMsgHdr->SetBccList(nsCString(bccList->value, bccList->length));
      }

      rv = InternSubject(subject);
      if (NS_SUCCEEDED(rv)) {
        if (rawMsgId.IsEmpty()) {
          // Generate an MD5 hash of all the headers.
          const char* md5_b64 = "dummy.message.id";
          nsresult rv;
          nsCOMPtr<nsICryptoHash> hasher =
              do_CreateInstance("@mozilla.org/security/hash;1", &rv);
          nsAutoCString hash;
          if (NS_SUCCEEDED(rv)) {
            if (NS_SUCCEEDED(hasher->Init(nsICryptoHash::MD5)) &&
                NS_SUCCEEDED(hasher->Update((const uint8_t*)m_headers.begin(),
                                            m_headers.length())) &&
                NS_SUCCEEDED(hasher->Finish(true, hash))) {
              md5_b64 = hash.get();
            }
          }
          rawMsgId.Assign("md5:");
          rawMsgId.Append(md5_b64);
        }
        m_newMsgHdr->SetMessageId(rawMsgId);

        m_mailDB->UpdatePendingAttributes(m_newMsgHdr);

        if (!mozstatus && statush) {
          // Parse a little bit of the Berkeley Mail status header.
          nsAutoCString statusStr(statush->value, statush->length);
          for (const char* s = statusStr.get(); *s; s++) {
            uint32_t msgFlags = 0;
            (void)m_newMsgHdr->GetFlags(&msgFlags);
            switch (*s) {
              case 'R':
              case 'O':
              case 'r':
                m_newMsgHdr->SetFlags(msgFlags | nsMsgMessageFlags::Read);
                break;
              case 'D':
              case 'd':
                // msg->flags |= nsMsgMessageFlags::Expunged; // Maybe?
                break;
              case 'N':
              case 'n':
              case 'U':
              case 'u':
                m_newMsgHdr->SetFlags(msgFlags & ~nsMsgMessageFlags::Read);
                break;
              default:
                NS_WARNING(nsPrintfCString("Unexpected status for %s: %s",
                                           rawMsgId.get(), statusStr.get())
                               .get());
                break;
            }
          }
        }

        if (account_key != nullptr)
          m_newMsgHdr->SetAccountKey(
              nsCString(account_key->value, account_key->length));
        // use in-reply-to header as references, if there's no references header
        if (references != nullptr) {
          m_newMsgHdr->SetReferences(
              nsCString(references->value, references->length));
        } else if (inReplyTo != nullptr) {
          m_newMsgHdr->SetReferences(
              nsCString(inReplyTo->value, inReplyTo->length));
        } else {
          m_newMsgHdr->SetReferences(""_ns);
        }

        // 'Received' should be as reliable an indicator of the receipt
        // date+time as possible, whilst always giving something *from
        // the message*.  It won't use PR_Now() under any circumstance.
        // Therefore, the fall-thru order for 'Received' is:
        // Received: -> Delivery-date: -> date
        // 'Date' uses:
        // date -> 'Received' -> EnvDate -> PR_Now()
        // (where EnvDate was passed in from outside via SetEnvDetails()).

        uint32_t rcvTimeSecs = 0;
        PRTime datePRTime = m_EnvDate;
        if (date) {
          // Date:
          nsAutoCString dateStr(date->value, date->length);
          if (PR_ParseTimeString(dateStr.get(), false, &datePRTime) ==
                  PR_SUCCESS &&
              PRTimeFitsInSeconds(datePRTime)) {
            // Convert to seconds as default value for 'Received'.
            PRTime2Seconds(datePRTime, &rcvTimeSecs);
          } else {
            datePRTime = m_EnvDate;
            NS_WARNING(
                "PR_ParseTimeString of date failed or out of range in "
                "FinalizeHeader().");
          }
        }
        if (m_receivedTime) {
          // Upgrade 'Received' to Received: ?
          PRTime2Seconds(m_receivedTime, &rcvTimeSecs);
          if (datePRTime == 0) datePRTime = m_receivedTime;
        } else if (deliveryDate) {
          // Upgrade 'Received' to Delivery-date: ?
          PRTime resultTime;
          nsAutoCString deliveryDateStr(deliveryDate->value,
                                        deliveryDate->length);
          if (PR_ParseTimeString(deliveryDateStr.get(), false, &resultTime) ==
                  PR_SUCCESS &&
              PRTimeFitsInSeconds(resultTime)) {
            PRTime2Seconds(resultTime, &rcvTimeSecs);
            if (datePRTime == 0) datePRTime = resultTime;
          } else {
            // TODO/FIXME: We need to figure out what to do in this case!
            NS_WARNING(
                "PR_ParseTimeString of delivery date failed in "
                "FinalizeHeader().");
          }
        }
        m_newMsgHdr->SetUint32Property("dateReceived", rcvTimeSecs);

        if (datePRTime == 0) {
          // If there was some problem parsing the Date header *AND* we
          // couldn't get a valid envelope date *AND* we couldn't get a valid
          // Received: header date, use now as the time.
          // This doesn't affect local (POP3) messages, because we use the
          // envelope date if there's no Date: header, but it will affect IMAP
          // msgs w/o a Date: header or Received: headers.
          datePRTime = PR_Now();
        }
        m_newMsgHdr->SetDate(datePRTime);

        if (priority) {
          nsMsgPriorityValue priorityVal = nsMsgPriority::Default;

          // We can ignore |NS_MsgGetPriorityFromString()| return value,
          // since we set a default value for |priorityVal|.
          nsAutoCString priorityStr(priority->value, priority->length);
          NS_MsgGetPriorityFromString(priorityStr.get(), priorityVal);
          m_newMsgHdr->SetPriority(priorityVal);
        } else if (priorityFlags == nsMsgPriority::notSet)
          m_newMsgHdr->SetPriority(nsMsgPriority::none);
        if (keywords) {
          // When there are many keywords, some may not have been written
          // to the message file, so add extra keywords from the backup
          nsAutoCString oldKeywords;
          m_newMsgHdr->GetStringProperty("keywords", oldKeywords);
          nsTArray<nsCString> newKeywordArray, oldKeywordArray;
          ParseString(
              Substring(keywords->value, keywords->value + keywords->length),
              ' ', newKeywordArray);
          ParseString(oldKeywords, ' ', oldKeywordArray);
          for (uint32_t i = 0; i < oldKeywordArray.Length(); i++)
            if (!newKeywordArray.Contains(oldKeywordArray[i]))
              newKeywordArray.AppendElement(oldKeywordArray[i]);
          nsAutoCString newKeywords;
          for (uint32_t i = 0; i < newKeywordArray.Length(); i++) {
            if (i) newKeywords.Append(' ');
            newKeywords.Append(newKeywordArray[i]);
          }
          m_newMsgHdr->SetStringProperty("keywords", newKeywords);
        }
        MOZ_ASSERT(m_customDBHeaders.Length() == m_customDBHeaderData.Length(),
                   "m_customDBHeaderData should be in sync.");
        for (uint32_t i = 0; i < m_customDBHeaders.Length(); i++) {
          if (m_customDBHeaderData[i].length)
            m_newMsgHdr->SetStringProperty(
                m_customDBHeaders[i].get(),
                nsCString(m_customDBHeaderData[i].value,
                          m_customDBHeaderData[i].length));
          // The received header is accumulated separately
          if (m_customDBHeaders[i].EqualsLiteral("received") &&
              !m_receivedValue.IsEmpty())
            m_newMsgHdr->SetStringProperty("received", m_receivedValue);
        }
        if (content_type) {
          const char* ctEnd = content_type->value + content_type->length;
          char* substring =
              PL_strnstr(content_type->value, "charset", content_type->length);
          if (substring) {
            char* charset = PL_strnchr(substring, '=', ctEnd - substring);
            if (charset) {
              charset++;
              /* strip leading whitespace and double-quote */
              while (charset < ctEnd &&
                     (IS_SPACE(*charset) || '\"' == *charset))
                charset++;
              /* strip trailing whitespace and double-quote */
              char* end = charset;
              while (end < ctEnd && !IS_SPACE(*end) && '\"' != *end &&
                     ';' != *end)
                end++;
              if (charset < ctEnd) {
                if (end != ctEnd) {
                  // if we're not at the very end of the line, we need
                  // to generate a new string without the trailing crud
                  nsAutoCString rawCharSet;
                  rawCharSet.Assign(charset, end - charset);
                  m_newMsgHdr->SetCharset(rawCharSet);
                } else {
                  m_newMsgHdr->SetCharset(nsCString(charset, end - charset));
                }
              }
            }
          }
          substring = PL_strncasestr(content_type->value, "multipart/mixed",
                                     content_type->length);
          if (substring) {
            uint32_t newFlags;
            m_newMsgHdr->OrFlags(nsMsgMessageFlags::Attachment, &newFlags);
          }
        }
      }
    } else {
      NS_ASSERTION(false, "error creating message header");
      rv = NS_ERROR_OUT_OF_MEMORY;
    }
  } else
    rv = NS_OK;

  return rv;
}

namespace {

/**
 * Streams a message from an input stream into the destination folder's
 * physical store, and attaches the resulting storeToken to the message header.
 */
nsresult WriteMsgFromStream(nsIInputStream* fileStream, nsIMsgDBHdr* hdr,
                            nsIMsgFolder* destFolder) {
  nsCOMPtr<nsIMsgPluggableStore> store;
  nsCOMPtr<nsIOutputStream> destOutputStream;
  nsresult rv = destFolder->GetMsgStore(getter_AddRefs(store));
  NS_ENSURE_SUCCESS(rv, rv);
  rv = store->GetNewMsgOutputStream(destFolder,
                                    getter_AddRefs(destOutputStream));
  NS_ENSURE_SUCCESS(rv, rv);

  auto guard = mozilla::MakeScopeExit(
      [&] { store->DiscardNewMessage(destFolder, destOutputStream); });

  uint64_t bytesCopied;
  rv = SyncCopyStream(fileStream, destOutputStream, bytesCopied);
  NS_ENSURE_SUCCESS(rv, rv);

  nsAutoCString storeToken;
  rv = store->FinishNewMessage(destFolder, destOutputStream, storeToken);
  NS_ENSURE_SUCCESS(rv, rv);

  guard.release();

  rv = hdr->SetStoreToken(storeToken);
  if (NS_SUCCEEDED(rv)) {
    rv = hdr->SetMessageSize(static_cast<uint32_t>(bytesCopied));
  }
  // If updating the header failed, the file on disk is finalized but orphaned
  // from the DB. We must explicitly delete the finalized file using its token.
  if (NS_FAILED(rv)) {
    (void)store->DeleteStoreMessages(destFolder, {storeToken});
    return rv;
  }
  return NS_OK;
}

/**
 * Hard-deletes a message from both the physical store and the database.
 * This is primarily used to discard messages during the incorporation process
 * (e.g., due to filter moves or duplicate detection) where the message has
 * been streamed to the store but its header remains "detached".
 *
 * @note This function calls AttachHdr as a precondition for deletion. If the
 * subsequent physical store deletion (DeleteStoreMessages) fails, this
 * attachment is intentionally NOT rolled back. This ensures that if the
 * file cannot be deleted, it remains visible in the database rather than
 * becoming orphaned, untracked disk bloat. Callers should be aware of
 * this partial success state.
 *
 * Conversely, if DeleteStoreMessages succeeds but DeleteHeader fails, the
 * header will remain in the database pointing at removed store data (the
 * message appears in the UI but cannot be opened). A standard folder repair
 * will clean up this state.
 */
nsresult HardDeleteDetachedMessage(nsIMsgFolder* folder, nsIMsgDatabase* db,
                                   nsIMsgDBHdr* hdr) {
  MOZ_ASSERT(folder);
  MOZ_ASSERT(db);
  MOZ_ASSERT(hdr);

  bool isLive = false;
  hdr->GetIsLive(&isLive);
  MOZ_ASSERT(!isLive, "HardDeleteDetachedMessage called with a live header");
  if (isLive) {
    return NS_ERROR_UNEXPECTED;
  }

  nsCOMPtr<nsIMsgDBHdr> liveHdr;
  // We pass `false` for the notify parameter to prevent the UI or Virtual
  // Folders from briefly flashing a "New Message" event for data we are about
  // to destroy. If AttachHdr fails, we safely bail out to leave the physical
  // store intact.
  nsresult rv = db->AttachHdr(hdr, false, getter_AddRefs(liveHdr));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = folder->GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);

  nsAutoCString token;
  rv = liveHdr->GetStoreToken(token);
  NS_ENSURE_SUCCESS(rv, rv);

  // GetStoreToken returns NS_OK even if no token or legacy offset was found.
  // We must explicitly guard against passing an empty token to the store.
  NS_ENSURE_TRUE(!token.IsEmpty(), NS_ERROR_UNEXPECTED);

  rv = msgStore->DeleteStoreMessages(folder, {token});
  NS_ENSURE_SUCCESS(rv, rv);

  // Only reached if the physical store successfully deleted the bytes.
  // We pass commit=false to defer the expensive database flush to the caller.
  // If an unexpected termination occurs between now and the eventual DB
  // commit, the header may reappear on restart pointing to missing store data.
  //  This is acceptable and fixable via folder repair.
  return db->DeleteHeader(liveHdr, nullptr, false, false);
}

}  // namespace

nsParseNewMailState::nsParseNewMailState()
    : m_numNotNewMessages(0),
      m_msgMovedByFilter(false),
      m_msgCopiedByFilter(false),
      m_disableFilters(false) {}

NS_IMPL_ISUPPORTS_INHERITED(nsParseNewMailState, nsParseMailMessageState,
                            nsIMsgFilterHitNotify)

nsresult nsParseNewMailState::Init(nsIMsgFolder* serverFolder,
                                   nsIMsgFolder* downloadFolder,
                                   bool aInteractive, nsIMsgDBHdr* aHdr,
                                   nsIOutputStream* aOutputStream) {
  NS_ENSURE_ARG_POINTER(serverFolder);
  nsresult rv;
  Clear();
  m_rootFolder = serverFolder;
  m_interactive = aInteractive;
  m_downloadFolder = downloadFolder;

  m_newMsgHdr = aHdr;
  m_outputStream = aOutputStream;
  // the new mail parser isn't going to get the stream input, it seems, so we
  // can't use the OnStartRequest mechanism the mailbox parser uses. So, let's
  // open the db right now.
  nsCOMPtr<nsIMsgDBService> msgDBService =
      do_GetService("@mozilla.org/msgDatabase/msgDBService;1", &rv);
  if (msgDBService && !m_mailDB)
    rv = msgDBService->OpenFolderDB(downloadFolder, false,
                                    getter_AddRefs(m_mailDB));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgIncomingServer> server;
  rv = serverFolder->GetServer(getter_AddRefs(server));
  if (NS_SUCCEEDED(rv)) {
    nsAutoCString serverName;
    server->GetPrettyName(serverName);
    MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
            ("(Local) Detected new local messages on account '%s'",
             serverName.get()));
    rv = server->GetFilterList(getter_AddRefs(m_filterList));

    if (m_filterList) rv = server->ConfigureTemporaryFilters(m_filterList);
    // check if this server defers to another server, in which case
    // we'll use that server's filters as well.
    nsCOMPtr<nsIMsgFolder> deferredToRootFolder;
    server->GetRootMsgFolder(getter_AddRefs(deferredToRootFolder));
    if (serverFolder != deferredToRootFolder) {
      nsCOMPtr<nsIMsgIncomingServer> deferredToServer;
      deferredToRootFolder->GetServer(getter_AddRefs(deferredToServer));
      if (deferredToServer)
        deferredToServer->GetFilterList(
            getter_AddRefs(m_deferredToServerFilterList));
    }
  }
  m_disableFilters = false;
  return NS_OK;
}

nsParseNewMailState::~nsParseNewMailState() {
  if (m_mailDB) m_mailDB->Close(true);
  if (m_backupMailDB) m_backupMailDB->ForceClosed();
}

void nsParseNewMailState::DoneParsing() {
  PublishMsgHeader(false);
  if (m_mailDB) {  // finished parsing, so flush db folder info
    UpdateDBFolderInfo();
  }
}

void nsParseNewMailState::PublishMsgHeader(bool interactive) {
  bool moved = false;
  FinishHeader();

  if (m_newMsgHdr) {
    uint32_t newFlags, oldFlags;
    m_newMsgHdr->GetFlags(&oldFlags);
    if (!(oldFlags &
          nsMsgMessageFlags::Read))  // don't mark read messages as new.
      m_newMsgHdr->OrFlags(nsMsgMessageFlags::New, &newFlags);

    if (!m_disableFilters) {
      nsCOMPtr<nsIMsgIncomingServer> server;
      nsresult rv = m_rootFolder->GetServer(getter_AddRefs(server));
      NS_ENSURE_SUCCESS_VOID(rv);
      int32_t duplicateAction;
      server->GetIncomingDuplicateAction(&duplicateAction);
      if (duplicateAction != nsIMsgIncomingServer::keepDups) {
        bool isDup;
        server->IsNewHdrDuplicate(m_newMsgHdr, &isDup);
        if (isDup) {
          // we want to do something similar to applying filter hits.
          // if a dup is marked read, it shouldn't trigger biff.
          // Same for deleting it or moving it to trash.
          switch (duplicateAction) {
            case nsIMsgIncomingServer::deleteDups: {
              if (NS_FAILED(HardDeleteDetachedMessage(m_downloadFolder,
                                                      m_mailDB, m_newMsgHdr))) {
                NS_WARNING("Failed to delete duplicate message");
              }
            } break;

            case nsIMsgIncomingServer::moveDupsToTrash: {
              nsCOMPtr<nsIMsgFolder> trash;
              GetTrashFolder(getter_AddRefs(trash));
              if (trash) {
                uint32_t newFlags;
                m_newMsgHdr->AndFlags(~nsMsgMessageFlags::New, &newFlags);
                rv = MoveIncorporatedMessage(m_newMsgHdr, m_mailDB, trash,
                                             nullptr);
                if (NS_FAILED(rv)) {
                  NS_WARNING("moveDupsToTrash failed for some reason.");
                }
              }
            } break;
            case nsIMsgIncomingServer::markDupsRead:
              MarkFilteredMessageRead(m_newMsgHdr);
              break;
          }
          int32_t numNewMessages;
          m_downloadFolder->GetNumNewMessages(false, &numNewMessages);
          m_downloadFolder->SetNumNewMessages(numNewMessages - 1);

          m_newMsgHdr = nullptr;
          return;
        }
      }

      ApplyFilters(&moved, interactive);
    }
    if (!moved) {
      if (m_mailDB) {
        nsresult rv;
        nsCOMPtr<nsIMsgDBHdr> detachedHdr = m_newMsgHdr;
        nsCOMPtr<nsIMsgDBHdr> liveHdr;
        m_newMsgHdr = nullptr;
        rv = m_mailDB->AttachHdr(detachedHdr, true, getter_AddRefs(liveHdr));
        NS_ENSURE_SUCCESS_VOID(rv);
        nsCOMPtr<nsIMsgFolderNotificationService> notifier =
            mozilla::components::FolderNotification::Service();
        notifier->NotifyMsgAdded(liveHdr);

        // Mark the header as not yet reported classified.
        nsMsgKey msgKey;
        liveHdr->GetMessageKey(&msgKey);
        m_downloadFolder->OrProcessingFlags(
            msgKey, nsMsgProcessingFlags::NotReportedClassified);

        // Ensure the forward/reply pointer is updated to the live header
        // otherwise the compose service may fail on the detached object.
        if (m_msgToForwardOrReply == detachedHdr) {
          m_msgToForwardOrReply = liveHdr;
        }
      }
    }  // if it was moved by imap filter, m_parseMsgState->m_newMsgHdr ==
       // nullptr
    m_newMsgHdr = nullptr;
  }
}

nsresult nsParseNewMailState::GetTrashFolder(nsIMsgFolder** pTrashFolder) {
  nsresult rv = NS_ERROR_UNEXPECTED;
  if (!pTrashFolder) return NS_ERROR_NULL_POINTER;

  if (m_downloadFolder) {
    nsCOMPtr<nsIMsgIncomingServer> incomingServer;
    m_downloadFolder->GetServer(getter_AddRefs(incomingServer));
    nsCOMPtr<nsIMsgFolder> rootMsgFolder;
    incomingServer->GetRootMsgFolder(getter_AddRefs(rootMsgFolder));
    if (rootMsgFolder) {
      rv = rootMsgFolder->GetFolderWithFlags(nsMsgFolderFlags::Trash,
                                             pTrashFolder);
      if (!*pTrashFolder) rv = NS_ERROR_FAILURE;
    }
  }
  return rv;
}

void nsParseNewMailState::ApplyFilters(bool* pMoved, bool interactive) {
  m_msgMovedByFilter = m_msgCopiedByFilter = false;

  if (!m_disableFilters) {
    nsCOMPtr<nsIMsgDBHdr> msgHdr = m_newMsgHdr;
    nsCOMPtr<nsIMsgFolder> downloadFolder = m_downloadFolder;
    if (m_rootFolder) {
      if (!downloadFolder)
        m_rootFolder->GetFolderWithFlags(nsMsgFolderFlags::Inbox,
                                         getter_AddRefs(downloadFolder));
      if (downloadFolder) downloadFolder->GetURI(m_inboxUri);
      char* headers = m_headers.begin();
      uint32_t headersSize = m_headers.length();
      nsAutoCString tok;
      msgHdr->GetStoreToken(tok);
      if (m_filterList) {
        MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
                ("(Local) Running filters on 1 message (%s)", tok.get()));
        MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
                ("(Local) Using filters from the original account"));
        (void)m_filterList->ApplyFiltersToHdr(
            nsMsgFilterType::InboxRule, msgHdr, downloadFolder, m_mailDB,
            nsDependentCSubstring(headers, headersSize), this, interactive);
      }
      if (!m_msgMovedByFilter && m_deferredToServerFilterList) {
        MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
                ("(Local) Running filters on 1 message (%s)", tok.get()));
        MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
                ("(Local) Using filters from the deferred to account"));
        (void)m_deferredToServerFilterList->ApplyFiltersToHdr(
            nsMsgFilterType::InboxRule, msgHdr, downloadFolder, m_mailDB,
            nsDependentCSubstring(headers, headersSize), this, interactive);
      }
    }
  }
  if (pMoved) *pMoved = m_msgMovedByFilter;
}

NS_IMETHODIMP nsParseNewMailState::ApplyFilterHit(nsIMsgFilter* filter,
                                                  bool interactive,
                                                  bool* applyMore) {
  NS_ENSURE_ARG_POINTER(filter);
  NS_ENSURE_ARG_POINTER(applyMore);

  uint32_t newFlags;
  nsresult rv = NS_OK;

  *applyMore = true;

  nsCOMPtr<nsIMsgDBHdr> msgHdr = m_newMsgHdr;

  nsTArray<RefPtr<nsIMsgRuleAction>> filterActionList;
  rv = filter->GetSortedActionList(filterActionList);
  NS_ENSURE_SUCCESS(rv, rv);

  uint32_t numActions = filterActionList.Length();

  nsCString msgId;
  msgHdr->GetMessageId(msgId);
  nsMsgKey msgKey;
  msgHdr->GetMessageKey(&msgKey);
  MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
          ("(Local) Applying %" PRIu32
           " filter actions on message with key %" PRIu32,
           numActions, msgKeyToInt(msgKey)));
  MOZ_LOG(FILTERLOGMODULE, LogLevel::Debug,
          ("(Local) Message ID: %s", msgId.get()));

  bool loggingEnabled = false;
  if (m_filterList && numActions)
    m_filterList->GetLoggingEnabled(&loggingEnabled);

  bool msgIsNew = true;
  nsresult finalResult = NS_OK;  // result of all actions
  for (uint32_t actionIndex = 0; actionIndex < numActions && *applyMore;
       actionIndex++) {
    nsCOMPtr<nsIMsgRuleAction> filterAction(filterActionList[actionIndex]);
    if (!filterAction) {
      MOZ_LOG(FILTERLOGMODULE, LogLevel::Warning,
              ("(Local) Filter action at index %" PRIu32 " invalid, skipping",
               actionIndex));
      continue;
    }

    nsMsgRuleActionType actionType;
    if (NS_SUCCEEDED(filterAction->GetType(&actionType))) {
      MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
              ("(Local) Running filter action at index %" PRIu32
               ", action type = %i",
               actionIndex, actionType));
      if (loggingEnabled) (void)filter->LogRuleHit(filterAction, msgHdr);

      nsCString actionTargetFolderUri;
      if (actionType == nsMsgFilterAction::MoveToFolder ||
          actionType == nsMsgFilterAction::CopyToFolder) {
        rv = filterAction->GetTargetFolderUri(actionTargetFolderUri);
        if (NS_FAILED(rv) || actionTargetFolderUri.IsEmpty()) {
          // clang-format off
          MOZ_LOG(FILTERLOGMODULE, LogLevel::Warning,
                  ("(Local) Target URI for Copy/Move action is empty, skipping"));
          // clang-format on
          NS_ASSERTION(false, "actionTargetFolderUri is empty");
          continue;
        }
      }

      rv = NS_OK;  // result of the current action
      switch (actionType) {
        case nsMsgFilterAction::Delete: {
          nsCOMPtr<nsIMsgFolder> trash;
          // set value to trash folder
          rv = GetTrashFolder(getter_AddRefs(trash));
          if (NS_SUCCEEDED(rv) && trash) {
            rv = trash->GetURI(actionTargetFolderUri);
            if (NS_FAILED(rv)) break;
          }

          rv = msgHdr->OrFlags(nsMsgMessageFlags::Read,
                               &newFlags);  // mark read in trash.
          msgIsNew = false;
        }
          // FALLTHROUGH
          [[fallthrough]];
        case nsMsgFilterAction::MoveToFolder: {
          // If moving to a different folder, do it.
          if (!actionTargetFolderUri.IsEmpty() &&
              !m_inboxUri.Equals(actionTargetFolderUri,
                                 nsCaseInsensitiveCStringComparator)) {
            nsCOMPtr<nsIMsgFolder> destIFolder;
            // XXX TODO: why do we create the folder here, while we do not in
            // the Copy action?
            rv = GetOrCreateFolder(actionTargetFolderUri,
                                   getter_AddRefs(destIFolder));
            if (NS_FAILED(rv)) {
              MOZ_LOG(FILTERLOGMODULE, LogLevel::Error,
                      ("(Local) Target Folder for Move action does not exist"));
              break;
            }
            // If we're moving to an imap folder, or this message has already
            // has a pending copy action, use the imap coalescer so that
            // we won't truncate the inbox before the copy fires.

            // For pop3 and when mail moved to target folder by filter, if
            // condition is false and else block is executed. So we don't have
            // imap move coalescer, have to keep track of moved messages and
            // target folders using m_filterTargetFoldersMsgMovedCount Map.
            if (m_msgCopiedByFilter ||
                StringBeginsWith(actionTargetFolderUri, "imap:"_ns)) {
              if (!m_moveCoalescer)
                m_moveCoalescer =
                    new nsImapMoveCoalescer(m_downloadFolder, m_interactive);
              NS_ENSURE_TRUE(m_moveCoalescer, NS_ERROR_OUT_OF_MEMORY);
              rv = m_moveCoalescer->AddMove(destIFolder, msgKey);
              msgIsNew = false;
              if (NS_FAILED(rv)) break;
            } else {
              uint32_t old_flags;
              msgHdr->GetFlags(&old_flags);

              rv = MoveIncorporatedMessage(msgHdr, m_mailDB, destIFolder,
                                           filter);
              m_msgMovedByFilter = NS_SUCCEEDED(rv);

              if (m_msgMovedByFilter &&
                  !(old_flags & nsMsgMessageFlags::Read)) {
                // Setting msgIsNew to false will execute the block at the end
                // that decreases inbox's NumNewMessages.
                msgIsNew = false;

                if (!m_filterTargetFoldersMsgMovedCount) {
                  m_filterTargetFoldersMsgMovedCount =
                      std::make_unique<nsTHashMap<nsCStringHashKey, int32_t>>();
                }
                int32_t targetFolderMsgMovedCount =
                    m_filterTargetFoldersMsgMovedCount->Get(
                        actionTargetFolderUri);
                targetFolderMsgMovedCount++;
                m_filterTargetFoldersMsgMovedCount->InsertOrUpdate(
                    actionTargetFolderUri, targetFolderMsgMovedCount);
              }

              if (!m_msgMovedByFilter /* == NS_FAILED(err) */) {
                // XXX: Invoke MSG_LOG_TO_CONSOLE once bug 1135265 lands.
                if (loggingEnabled) {
                  (void)filter->LogRuleHitFail(filterAction, msgHdr, rv,
                                               "filter-failure-move-failed"_ns);
                }
              }
            }
          } else {
            MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
                    ("(Local) Target folder is the same as source folder, "
                     "skipping"));
            rv = NS_OK;
          }
          *applyMore = false;
        } break;
        case nsMsgFilterAction::CopyToFolder: {
          nsCString uri;
          rv = m_rootFolder->GetURI(uri);

          if (!actionTargetFolderUri.IsEmpty() &&
              !actionTargetFolderUri.Equals(uri)) {
            nsCOMPtr<nsIMsgFolder> dstFolder;
            nsCOMPtr<nsIMsgCopyService> copyService;
            rv = GetExistingFolder(actionTargetFolderUri,
                                   getter_AddRefs(dstFolder));
            if (NS_FAILED(rv)) {
              // Let's show a more specific warning.
              MOZ_LOG(FILTERLOGMODULE, LogLevel::Error,
                      ("(Local) Target Folder for Copy action does not exist"));
              NS_WARNING("Target Folder does not exist.");
              break;
            }

            copyService = mozilla::components::Copy::Service();
            rv = copyService->CopyMessages(m_downloadFolder, {&*msgHdr},
                                           dstFolder, false, nullptr,
                                           interactive, false);

            if (NS_FAILED(rv)) {
              // XXX: Invoke MSG_LOG_TO_CONSOLE once bug 1135265 lands.
              if (loggingEnabled) {
                (void)filter->LogRuleHitFail(filterAction, msgHdr, rv,
                                             "filter-failure-copy-failed"_ns);
              }
            } else
              m_msgCopiedByFilter = true;
          } else {
            MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
                    ("(Local) Target folder is the same as source folder, "
                     "skipping"));
            break;
          }
        } break;
        case nsMsgFilterAction::MarkRead:
          msgIsNew = false;
          MarkFilteredMessageRead(msgHdr);
          rv = NS_OK;
          break;
        case nsMsgFilterAction::MarkUnread:
          msgIsNew = true;
          MarkFilteredMessageUnread(msgHdr);
          rv = NS_OK;
          break;
        case nsMsgFilterAction::KillThread:
          rv = msgHdr->SetUint32Property("ProtoThreadFlags",
                                         nsMsgMessageFlags::Ignored);
          break;
        case nsMsgFilterAction::KillSubthread:
          rv = msgHdr->OrFlags(nsMsgMessageFlags::Ignored, &newFlags);
          break;
        case nsMsgFilterAction::WatchThread:
          rv = msgHdr->OrFlags(nsMsgMessageFlags::Watched, &newFlags);
          break;
        case nsMsgFilterAction::MarkFlagged: {
          rv = m_downloadFolder->MarkMessagesFlagged({&*msgHdr}, true);
        } break;
        case nsMsgFilterAction::ChangePriority: {
          nsMsgPriorityValue filterPriority;
          filterAction->GetPriority(&filterPriority);
          rv = msgHdr->SetPriority(filterPriority);
        } break;
        case nsMsgFilterAction::AddTag: {
          nsCString keyword;
          filterAction->GetStrValue(keyword);
          rv = m_downloadFolder->AddKeywordsToMessages({&*msgHdr}, keyword);
          break;
        }
        case nsMsgFilterAction::JunkScore: {
          nsAutoCString junkScoreStr;
          int32_t junkScore;
          filterAction->GetJunkScore(&junkScore);
          junkScoreStr.AppendInt(junkScore);
          if (junkScore == nsIJunkMailPlugin::IS_SPAM_SCORE) msgIsNew = false;
          rv = msgHdr->SetStringProperty("junkscore", junkScoreStr);
          msgHdr->SetStringProperty("junkscoreorigin", "filter"_ns);
        } break;
        case nsMsgFilterAction::Forward: {
          nsCString forwardTo;
          filterAction->GetStrValue(forwardTo);
          m_forwardTo.AppendElement(forwardTo);
          m_msgToForwardOrReply = msgHdr;
          rv = NS_OK;
        } break;
        case nsMsgFilterAction::Reply: {
          nsCString replyTemplateUri;
          filterAction->GetStrValue(replyTemplateUri);
          m_replyTemplateUri.AppendElement(replyTemplateUri);
          m_msgToForwardOrReply = msgHdr;
          m_ruleAction = filterAction;
          m_filter = filter;
          rv = NS_OK;
        } break;
        case nsMsgFilterAction::DeleteFromPop3Server: {
          nsCOMPtr<nsIMsgFolder> downloadFolder;
          msgHdr->GetFolder(getter_AddRefs(downloadFolder));
          nsCOMPtr<nsIMsgLocalMailFolder> localFolder =
              do_QueryInterface(downloadFolder, &rv);
          if (NS_FAILED(rv) || !localFolder) {
            MOZ_LOG(FILTERLOGMODULE, LogLevel::Error,
                    ("(Local) Couldn't find local mail folder"));
            break;
          }
          // This action ignores the deleteMailLeftOnServer preference
          rv = localFolder->MarkMsgsOnPop3Server({&*msgHdr}, POP3_FORCE_DEL);

          // If this is just a header, throw it away. It's useless now
          // that the server copy is being deleted.
          uint32_t flags = 0;
          msgHdr->GetFlags(&flags);
          if (flags & nsMsgMessageFlags::Partial) {
            m_msgMovedByFilter = true;
            msgIsNew = false;
          }
        } break;
        case nsMsgFilterAction::FetchBodyFromPop3Server: {
          nsCOMPtr<nsIMsgFolder> downloadFolder;
          msgHdr->GetFolder(getter_AddRefs(downloadFolder));
          nsCOMPtr<nsIMsgLocalMailFolder> localFolder =
              do_QueryInterface(downloadFolder, &rv);
          if (NS_FAILED(rv) || !localFolder) {
            MOZ_LOG(FILTERLOGMODULE, LogLevel::Error,
                    ("(Local) Couldn't find local mail folder"));
            break;
          }
          uint32_t flags = 0;
          msgHdr->GetFlags(&flags);
          if (flags & nsMsgMessageFlags::Partial) {
            rv = localFolder->MarkMsgsOnPop3Server({&*msgHdr}, POP3_FETCH_BODY);
            // Don't add this header to the DB, we're going to replace it
            // with the full message.
            m_msgMovedByFilter = true;
            msgIsNew = false;
            // Don't do anything else in this filter, wait until we
            // have the full message.
            *applyMore = false;
          }
        } break;

        case nsMsgFilterAction::StopExecution: {
          // don't apply any more filters
          *applyMore = false;
          rv = NS_OK;
        } break;

        case nsMsgFilterAction::Custom: {
          nsCOMPtr<nsIMsgFilterCustomAction> customAction;
          rv = filterAction->GetCustomAction(getter_AddRefs(customAction));
          if (NS_FAILED(rv)) break;

          nsAutoCString value;
          rv = filterAction->GetStrValue(value);
          if (NS_FAILED(rv)) break;

          rv = customAction->ApplyAction({&*msgHdr}, value, nullptr,
                                         nsMsgFilterType::InboxRule);
        } break;

        default:
          // XXX should not be reached. Check in debug build.
          NS_ERROR("unexpected filter action");
          rv = NS_ERROR_UNEXPECTED;
          break;
      }
    }
    if (NS_FAILED(rv)) {
      finalResult = rv;
      MOZ_LOG(FILTERLOGMODULE, LogLevel::Error,
              ("(Local) Action execution failed with error: %" PRIx32,
               static_cast<uint32_t>(rv)));
      if (loggingEnabled) {
        (void)filter->LogRuleHitFail(filterAction, msgHdr, rv,
                                     "filter-failure-action"_ns);
      }
    } else {
      MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
              ("(Local) Action execution succeeded"));
    }
  }
  if (!msgIsNew) {
    int32_t numNewMessages;
    m_downloadFolder->GetNumNewMessages(false, &numNewMessages);
    if (numNewMessages > 0)
      m_downloadFolder->SetNumNewMessages(numNewMessages - 1);
    m_numNotNewMessages++;
    MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
            ("(Local) Message will not be marked new"));
  }
  MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
          ("(Local) Finished executing actions"));
  return finalResult;
}

// this gets run in a second pass, after apply filters to a header.
nsresult nsParseNewMailState::ApplyForwardAndReplyFilter(bool interactive) {
  nsresult rv = NS_OK;
  nsCOMPtr<nsIMsgIncomingServer> server;

  uint32_t i;
  uint32_t count = m_forwardTo.Length();
  nsMsgKey msgKey;
  if (count > 0 && m_msgToForwardOrReply) {
    m_msgToForwardOrReply->GetMessageKey(&msgKey);
    MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
            ("(Local) Forwarding message with key %" PRIu32 " to %" PRIu32
             " addresses",
             msgKeyToInt(msgKey), count));
  }

  for (i = 0; i < count; i++) {
    if (!m_forwardTo[i].IsEmpty()) {
      nsAutoString forwardStr;
      CopyASCIItoUTF16(m_forwardTo[i], forwardStr);
      rv = m_rootFolder->GetServer(getter_AddRefs(server));
      NS_ENSURE_SUCCESS(rv, rv);
      {
        nsCOMPtr<nsIMsgComposeService> compService =
            mozilla::components::Compose::Service();
        rv = compService->ForwardMessage(
            forwardStr, m_msgToForwardOrReply, interactive, server,
            nsIMsgComposeService::kForwardAsDefault);
        if (NS_FAILED(rv))
          MOZ_LOG(FILTERLOGMODULE, LogLevel::Error,
                  ("(Local) Forwarding failed"));
      }
    }
  }
  m_forwardTo.Clear();

  count = m_replyTemplateUri.Length();
  if (count > 0 && m_msgToForwardOrReply) {
    MOZ_LOG(FILTERLOGMODULE, LogLevel::Info,
            ("(Local) Replying message with key %" PRIu32 " to %" PRIu32
             " addresses",
             msgKeyToInt(msgKey), count));
  }

  for (i = 0; i < count; i++) {
    if (!m_replyTemplateUri[i].IsEmpty()) {
      // copy this and truncate the original, so we don't accidentally reuse it
      // on the next hdr.
      rv = m_rootFolder->GetServer(getter_AddRefs(server));
      if (server) {
        nsCOMPtr<nsIMsgComposeService> compService =
            mozilla::components::Compose::Service();
        rv = compService->ReplyWithTemplate(m_msgToForwardOrReply,
                                            m_replyTemplateUri[i], server);
        if (NS_FAILED(rv)) {
          NS_WARNING("ReplyWithTemplate failed");
          MOZ_LOG(FILTERLOGMODULE, LogLevel::Error,
                  ("(Local) Replying failed"));
          if (rv == NS_ERROR_ABORT) {
            (void)m_filter->LogRuleHitFail(
                m_ruleAction, m_msgToForwardOrReply, rv,
                "filter-failure-sending-reply-aborted"_ns);
          } else {
            (void)m_filter->LogRuleHitFail(
                m_ruleAction, m_msgToForwardOrReply, rv,
                "filter-failure-sending-reply-error"_ns);
          }
        }
      }
    }
  }
  m_replyTemplateUri.Clear();
  m_msgToForwardOrReply = nullptr;
  return rv;
}

void nsParseNewMailState::MarkFilteredMessageRead(nsIMsgDBHdr* msgHdr) {
  m_downloadFolder->MarkMessagesRead({msgHdr}, true);
}

void nsParseNewMailState::MarkFilteredMessageUnread(nsIMsgDBHdr* msgHdr) {
  uint32_t newFlags;
  if (m_mailDB) {
    nsMsgKey msgKey;
    msgHdr->GetMessageKey(&msgKey);
    m_mailDB->AddToNewList(msgKey);
  } else {
    msgHdr->OrFlags(nsMsgMessageFlags::New, &newFlags);
  }
  m_downloadFolder->MarkMessagesRead({msgHdr}, false);
}

nsresult nsParseNewMailState::EndMsgDownload() {
  if (m_moveCoalescer) m_moveCoalescer->PlaybackMoves();

  // need to do this for all folders that had messages filtered into them
  for (auto folder : m_filterTargetFolders) {
    uint32_t folderFlags;
    folder->GetFlags(&folderFlags);
    if (!(folderFlags & (nsMsgFolderFlags::Trash | nsMsgFolderFlags::Inbox))) {
      bool filtersRun;
      folder->CallFilterPlugins(&filtersRun);
      if (!filtersRun) folder->SetMsgDatabase(nullptr);
    }
  }
  // means there are filter moved mail that moveCoalescer didn't handle, we need
  // to do it from m_filterTargetFoldersMsgMovedCount.
  if (m_filterTargetFoldersMsgMovedCount) {
    for (const auto& entry : *m_filterTargetFoldersMsgMovedCount) {
      nsCOMPtr<nsIMsgFolder> targetIFolder;
      nsresult rv =
          GetExistingFolder(entry.GetKey(), getter_AddRefs(targetIFolder));
      if (NS_FAILED(rv)) {
        continue;
      }
      uint32_t destFlags;
      targetIFolder->GetFlags(&destFlags);
      if (!(destFlags &
            nsMsgFolderFlags::Junk))  // don't set has new on junk folder
      {
        int32_t filterFolderNumNewMessages;
        int32_t filterFolderNumNewMovedMessages = entry.GetData();

        targetIFolder->GetNumNewMessages(false, &filterFolderNumNewMessages);
        filterFolderNumNewMessages += filterFolderNumNewMovedMessages;
        targetIFolder->SetNumNewMessages(filterFolderNumNewMessages);

        if (filterFolderNumNewMessages > 0) {
          targetIFolder->SetHasNewMessages(true);
          targetIFolder->SetBiffState(nsIMsgFolder::nsMsgBiffState_NewMail);
        }
      }
    }

    m_filterTargetFoldersMsgMovedCount->Clear();
    m_filterTargetFoldersMsgMovedCount = nullptr;
  }
  m_filterTargetFolders.Clear();
  return NS_OK;
}

/**
 * Moves a newly incorporated POP3 message from the download folder
 * (typically the Inbox) into the target local destination folder.
 *
 * This function utilizes a robust stream-copy and hard-delete pipeline
 * to bypass OS-level file locking issues (e.g., Windows sharing violations)
 * and ensures the destination is a valid, writable local mail folder.
 *
 * @param mailHdr     The detached header of the message currently in the
                      download folder.
 * @param sourceDB    The database of the download folder (used for cleanup).
 * @param destIFolder The target local folder.
 * @param filter      (Optional) The filter that triggered this move.
 *
 * @note After a successful move, the physical source file and its database
 * entry are permanently destroyed. The passed `mailHdr` pointer becomes
 * invalidated and must no longer be used by the caller.
 */
nsresult nsParseNewMailState::MoveIncorporatedMessage(nsIMsgDBHdr* mailHdr,
                                                      nsIMsgDatabase* sourceDB,
                                                      nsIMsgFolder* destIFolder,
                                                      nsIMsgFilter* filter) {
  NS_ENSURE_ARG_POINTER(destIFolder);
  nsresult rv = NS_OK;

  bool canFileMessages = true;
  nsCOMPtr<nsIMsgFolder> parentFolder;
  destIFolder->GetParent(getter_AddRefs(parentFolder));
  if (parentFolder) destIFolder->GetCanFileMessages(&canFileMessages);
  if (!parentFolder || !canFileMessages) {
    if (filter) {
      filter->SetEnabled(false);
      // we need to explicitly save the filter file.
      if (m_filterList) m_filterList->SaveToDefaultFile();
      AlertFolderError(destIFolder, "filterDisabled"_ns);
    }
    return NS_MSG_NOT_A_MAIL_FOLDER;
  }

  nsCOMPtr<nsIMsgLocalMailFolder> localFolder = do_QueryInterface(destIFolder);
  if (!localFolder) {
    return NS_MSG_POP_FILTER_TARGET_ERROR;
  }

  uint32_t messageLength;
  mailHdr->GetMessageSize(&messageLength);
  rv = localFolder->CheckSpaceAndWarn(messageLength, nullptr);
  if (NS_FAILED(rv)) {
    return NS_MSG_ERROR_WRITING_MAIL_FOLDER;
  }

  nsCOMPtr<nsISupports> myISupports =
      do_QueryInterface(static_cast<nsIMsgParseMailMsgState*>(this));

  // Make sure no one else is writing into this folder
  if (NS_FAILED(rv = destIFolder->AcquireSemaphore(
                    myISupports,
                    "nsParseNewMailState::MoveIncorporatedMessage"_ns))) {
    AlertFolderError(destIFolder, "filterFolderDeniedLocked"_ns);
    return rv;
  }

  // Guarantees the semaphore is released no matter how this function exits.
  auto guardSemaphore = mozilla::MakeScopeExit([&] {
    destIFolder->ReleaseSemaphore(
        myISupports, "nsParseNewMailState::MoveIncorporatedMessage"_ns);
  });

  nsCOMPtr<nsIInputStream> inputStream;
  rv =
      m_downloadFolder->GetMsgInputStream(mailHdr, getter_AddRefs(inputStream));
  if (NS_FAILED(rv)) {
    NS_ERROR("couldn't get source msg input stream in move filter");
    return NS_MSG_FOLDER_UNREADABLE;  // ### dmb
  }

  nsCOMPtr<nsIMsgDatabase> destMailDB;
  // don't force upgrade in place - open the db here before we start writing to
  // the destination file because XP_Stat can return file size including bytes
  // written...
  rv = localFolder->GetDatabaseWOReparse(getter_AddRefs(destMailDB));
  NS_ENSURE_SUCCESS(rv, rv);
  if (!destMailDB) {
    return NS_ERROR_UNEXPECTED;
  }

  nsCOMPtr<nsIMsgDBHdr> newHdr;

  rv = destMailDB->CopyHdrFromExistingHdr(nsMsgKey_None, mailHdr, false,
                                          getter_AddRefs(newHdr));
  if (NS_SUCCEEDED(rv) && !newHdr) {
    rv = NS_ERROR_UNEXPECTED;
  }

  if (NS_FAILED(rv)) {
    AlertFolderError(destIFolder, "filterFolderHdrAddFailed"_ns);
  } else {
    rv = WriteMsgFromStream(inputStream, newHdr, destIFolder);
    if (NS_FAILED(rv)) {
      AlertFolderError(destIFolder, "filterFolderWriteFailed"_ns);
    }
  }

  // Release the input stream to drop the reference count and force the file
  // handle to close. If this handle remains open, the
  // HardDeleteDetachedMessage call below will fail to remove the source file
  // on Windows (Maildir) due to a sharing violation.
  inputStream = nullptr;

  if (NS_FAILED(rv)) {
    destMailDB->Close(false);
    return NS_MSG_ERROR_WRITING_MAIL_FOLDER;
  }

  // If we have made it this far then the message has successfully been written
  // to the new folder. Now add the header to the destMailDB.

  bool movedMsgIsNew = false;
  uint32_t newFlags;
  newHdr->GetFlags(&newFlags);
  if (!(newFlags & nsMsgMessageFlags::Read)) {
    nsCString junkScoreStr;
    (void)newHdr->GetStringProperty("junkscore", junkScoreStr);
    if (atoi(junkScoreStr.get()) == nsIJunkMailPlugin::IS_HAM_SCORE) {
      newHdr->OrFlags(nsMsgMessageFlags::New, &newFlags);
      movedMsgIsNew = true;
    }
  }

  nsCOMPtr<nsIMsgDBHdr> liveHdr;
  rv = destMailDB->AttachHdr(newHdr, true, getter_AddRefs(liveHdr));
  if (NS_SUCCEEDED(rv) && !liveHdr) {
    rv = NS_ERROR_UNEXPECTED;
  }

  if (NS_FAILED(rv)) {
    AlertFolderError(destIFolder, "filterFolderHdrAddFailed"_ns);
    // Remove the orphaned message from the destination folder.
    nsCOMPtr<nsIMsgPluggableStore> destStore;
    if (NS_SUCCEEDED(destIFolder->GetMsgStore(getter_AddRefs(destStore)))) {
      nsAutoCString token;
      if (NS_SUCCEEDED(newHdr->GetStoreToken(token)) && !token.IsEmpty()) {
        (void)destStore->DeleteStoreMessages(destIFolder, {token});
      }
    }
    destMailDB->Close(false);
    return NS_MSG_ERROR_WRITING_MAIL_FOLDER;
  }

  newHdr = liveHdr;

  nsMsgKey msgKey;
  newHdr->GetMessageKey(&msgKey);
  if (movedMsgIsNew) {
    destMailDB->AddToNewList(msgKey);
    destIFolder->SetHasNewMessages(true);
  }

  nsCOMPtr<nsIMsgFolderNotificationService> notifier =
      mozilla::components::FolderNotification::Service();
  notifier->NotifyMsgAdded(newHdr);
  // mark the header as not yet reported classified
  destIFolder->OrProcessingFlags(msgKey,
                                 nsMsgProcessingFlags::NotReportedClassified);
  // If this message is also scheduled to be forwarded/replied to by another
  // filter action, we must update the pointer to this newly moved, live
  // header. This prevents PublishMsgHeader from trying to auto-forward the
  // detached Inbox header (which we are about to hard-delete in cleanupSource).
  m_msgToForwardOrReply = newHdr;

  if (!m_filterTargetFolders.Contains(destIFolder)) {
    m_filterTargetFolders.AppendObject(destIFolder);
  }

  guardSemaphore.release();
  destIFolder->ReleaseSemaphore(
      myISupports, "nsParseNewMailState::MoveIncorporatedMessage"_ns);

  (void)localFolder->RefreshSizeOnDisk();

  // Notify the message was moved and perform cleanup.
  notifier->NotifyMsgUnincorporatedMoved(m_downloadFolder, newHdr);

  if (sourceDB) {
    if (NS_FAILED(
            HardDeleteDetachedMessage(m_downloadFolder, sourceDB, mailHdr))) {
      MsgLogToConsole4(NS_ConvertUTF8toUTF16(
                           "Failure removing filter-moved message from Inbox"),
                       nsDependentCString(__FILE__), __LINE__,
                       nsIScriptError::errorFlag);
    }
  }

  // update the folder size so we won't reparse.
  UpdateDBFolderInfo(destMailDB);
  destIFolder->UpdateSummaryTotals(true);

  destMailDB->Commit(nsMsgDBCommitType::kLargeCommit);
  return rv;
}

nsresult nsParseNewMailState::HandleLine(const char* line,
                                         uint32_t lineLength) {
  NS_ENSURE_STATE(m_mailDB);  // if no DB, do we need to parse at all?
  return ParseFolderLine(line, lineLength);
}

void nsParseNewMailState::UpdateDBFolderInfo() { UpdateDBFolderInfo(m_mailDB); }

// update folder info in db so we know not to reparse.
void nsParseNewMailState::UpdateDBFolderInfo(nsIMsgDatabase* mailDB) {
  mailDB->SetSummaryValid(true);
}

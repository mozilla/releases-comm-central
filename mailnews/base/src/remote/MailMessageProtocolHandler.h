/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef COMM_MAILNEWS_BASE_SRC_REMOTE_MAILMESSAGEPROTOCOLHANDLER_H_
#define COMM_MAILNEWS_BASE_SRC_REMOTE_MAILMESSAGEPROTOCOLHANDLER_H_

#include "nsIProtocolHandler.h"
#include "nsWeakReference.h"

class MailMessageProtocolHandler : public nsIProtocolHandler,
                                   public nsSupportsWeakReference {
  virtual ~MailMessageProtocolHandler() = default;

 public:
  NS_DECL_THREADSAFE_ISUPPORTS
  NS_DECL_NSIPROTOCOLHANDLER

  MailMessageProtocolHandler() = default;

  [[nodiscard]] nsresult Init();
};

#endif  // COMM_MAILNEWS_BASE_SRC_REMOTE_MAILMESSAGEPROTOCOLHANDLER_H_

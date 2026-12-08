/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef COMM_MAILNEWS_BASE_SRC_REMOTE_MAILMESSAGECHANNEL_H_
#define COMM_MAILNEWS_BASE_SRC_REMOTE_MAILMESSAGECHANNEL_H_

#include "nsBaseChannel.h"
#include "nsCOMPtr.h"
#include "nsICancelable.h"
#include "nsIChildChannel.h"
#include "nsIURI.h"
#include "nsMailChannel.h"

class nsIChannel;
class nsIInputStream;
class nsIRequest;
class nsIStreamListener;

class MailMessageChannel : public nsBaseChannel,
                           public nsMailChannel,
                           public nsIChildChannel,
                           public nsICancelable {
 public:
  NS_DECL_ISUPPORTS_INHERITED
  NS_DECL_NSICHILDCHANNEL
  NS_FORWARD_NSIMAILCHANNEL(nsMailChannel::)
  NS_DECL_NSICANCELABLE

  explicit MailMessageChannel(nsIURI* aURI);

 protected:
  virtual ~MailMessageChannel() = default;

  virtual nsresult OpenContentStream(bool async, nsIInputStream** streamOut,
                                     nsIChannel** channel) override;

  virtual nsresult BeginAsyncRead(nsIStreamListener* listener,
                                  nsIRequest** request,
                                  nsICancelable** cancelableRequest) override;

 private:
  nsCOMPtr<nsIURI> mURI;

  nsresult BeginAsyncReadChild(nsIStreamListener* listener,
                               nsIRequest** request,
                               nsICancelable** cancelableRequest);
  nsresult BeginAsyncReadParent(nsIStreamListener* listener,
                                nsIRequest** request,
                                nsICancelable** cancelableRequest);
};

#endif  // COMM_MAILNEWS_BASE_SRC_REMOTE_MAILMESSAGECHANNEL_H_

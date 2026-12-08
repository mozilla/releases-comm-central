/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MailMessageProtocolHandler.h"

#include "MailMessageChannel.h"

nsresult MailMessageProtocolHandler::Init() { return NS_OK; }

NS_IMPL_ISUPPORTS(MailMessageProtocolHandler, nsIProtocolHandler,
                  nsISupportsWeakReference)

NS_IMETHODIMP
MailMessageProtocolHandler::GetScheme(nsACString& result) {
  result.AssignLiteral("mail-message");
  return NS_OK;
}

NS_IMETHODIMP
MailMessageProtocolHandler::NewChannel(nsIURI* uri, nsILoadInfo* loadInfo,
                                       nsIChannel** result) {
  NS_ENSURE_ARG(uri);
  NS_ENSURE_ARG(loadInfo);

  RefPtr<MailMessageChannel> channel = new MailMessageChannel(uri);
  channel->SetURI(uri);
  MOZ_ALWAYS_SUCCEEDS(channel->SetLoadInfo(loadInfo));
  channel.forget(result);

  return NS_OK;
}

NS_IMETHODIMP
MailMessageProtocolHandler::AllowPort(int32_t port, const char* scheme,
                                      bool* result) {
  *result = false;
  return NS_OK;
}

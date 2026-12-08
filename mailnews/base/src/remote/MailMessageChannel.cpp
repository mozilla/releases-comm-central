/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MailMessageChannel.h"

#include "MailMessageParent.h"
#include "mozilla/dom/ContentChild.h"
#include "mozilla/net/NeckoChild.h"
#include "mozilla/net/RemoteStreamGetter.h"
#include "nsBaseChannel.h"
#include "nsComponentManagerUtils.h"
#include "nsIChannel.h"
#include "nsIChildChannel.h"
#include "nsIInputStream.h"
#include "nsIRequest.h"
#include "nsIStreamConverter.h"
#include "nsStringStream.h"
#include "nsURLHelper.h"

using mozilla::GetMainThreadSerialEventTarget;
using mozilla::net::RemoteStreamGetter;

using NotNullRequest = mozilla::NotNull<nsCOMPtr<nsIRequest>>;
using NotNullCancelable = mozilla::NotNull<nsCOMPtr<nsICancelable>>;
using RequestOrCancelable = mozilla::Variant<NotNullRequest, NotNullCancelable>;
using RequestOrReason = mozilla::Result<RequestOrCancelable, nsresult>;

NS_IMPL_ISUPPORTS_INHERITED(MailMessageChannel, nsBaseChannel, nsIMailChannel,
                            nsIChildChannel, nsICancelable)

MailMessageChannel::MailMessageChannel(nsIURI* aURI) : mURI(aURI) {
  EnableSynthesizedProgressEvents(true);
}

nsresult MailMessageChannel::OpenContentStream(bool async,
                                               nsIInputStream** streamOut,
                                               nsIChannel** channel) {
  return NS_ERROR_NOT_IMPLEMENTED;
}

nsresult MailMessageChannel::BeginAsyncRead(nsIStreamListener* listener,
                                            nsIRequest** request,
                                            nsICancelable** cancelableRequest) {
  nsresult rv;
  nsCOMPtr<nsIStreamListener> actualListener;

  nsAutoCString query;
  mURI->GetQuery(query);

  // Do we want just one part of the message? Add a stream converter to the
  // listener chain to extract the part.
  nsAutoCString part;
  if (mozilla::URLParams::Extract(query, "part"_ns, part)) {
    nsCOMPtr<nsIStreamConverter> converter = do_CreateInstance(
        "@mozilla.org/streamconv;1?from=message/rfc822&to=*/*", &rv);
    NS_ENSURE_SUCCESS(rv, rv);
    MOZ_TRY(converter->AsyncConvertData(nullptr, nullptr, listener,
                                        (nsMailChannel*)this));
    actualListener = converter;
  } else {
    actualListener = listener;
  }

  if (mozilla::net::IsNeckoChild()) {
    // Child process. This is for message display in most circumstances.
    return BeginAsyncReadChild(actualListener, request, cancelableRequest);
  } else {
    // Parent process. This is for any other use, e.g. saving an attachment,
    // or `fetch`.
    // FIXME (hopefully): We also somehow end up here in the early stages of
    // message display, before the child process actually displays the message.
    // We must return *something*, but the returned content is not used, so
    // the work to get it is wasted.
    return BeginAsyncReadParent(actualListener, request, cancelableRequest);
  }
}

nsresult MailMessageChannel::BeginAsyncReadChild(
    nsIStreamListener* listener, nsIRequest** request,
    nsICancelable** cancelableRequest) {
  MOZ_ASSERT(mozilla::net::IsNeckoChild());

  // Fetch the message content from the parent process.
  RefPtr<RemoteStreamGetter> streamGetter =
      new RemoteStreamGetter(mURI, mLoadInfo);
  RequestOrReason res = streamGetter->GetAsync(
      listener, this, &mozilla::net::NeckoChild::SendGetMailMessageStream);
  if (res.isErr()) {
    return res.propagateErr();
  }

  // Set the request or cancelableRequest return value.
  RequestOrCancelable value = res.unwrap();
  if (value.is<NotNullRequest>()) {
    nsCOMPtr<nsIRequest> req = value.as<NotNullRequest>().get();
    req.forget(request);
  } else if (value.is<NotNullCancelable>()) {
    nsCOMPtr<nsICancelable> cancelable = value.as<NotNullCancelable>().get();
    cancelable.forget(cancelableRequest);
  } else {
    MOZ_ASSERT_UNREACHABLE(
        "SendGetMailMessageStream didn't return a NotNull nsIRequest or "
        "nsICancelable.");
    return NS_ERROR_UNEXPECTED;
  }

  return NS_OK;
}

nsresult MailMessageChannel::BeginAsyncReadParent(
    nsIStreamListener* listener, nsIRequest** request,
    nsICancelable** cancelableRequest) {
  MOZ_ASSERT(!mozilla::net::IsNeckoChild());

  // Fetch the message content.
  MailMessageParent::PromiseInputStream(mURI)->Then(
      GetMainThreadSerialEventTarget(), __func__,
      [listener = RefPtr<nsIStreamListener>(listener)](
          nsCOMPtr<nsIInputStream> inputStream) {
        nsresult rv;

        nsCOMPtr<nsIInputStreamPump> pump;
        rv = NS_NewInputStreamPump(getter_AddRefs(pump), inputStream.forget());
        NS_ENSURE_SUCCESS_VOID(rv);

        rv = pump->AsyncRead(listener);
        NS_ENSURE_SUCCESS_VOID(rv);
      },
      [listener = RefPtr<nsIStreamListener>(listener)](nsresult rv) {
        NS_ENSURE_SUCCESS_VOID(rv);
        listener->OnStopRequest(nullptr, rv);
      });

  // Set the cancelableRequest return value.
  NS_IF_ADDREF(*cancelableRequest = this);
  return NS_OK;
}

NS_IMETHODIMP
MailMessageChannel::ConnectParent(uint32_t aId) {
  if (!mozilla::net::IsNeckoChild()) {
    return NS_ERROR_NOT_IMPLEMENTED;
  }

  mozilla::dom::ContentChild* cc = static_cast<mozilla::dom::ContentChild*>(
      mozilla::net::gNeckoChild->Manager());
  if (cc->IsShuttingDown()) {
    return NS_ERROR_FAILURE;
  }

  mozilla::net::gNeckoChild->SendConnectBaseChannel(aId);
  return NS_OK;
}

NS_IMETHODIMP
MailMessageChannel::CompleteRedirectSetup(nsIStreamListener* aListener) {
  return AsyncOpen(aListener);
}

NS_IMETHODIMP
MailMessageChannel::Cancel(nsresult status) { return NS_OK; }

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MailMessageParent.h"

#include "MboxMsgInputStream.h"
#include "mozilla/Maybe.h"
#include "mozilla/MozPromise.h"
#include "mozilla/net/NeckoParent.h"
#include "mozilla/UniquePtr.h"
#include "nsIMsgFolder.h"
#include "nsIMsgHdr.h"
#include "nsMsgUtils.h"
#include "nsThreadUtils.h"
#include "nsURLHelper.h"

using mozilla::GetMainThreadSerialEventTarget;
using mozilla::MozPromiseHolder;
using mozilla::Nothing;
using mozilla::Some;
using mozilla::URLParams;
using namespace mozilla::net;

/* static */
IPCResult MailMessageParent::RecvGetMailMessageStream(
    nsIURI* uri, const LoadInfoArgs& loadInfo,
    GetMailMessageStreamResolver&& resolve) {
  PromiseInputStream(uri)->Then(
      GetMainThreadSerialEventTarget(), __func__,
      [resolve](nsIInputStream* inputStream) {
        RemoteStreamInfo info(inputStream, "message/rfc822"_ns, -1);
        resolve(Some(info));
      },
      [resolve](nsresult rv) {
        // If PromiseInputStream failed, we send back an invalid stream to the
        // child so it can handle the error. MozPromise rejection is reserved
        // for channel errors/disconnects.
        (void)NS_WARN_IF(NS_FAILED(rv));
        resolve(Nothing());
      });

  return IPC_OK();
}

/* static */
RefPtr<InputStreamPromise> MailMessageParent::PromiseInputStream(nsIURI* uri) {
  nsAutoCString query;
  uri->GetQuery(query);

  nsAutoCString folderURI;
  if (URLParams::Extract(query, "folder"_ns, folderURI) &&
      !folderURI.IsEmpty()) {
    nsresult rv;
    nsAutoCString keyStr;
    URLParams::Extract(query, "key"_ns, keyStr);
    nsMsgKey key = keyStr.ToUnsignedInteger(&rv);

    return PromiseInputStreamFromFolder(folderURI, key);
  }

  nsAutoCString path;
  if (URLParams::Extract(query, "path"_ns, path) && !path.IsEmpty()) {
    return PromiseInputStreamFromFile(path);
  }

  return InputStreamPromise::CreateAndReject(NS_ERROR_UNEXPECTED, __func__);
}

/* static */
RefPtr<InputStreamPromise> MailMessageParent::PromiseInputStreamFromFolder(
    const nsCString folderURI, const nsMsgKey key) {
  auto promiseHolder = std::make_unique<MozPromiseHolder<InputStreamPromise>>();
  RefPtr<InputStreamPromise> promise = promiseHolder->Ensure(__func__);

  nsresult rv;

  nsCOMPtr<nsIMsgFolder> folder;
  rv = GetExistingFolder(folderURI, getter_AddRefs(folder));
  if (NS_FAILED(rv)) {
    promiseHolder->Reject(rv, __func__);
    return promise;
  }

  nsCOMPtr<nsIMsgDBHdr> message;
  rv = folder->GetMsgHdr(key, getter_AddRefs(message));
  if (NS_FAILED(rv)) {
    promiseHolder->Reject(rv, __func__);
    return promise;
  }

  nsCOMPtr<nsIInputStream> inputStream;
  rv = folder->GetMsgInputStream(message, getter_AddRefs(inputStream));
  if (NS_FAILED(rv)) {
    promiseHolder->Reject(rv, __func__);
    return promise;
  }

  promiseHolder->Resolve(inputStream, __func__);

  return promise;
}

/* static */
RefPtr<InputStreamPromise> MailMessageParent::PromiseInputStreamFromFile(
    const nsCString path) {
  auto promiseHolder = std::make_unique<MozPromiseHolder<InputStreamPromise>>();
  RefPtr<InputStreamPromise> promise = promiseHolder->Ensure(__func__);

  nsresult rv;

  nsCOMPtr<nsIFile> file;
  rv = net_GetFileFromURLSpec(path, getter_AddRefs(file));
  if (NS_FAILED(rv)) {
    promiseHolder->Reject(rv, __func__);
    return promise;
  }

  nsCOMPtr<nsIInputStream> inputStream;
  rv = NS_NewLocalFileInputStream(getter_AddRefs(inputStream), file, -1, -1,
                                  nsIFileInputStream::DEFER_OPEN);
  if (NS_FAILED(rv)) {
    promiseHolder->Reject(rv, __func__);
    return promise;
  }

  promiseHolder->Resolve(inputStream, __func__);

  return promise;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#include "ExchangeMessageSync.h"
#include "ExchangeFolder.h"
#include "ExchangeListeners.h"
#include "IExchangeClient.h"
#include "ExchangeFolderInfo.h"
#include "IExchangeIncomingServer.h"
#include "IHeaderBlock.h"
#include "MailHeaderParsing.h"  // For ParseHeaderBlock().
#include "mozilla/Components.h"
#include "nsAutoSyncState.h"
#include "nsMsgDatabase.h"  // For ApplyRawHdrToDbHdr().
#include "nsIMsgFolderNotificationService.h"
#include "OfflineStorage.h"  // For LocalDeleteMessages().

constexpr auto kSyncStateProperty = "ewsSyncStateToken";

mozilla::LazyLogModule gExchangeLog("ews_xpcom");

/**
 * Helper class for orchestrating a message sync operation for an
 * ExchangeFolder.
 *
 * You can think of it as an object which represents the sync operation as it
 * progresses.
 * It works by asking EwsClient to start a message sync operation.
 * As the operation progresses, EwsClient communicates updates via
 * IExchangeMessageSyncListener callbacks. This class implements those callbacks
 * and responds by applying whatever changes need to be made to the local
 * folder, database, whatever.
 * It exists for the duration of the sync operation.
 *
 * This removes most protocol-specific message sync code out of ExchangeFolder.
 *
 * Architectural aside (potential future directions):
 *
 * While other protocols might employ quite different approaches to
 * synchronising server and local state, the changes such operations need
 * to apply to the folder (and database et al) are actually very generic.
 * So, while the operation implementation is tightly coupled to the protocol,
 * it can be loosely coupled to the folder via protocol-agnostic interfaces.
 * We can use this pattern to strip such operations out of the various
 * folder implementations (nsImapMailFolder et al) leaving a small, shared
 * folder core.
 * The historical folder implementations tend to add all their operation
 * state tracking as member variables of the their folder class. Some
 * folder classes are huge. This vastly complicates the
 * folder code itself and the code flow followed during such operations.
 * Even without going to the logical extreme of sharing a single folder
 * class across all protocols, this pattern could help move complex protocol
 * operations out of folder code and into understandable units, making the
 * code vastly easier to reason with.
 *
 * NOTE: we're using C++ derivation here to implement the
 * IExchangeMessageSyncListener callbacks, as opposed to the lambda-based
 * approach used for other Exchange operations. Using derivation to implement
 * listener callbacks is often a bad idea:
 * - it exposes implementation details which shouldn't be part of the
 *   public class interface.
 * - it often leads to an obfuscated flow of execution (crossing multiple
 *   class and source file boundaries).
 * - it gets complicated where multiple operations use the same listener
 *   interface, so derived callback implementations have to "demultiplex" and
 *   figure out which in context they are being called.
 *
 * The rationale for using derivation here:
 * - All the callback code is in the same source file as the function call
 *   which initiates the operation so flow of execution is easier to track.
 * - The class itself is never exposed, being hidden away in this .cpp file.
 * - We need a ref-counted object to hold the ongoing state of the operation
 *   (e.g. a list of messages added so far), and the derivation gives us that.
 * - It sidesteps some of the awkwardness and scoping foot-guns around
 *   sharing state across multiple Lambda closures.
 *
 * As this code evolves over time, this rationale should be re-evaluated.
 * This message sync code could be radically rewritten and nothing
 * outside this file needs to know.
 *
 * NOTE: X-Mozilla-Status/X-Mozilla-Status2 header fields in should be ignored
 * in EWS! They are a pre-database remnant, added locally as a way to store
 * flags on messages.
 * Under EWS they _may_ still be locally added to messages when downloaded and
 * written to the local mail store. But we don't want to trust those headers
 * coming from a server - they could be maliciously crafted.
 */
class ExchangeMessageSyncHandler : public IExchangeMessageSyncListener,
                                   IExchangeFallibleOperationListener {
 public:
  NS_DECL_ISUPPORTS

  ExchangeMessageSyncHandler(
      ExchangeFolder* folder, std::function<void()> onStart,
      std::function<void(nsresult, nsTArray<nsMsgKey> const&,
                         nsTArray<RefPtr<IHeaderBlock>> const&)>
          onStop)
      : mFolder(folder),
        mOnStart(std::move(onStart)),
        mOnStop(std::move(onStop)) {}

  ExchangeMessageSyncHandler() = delete;

  /**
   * Go() sets the operation running.
   * If Go() returns a failure code, the sync operation should be deemed to
   * have failed to start.
   * If Go() returns success, the sync operation is up and running.
   */
  nsresult Go() {
    MOZ_ASSERT(mFolder);

    // Most of the listener callbacks will want to poke the database.
    MOZ_TRY(mFolder->GetMsgDatabase(getter_AddRefs(mDB)));

    // We can get the EwsClient via the ExchangeFolder:
    nsCOMPtr<IExchangeClient> ewsClient;
    {
      nsCOMPtr<nsIMsgIncomingServer> server;
      MOZ_TRY(mFolder->GetServer(getter_AddRefs(server)));
      nsCOMPtr<IExchangeIncomingServer> ewsServer(do_QueryInterface(server));
      MOZ_TRY(ewsServer->GetProtocolClient(getter_AddRefs(ewsClient)));
    }

    // We need to know the EwsID of this folder on the server.
    nsAutoCString ewsFolderId;
    MOZ_TRY(mFolder->GetExchangeId(ewsFolderId));

    // EWS provides us an opaque value which specifies the last version of
    // upstream messages we received. Provide that to simplify sync.
    nsCString syncStateToken;
    nsresult rv =
        mFolder->GetStringProperty(kSyncStateProperty, syncStateToken);
    if (NS_FAILED(rv)) {
      syncStateToken = EmptyCString();
    }

    // TODO:
    // We don't really want to call onStart() until SyncMessagesForFolder()
    // returns OK. But currently we don't know for sure that
    // IExchangeClient.syncMessagesForFolder() won't call a listener callback
    // _before_ returning, maybe even our onStop() handler!
    // So for now we blindly call onStart() first and do our best to match
    // with onStop() in the event of a failure.
    // This needs a bigger-picture policy approach for listener use in
    // general.
    mOnStart();

    // Start the operation!
    // We pass `this` in as the listener, so the EwsClient will hold a
    // refcount upon this object until the operation is complete.
    RefPtr<ExchangeFolderInfo> folderInfo = new ExchangeFolderInfo(mDB);
    rv = ewsClient->SyncMessagesForFolder(folderInfo, this, ewsFolderId,
                                          syncStateToken);
    if (NS_FAILED(rv)) {
      // We called onStart() so must call onStop() too.
      mOnStop(rv, {}, {});
      rv = NS_OK;
    }

    return rv;
  }

 protected:
  virtual ~ExchangeMessageSyncHandler() = default;

  //
  // IExchangeMessageSyncListener implementation
  //

  NS_IMETHOD OnMessageCreated(const nsACString& ewsId,
                              IHeaderBlock* headerBlock, uint32_t messageSize,
                              bool isRead, bool isFlagged,
                              const nsACString& preview,
                              bool hasAttachments) override {
    // The header may already exist if Thunderbird created the message locally.
    RefPtr<nsIMsgDBHdr> existingHdr;
    nsresult rv =
        mDB->GetMsgHdrForEwsItemID(ewsId, getter_AddRefs(existingHdr));
    NS_ENSURE_SUCCESS(rv, rv);
    if (existingHdr) {
      MOZ_LOG_FMT(
          gExchangeLog, mozilla::LogLevel::Warning,
          "ExchangeMessageSync onMessageCreated() - message already exists "
          "(ewsId={})",
          ewsId);
      MOZ_TRY(existingHdr->MarkHasAttachments(hasAttachments));
      return mDB->Commit(nsMsgDBCommitType::kLargeCommit);
    }

    // Build up DB entry from header block.
    RawHdr raw = ParseHeaderBlock(headerBlock);
    // FIXME: There's no fallback when the "Date:" header is missing or out of
    // range, so the message ends up dated 1970.
    // https://bugzilla.mozilla.org/show_bug.cgi?id=2088347

    // The headers _could_ include an `X-Mozilla-Status/Status2` field
    // containing flags, but we should _actively_ ignore for it EWS.
    raw.flags &= nsMsgMessageFlags::HasRe;
    if (isRead) {
      raw.flags |= nsMsgMessageFlags::Read;
    } else {
      raw.flags |= nsMsgMessageFlags::New;
    }
    if (isFlagged) {
      raw.flags |= nsMsgMessageFlags::Marked;
    }
    if (hasAttachments) {
      raw.flags |= nsMsgMessageFlags::Attachment;
    }

    // Add to database.
    nsCOMPtr<nsIMsgDBHdr> newHeader;
    MOZ_TRY(mDB->AddMsgHdr(&raw, true, getter_AddRefs(newHeader)));

    // Link the message to the server EwsId.
    MOZ_TRY(newHeader->SetStringProperty(kExchangeIdProperty, ewsId));

    // Some non-RFC5322 details to mop up.
    if (messageSize) {
      MOZ_TRY(newHeader->SetMessageSize(messageSize));
    }
    if (!preview.IsEmpty()) {
      MOZ_TRY(newHeader->SetStringProperty("preview", preview));
    }

    nsMsgKey newKey;
    MOZ_TRY(newHeader->GetMessageKey(&newKey));
    mNewMessages.AppendElement(newKey);
    mNewHeaders.AppendElement(headerBlock);

    MOZ_TRY(mDB->Commit(nsMsgDBCommitType::kLargeCommit));
    nsCOMPtr<nsIMsgFolderNotificationService> notifier =
        mozilla::components::FolderNotification::Service();
    // Remember message for filtering at end of sync operation.
    notifier->NotifyMsgAdded(newHeader);

    return NS_OK;
  };

  NS_IMETHOD OnMessageUpdated(const nsACString& ewsId,
                              IHeaderBlock* headerBlock, uint32_t messageSize,
                              bool isRead, bool isFlagged,
                              const nsACString& preview,
                              bool hasAttachments) override {
    RefPtr<nsIMsgDBHdr> msgHdr;
    nsresult rv = mDB->GetMsgHdrForEwsItemID(ewsId, getter_AddRefs(msgHdr));
    NS_ENSURE_SUCCESS(rv, rv);
    if (!msgHdr) {
      // We might be in a weird situation where the server told us of an update
      // before a creation, or it might be that the server does not distinguish
      // the two cases. Either way, let the consumer know in case it wants to
      // try creating the message instead.
      return NS_MSG_MESSAGE_NOT_FOUND;
    }

    // If there's an offline copy of the raw message, delete it.
    // The message content might have changed (e.g. if a draft was updated),
    // and there's no way for us to know for sure without re-downloading it.
    uint32_t flags;
    rv = msgHdr->GetFlags(&flags);
    NS_ENSURE_SUCCESS(rv, rv);

    if ((flags & nsMsgMessageFlags::Offline)) {
      // Delete the message content from the local store.
      nsCOMPtr<nsIMsgPluggableStore> store;
      rv = mFolder->GetMsgStore(getter_AddRefs(store));
      NS_ENSURE_SUCCESS(rv, rv);

      rv = store->DeleteMessages({msgHdr});
      NS_ENSURE_SUCCESS(rv, rv);

      // Update the flags on the database entry to reflect its content is *not*
      // stored offline anymore.
      flags &= ~nsMsgMessageFlags::Offline;
    }

    // Apply updates to the nsIMsgHdr object.
    RawHdr updated = ParseHeaderBlock(headerBlock);

    if (isRead) {
      flags |= nsMsgMessageFlags::Read;
    } else {
      flags &= ~nsMsgMessageFlags::Read;
    }
    if (isFlagged) {
      flags |= nsMsgMessageFlags::Marked;
    } else {
      flags &= ~nsMsgMessageFlags::Marked;
    }
    if (hasAttachments) {
      flags |= nsMsgMessageFlags::Attachment;
    } else {
      flags &= ~nsMsgMessageFlags::Attachment;
    }
    // Use the parsed subject for HasRe, but ignore X-Mozilla-Status for all
    // other flags.
    flags = (flags & ~nsMsgMessageFlags::HasRe) |
            (updated.flags & nsMsgMessageFlags::HasRe);
    updated.flags = flags;

    // We need the old flags to notify listeners.
    uint32_t oldFlags;
    MOZ_TRY(msgHdr->GetFlags(&oldFlags));

    // Update the database entry, then notify any listener to let them know
    // about the changes.
    MOZ_TRY(ApplyRawHdrToDbHdr(updated, msgHdr));
    // ApplyRawHdrToDbHdr skips empty subjects. A subject containing only a
    // reply prefix has an empty stored value and must replace the old one.
    if (updated.subject.IsEmpty() && (flags & nsMsgMessageFlags::HasRe)) {
      MOZ_TRY(msgHdr->SetSubject(""_ns));
    }

    // Setting `instigator` (the 4th argument to `NotifyHdrChangeAll`) to
    // nullptr should be fine here, the only listener that actually cares about
    // it is the `nsMsgDBView` to check whether it instigated the change itself
    // (which it hasn't in this case).
    MOZ_TRY(mDB->NotifyHdrChangeAll(msgHdr, oldFlags, flags, nullptr));

    if (messageSize) {
      MOZ_TRY(msgHdr->SetMessageSize(messageSize));
    }
    if (!preview.IsEmpty()) {
      MOZ_TRY(msgHdr->SetStringProperty("preview", preview));
    }

    MOZ_TRY(mDB->Commit(nsMsgDBCommitType::kLargeCommit));
    return NS_OK;
  };

  NS_IMETHOD OnReadStatusChanged(const nsACString& ewsId,
                                 bool isRead) override {
    // Get the header for the message with ewsId and update its read flag in the
    // database.
    RefPtr<nsIMsgDBHdr> existingHeader;
    nsresult rv =
        mDB->GetMsgHdrForEwsItemID(ewsId, getter_AddRefs(existingHeader));
    NS_ENSURE_SUCCESS(rv, rv);
    if (!existingHeader) {
      // The message might have been deleted locally before we got around to
      // processing the read status change (as happens when a draft is replaced
      // by a newer revision of itself). Let the consumer decide what to do
      // about it.
      return NS_MSG_MESSAGE_NOT_FOUND;
    }

    return existingHeader->MarkRead(isRead);
  };

  NS_IMETHOD OnMessageDeleted(const nsACString& ewsId) override {
    RefPtr<nsIMsgDBHdr> existingHeader;
    nsresult rv =
        mDB->GetMsgHdrForEwsItemID(ewsId, getter_AddRefs(existingHeader));
    NS_ENSURE_SUCCESS(rv, rv);

    if (!existingHeader) {
      // If we don't have a header for this message ID, it means we have already
      // deleted it locally. This can happen in legitimate situations, e.g. when
      // syncing the message list after deleting a message from Thunderbird (in
      // which case, the server's sync response will include a `Delete` change
      // for the message we've just deleted).
      return NS_OK;
    }

    // Delete from DB and from the nsIMsgPluggableStore (if present).
    nsMsgKey key;
    MOZ_TRY(existingHeader->GetMessageKey(&key));
    MOZ_TRY(LocalDeleteMessages(mFolder, {existingHeader}));

    // If the message was also added in this sync, avoid treating it as new.
    auto index = mNewMessages.IndexOf(key);
    if (index != nsTArray<nsMsgKey>::NoIndex) {
      mNewMessages.RemoveElementAt(index);
      mNewHeaders.RemoveElementAt(index);
    }
    return NS_OK;
  };

  NS_IMETHOD OnSyncStateTokenChanged(
      const nsACString& syncStateToken) override {
    return mFolder->SetStringProperty(kSyncStateProperty, syncStateToken);
  };

  // Called when the operation succeeds.
  NS_IMETHOD OnSyncComplete() override {
    // We might have processed unread count updates via `OnMessageUpdated`, in
    // which case we need to make sure the message counts are up to date.
    nsresult rv = UpdateCounts();

    MOZ_ASSERT(mNewMessages.Length() == mNewHeaders.Length());
    mOnStop(rv, mNewMessages, mNewHeaders);
    return rv;
  }

  //
  // IExchangeFallibleOperationListener implementation
  //

  // Called if sync operation fails.
  NS_IMETHOD OnOperationFailure(nsresult status) override {
    MOZ_ASSERT(NS_FAILED(status));

    // We might have processed unread count updates via `OnMessageUpdated` (even
    // if the sync failed), in which case we need to make sure the message
    // counts are up to date. This can fail if the folder has been removed in
    // the meantime, but mOnStop must still be called.
    (void)UpdateCounts();

    // Even if the operation fails some messages may have already been added
    // to the database and the folder should be told about them.
    MOZ_ASSERT(mNewMessages.Length() == mNewHeaders.Length());
    mOnStop(status, mNewMessages, mNewHeaders);
    return NS_OK;
  }

 private:
  nsresult UpdateCounts() {
    MOZ_TRY(mDB->SyncCounts());
    return mFolder->UpdateSummaryTotals(true);
  }

  RefPtr<ExchangeFolder> mFolder;
  RefPtr<nsIMsgDatabase> mDB;

  nsTArray<nsMsgKey> mNewMessages;
  nsTArray<RefPtr<IHeaderBlock>> mNewHeaders;
  std::function<void()> mOnStart;
  std::function<void(nsresult, nsTArray<nsMsgKey> const&,
                     nsTArray<RefPtr<IHeaderBlock>> const&)>
      mOnStop;
};

NS_IMPL_ISUPPORTS(ExchangeMessageSyncHandler, IExchangeMessageSyncListener,
                  IExchangeFallibleOperationListener)

nsresult ExchangePerformMessageSync(
    ExchangeFolder* folder, std::function<void()> onStart,
    std::function<void(nsresult, nsTArray<nsMsgKey> const&,
                       nsTArray<RefPtr<IHeaderBlock>> const&)>
        onStop) {
  RefPtr<ExchangeMessageSyncHandler> syncer =
      new ExchangeMessageSyncHandler(folder, onStart, onStop);
  return syncer->Go();
}

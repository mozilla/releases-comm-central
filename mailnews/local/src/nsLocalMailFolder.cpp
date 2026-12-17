/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsLocalMailFolder.h"

#include "nsIScriptError.h"
#include "nsISeekableStream.h"
#include "nsPrintfCString.h"
#include "prlog.h"
#include "CopyMessageStreamListener.h"
#include "FolderCompactor.h"
#include "FolderPopulation.h"
#include "HeaderReader.h"
#include "LineReader.h"
#include "MailHeaderParsing.h"
#include "UrlListener.h"
#include "msgCore.h"  // precompiled header...
#include "nsMsgLocalFolderHdrs.h"
#include "nsMsgFolderFlags.h"
#include "nsMsgMessageFlags.h"
#include "prprf.h"
#include "prmem.h"
#include "nsIDBFolderInfo.h"
#include "nsITransactionManager.h"
#include "nsIMsgTransactionService.h"
#include "nsParseMailbox.h"
#include "nsIMsgAccountManager.h"
#include "nsIMsgUserFeedbackListener.h"
#include "nsEmbedCID.h"
#include "nsIPromptService.h"
#include "nsIWindowMediator.h"
#include "nsCOMPtr.h"
#include "nsMsgUtils.h"
#include "nsLocalUtils.h"
#include "nsIPop3IncomingServer.h"
#include "nsILocalMailIncomingServer.h"
#include "nsIMsgIncomingServer.h"
#include "nsIFeedbackService.h"
#include "nsString.h"
#include "nsIMsgFolderCacheElement.h"
#include "nsIMsgCopyService.h"
#include "nsIDocShell.h"
#include "nsIPrompt.h"
#include "nsIMsgMailSession.h"
#include "nsNetCID.h"
#include "nsISpamSettings.h"
#include "nsMailHeaders.h"
#include "nsCOMArray.h"
#include "nsIRssIncomingServer.h"
#include "nsNetUtil.h"
#include "nsIMsgFolderNotificationService.h"
#include "nsReadLine.h"
#include "nsIURIMutator.h"
#include "mozilla/Components.h"
#include "mozilla/Preferences.h"
#include "mozilla/ProfilerMarkers.h"
#include "mozilla/StaticPrefs_mail.h"
#include "mozilla/UniquePtr.h"
#include "StoreIndexer.h"
#include "nsIPropertyBag2.h"

#include <algorithm>
#include <functional>

using mozilla::Preferences;
using namespace mozilla::StaticPrefs;

// Flags whose value CopyFileMessage() takes from the caller instead of the
// file's X-Mozilla-Status header, either because the caller knows better or
// because the file is untrusted.
static const uint32_t kCopyFileCallerFlags =
    nsMsgMessageFlags::New | nsMsgMessageFlags::Read |
    nsMsgMessageFlags::Marked | nsMsgMessageFlags::FeedMsg;

//////////////////////////////////////////////////////////////////////////////
// nsLocal
/////////////////////////////////////////////////////////////////////////////

/**
 * The list of expected local default folders and their flags.
 */
constexpr std::array<std::pair<nsLiteralCString, unsigned>, 8> kDefaultFolders{
    std::make_pair("Inbox"_ns, nsMsgFolderFlags::Inbox),
    std::make_pair("Sent"_ns, nsMsgFolderFlags::SentMail),
    std::make_pair("Drafts"_ns, nsMsgFolderFlags::Drafts),
    std::make_pair("Templates"_ns, nsMsgFolderFlags::Templates),
    std::make_pair("Trash"_ns, nsMsgFolderFlags::Trash),
    std::make_pair("Unsent Messages"_ns, nsMsgFolderFlags::Queue),
    std::make_pair("Junk"_ns, nsMsgFolderFlags::Junk),
    std::make_pair("Archives"_ns, nsMsgFolderFlags::Archive),
};

nsLocalMailCopyState::nsLocalMailCopyState()
    : m_flags(0),
      m_interactive(false),
      m_lastProgressTime(PR_IntervalToMilliseconds(PR_IntervalNow())),
      m_curDstKey(nsMsgKey_None),
      m_curCopyIndex(0),
      m_totalMsgCount(0),
      m_isMove(false),
      m_isFolder(false),
      m_addXMozillaHeaders(false),
      m_copiedBytes(0),
      m_inAddedHeadersMessage(false),
      m_droppingHeader(false),
      m_copyingMultipleMessages(false),
      m_allowUndo(false),
      m_writeFailed(false),
      m_notifyFolderLoaded(false) {}

nsLocalMailCopyState::~nsLocalMailCopyState() {
  if (m_fileStream) m_fileStream->Close();
  if (m_messageService) {
    nsCOMPtr<nsIMsgFolder> srcFolder = do_QueryInterface(m_srcSupport);
    if (srcFolder && m_message) {
      nsCString uri;
      srcFolder->GetUriForMsg(m_message, uri);
    }
  }
}

nsLocalFolderScanState::nsLocalFolderScanState() : m_uidl(nullptr) {}

nsLocalFolderScanState::~nsLocalFolderScanState() {}

///////////////////////////////////////////////////////////////////////////////
// nsMsgLocalMailFolder interface
///////////////////////////////////////////////////////////////////////////////

nsMsgLocalMailFolder::nsMsgLocalMailFolder(void)
    : mCopyState(nullptr),
      mHaveReadNameFromDB(false),
      mInitialized(false),
      m_parsingFolder(false),
      mDownloadInProgress(false) {}

nsMsgLocalMailFolder::~nsMsgLocalMailFolder(void) {}

NS_IMPL_ISUPPORTS_INHERITED(nsMsgLocalMailFolder, nsMsgDBFolder,
                            nsICopyMessageListener, nsIMsgLocalMailFolder)

nsString nsMsgLocalMailFolder::GetLocalizedNameInternal() {
  // Localized names for local folders.

  if (mFlags & nsMsgFolderFlags::Inbox &&
      mName.LowerCaseEqualsLiteral("inbox")) {
    return kLocalizedInboxName;
  }
  if (mFlags & nsMsgFolderFlags::SentMail &&
      mName.LowerCaseEqualsLiteral("sent")) {
    return kLocalizedSentName;
  }
  if (mFlags & nsMsgFolderFlags::Drafts &&
      mName.LowerCaseEqualsLiteral("drafts")) {
    return kLocalizedDraftsName;
  }
  if (mFlags & nsMsgFolderFlags::Templates &&
      mName.LowerCaseEqualsLiteral("templates")) {
    return kLocalizedTemplatesName;
  }
  if (mFlags & nsMsgFolderFlags::Trash &&
      mName.LowerCaseEqualsLiteral("trash")) {
    return kLocalizedTrashName;
  }
  if (mFlags & nsMsgFolderFlags::Queue &&
      mName.LowerCaseEqualsLiteral("unsent messages")) {
    return kLocalizedUnsentName;
  }
  if (mFlags & nsMsgFolderFlags::Junk && mName.LowerCaseEqualsLiteral("junk")) {
    return kLocalizedJunkName;
  }
  if (mFlags & nsMsgFolderFlags::Archive &&
      mName.LowerCaseEqualsLiteral("archives")) {
    return kLocalizedArchivesName;
  }
  return u""_ns;
}

////////////////////////////////////////////////////////////////////////////////

NS_IMETHODIMP nsMsgLocalMailFolder::CreateLocalSubfolder(
    const nsACString& folderName, uint32_t flags, nsIMsgFolder** child) {
  AUTO_PROFILER_LABEL("nsMsgLocalMailFolder::CreateLocalSubfolder", MAILNEWS);
  NS_ENSURE_ARG_POINTER(child);
  nsresult rv = CreateSubfolderInternal(folderName, child, flags);
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgFolderNotificationService> notifier =
      mozilla::components::FolderNotification::Service();
  notifier->NotifyFolderAdded(*child);

  return NS_OK;
}

// Rebuild the msgDB by scanning the msgStore.
NS_IMETHODIMP nsMsgLocalMailFolder::ParseFolder(nsIUrlListener* listener) {
  RefPtr<StoreIndexer> indexer = new StoreIndexer();
  nsresult rv;

  nsCOMPtr<nsIStringBundle> bundle;
  nsAutoCString folderName;
  GetName(folderName);
  nsCOMPtr<nsIStringBundleService> stringService =
      mozilla::components::StringBundle::Service();

  if (!stringService) {
    return NS_ERROR_FAILURE;
  }
  nsCOMPtr<nsIStringBundle> filterBundle;
  rv = stringService->CreateBundle(
      "chrome://messenger/locale/localMsgs.properties", getter_AddRefs(bundle));
  NS_ENSURE_SUCCESS(rv, rv);

  // Start indexing, call FinishUpAfterParseFolder() when done.
  // NOTE: the division of labour between ParseFolder() and the StoreIndexer
  // is still a little arbitrary. Ideally, StoreIndexer would deal exclusively
  // with a single database (not the backup db juggling it currently does),
  // and all the folder-related stuff would happen out here.
  // The way nsMailboxParseState is arranged makes that a little tricky
  // right now, but that stuff is also overdue for a refactoring.

  // Callback to handle progress updates.
  nsCOMPtr<nsIFeedbackService> feedback =
      mozilla::components::Feedback::Service();
  auto progressFn = [=](int64_t current, int64_t expected) {
    if (feedback && expected > 0) {
      current = std::min(current, expected);  // Clip to 100%
      int64_t percent = (100 * current) / expected;
      feedback->ReportProgress((int32_t)percent);
    }
  };

  // Callback to clean up afterwards.
  auto completionFn = [=, self = RefPtr(this)](nsresult status) {
    nsAutoString msg;
    nsresult rv = bundle->FormatStringFromName(
        "localStatusDocumentDone", {NS_ConvertUTF8toUTF16(folderName)}, msg);
    NS_ENSURE_SUCCESS(rv, rv);
    nsCOMPtr<nsIFeedbackService> feedback =
        mozilla::components::Feedback::Service();
    if (feedback) {
      feedback->ReportStatus(NS_ConvertUTF16toUTF8(msg), "stop-meteors"_ns);
    }
    self->FinishUpAfterParseFolder(status);
    return NS_OK;
  };

  // Start the parsing.
  rv = indexer->GoIndex(this, progressFn, completionFn);
  if (NS_FAILED(rv)) {
    nsAutoCString prettyPath;
    GetPrettyPath(prettyPath);
    nsPrintfCString msg("Unable to build summary file for %s (error 0x%08X).",
                        prettyPath.get(), static_cast<uint32_t>(rv));
    NS_WARNING(msg.get());
    msg.Append("\nRepairing the folder may fix this issue."_ns);
    MsgLogToConsole4(NS_ConvertUTF8toUTF16(msg), nsDependentCString(__FILE__),
                     __LINE__, nsIScriptError::errorFlag);
    if (listener) {
      // Avoid synchronous re-entrancy: notify the listener via the event loop
      // to ensure the initiating caller has returned and cleared the stack.
      NS_DispatchToCurrentThread(
          NS_NewRunnableFunction("nsMsgLocalMailFolder::OnStopRunningUrl",
                                 [listener = RefPtr{listener}, rv]() {
                                   listener->OnStopRunningUrl(nullptr, rv);
                                 }));
    }
    return rv;
  }

  m_parsingFolder = true;
  mReparseListener = listener;

  nsAutoString msg;
  rv = bundle->FormatStringFromName("buildingSummary",
                                    {NS_ConvertUTF8toUTF16(folderName)}, msg);
  if (NS_SUCCEEDED(rv)) {
    nsCOMPtr<nsIFeedbackService> feedback =
        mozilla::components::Feedback::Service();
    if (feedback) {
      feedback->ReportStatus(NS_ConvertUTF16toUTF8(msg), "start-meteors"_ns);
    }
  }

  return NS_OK;
}

// Helper fn used by ParseFolder().
// Called to do all the things we want to do when the StoreIndexer finishes.
// Would prefer this to just be a lambda inside ParseFolder(),
// but it's a little more involved than it probably should be...
void nsMsgLocalMailFolder::FinishUpAfterParseFolder(nsresult status) {
  m_parsingFolder = false;
  // TODO: Updating the size should be pushed down into the msg store backend
  // so that the size is recalculated as part of parsing the folder data
  // (important for maildir), once GetSizeOnDisk is pushed into the msgStores
  // (bug 1032360).
  RefreshSizeOnDisk();

  // Update the summary totals so the front end will
  // show the right thing.
  UpdateSummaryTotals(true);

  // If a listener was passed into ParseFolder(), tell it the reparse is done.
  if (mReparseListener) {
    mReparseListener->OnStopRunningUrl(nullptr, status);
    mReparseListener = nullptr;
  }

  NotifyFolderEvent(kFolderLoaded);
}

// this won't force a reparse of the folder if the db is invalid.
NS_IMETHODIMP
nsMsgLocalMailFolder::GetMsgDatabase(nsIMsgDatabase** aMsgDatabase) {
  return GetDatabaseWOReparse(aMsgDatabase);
}

NS_IMETHODIMP
nsMsgLocalMailFolder::GetSubFolders(nsTArray<RefPtr<nsIMsgFolder>>& folders) {
  if (!mInitialized && !mail_panorama_enabled_AtStartup()) {
    nsCOMPtr<nsIMsgIncomingServer> server;
    nsresult rv = GetServer(getter_AddRefs(server));
    NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);
    nsCOMPtr<nsIMsgPluggableStore> msgStore;
    // need to set this flag here to avoid infinite recursion
    mInitialized = true;
    rv = server->GetMsgStore(getter_AddRefs(msgStore));
    NS_ENSURE_SUCCESS(rv, rv);

    // This should add all existing folders as sub-folders of this folder.
    rv = msgStore->DiscoverSubFolders(this, true);
    NS_ENSURE_SUCCESS(rv, rv);

    nsCOMPtr<nsIFile> path;
    rv = GetFilePath(getter_AddRefs(path));
    if (NS_FAILED(rv)) return rv;

    bool directory;
    path->IsDirectory(&directory);
    if (directory) {
      SetFlag(nsMsgFolderFlags::Mail | nsMsgFolderFlags::Elided |
              nsMsgFolderFlags::Directory);

      bool isServer;
      GetIsServer(&isServer);
      if (isServer) {
        nsCOMPtr<nsIMsgIncomingServer> server;
        rv = GetServer(getter_AddRefs(server));
        NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

        nsCOMPtr<nsILocalMailIncomingServer> localMailServer;
        localMailServer = do_QueryInterface(server, &rv);
        NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

        // first create the folders on disk (as empty files)
        rv = localMailServer->CreateDefaultMailboxes();
        if (NS_FAILED(rv) && rv != NS_MSG_FOLDER_EXISTS) return rv;

        // must happen after CreateDefaultMailboxes, or the folders won't exist.
        rv = localMailServer->SetFlagsOnDefaultMailboxes();
        if (NS_FAILED(rv)) return rv;
      }
    }
    UpdateSummaryTotals(false);
  }

  return nsMsgDBFolder::GetSubFolders(folders);
}

nsresult nsMsgLocalMailFolder::GetDatabase() {
  nsCOMPtr<nsIMsgDatabase> msgDB;
  return GetDatabaseWOReparse(getter_AddRefs(msgDB));
}

// we treat failure as null db returned
NS_IMETHODIMP nsMsgLocalMailFolder::GetDatabaseWOReparse(
    nsIMsgDatabase** aDatabase) {
  NS_ENSURE_ARG(aDatabase);
  if (m_parsingFolder) return NS_MSG_ERROR_FOLDER_SUMMARY_OUT_OF_DATE;

  nsresult rv = NS_OK;
  if (!mDatabase) {
    rv = OpenDatabase();
    if (mDatabase) {
      mDatabase->AddListener(this);
      UpdateNewMessages();
    }
  }
  NS_IF_ADDREF(*aDatabase = mDatabase);
  if (mDatabase) mDatabase->SetLastUseTime(PR_Now());
  return rv;
}

// Makes sure the database is open and exists.  If the database is out of date,
// then this call will return NS_ERROR_NOT_INITIALIZED and run an async url
// to reparse the folder. The passed in url listener will get called when the
// url is done.
NS_IMETHODIMP nsMsgLocalMailFolder::GetDatabaseWithReparse(
    nsIUrlListener* aReparseUrlListener, nsIMsgDatabase** aMsgDatabase) {
  nsresult rv = NS_OK;
  // if we're already reparsing, just remember the listener so we can notify it
  // when we've finished.
  if (m_parsingFolder) {
    return NS_MSG_ERROR_FOLDER_SUMMARY_OUT_OF_DATE;
  }

  if (!mDatabase) {
    nsCOMPtr<nsIFile> pathFile;
    rv = GetFilePath(getter_AddRefs(pathFile));
    if (NS_FAILED(rv)) return rv;

    bool exists;
    rv = pathFile->Exists(&exists);
    NS_ENSURE_SUCCESS(rv, rv);
    if (!exists)
      return NS_ERROR_NULL_POINTER;  // mDatabase will be null at this point.

    nsCOMPtr<nsIMsgDBService> msgDBService =
        do_GetService("@mozilla.org/msgDatabase/msgDBService;1", &rv);
    NS_ENSURE_SUCCESS(rv, rv);

    nsresult folderOpen =
        msgDBService->OpenFolderDB(this, true, getter_AddRefs(mDatabase));
    if (folderOpen == NS_MSG_ERROR_FOLDER_SUMMARY_OUT_OF_DATE) {
      nsCOMPtr<nsIDBFolderInfo> dbFolderInfo;
      nsCOMPtr<nsIPropertyBag2> transferInfo;
      if (mDatabase) {
        mDatabase->GetDBFolderInfo(getter_AddRefs(dbFolderInfo));
        if (dbFolderInfo) {
          dbFolderInfo->SetNumMessages(0);
          dbFolderInfo->SetNumUnreadMessages(0);
          dbFolderInfo->GetTransferInfo(getter_AddRefs(transferInfo));
        }
        dbFolderInfo = nullptr;

        // A backup message database might have been created earlier, for
        // example if the user requested a reindex. We'll use the earlier one if
        // we can, otherwise we'll try to backup at this point.
        if (NS_FAILED(OpenBackupMsgDatabase())) {
          CloseAndBackupFolderDB(EmptyCString());
          if (NS_FAILED(OpenBackupMsgDatabase()) && mBackupDatabase) {
            mBackupDatabase->RemoveListener(this);
            mBackupDatabase = nullptr;
          }
        } else
          mDatabase->ForceClosed();

        mDatabase = nullptr;
      }
      nsCOMPtr<nsIFile> summaryFile;
      rv = GetSummaryFileLocation(pathFile, getter_AddRefs(summaryFile));
      NS_ENSURE_SUCCESS(rv, rv);
      // Remove summary file.
      summaryFile->Remove(false);

      // if it's out of date then reopen with upgrade.
      rv = msgDBService->CreateNewDB(this, getter_AddRefs(mDatabase));
      NS_ENSURE_SUCCESS(rv, rv);

      if (transferInfo && mDatabase) {
        SetDBTransferInfo(transferInfo);
        mDatabase->SetSummaryValid(false);
      }
    } else if (folderOpen == NS_MSG_ERROR_FOLDER_SUMMARY_MISSING) {
      rv = msgDBService->CreateNewDB(this, getter_AddRefs(mDatabase));
    }

    if (mDatabase) {
      if (mAddListener) mDatabase->AddListener(this);

      // if we have to regenerate the folder, run the parser url.
      if (folderOpen == NS_MSG_ERROR_FOLDER_SUMMARY_MISSING ||
          folderOpen == NS_MSG_ERROR_FOLDER_SUMMARY_OUT_OF_DATE) {
        if (NS_FAILED(rv = ParseFolder(aReparseUrlListener))) {
          if (rv == NS_MSG_FOLDER_BUSY) {
            // we need to null out the db so that parsing gets kicked off again.
            mDatabase->RemoveListener(this);
            mDatabase = nullptr;
            AlertFolderError(this, "parsingFolderFailed"_ns);
          }
          return rv;
        }

        return NS_ERROR_NOT_INITIALIZED;
      }

      // We have a valid database so lets extract necessary info.
      UpdateSummaryTotals(true);
    }
  }
  NS_IF_ADDREF(*aMsgDatabase = mDatabase);
  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::UpdateFolder(bool interactive) {
  (void)RefreshSizeOnDisk();
  nsresult rv;

  if (!PromptForMasterPasswordIfNecessary()) return NS_ERROR_FAILURE;

  // If we don't currently have a database, get it.  Otherwise, the folder has
  // been updated (presumably this changes when we download headers when opening
  // inbox).  If it's updated, send NotifyFolderLoaded.
  if (!mDatabase) {
    // return of NS_ERROR_NOT_INITIALIZED means running parsing URL
    // We don't need the return value, and assigning it to mDatabase which
    // is already set internally leaks.
    nsCOMPtr<nsIMsgDatabase> returnedDb;
    rv = GetDatabaseWithReparse(nullptr, getter_AddRefs(returnedDb));
    if (NS_SUCCEEDED(rv)) NotifyFolderEvent(kFolderLoaded);
  } else {
    bool valid;
    rv = mDatabase->GetSummaryValid(&valid);
    // don't notify folder loaded or try compaction if db isn't valid
    // (we're probably reparsing or copying msgs to it)
    if (NS_SUCCEEDED(rv) && valid)
      NotifyFolderEvent(kFolderLoaded);
    else if (mCopyState)
      mCopyState->m_notifyFolderLoaded =
          true;                 // defer folder loaded notification
    else if (!m_parsingFolder)  // if the db was already open, it's probably OK
                                // to load it if not parsing
      NotifyFolderEvent(kFolderLoaded);
  }
  bool filtersRun;
  bool hasNewMessages;
  GetHasNewMessages(&hasNewMessages);
  if (mDatabase) ApplyRetentionSettings();
  // if we have new messages, try the filter plugins.
  if (NS_SUCCEEDED(rv) && hasNewMessages) (void)CallFilterPlugins(&filtersRun);
  // Callers should rely on folder loaded event to ensure completion of loading.
  // So we'll return NS_OK even if parsing is still in progress
  if (rv == NS_ERROR_NOT_INITIALIZED) rv = NS_OK;
  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::CreateSubfolder(const nsACString& folderName) {
  AUTO_PROFILER_LABEL("nsMsgLocalMailFolder::CreateSubfolder", MAILNEWS);
  nsCOMPtr<nsIMsgFolder> newFolder;
  nsresult rv = CreateSubfolderInternal(folderName, getter_AddRefs(newFolder));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgFolderNotificationService> notifier =
      mozilla::components::FolderNotification::Service();
  notifier->NotifyFolderAdded(newFolder);

  return NS_OK;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::CreateSubfolderWithListener(const nsACString& folderName,
                                                  nsIUrlListener* listener) {
  nsresult rv = CreateSubfolder(folderName);
  listener->OnStopRunningUrl(nullptr, rv);
  return NS_OK;
}

nsresult nsMsgLocalMailFolder::CreateSubfolderInternal(
    const nsACString& folderName, nsIMsgFolder** newFolder, uint32_t flags) {
  nsresult rv = CheckIfFolderExists(folderName, this);
  if (NS_FAILED(rv)) {
    return rv;
  }

  bool canCreate = false;
  GetCanCreateSubfolders(&canCreate);
  if (!canCreate) {
    return NS_ERROR_FAILURE;
  }

  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  // NS_MSG_ERROR_INVALID_FOLDER_NAME and NS_MSG_FOLDER_EXISTS (which may
  // happen here due to localized folder name vs. name on disk) are reported
  // to the caller, which is responsible for telling the user.
  rv = msgStore->CreateFolder(this, folderName, newFolder);

  if (NS_SUCCEEDED(rv)) {
    if (flags) {
      uint32_t folderFlags;
      rv = (*newFolder)->GetFlags(&folderFlags);
      NS_ENSURE_SUCCESS(rv, rv);
      rv = (*newFolder)->SetFlags(folderFlags | flags);
      NS_ENSURE_SUCCESS(rv, rv);
    }
    // We need to notify explicitly the flag change because it failed when we
    // did AddSubfolder()
    (*newFolder)->OnFlagChange(mFlags);
    NotifyFolderAdded(*newFolder);
  }

  return rv;
}

NS_IMETHODIMP nsMsgLocalMailFolder::CompactAll(nsIUrlListener* aListener,
                                               bool interactive, bool expunge) {
  nsresult rv = NS_OK;
  nsCOMPtr<nsIMsgFolder> rootFolder;
  rv = GetRootFolder(getter_AddRefs(rootFolder));
  NS_ENSURE_SUCCESS(rv, rv);
  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  bool storeSupportsCompaction;
  msgStore->GetSupportsCompaction(&storeSupportsCompaction);
  nsTArray<RefPtr<nsIMsgFolder>> folderArray;
  if (storeSupportsCompaction) {
    nsTArray<RefPtr<nsIMsgFolder>> allDescendants;
    rv = rootFolder->GetDescendants(allDescendants);
    NS_ENSURE_SUCCESS(rv, rv);
    int64_t expungedBytes = 0;
    for (auto folder : allDescendants) {
      // If folder doesn't currently have a DB, expungedBytes might be out of
      // whack. Also the compact might do a folder reparse first, which could
      // change the expungedBytes count (via Expunge flag in X-Mozilla-Status).
      bool hasDB;
      folder->GetDatabaseOpen(&hasDB);

      expungedBytes = 0;
      if (folder) rv = folder->GetExpungedBytes(&expungedBytes);

      NS_ENSURE_SUCCESS(rv, rv);

      if (!hasDB || expungedBytes > 0) folderArray.AppendElement(folder);
    }
  }

  return AsyncCompactFolders(folderArray, aListener);
}

NS_IMETHODIMP nsMsgLocalMailFolder::Compact(nsIUrlListener* aListener,
                                            bool interactive) {
  return AsyncCompactFolders({this}, aListener);
}

NS_IMETHODIMP nsMsgLocalMailFolder::EmptyTrash(nsIUrlListener* aListener) {
  nsresult rv;
  nsCOMPtr<nsIMsgFolder> trashFolder;
  rv = GetTrashFolder(getter_AddRefs(trashFolder));
  if (NS_SUCCEEDED(rv)) {
    uint32_t flags;
    trashFolder->GetFlags(&flags);
    int32_t totalMessages = 0;
    rv = trashFolder->GetTotalMessages(true, &totalMessages);
    if (totalMessages <= 0) {
      // Any folders to deal with?
      nsTArray<RefPtr<nsIMsgFolder>> subFolders;
      rv = trashFolder->GetSubFolders(subFolders);
      NS_ENSURE_SUCCESS(rv, rv);
      if (subFolders.IsEmpty()) {
        return NS_OK;
      }
    }
    nsCOMPtr<nsIMsgFolder> parentFolder;
    rv = trashFolder->GetParent(getter_AddRefs(parentFolder));
    if (NS_SUCCEEDED(rv) && parentFolder) {
      nsCOMPtr<nsIPropertyBag2> transferInfo;
      trashFolder->GetDBTransferInfo(getter_AddRefs(transferInfo));
      trashFolder->SetParent(nullptr);
      parentFolder->PropagateDelete(trashFolder, true);
      parentFolder->CreateSubfolder("Trash"_ns);
      nsCOMPtr<nsIMsgFolder> newTrashFolder;
      rv = GetTrashFolder(getter_AddRefs(newTrashFolder));
      if (NS_SUCCEEDED(rv) && newTrashFolder) {
        nsCOMPtr<nsIMsgLocalMailFolder> localTrash =
            do_QueryInterface(newTrashFolder);
        if (transferInfo) newTrashFolder->SetDBTransferInfo(transferInfo);
        if (localTrash) localTrash->RefreshSizeOnDisk();
        // update the summary totals so the front end will
        // show the right thing for the new trash folder
        // see bug #161999
        nsCOMPtr<nsIDBFolderInfo> dbFolderInfo;
        nsCOMPtr<nsIMsgDatabase> db;
        newTrashFolder->GetDBFolderInfoAndDB(getter_AddRefs(dbFolderInfo),
                                             getter_AddRefs(db));
        if (dbFolderInfo) {
          dbFolderInfo->SetNumUnreadMessages(0);
          dbFolderInfo->SetNumMessages(0);
        }
        newTrashFolder->UpdateSummaryTotals(true);
      }
    }
  }
  return rv;
}

nsresult nsMsgLocalMailFolder::IsChildOfTrash(bool* result) {
  NS_ENSURE_ARG_POINTER(result);
  uint32_t parentFlags = 0;
  *result = false;
  bool isServer;
  nsresult rv = GetIsServer(&isServer);
  if (NS_FAILED(rv) || isServer) return NS_OK;

  rv = GetFlags(&parentFlags);  // this is the parent folder
  if (parentFlags & nsMsgFolderFlags::Trash) {
    *result = true;
    return rv;
  }

  nsCOMPtr<nsIMsgFolder> parentFolder;
  nsCOMPtr<nsIMsgFolder> thisFolder;
  rv = QueryInterface(NS_GET_IID(nsIMsgFolder), getter_AddRefs(thisFolder));

  while (!isServer) {
    thisFolder->GetParent(getter_AddRefs(parentFolder));
    if (!parentFolder) return NS_OK;

    rv = parentFolder->GetIsServer(&isServer);
    if (NS_FAILED(rv) || isServer) return NS_OK;

    rv = parentFolder->GetFlags(&parentFlags);
    if (NS_FAILED(rv)) return NS_OK;

    if (parentFlags & nsMsgFolderFlags::Trash) {
      *result = true;
      return rv;
    }

    thisFolder = parentFolder;
  }
  return rv;
}

NS_IMETHODIMP nsMsgLocalMailFolder::DeleteSelf(bool interactive) {
  nsresult rv;
  bool isChildOfTrash;
  IsChildOfTrash(&isChildOfTrash);

  uint32_t folderFlags = 0;
  GetFlags(&folderFlags);
  // when deleting from trash, or virtual folder, just delete it.
  if (isChildOfTrash || folderFlags & nsMsgFolderFlags::Virtual)
    return nsMsgDBFolder::DeleteSelf(interactive);

  nsCOMPtr<nsIMsgFolder> trashFolder;
  rv = GetTrashFolder(getter_AddRefs(trashFolder));
  if (NS_SUCCEEDED(rv)) {
    nsCOMPtr<nsIMsgCopyService> copyService =
        mozilla::components::Copy::Service();
    rv = copyService->CopyFolder(this, trashFolder, true, nullptr, interactive);
  }
  return rv;
}

NS_IMETHODIMP nsMsgLocalMailFolder::Rename(const nsACString& aNewName) {
  // Renaming to the same name is easy
  if (mName.Equals(aNewName)) return NS_OK;

  nsCOMPtr<nsIMsgFolder> parentFolder;
  nsresult rv = GetParent(getter_AddRefs(parentFolder));
  if (!parentFolder) return NS_ERROR_NULL_POINTER;

  rv = CheckIfFolderExists(aNewName, parentFolder);
  if (NS_FAILED(rv)) return rv;

  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  nsCOMPtr<nsIMsgFolder> newFolder;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  rv = msgStore->RenameFolder(this, aNewName, getter_AddRefs(newFolder));
  if (NS_FAILED(rv)) {
    return rv;
  }

  int32_t count = mSubFolders.Count();
  if (newFolder) {
    // Because we just renamed the db, w/o setting the pretty name in it,
    // we need to force the pretty name to be correct.
    // SetName won't write the name to the db if it doesn't think the
    // name has changed. This hack forces the pretty name to get set in the db.
    // We could set the new pretty name on the db before renaming the .msf file,
    // but if the rename failed, it would be out of sync.
    newFolder->SetName(EmptyCString());
    newFolder->SetName(aNewName);
    bool changed = false;
    MatchOrChangeFilterDestination(newFolder, true /*case-insensitive*/,
                                   &changed);
    if (changed) AlertFilterChanged(this);

    if (count > 0) {
      // The store creates the new folder with our parent's AddSubfolder(),
      // so it's always a local folder.
      static_cast<nsMsgLocalMailFolder*>(newFolder.get())
          ->RenameSubFolders(this);
    }

    // Discover the subfolders inside this folder (this is recursive)
    nsTArray<RefPtr<nsIMsgFolder>> dummy;
    newFolder->GetSubFolders(dummy);

    // the newFolder should have the same flags
    newFolder->SetFlags(mFlags);
    if (parentFolder) {
      SetParent(nullptr);
      parentFolder->PropagateDelete(this, false);
      parentFolder->NotifyFolderAdded(newFolder);
    }
    // Forget our path, since this folder object renamed itself.
    SetFilePath(nullptr);
    newFolder->NotifyFolderEvent(kRenameCompleted);

    nsCOMPtr<nsIMsgFolderNotificationService> notifier =
        mozilla::components::FolderNotification::Service();
    notifier->NotifyFolderRenamed(this, newFolder);
  }
  return rv;
}

nsresult nsMsgLocalMailFolder::RenameSubFolders(nsIMsgFolder* oldFolder) {
  nsresult rv = NS_OK;
  mInitialized = true;

  uint32_t flags;
  oldFolder->GetFlags(&flags);
  SetFlags(flags);

  nsTArray<RefPtr<nsIMsgFolder>> subFolders;
  rv = oldFolder->GetSubFolders(subFolders);
  NS_ENSURE_SUCCESS(rv, rv);

  for (nsIMsgFolder* msgFolder : subFolders) {
    nsAutoCString folderName;
    rv = msgFolder->GetName(folderName);
    nsCOMPtr<nsIMsgFolder> newFolder;
    AddSubfolder(folderName, getter_AddRefs(newFolder));
    if (newFolder) {
      newFolder->SetName(folderName);
      bool changed = false;
      msgFolder->MatchOrChangeFilterDestination(
          newFolder, true /*case-insensitive*/, &changed);
      if (changed) AlertFilterChanged(msgFolder);
      static_cast<nsMsgLocalMailFolder*>(newFolder.get())
          ->RenameSubFolders(msgFolder);
    }
  }
  return NS_OK;
}

nsresult nsMsgLocalMailFolder::OpenDatabase() {
  nsresult rv;
  nsCOMPtr<nsIMsgDBService> msgDBService =
      do_GetService("@mozilla.org/msgDatabase/msgDBService;1", &rv);
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIFile> file;
  rv = GetFilePath(getter_AddRefs(file));

  rv = msgDBService->OpenFolderDB(this, true, getter_AddRefs(mDatabase));
  if (rv == NS_MSG_ERROR_FOLDER_SUMMARY_MISSING) {
    // check if we're a real folder by looking at the parent folder.
    nsCOMPtr<nsIMsgFolder> parent;
    GetParent(getter_AddRefs(parent));
    if (parent) {
      // This little dance creates an empty .msf file and then checks
      // if the db is valid - this works if the folder is empty, which
      // we don't have a direct way of checking.
      nsCOMPtr<nsIMsgDatabase> db;
      rv = msgDBService->CreateNewDB(this, getter_AddRefs(db));
      if (db) {
        UpdateSummaryTotals(true);
        db->Close(true);
        mDatabase = nullptr;
        db = nullptr;
        rv = msgDBService->OpenFolderDB(this, false, getter_AddRefs(mDatabase));
        if (NS_FAILED(rv)) mDatabase = nullptr;
      }
    }
  } else if (NS_FAILED(rv))
    mDatabase = nullptr;

  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::GetDBFolderInfoAndDB(nsIDBFolderInfo** folderInfo,
                                           nsIMsgDatabase** db) {
  if (!db || !folderInfo || !mPath || mIsServer)
    return NS_ERROR_NULL_POINTER;  // ducarroz: should we use
                                   // NS_ERROR_INVALID_ARG?

  nsresult rv;
  if (mDatabase)
    rv = NS_OK;
  else {
    rv = OpenDatabase();

    if (mAddListener && mDatabase) mDatabase->AddListener(this);
  }

  NS_IF_ADDREF(*db = mDatabase);
  if (NS_SUCCEEDED(rv) && *db) rv = (*db)->GetDBFolderInfo(folderInfo);
  return rv;
}

NS_IMETHODIMP nsMsgLocalMailFolder::ReadFromFolderCacheElem(
    nsIMsgFolderCacheElement* element) {
  MOZ_ASSERT(!mail_panorama_enabled_AtStartup());
  if (mail_panorama_enabled_AtStartup()) {
    return NS_ERROR_NOT_IMPLEMENTED;
  }
  NS_ENSURE_ARG_POINTER(element);
  nsresult rv = nsMsgDBFolder::ReadFromFolderCacheElem(element);
  NS_ENSURE_SUCCESS(rv, rv);
  if (!UsesLocalizedName()) {
    return element->GetCachedString("folderName", mName);
  }
  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::WriteToFolderCacheElem(
    nsIMsgFolderCacheElement* element) {
  MOZ_ASSERT(!mail_panorama_enabled_AtStartup());
  if (mail_panorama_enabled_AtStartup()) {
    return NS_ERROR_NOT_IMPLEMENTED;
  }
  NS_ENSURE_ARG_POINTER(element);
  nsMsgDBFolder::WriteToFolderCacheElem(element);
  if (!UsesLocalizedName()) {
    return element->SetCachedString("folderName", mName);
  }
  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::GetDeletable(bool* deletable) {
  NS_ENSURE_ARG_POINTER(deletable);

  bool isServer;
  GetIsServer(&isServer);
  *deletable = !(isServer || (mFlags & nsMsgFolderFlags::SpecialUse));
  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::RefreshSizeOnDisk() {
  int64_t oldFolderSize = mFolderSize;
  // we set this to unknown to force it to get recalculated from disk
  mFolderSize = kSizeUnknown;
  if (NS_SUCCEEDED(GetSizeOnDisk(&mFolderSize)))
    NotifyIntPropertyChanged(kFolderSize, oldFolderSize, mFolderSize);
  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::GetSizeOnDisk(int64_t* aSize) {
  NS_ENSURE_ARG_POINTER(aSize);

  bool isServer = false;
  nsresult rv = GetIsServer(&isServer);
  // If this is the rootFolder, return 0 as a safe value.
  if (NS_FAILED(rv) || isServer) mFolderSize = 0;

  // Ignore virtual folders, for maildir there's not even a file to test.
  uint32_t folderFlags = 0;
  GetFlags(&folderFlags);
  if (folderFlags & nsMsgFolderFlags::Virtual) mFolderSize = 0;

  if (mFolderSize == kSizeUnknown) {
    nsCOMPtr<nsIMsgPluggableStore> msgStore;
    rv = GetMsgStore(getter_AddRefs(msgStore));
    // Use a temporary variable so that we keep mFolderSize on kSizeUnknown
    // if EstimateFolderSize() fails. Callers expect kSizeUnknown rather than
    // a failure, so an unreadable store is reported that way too.
    int64_t folderSize;
    if (NS_SUCCEEDED(rv) &&
        NS_SUCCEEDED(msgStore->EstimateFolderSize(this, &folderSize))) {
      mFolderSize = folderSize;
    }
  }
  *aSize = mFolderSize;
  return NS_OK;
}

nsresult nsMsgLocalMailFolder::GetTrashFolder(nsIMsgFolder** result) {
  NS_ENSURE_ARG_POINTER(result);
  nsresult rv;
  nsCOMPtr<nsIMsgFolder> rootFolder;
  rv = GetRootFolder(getter_AddRefs(rootFolder));
  if (NS_SUCCEEDED(rv)) {
    rootFolder->GetFolderWithFlags(nsMsgFolderFlags::Trash, result);
    if (!*result) rv = NS_ERROR_FAILURE;
  }
  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::DeleteMessages(
    nsTArray<RefPtr<nsIMsgDBHdr>> const& msgHeaders, bool interactive,
    bool deleteStorage, bool isMove, nsIMsgCopyServiceListener* listener,
    bool allowUndo) {
  nsresult rv;

  // shift delete case - (delete to trash is handled in EndMove)
  // this is also the case when applying retention settings.
  if (deleteStorage && !isMove) {
    nsTArray<RefPtr<nsIMsgDBHdr>> hdrsToDelete;
    for (auto msgHdr : msgHeaders) {
      uint32_t attachmentDetached = 0;
      msgHdr->GetUint32Property("attachmentDetached", &attachmentDetached);
      if (!attachmentDetached) {
        hdrsToDelete.AppendElement(msgHdr);
      }
    }
    MarkMsgsOnPop3Server(hdrsToDelete, POP3_DELETE);
  }

  bool isTrashFolder = mFlags & nsMsgFolderFlags::Trash;

  // notify on delete from trash and shift-delete
  if (!isMove && (deleteStorage || isTrashFolder)) {
    nsCOMPtr<nsIMsgFolderNotificationService> notifier =
        mozilla::components::FolderNotification::Service();
    if (listener) {
      listener->OnStartCopy();
      listener->OnStopCopy(NS_OK);
    }
    notifier->NotifyMsgsDeleted(msgHeaders);
  }

  if (!deleteStorage && !isTrashFolder) {
    // We're moving the messages to trash folder. Start by kicking off a copy.
    nsCOMPtr<nsIMsgFolder> trashFolder;
    rv = GetTrashFolder(getter_AddRefs(trashFolder));
    if (NS_SUCCEEDED(rv)) {
      nsCOMPtr<nsIMsgCopyService> copyService =
          mozilla::components::Copy::Service();
      // When the copy completes, DeleteMessages() will be called again to
      // perform the actual delete.
      return copyService->CopyMessages(this, msgHeaders, trashFolder, true,
                                       listener, interactive, allowUndo);
    }
  } else {
    // Performing an _actual_ delete. There are two ways we got here:
    // 1) We're deleting messages without moving to trash.
    // 2) We're in the second phase of a Move (to trash or elsewhere). The
    //    copy succeeded, and now we need to delete the source messages.
    nsCOMPtr<nsIMsgDatabase> msgDB;
    rv = GetDatabaseWOReparse(getter_AddRefs(msgDB));
    if (NS_SUCCEEDED(rv)) {
      if (deleteStorage && isMove &&
          Preferences::GetBool("mail.pop3.deleteFromServerOnMove"))
        MarkMsgsOnPop3Server(msgHeaders, POP3_DELETE);

      nsCOMPtr<nsISupports> msgSupport;
      rv = EnableNotifications(allMessageCountNotifications, false);
      if (NS_SUCCEEDED(rv)) {
        // First, delete the actual messages in the store.
        nsCOMPtr<nsIMsgPluggableStore> msgStore;
        rv = GetMsgStore(getter_AddRefs(msgStore));
        if (NS_SUCCEEDED(rv)) {
          // Second, remove the message entries from the DB.
          rv = msgStore->DeleteMessages(msgHeaders);
          for (auto hdr : msgHeaders) {
            rv = msgDB->DeleteHeader(hdr, nullptr, false, true);
          }
        }
      } else if (rv == NS_MSG_FOLDER_BUSY) {
        AlertFolderError(this, "deletingMsgsFailed"_ns);
      }

      // Let everyone know the operation has finished.
      NotifyFolderEvent(NS_SUCCEEDED(rv) ? kDeleteOrMoveMsgCompleted
                                         : kDeleteOrMoveMsgFailed);
      // NOTE: This reenabling also forces immediate recount + notification.
      EnableNotifications(allMessageCountNotifications, true);
      if (interactive) {
        AutoCompact();
      }
    }
  }

  if (!isMove && (deleteStorage || isTrashFolder)) {
    // Clear undo and redo stack.
    nsCOMPtr<nsITransactionManager> txnMgr;
    nsCOMPtr<nsIMsgTransactionService> txns =
        mozilla::components::Txns::Service();
    NS_ENSURE_STATE(txns);
    txns->GetTransactionManager(getter_AddRefs(txnMgr));
    if (txnMgr) {
      txnMgr->Clear();
    }
  }
  return rv;
}

// Go through the given messages and tell the msgStore about their flags.
nsresult nsMsgLocalMailFolder::UpdateMsgFlagsInStore(
    nsTArray<RefPtr<nsIMsgDBHdr>> const& msgs) {
  nsresult rv;
  nsTArray<nsCString> tokenArray(msgs.Length());
  nsTArray<uint32_t> flagsArray(msgs.Length());
  for (nsIMsgDBHdr* msg : msgs) {
    uint32_t flags;
    rv = msg->GetFlags(&flags);
    NS_ENSURE_SUCCESS(rv, rv);
    nsAutoCString token;
    rv = msg->GetStoreToken(token);
    NS_ENSURE_SUCCESS(rv, rv);
    if (token.IsEmpty()) {
      continue;
    }
    tokenArray.AppendElement(token);
    flagsArray.AppendElement(flags);
  }
  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  return msgStore->ChangeFlags(this, tokenArray, flagsArray);
}

NS_IMETHODIMP
nsMsgLocalMailFolder::AddMessageDispositionState(
    nsIMsgDBHdr* aMessage, nsMsgDispositionState aDispositionFlag) {
  nsresult rv =
      nsMsgDBFolder::AddMessageDispositionState(aMessage, aDispositionFlag);
  NS_ENSURE_SUCCESS(rv, rv);

  rv = UpdateMsgFlagsInStore({aMessage});
  NS_ENSURE_SUCCESS(rv, rv);
  return NS_OK;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::MarkMessagesRead(
    const nsTArray<RefPtr<nsIMsgDBHdr>>& aMessages, bool aMarkRead) {
  nsresult rv = nsMsgDBFolder::MarkMessagesRead(aMessages, aMarkRead);
  NS_ENSURE_SUCCESS(rv, rv);
  rv = UpdateMsgFlagsInStore(aMessages);
  NS_ENSURE_SUCCESS(rv, rv);
  return NS_OK;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::MarkMessagesFlagged(
    const nsTArray<RefPtr<nsIMsgDBHdr>>& aMessages, bool aMarkFlagged) {
  nsresult rv = nsMsgDBFolder::MarkMessagesFlagged(aMessages, aMarkFlagged);
  NS_ENSURE_SUCCESS(rv, rv);
  rv = UpdateMsgFlagsInStore(aMessages);
  NS_ENSURE_SUCCESS(rv, rv);
  return NS_OK;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::MarkAllMessagesRead() {
  nsresult rv = GetDatabase();
  NS_ENSURE_SUCCESS(rv, rv);

  nsTArray<nsMsgKey> thoseMarked;
  EnableNotifications(allMessageCountNotifications, false);
  rv = mDatabase->MarkAllRead(thoseMarked);
  EnableNotifications(allMessageCountNotifications, true);
  NS_ENSURE_SUCCESS(rv, rv);

  if (thoseMarked.IsEmpty()) {
    return NS_OK;
  }

  nsTArray<RefPtr<nsIMsgDBHdr>> messages;
  rv = MsgGetHeadersFromKeys(mDatabase, thoseMarked, messages);
  NS_ENSURE_SUCCESS(rv, rv);

  rv = UpdateMsgFlagsInStore(messages);
  NS_ENSURE_SUCCESS(rv, rv);

  mDatabase->Commit(nsMsgDBCommitType::kLargeCommit);

  // Setup a undo-state
  rv = AddMarkAllReadUndoAction(thoseMarked.Elements(), thoseMarked.Length());

  return rv;
}

nsresult nsMsgLocalMailFolder::InitCopyState(
    nsISupports* aSupport, nsTArray<RefPtr<nsIMsgDBHdr>> const& messages,
    bool isMove, nsIMsgCopyServiceListener* listener, bool interactive,
    bool isFolder, bool allowUndo) {
  nsCOMPtr<nsIFile> path;

  NS_ASSERTION(!mCopyState, "already copying a msg into this folder");
  if (mCopyState) return NS_ERROR_FAILURE;  // already has a  copy in progress

  // get mDatabase set, so we can use it to add new hdrs to this db.
  // calling GetDatabase will set mDatabase - we use the comptr
  // here to avoid doubling the refcnt on mDatabase. We don't care if this
  // fails - we just want to give it a chance. It will definitely fail in
  // nsLocalMailFolder::EndCopy because we will have written data to the folder
  // and changed its size.
  nsCOMPtr<nsIMsgDatabase> msgDB;
  GetDatabaseWOReparse(getter_AddRefs(msgDB));
  bool isLocked;

  GetLocked(&isLocked);
  if (isLocked) return NS_MSG_FOLDER_BUSY;

  AcquireSemaphore(static_cast<nsIMsgLocalMailFolder*>(this),
                   "nsMsgLocalMailFolder::InitCopyState"_ns);

  mCopyState = new nsLocalMailCopyState();
  NS_ENSURE_TRUE(mCopyState, NS_ERROR_OUT_OF_MEMORY);

  mCopyState->m_destDB = msgDB;

  mCopyState->m_srcSupport = aSupport;
  mCopyState->m_messages = messages.Clone();
  mCopyState->m_curCopyIndex = 0;
  mCopyState->m_isMove = isMove;
  mCopyState->m_isFolder = isFolder;
  mCopyState->m_allowUndo = allowUndo;
  mCopyState->m_interactive = interactive;
  mCopyState->m_totalMsgCount = messages.Length();
  if (listener) mCopyState->m_listener = listener;
  mCopyState->m_copyingMultipleMessages = false;

  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::OnAnnouncerGoingAway(
    nsIDBChangeAnnouncer* instigator) {
  if (mCopyState) mCopyState->m_destDB = nullptr;
  return nsMsgDBFolder::OnAnnouncerGoingAway(instigator);
}

NS_IMETHODIMP
nsMsgLocalMailFolder::OnCopyCompleted(nsISupports* srcSupport,
                                      nsresult status) {
  if (mCopyState && mCopyState->m_notifyFolderLoaded)
    NotifyFolderEvent(kFolderLoaded);

  (void)RefreshSizeOnDisk();
  // we are the destination folder for a move/copy
  bool haveSemaphore;
  nsresult rv =
      TestSemaphore(static_cast<nsIMsgLocalMailFolder*>(this), &haveSemaphore);
  if (NS_SUCCEEDED(rv) && haveSemaphore)
    ReleaseSemaphore(static_cast<nsIMsgLocalMailFolder*>(this),
                     "nsMsgLocalMailFolder::OnCopyCompleted"_ns);

  if (mCopyState && !mCopyState->m_newMsgKeywords.IsEmpty() &&
      mCopyState->m_newHdr) {
    // This is only used by CopyFileMessage().
    AddKeywordsToMessages({&*mCopyState->m_newHdr},
                          mCopyState->m_newMsgKeywords);
  }
  if (NS_SUCCEEDED(status)) {
    FinalizeCopyDatabase();
  }

  delete mCopyState;
  mCopyState = nullptr;
  nsCOMPtr<nsIMsgCopyService> copyService =
      mozilla::components::Copy::Service();
  return copyService->NotifyCompletion(srcSupport, this, status);
}

void nsMsgLocalMailFolder::FinalizeCopyDatabase() {
  if (mDatabase) {
    mDatabase->SetSummaryValid(true);
    (void)CloseDB();
  }
}

bool nsMsgLocalMailFolder::CheckIfSpaceForCopy(
    nsIMsgUserFeedbackListener* listener, nsIMsgFolder* srcFolder,
    nsISupports* srcSupports, bool isMove, int64_t totalMsgSize) {
  nsresult rv = CheckSpaceAndWarn(totalMsgSize, listener);
  if (NS_FAILED(rv)) {
    if (isMove && srcFolder)
      srcFolder->NotifyFolderEvent(kDeleteOrMoveMsgFailed);
    OnCopyCompleted(srcSupports, rv);
    return false;
  }
  return true;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::CopyMessages(nsIMsgFolder* srcFolder,
                                   nsTArray<RefPtr<nsIMsgDBHdr>> const& srcHdrs,
                                   bool isMove, bool interactive,
                                   nsIMsgCopyServiceListener* listener,
                                   bool isFolder, bool allowUndo) {
  nsCOMPtr<nsISupports> srcSupport = do_QueryInterface(srcFolder);
  bool isServer;
  nsresult rv = GetIsServer(&isServer);
  if (NS_SUCCEEDED(rv) && isServer) {
    NS_ERROR("Destination is the root folder. Cannot move/copy here");
    if (isMove) srcFolder->NotifyFolderEvent(kDeleteOrMoveMsgFailed);
    return OnCopyCompleted(srcSupport, NS_ERROR_FAILURE);
  }
  if (srcHdrs.IsEmpty()) {
    NS_WARNING("Cannot copy an empty message array");
    return NS_ERROR_INVALID_ARG;
  }

  // If allowUndo is true, this should be a user-initiated action.
  UpdateTimestamps(allowUndo);
  nsCOMPtr<nsIMsgUserFeedbackListener> feedback = do_QueryInterface(listener);
  nsCString protocolType;
  rv = srcFolder->GetURI(protocolType);
  protocolType.SetLength(protocolType.FindChar(':'));

  // If we're offline and the source folder is imap or news, to do the
  // copy the message bodies MUST reside in offline storage.
  bool needOfflineBodies =
      (WeAreOffline() && (protocolType.LowerCaseEqualsLiteral("imap") ||
                          protocolType.LowerCaseEqualsLiteral("news")));
  int64_t totalMsgSize = 0;
  bool allMsgsHaveOfflineStore = true;
  for (auto message : srcHdrs) {
    nsMsgKey key;
    uint32_t msgSize;
    message->GetMessageSize(&msgSize);

    /* 200 is a per-message overhead to account for any extra data added
       to the message.
    */
    totalMsgSize += msgSize + 200;

    // Check if each source folder message has offline storage regardless
    // of whether we're online or offline.
    message->GetMessageKey(&key);
    bool hasMsgOffline = false;
    srcFolder->HasMsgOffline(key, &hasMsgOffline);
    allMsgsHaveOfflineStore = allMsgsHaveOfflineStore && hasMsgOffline;

    // If we're offline and not all messages are in offline storage, the copy
    // or move can't occur and a notification for the user to download the
    // messages is posted.
    if (needOfflineBodies && !hasMsgOffline) {
      if (isMove) srcFolder->NotifyFolderEvent(kDeleteOrMoveMsgFailed);
      AlertFolderError(this, "cantMoveMsgWOBodyOffline"_ns, feedback);
      return OnCopyCompleted(srcSupport, NS_ERROR_FAILURE);
    }
  }

  if (!CheckIfSpaceForCopy(feedback, srcFolder, srcSupport, isMove,
                           totalMsgSize))
    return NS_OK;

  NS_ENSURE_SUCCESS(rv, rv);
  bool storeDidCopy = false;
  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  nsCOMPtr<nsITransaction> undoTxn;
  nsTArray<RefPtr<nsIMsgDBHdr>> dstHdrs;
  // Store might have a shortcut, but mbox one doesn't.
  rv = msgStore->CopyMessages(isMove, srcHdrs, this, dstHdrs,
                              getter_AddRefs(undoTxn), &storeDidCopy);
  if (storeDidCopy) {
    NS_ASSERTION(undoTxn, "if store does copy, it needs to add undo action");
    if (allowUndo && undoTxn) {
      nsCOMPtr<nsITransactionManager> txnMgr;
      nsCOMPtr<nsIMsgTransactionService> txns =
          mozilla::components::Txns::Service();
      NS_ENSURE_STATE(txns);
      txns->GetTransactionManager(getter_AddRefs(txnMgr));
      if (txnMgr) txnMgr->DoTransaction(undoTxn);
    }
    if (isMove) {
      srcFolder->NotifyFolderEvent(NS_SUCCEEDED(rv) ? kDeleteOrMoveMsgCompleted
                                                    : kDeleteOrMoveMsgFailed);
    }

    if (NS_SUCCEEDED(rv)) {
      // If the store did the copy, like maildir, we need to mark messages on
      // the server. Otherwise that's done in EndMove().
      nsCOMPtr<nsIMsgLocalMailFolder> localDstFolder;
      QueryInterface(NS_GET_IID(nsIMsgLocalMailFolder),
                     getter_AddRefs(localDstFolder));
      if (localDstFolder) {
        // If we are the trash and a local msg is being moved to us, mark the
        // source for delete from server, if so configured.
        if (mFlags & nsMsgFolderFlags::Trash) {
          // If we're deleting on all moves, we'll mark this message for
          // deletion when we call DeleteMessages on the source folder. So don't
          // mark it for deletion here, in that case.
          if (!Preferences::GetBool("mail.pop3.deleteFromServerOnMove")) {
            localDstFolder->MarkMsgsOnPop3Server(dstHdrs, POP3_DELETE);
          }
        }
      }
    }

    OnCopyCompleted(srcSupport, rv);
    return rv;
  }
  // If the store doesn't do the copy, we'll stream the source messages into
  // the target folder, using getMsgInputStream and getNewMsgOutputStream.

  // don't update the counts in the dest folder until it is all over
  EnableNotifications(allMessageCountNotifications, false);

  // sort the message array by key
  nsTArray<nsMsgKey> keyArray(srcHdrs.Length());
  nsTArray<RefPtr<nsIMsgDBHdr>> sortedMsgs(srcHdrs.Length());
  for (nsIMsgDBHdr* aMessage : srcHdrs) {
    nsMsgKey key;
    aMessage->GetMessageKey(&key);
    keyArray.AppendElement(key);
  }
  keyArray.Sort();
  rv = MessagesInKeyOrder(keyArray, srcFolder, sortedMsgs);
  NS_ENSURE_SUCCESS(rv, rv);

  rv = InitCopyState(srcSupport, sortedMsgs, isMove, listener, interactive,
                     isFolder, allowUndo);

  if (NS_FAILED(rv)) {
    AlertFolderError(this, "operationFailedFolderBusy"_ns, feedback);
    (void)OnCopyCompleted(srcSupport, rv);
    return rv;
  }

  if (!protocolType.LowerCaseEqualsLiteral("mailbox")) {
    // Copying from a non-local source, so we will be adding "X-Mozilla-*"
    // headers before copying the message proper.
    mCopyState->m_addXMozillaHeaders = true;
    nsParseMailMessageState* parseMsgState = new nsParseMailMessageState();
    if (parseMsgState) {
      nsCOMPtr<nsIMsgDatabase> msgDb;
      mCopyState->m_parseMsgState = parseMsgState;
      GetDatabaseWOReparse(getter_AddRefs(msgDb));
      if (msgDb) parseMsgState->SetMailDB(msgDb);
    }
  }

  // undo stuff
  if (allowUndo)  // no undo for folder move/copy or or move/copy from search
                  // window
  {
    RefPtr<nsLocalMoveCopyMsgTxn> msgTxn = new nsLocalMoveCopyMsgTxn;
    if (msgTxn && NS_SUCCEEDED(msgTxn->Init(srcFolder, this, isMove))) {
      if (isMove) {
        if (mFlags & nsMsgFolderFlags::Trash)
          msgTxn->SetTransactionType(nsIMsgTransactionService::eDeleteMsg);
        else
          msgTxn->SetTransactionType(nsIMsgTransactionService::eMoveMsg);
      } else
        msgTxn->SetTransactionType(nsIMsgTransactionService::eCopyMsg);
      msgTxn.swap(mCopyState->m_undoMsgTxn);
    }
  }

  if (srcHdrs.Length() > 1 &&
      ((protocolType.LowerCaseEqualsLiteral("imap") &&
        !allMsgsHaveOfflineStore) ||
       protocolType.LowerCaseEqualsLiteral("mailbox"))) {
    // For an imap source folder with more than one message to be copied that
    // are not all in offline storage, this fetches all the messages from the
    // imap server to do the copy. When source folder is "mailbox", this is not
    // a concern since source messages are in local storage.
    mCopyState->m_copyingMultipleMessages = true;
    rv = CopyMessagesTo(keyArray, interactive, isMove);
    if (NS_FAILED(rv)) {
      NS_ERROR("copy message failed");
      (void)OnCopyCompleted(srcSupport, rv);
    }
  } else {
    // This obtains the source messages from local/offline storage to do the
    // copy. Note: CopyMessageTo() actually handles one or more messages.
    nsIMsgDBHdr* msgSupport = mCopyState->m_messages[0];
    if (msgSupport) {
      rv = CopyMessageTo(msgSupport, interactive, isMove);
      if (NS_FAILED(rv)) {
        NS_ASSERTION(false, "copy message failed");
        (void)OnCopyCompleted(srcSupport, rv);
      }
    }
  }
  // if this failed immediately, need to turn back on notifications and inform
  // FE.
  if (NS_FAILED(rv)) {
    if (isMove) srcFolder->NotifyFolderEvent(kDeleteOrMoveMsgFailed);
    EnableNotifications(allMessageCountNotifications, true);
  }
  return rv;
}

// for srcFolder that are on different server than the dstFolder.
// "this" is the parent of the new dest folder.
nsresult nsMsgLocalMailFolder::CopyFolderAcrossServer(
    nsIMsgFolder* srcFolder, bool interactive,
    nsIMsgCopyServiceListener* listener, bool moveMsgs) {
  mInitialized = true;

  nsAutoCString folderName;
  srcFolder->GetName(folderName);

  nsCOMPtr<nsIMsgFolder> newMsgFolder;
  nsresult rv =
      CreateSubfolderInternal(folderName, getter_AddRefs(newMsgFolder));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgEnumerator> messages;
  rv = srcFolder->GetMessages(getter_AddRefs(messages));
  NS_ENSURE_SUCCESS(rv, rv);

  nsTArray<RefPtr<nsIMsgDBHdr>> msgArray;
  bool hasMoreElements = false;

  if (messages) rv = messages->HasMoreElements(&hasMoreElements);

  while (NS_SUCCEEDED(rv) && hasMoreElements) {
    nsCOMPtr<nsIMsgDBHdr> msg;
    rv = messages->GetNext(getter_AddRefs(msg));
    NS_ENSURE_SUCCESS(rv, rv);

    msgArray.AppendElement(msg);
    rv = messages->HasMoreElements(&hasMoreElements);
    NS_ENSURE_SUCCESS(rv, rv);
  }

  if (msgArray.Length() > 0)  // if only srcFolder has messages..
    // Allow move of copied messages but keep source folder in place.
    newMsgFolder->CopyMessages(srcFolder, msgArray, moveMsgs, interactive,
                               listener, true /* is folder*/,
                               false /* allowUndo */);
  else {
    nsCOMPtr<nsIMsgLocalMailFolder> localFolder =
        do_QueryInterface(newMsgFolder);
    if (localFolder) {
      // normally these would get called from ::EndCopy when the last message
      // was finished copying. But since there are no messages, we have to call
      // them explicitly.
      nsCOMPtr<nsISupports> srcSupports = do_QueryInterface(srcFolder);
      localFolder->CopyAllSubFolders(srcFolder, interactive, listener,
                                     moveMsgs);
      return localFolder->OnCopyCompleted(srcSupports, NS_OK);
    }
  }
  return NS_OK;  // otherwise the front-end will say Exception::CopyFolder
}

nsresult  // copy the sub folders
nsMsgLocalMailFolder::CopyAllSubFolders(nsIMsgFolder* srcFolder,
                                        bool interactive,
                                        nsIMsgCopyServiceListener* listener,
                                        bool isMove) {
  nsTArray<RefPtr<nsIMsgFolder>> subFolders;
  nsresult rv = srcFolder->GetSubFolders(subFolders);
  NS_ENSURE_SUCCESS(rv, rv);

  for (nsIMsgFolder* folder : subFolders) {
    CopyFolderAcrossServer(folder, interactive, listener, isMove);
  }
  return NS_OK;
}

// "this" is the destination (parent) folder that srcFolder is copied to.
NS_IMETHODIMP
nsMsgLocalMailFolder::CopyFolder(nsIMsgFolder* srcFolder, bool isMoveFolder,
                                 bool interactive,
                                 nsIMsgCopyServiceListener* listener) {
  NS_ENSURE_ARG_POINTER(srcFolder);
  nsresult rv;
  bool sameServer;
  rv = IsOnSameServer(this, srcFolder, &sameServer);
  NS_ENSURE_SUCCESS(rv, rv);
  if (sameServer && isMoveFolder) {
    // Do a pure folder move within the same Local Folder account/server. where
    // "pure" means the folder AND messages are copied to the Local Folders
    // destination and then both are removed from source account.
    rv = CopyFolderLocal(srcFolder, isMoveFolder, listener);
  } else {
    // !sameServer OR it's a copy. Unit tests expect a successful folder
    // copy within Local Folders account/server even though the UI forbids copy
    // and only allows moves inside the same account. CopyFolderAcrossServer(),
    // called below, handles the folder copy within Local Folders (needed by
    // unit tests) and it handles the folder move or copy from another account
    // or server into Local Folders. The move from another account is "impure"
    // since just the messages are moved but the source folder remains in place.
    rv = CopyFolderAcrossServer(srcFolder, interactive, listener, isMoveFolder);
  }
  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::CopyFolderLocal(nsIMsgFolder* srcFolder,
                                      bool isMoveFolder,
                                      nsIMsgCopyServiceListener* aListener) {
  mInitialized = true;
  bool isChildOfTrash;
  nsresult rv = IsChildOfTrash(&isChildOfTrash);
  if (NS_SUCCEEDED(rv) && isChildOfTrash) {
    // do it just for the parent folder (isMoveFolder is true for parent only)
    // if we are deleting/moving a folder tree don't confirm for rss folders.
    if (isMoveFolder) {
      // if we are moving a favorite folder to trash, we should clear the
      // favorites flag so it gets removed from the view.
      srcFolder->ClearFlag(nsMsgFolderFlags::Favorite);
    }
  }

  nsAutoCString newFolderName;
  nsAutoCString folderName;
  rv = srcFolder->GetName(folderName);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    return rv;
  }

  if (!isMoveFolder) {
    rv = CheckIfFolderExists(folderName, this);
    if (NS_WARN_IF(NS_FAILED(rv))) {
      return rv;
    }
  } else {
    // If folder name already exists in destination, generate a new unique name.
    bool containsChild = true;
    uint32_t i;
    for (i = 1; containsChild; i++) {
      newFolderName.Assign(folderName);
      if (i > 1) {
        // This could be localizable but Toolkit is fine without it, see
        // mozilla/toolkit/content/contentAreaUtils.js::uniqueFile()
        newFolderName.Append('(');
        newFolderName.AppendInt(i);
        newFolderName.Append(')');
      }
      rv = ContainsChildNamed(newFolderName, &containsChild);
      if (NS_WARN_IF(NS_FAILED(rv))) {
        return rv;
      }
    }

    // 'i' is one more than the number of iterations done
    // and the number tacked onto the name of the folder.
    if (i > 2 && !isChildOfTrash) {
      // Folder name already exists, ask if rename is OK.
      // If moving to Trash, don't ask and do it.
      if (!ConfirmAutoFolderRename(folderName, newFolderName))
        return NS_MSG_ERROR_COPY_FOLDER_ABORTED;
    }
  }

  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  if (NS_WARN_IF(NS_FAILED(rv))) {
    return rv;
  }

  return msgStore->CopyFolder(srcFolder, this, isMoveFolder, aListener,
                              newFolderName);
}

NS_IMETHODIMP
nsMsgLocalMailFolder::CopyFileMessage(nsIFile* aFile, nsIMsgDBHdr* msgToReplace,
                                      bool isDraftOrTemplate,
                                      uint32_t newMsgFlags,
                                      const nsACString& aNewMsgKeywords,
                                      bool interactive,
                                      nsIMsgCopyServiceListener* listener) {
  NS_ENSURE_ARG_POINTER(aFile);
  nsresult rv = NS_ERROR_NULL_POINTER;
  nsParseMailMessageState* parseMsgState = nullptr;
  int64_t fileSize = 0;

  nsCOMPtr<nsISupports> fileSupport(aFile);
  nsCOMPtr<nsIMsgUserFeedbackListener> feedback = do_QueryInterface(listener);

  aFile->GetFileSize(&fileSize);
  if (!CheckIfSpaceForCopy(feedback, nullptr, fileSupport, false, fileSize))
    return NS_OK;

  nsTArray<RefPtr<nsIMsgDBHdr>> messages;
  if (msgToReplace) messages.AppendElement(msgToReplace);

  rv = InitCopyState(fileSupport, messages, msgToReplace ? true : false,
                     listener, interactive, false, false);
  if (NS_SUCCEEDED(rv)) {
    if (mCopyState) {
      mCopyState->m_newMsgKeywords = aNewMsgKeywords;
      mCopyState->m_flags = newMsgFlags;
    }

    parseMsgState = new nsParseMailMessageState();
    NS_ENSURE_TRUE(parseMsgState, NS_ERROR_OUT_OF_MEMORY);
    nsCOMPtr<nsIMsgDatabase> msgDb;
    mCopyState->m_parseMsgState = parseMsgState;
    GetDatabaseWOReparse(getter_AddRefs(msgDb));
    if (msgDb) parseMsgState->SetMailDB(msgDb);

    nsCOMPtr<nsIInputStream> inputStream;
    nsCOMPtr<nsISeekableStream> seekableStream;
    rv = NS_NewLocalFileInputStream(getter_AddRefs(inputStream), aFile);
    if NS_SUCCEEDED (rv) {
      seekableStream = do_QueryInterface(inputStream, &rv);
    }

    // All or none for adding a message file to the store
    if (NS_SUCCEEDED(rv) && fileSize > PR_INT32_MAX)
      rv = NS_ERROR_ILLEGAL_VALUE;  // may need error code for max msg size

    // Sniff the beginning of the message to check for:
    // 1. An erroneous "From " separator (a proper RFC5322 message file
    //    shouldn't have one, but they are out there in the wild (e.g.
    //    previous versions of TB would include a "From " line in emails
    //    saved out to a file).
    // 2. X-Mozilla-* headers. The message store updates the first of each
    //    in place, and a reparse takes the flags and keywords from the first
    //    ones. The file's own are kept if that makes them the ones used,
    //    otherwise ours replace them. Either way they get the final flags as
    //    the message is copied.
    int64_t msgStart = 0;
    if (NS_SUCCEEDED(rv) && inputStream) {
      // Enough to hold the whole header block of nearly every message.
      mozilla::Buffer<char> buf(16384);
      uint32_t n;
      rv = inputStream->Read(buf.Elements(), buf.Length(), &n);

      if (NS_SUCCEEDED(rv)) {
        auto data = buf.AsSpan().First(n);
        // Found a "From " line? If so, note where it ends so we can skip it.
        auto firstLine = FirstLine(data);
        if (firstLine.Length() >= 5 &&
            nsDependentCSubstring(firstLine.First(5)).EqualsLiteral("From ")) {
          msgStart = (int64_t)firstLine.Length();  // Includes the EOL.
          data = data.From(firstLine.Length());
        }

        // The message store only looks for X-Mozilla-* headers in the first
        // 512 bytes, which includes the "From " line it adds (about 35 bytes)
        // and any '>' it adds to escape "From " lines.
        constexpr uint32_t kHeaderLimit = 400;

        struct XMozillaHeader {
          uint32_t count = 0;
          // Whether all of them are well-formed, in the expected case and
          // early enough for the message store to find.
          bool usable = true;
          int64_t valueOffset = 0;
          // The value a reparse uses: the first non-empty one for the flags,
          // the first one for the keywords.
          nsAutoCString value;
        };
        XMozillaHeader status, status2, keys;
        auto noteHeader = [&](XMozillaHeader& found,
                              HeaderReader::Hdr const& hdr, const char* name,
                              uint32_t digits) {
          found.count++;
          auto const raw = hdr.RawValue(data);
          found.usable &= hdr.Name(data).Equals(name) &&
                          hdr.pos + hdr.len <= kHeaderLimit &&
                          (!digits || (raw.Length() == digits &&
                                       MsgIsHex(raw.BeginReading(), digits)));
          found.valueOffset = hdr.pos + hdr.rawValOffset;
          if (found.count == 1 || (digits && found.value.IsEmpty())) {
            found.value = hdr.Value(data);
            found.value.Trim(" \t\r\n");
          }
        };
        HeaderReader rdr;
        rdr.Parse(data, [&](HeaderReader::Hdr const& hdr) {
          auto const name = hdr.Name(data);
          if (name.EqualsIgnoreCase(X_MOZILLA_STATUS)) {
            noteHeader(status, hdr, X_MOZILLA_STATUS, 4);
          } else if (name.EqualsIgnoreCase(X_MOZILLA_STATUS2)) {
            noteHeader(status2, hdr, X_MOZILLA_STATUS2, 8);
          } else if (name.EqualsIgnoreCase(HEADER_X_MOZILLA_KEYWORDS)) {
            noteHeader(keys, hdr, HEADER_X_MOZILLA_KEYWORDS, 0);
          }
          return true;  // Continue scanning headers.
        });

        uint32_t fileFlags = 0;
        if (status.value.Length() == 4) {
          fileFlags |=
              static_cast<uint32_t>(MsgUnhex(status.value.get(), 4)) & 0xFFFF;
        }
        if (status2.value.Length() == 8) {
          fileFlags |= static_cast<uint32_t>(MsgUnhex(status2.value.get(), 8)) &
                       0xFFFF0000;
        }
        uint32_t storeFlags = fileFlags;
        if (!msgToReplace) {
          storeFlags = ((fileFlags & ~kCopyFileCallerFlags) |
                        (newMsgFlags & kCopyFileCallerFlags)) &
                       ~nsMsgMessageFlags::RuntimeOnly;
        }

        bool keepHeaders = rdr.IsComplete() && status.count == 1 &&
                           status2.count == 1 && status.usable &&
                           status2.usable &&
                           (!keys.count || (keys.count == 1 && keys.usable));
        mCopyState->m_addXMozillaHeaders = !keepHeaders;
        mCopyState->m_xMozillaKeywords = mozilla::Some(nsCString(keys.value));
        if (!keepHeaders && (!msgToReplace || !status.value.IsEmpty() ||
                             !status2.value.IsEmpty())) {
          mCopyState->m_xMozillaStatusFlags = mozilla::Some(storeFlags);
        }
        if (keepHeaders && (storeFlags & 0xFFFF) != (fileFlags & 0xFFFF)) {
          mCopyState->m_headerPatches.AppendElement(
              nsLocalMailCopyState::HeaderPatch{
                  status.valueOffset,
                  nsPrintfCString("%4.4x", storeFlags & 0xFFFF)});
        }
        if (keepHeaders &&
            (storeFlags & 0xFFFF0000) != (fileFlags & 0xFFFF0000)) {
          mCopyState->m_headerPatches.AppendElement(
              nsLocalMailCopyState::HeaderPatch{
                  status2.valueOffset,
                  nsPrintfCString("%8.8x", storeFlags & 0xFFFF0000)});
        }

        // Seek back to beginning of message, ready for copying,
        // If we did find an initial "From ", skip to the next line.
        rv = seekableStream->Seek(nsISeekableStream::NS_SEEK_SET, msgStart);
      }
    }

    if (NS_SUCCEEDED(rv)) {
      rv = BeginCopy();
    }
    if (NS_SUCCEEDED(rv)) {
      rv = CopyData(inputStream, (int32_t)fileSize - msgStart);
    }
    if (NS_SUCCEEDED(rv)) {
      rv = EndCopy(true);
    }

    // mDatabase should have been initialized above.
    // If we were going to delete, here is where we would do it. But because
    // existing code already supports doing those deletes, we are just going
    // to end the copy.
    if (NS_SUCCEEDED(rv) && msgToReplace && mDatabase) {
      rv = OnCopyCompleted(fileSupport, NS_OK);
    }

    if (inputStream) {
      inputStream->Close();
    }
  }

  if (NS_FAILED(rv)) {
    (void)OnCopyCompleted(fileSupport, rv);
  }

  return rv;
}

NS_IMETHODIMP nsMsgLocalMailFolder::GetNewMessages(bool interactive,
                                                   nsIUrlListener* aListener) {
  nsCOMPtr<nsIMsgIncomingServer> server;
  nsresult rv = GetServer(getter_AddRefs(server));
  NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

  nsCOMPtr<nsILocalMailIncomingServer> localMailServer =
      do_QueryInterface(server, &rv);
  NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

  // XXX todo, move all this into nsILocalMailIncomingServer's GetNewMail
  // so that we don't have to have RSS foo here.
  nsCOMPtr<nsIRssIncomingServer> rssServer = do_QueryInterface(server, &rv);
  (void)rssServer;
  if (NS_SUCCEEDED(rv)) {
    nsCOMPtr<nsIURI> resultURI;
    return localMailServer->GetNewMail(interactive, aListener, this,
                                       getter_AddRefs(resultURI));
  }

  nsCOMPtr<nsIMsgFolder> inbox;
  nsCOMPtr<nsIMsgFolder> rootFolder;
  rv = server->GetRootMsgFolder(getter_AddRefs(rootFolder));
  if (NS_SUCCEEDED(rv) && rootFolder) {
    rootFolder->GetFolderWithFlags(nsMsgFolderFlags::Inbox,
                                   getter_AddRefs(inbox));
  }
  nsCOMPtr<nsIMsgLocalMailFolder> localInbox = do_QueryInterface(inbox, &rv);
  if (NS_SUCCEEDED(rv)) {
    // The inbox database has to be up to date before we can download into it,
    // so a reparse may have to happen first. Downloading then resumes from
    // this listener, which GetDatabaseWithReparse() only invokes when it
    // returns NS_ERROR_NOT_INITIALIZED.
    RefPtr<UrlListener> reparseListener = new UrlListener();
    reparseListener->mStopFn =
        [localMailServer, inbox, listener = nsCOMPtr<nsIUrlListener>(aListener),
         interactive](nsIURI*, nsresult status) -> nsresult {
      // GetNewMessages() has already returned NS_OK by now, so the caller is
      // relying on its listener to hear how this ends - whether the reparse
      // failed, or the mail check never got off the ground.
      if (NS_SUCCEEDED(status)) {
        nsCOMPtr<nsIURI> resultURI;
        status = localMailServer->GetNewMail(interactive, listener, inbox,
                                             getter_AddRefs(resultURI));
        if (NS_SUCCEEDED(status)) {
          // Underway. GetNewMail() will notify the listener when it's done.
          return NS_OK;
        }
      }
      return listener ? listener->OnStopRunningUrl(nullptr, status) : NS_OK;
    };

    nsCOMPtr<nsIMsgDatabase> db;
    rv =
        localInbox->GetDatabaseWithReparse(reparseListener, getter_AddRefs(db));
    if (rv == NS_ERROR_NOT_INITIALIZED) {
      // Reparsing. reparseListener will pick things up again once it's done.
      return NS_OK;
    }
    NS_ENSURE_SUCCESS(rv, rv);

    nsCOMPtr<nsIURI> resultURI;
    rv = localMailServer->GetNewMail(interactive, aListener, inbox,
                                     getter_AddRefs(resultURI));
  }
  return rv;
}

nsresult nsMsgLocalMailFolder::WriteStartOfNewMessage() {
  // CopyFileMessage() and CopyMessages() from servers other than pop3
  if (mCopyState->m_parseMsgState) {
    // Make sure the parser knows where the "From " separator is.
    // A hack for Bug 1734847.
    // If we were using nsMsgMailboxParser, that would handle it automatically.
    // But we're using the base class (nsParseMailMessageState) which doesn't.
    mCopyState->m_parseMsgState->m_envelope_pos =
        mCopyState->m_parseMsgState->m_position;

    nsCOMPtr<nsIMsgDBHdr> hdr;
    mCopyState->m_parseMsgState->GetNewMsgHdr(getter_AddRefs(hdr));
    if (hdr) {
      hdr->GetMessageKey(&mCopyState->m_curDstKey);
    }
    mCopyState->m_parseMsgState->SetState(
        nsIMsgParseMailMsgState::ParseHeadersState);
  }
  if (mCopyState->m_addXMozillaHeaders) {
    // Write our X-Mozilla-* headers before the real headers. They replace
    // any the message has, which CopyLine() drops.
    // TODO: Clean up how and when these are added. Falls under Bug 1731177.
    nsCString result;
    uint32_t bytesWritten;

    // Insert an X-Mozilla-Status header.
    char statusStrBuf[50];
    if (mCopyState->m_xMozillaStatusFlags) {
      PR_snprintf(statusStrBuf, sizeof(statusStrBuf),
                  X_MOZILLA_STATUS_FORMAT MSG_LINEBREAK,
                  *mCopyState->m_xMozillaStatusFlags & 0x0000FFFF);
    } else if (mCopyState->m_curCopyIndex < mCopyState->m_messages.Length()) {
      uint32_t dbFlags = 0;
      mCopyState->m_messages[mCopyState->m_curCopyIndex]->GetFlags(&dbFlags);

      // write out x-mozilla-status, but make sure we don't write out
      // nsMsgMessageFlags::Offline
      PR_snprintf(statusStrBuf, sizeof(statusStrBuf),
                  X_MOZILLA_STATUS_FORMAT MSG_LINEBREAK,
                  dbFlags & ~(nsMsgMessageFlags::RuntimeOnly) & 0x0000FFFF);
    } else {
      strcpy(statusStrBuf, "X-Mozilla-Status: 0001" MSG_LINEBREAK);
    }

    mCopyState->m_fileStream->Write(statusStrBuf, strlen(statusStrBuf),
                                    &bytesWritten);
    if (mCopyState->m_parseMsgState) {
      mCopyState->m_parseMsgState->ParseAFolderLine(statusStrBuf,
                                                    strlen(statusStrBuf));
    }

    // Insert an X-Mozilla-Status2 header.
    result = nsPrintfCString(
        X_MOZILLA_STATUS2_FORMAT MSG_LINEBREAK,
        mCopyState->m_xMozillaStatusFlags.valueOr(0) & 0xFFFF0000);
    mCopyState->m_fileStream->Write(result.get(), result.Length(),
                                    &bytesWritten);
    if (mCopyState->m_parseMsgState) {
      mCopyState->m_parseMsgState->ParseAFolderLine(result.get(),
                                                    result.Length());
    }

    // Insert an X-Mozilla-Keys header, with room for in-place edits.
    nsAutoCString keywords;
    if (mCopyState->m_xMozillaKeywords) {
      keywords = *mCopyState->m_xMozillaKeywords;
    } else if (mCopyState->m_curCopyIndex < mCopyState->m_messages.Length()) {
      mCopyState->m_messages[mCopyState->m_curCopyIndex]->GetStringProperty(
          "keywords", keywords);
    }
    result = nsPrintfCString(HEADER_X_MOZILLA_KEYWORDS ": %-*s" MSG_LINEBREAK,
                             X_MOZILLA_KEYWORDS_BLANK_LEN, keywords.get());
    mCopyState->m_fileStream->Write(result.get(), result.Length(),
                                    &bytesWritten);
    if (mCopyState->m_parseMsgState) {
      mCopyState->m_parseMsgState->ParseAFolderLine(result.get(),
                                                    result.Length());
    }
  }
  mCopyState->m_inAddedHeadersMessage = mCopyState->m_addXMozillaHeaders;
  mCopyState->m_droppingHeader = false;

  mCopyState->m_curCopyIndex++;
  return NS_OK;
}

nsresult nsMsgLocalMailFolder::InitCopyMsgHdrAndFileStream() {
  nsresult rv = GetMsgStore(getter_AddRefs(mCopyState->m_msgStore));
  NS_ENSURE_SUCCESS(rv, rv);

  // NOTE: you can copy into folders without a database... (sigh).
  // See also test_copyToInvalidDB.js.
  if (mCopyState->m_destDB) {
    rv = mCopyState->m_destDB->CreateNewHdr(
        getter_AddRefs(mCopyState->m_newHdr));
    NS_ENSURE_SUCCESS(rv, rv);
  }

  rv = mCopyState->m_msgStore->GetNewMsgOutputStream(
      this, getter_AddRefs(mCopyState->m_fileStream));
  NS_ENSURE_SUCCESS(rv, rv);
  if (mCopyState->m_parseMsgState)
    mCopyState->m_parseMsgState->SetNewMsgHdr(mCopyState->m_newHdr);
  return rv;
}

// nsICopyMessageListener.beginCopy()
// Called for imap to Local Folders transfers and Local Folders to Local Folders
// transfers between accounts. Messages only and folder transfers are both
// handled here.
NS_IMETHODIMP nsMsgLocalMailFolder::BeginCopy() {
  if (!mCopyState) return NS_ERROR_NULL_POINTER;
  if (mCopyState->m_curCopyIndex < 2) {
    // Show the status only on the first and/or 2nd message transferred. When
    // IMAP to Local Folders transfer, index starts at 0; when transfer between
    // Local Folders on different accounts, index starts at 1 when transferring
    // multiple messages and for single message transfer, index is 0.
    DisplayMoveCopyStatusMsg();
  }

  if (!mCopyState->m_copyingMultipleMessages) {
    nsresult rv = InitCopyMsgHdrAndFileStream();
    NS_ENSURE_SUCCESS(rv, rv);
  }
  // The output stream may or may not be set already, depending upon all kinds
  // of inscrutable conditions. This needs cleaning up (see Bug 1731177). E.g.,
  // when transferring from imap folder without offline store requiring each
  // message to be fetched from server and streamed to Local Folders storage,
  // m_fileStream is null.
  if (!mCopyState->m_fileStream) return NS_OK;

  int32_t messageIndex = (mCopyState->m_copyingMultipleMessages)
                             ? mCopyState->m_curCopyIndex - 1
                             : mCopyState->m_curCopyIndex;
  NS_ASSERTION(!mCopyState->m_copyingMultipleMessages || messageIndex >= 0,
               "messageIndex invalid");
  // by the time we get here, m_curCopyIndex is 1 relative because
  // WriteStartOfNewMessage increments it
  if (messageIndex < (int32_t)mCopyState->m_messages.Length()) {
    mCopyState->m_message = mCopyState->m_messages[messageIndex];
  } else {
    mCopyState->m_message = nullptr;
  }
  // The flags of the source message can get changed when it is deleted, so
  // save them here.
  if (mCopyState->m_message)
    mCopyState->m_message->GetFlags(&(mCopyState->m_flags));
  if (mCopyState->m_listener)
    mCopyState->m_listener->OnProgress(mCopyState->m_curCopyIndex,
                                       mCopyState->m_totalMsgCount);
  // if we're copying more than one message, StartMessage will handle this.
  return !mCopyState->m_copyingMultipleMessages ? WriteStartOfNewMessage()
                                                : NS_OK;
}

// nsICopyMessageListener.copyData()
NS_IMETHODIMP nsMsgLocalMailFolder::CopyData(nsIInputStream* aIStream,
                                             int32_t aLength) {
  // check to make sure we have control of the write.
  bool haveSemaphore;
  nsresult rv = NS_OK;

  rv = TestSemaphore(static_cast<nsIMsgLocalMailFolder*>(this), &haveSemaphore);
  if (NS_FAILED(rv)) return rv;
  if (!haveSemaphore) return NS_MSG_FOLDER_BUSY;

  if (!mCopyState) return NS_ERROR_OUT_OF_MEMORY;

  while (aLength > 0 && !mCopyState->m_writeFailed) {
    uint32_t readCount;
    rv = aIStream->Read(
        mCopyState->m_dataBuffer.begin(),
        std::min((uint32_t)aLength, (uint32_t)mCopyState->m_dataBuffer.Length),
        &readCount);
    if (readCount == 0) {
      rv = NS_ERROR_UNEXPECTED;  // unexpected EOF.
    }
    NS_ENSURE_SUCCESS(rv, rv);
    aLength -= readCount;
    auto data =
        mozilla::Span<const char>(mCopyState->m_dataBuffer.cbegin(), readCount);
    mCopyState->m_LineReader.Feed(
        data, std::bind(&nsMsgLocalMailFolder::CopyLine, this,
                        std::placeholders::_1));
  }

  if (mCopyState->m_writeFailed) {
    return NS_ERROR_UNEXPECTED;
  }
  return NS_OK;
}

// Whether a header line is one of the X-Mozilla-* fields
// WriteStartOfNewMessage() prepends.
static bool IsAddedXMozillaHeader(mozilla::Span<const char> line) {
  auto const colon = std::find(line.begin(), line.end(), ':');
  if (colon == line.end()) {
    return false;
  }
  size_t nameLength = colon - line.begin();
  while (nameLength &&
         (line[nameLength - 1] == ' ' || line[nameLength - 1] == '\t')) {
    nameLength--;
  }
  nsDependentCSubstring name(line.data(), nameLength);
  return name.EqualsIgnoreCase(X_MOZILLA_STATUS) ||
         name.EqualsIgnoreCase(X_MOZILLA_STATUS2) ||
         name.EqualsIgnoreCase(HEADER_X_MOZILLA_KEYWORDS);
}

// Handle a single line - called from CopyData() and EndCopy().
// Would be better not to do this line by line but we're feeding
// into a nsParseMailMessageState here, and that needs lines.
// Returns true upon success.
// Upon failure, sets mCopyState->m_writeFailed and returns false.
bool nsMsgLocalMailFolder::CopyLine(mozilla::Span<const char> line) {
  if (!mCopyState->m_fileStream) {
    nsCOMPtr<nsIMsgUserFeedbackListener> feedback =
        do_QueryInterface(mCopyState->m_listener);
    AlertFolderError(this, "copyMsgWriteFailed"_ns, feedback);
    mCopyState->m_writeFailed = true;
    return false;  // Stop processing!
  }

  // Drop the message's own X-Mozilla-* headers after the ones we prepended,
  // so a reparse can't pick up stale or forged values from them.
  if (mCopyState->m_inAddedHeadersMessage) {
    nsDependentCSubstring content(line.data(), line.Length());
    if (content.IsEmpty() || content.EqualsLiteral("\n") ||
        content.EqualsLiteral("\r\n")) {
      mCopyState->m_inAddedHeadersMessage = false;
      mCopyState->m_droppingHeader = false;
    } else if (line[0] != ' ' && line[0] != '\t') {
      mCopyState->m_droppingHeader = IsAddedXMozillaHeader(line);
    }
    if (mCopyState->m_droppingHeader) {
      return true;
    }
  }

  // Put the final flags into X-Mozilla-Status headers kept from the file.
  nsAutoCString patchedLine;
  if (!mCopyState->m_headerPatches.IsEmpty()) {
    int64_t lineStart = mCopyState->m_copiedBytes;
    mCopyState->m_copiedBytes += line.Length();
    patchedLine.Assign(line.data(), line.Length());
    for (auto const& patch : mCopyState->m_headerPatches) {
      int64_t pos = patch.offset - lineStart;
      if (pos >= 0 && pos + patch.value.Length() <= line.Length()) {
        patchedLine.Replace(pos, patch.value.Length(), patch.value);
      }
    }
    mCopyState->m_headerPatches.RemoveElementsBy([&](auto const& patch) {
      return patch.offset < mCopyState->m_copiedBytes;
    });
    line = mozilla::Span<const char>(patchedLine.BeginReading(),
                                     patchedLine.Length());
  }

  // Feed it to the messagestore.
  uint32_t bytesWritten;
  nsresult rv = mCopyState->m_fileStream->Write(line.data(), line.Length(),
                                                &bytesWritten);
  if (NS_FAILED(rv)) {
    nsCOMPtr<nsIMsgUserFeedbackListener> feedback =
        do_QueryInterface(mCopyState->m_listener);
    AlertFolderError(this, "copyMsgWriteFailed"_ns, feedback);
    mCopyState->m_writeFailed = true;
    return false;  // Stop processing!
  }

  if (mCopyState->m_parseMsgState) {
    // Also feed it through the nsParseMailMessageState to extract the
    // headers for an nsIMsgDBHdr.
    mCopyState->m_parseMsgState->ParseAFolderLine(line.data(), line.size());
  }
  return true;  // All good.
}

void nsMsgLocalMailFolder::CopyPropertiesToMsgHdr(nsIMsgDBHdr* destHdr,
                                                  nsIMsgDBHdr* srcHdr,
                                                  bool aIsMove) {
  nsCString dontPreserve;

  // These preferences exist so that extensions can control which properties
  // are preserved in the database when a message is moved or copied. All
  // properties are preserved except those listed in these preferences
  if (aIsMove)
    Preferences::GetCString("mailnews.database.summary.dontPreserveOnMove",
                            dontPreserve);
  else
    Preferences::GetCString("mailnews.database.summary.dontPreserveOnCopy",
                            dontPreserve);

  CopyHdrPropertiesWithSkipList(destHdr, srcHdr, dontPreserve);
}

void nsMsgLocalMailFolder::CopyHdrPropertiesWithSkipList(
    nsIMsgDBHdr* destHdr, nsIMsgDBHdr* srcHdr, const nsCString& skipList) {
#ifdef MOZ_PANORAMA
  if (mail_panorama_enabled_AtStartup()) {
    // Mork databases consider all of these things to be properties, so they're
    // enumerated below. But Panorama doesn't, so we have to copy each one over.
    PRTime date;
    srcHdr->GetDate(&date);
    destHdr->SetDate(date);
    nsAutoCString messageId;
    srcHdr->GetMessageId(messageId);
    destHdr->SetMessageId(messageId);
    nsAutoCString ccList;
    srcHdr->GetCcList(ccList);
    destHdr->SetCcList(ccList);
    nsAutoCString bccList;
    srcHdr->GetBccList(bccList);
    destHdr->SetBccList(bccList);
    nsAutoCString author;
    srcHdr->GetAuthor(author);
    destHdr->SetAuthor(author);
    nsAutoCString subject;
    srcHdr->GetSubject(subject);
    destHdr->SetSubject(subject);
    nsAutoCString recipients;
    srcHdr->GetRecipients(recipients);
    destHdr->SetRecipients(recipients);
  }
#endif
  nsTArray<nsCString> properties;
  nsresult rv = srcHdr->GetProperties(properties);
  NS_ENSURE_SUCCESS_VOID(rv);

  // We'll add spaces at beginning and end so we can search for space-name-space
  nsCString dontPreserveEx(" "_ns);
  dontPreserveEx.Append(skipList);
  dontPreserveEx.Append(' ');

  nsCString sourceString;
  for (auto property : properties) {
    nsAutoCString propertyEx(" "_ns);
    propertyEx.Append(property);
    propertyEx.Append(' ');
    if (dontPreserveEx.Find(propertyEx) != -1)  // -1 is not found
      continue;

    srcHdr->GetStringProperty(property.get(), sourceString);
    destHdr->SetStringProperty(property.get(), sourceString);
  }
}

// nsICopyMessageListener.endCopy()
MOZ_CAN_RUN_SCRIPT_BOUNDARY NS_IMETHODIMP
nsMsgLocalMailFolder::EndCopy(bool aCopySucceeded) {
  if (!mCopyState) return NS_OK;

  // Flush any remaining data (i.e if the last line of the message had
  // no EOL).
  mCopyState->m_LineReader.Flush(
      std::bind(&nsMsgLocalMailFolder::CopyLine, this, std::placeholders::_1));

  // Committing a header is only correct once the parser has finalized it, which
  // happens at the blank line between headers and body. An empty, headerless,
  // or truncated source never reaches that point, so its header is never parsed
  // and carries no date (rendering as 1970). Treat such input as a failed copy
  // and discard it rather than persisting an empty, dateless placeholder.
  if (aCopySucceeded && !mCopyState->m_writeFailed &&
      mCopyState->m_parseMsgState) {
    nsMailboxParseState parseState;
    mCopyState->m_parseMsgState->GetState(&parseState);
    if (parseState == nsIMsgParseMailMsgState::ParseHeadersState) {
      // Mark the copy as failed and let the shared cleanup path below discard
      // the in-progress message.
      aCopySucceeded = false;
    }
  }

  // we are the destination folder for a move/copy
  nsresult rv = aCopySucceeded ? NS_OK : NS_ERROR_FAILURE;

  if (!aCopySucceeded || mCopyState->m_writeFailed) {
    if (mCopyState->m_fileStream) {
      mCopyState->m_msgStore->DiscardNewMessage(this, mCopyState->m_fileStream);
      mCopyState->m_fileStream = nullptr;
    }

    if (!mCopyState->m_isMove) {
      FinalizeCopyDatabase();
      (void)OnCopyCompleted(mCopyState->m_srcSupport, NS_ERROR_FAILURE);
      // enable the dest folder
      EnableNotifications(allMessageCountNotifications, true);
    }
    return NS_OK;
  }

  bool multipleCopiesFinished =
      (mCopyState->m_curCopyIndex >= mCopyState->m_totalMsgCount);

  RefPtr<nsLocalMoveCopyMsgTxn> localUndoTxn = mCopyState->m_undoMsgTxn;

  // flush the copied message. We need a close at the end to get the
  // file size and time updated correctly.
  //
  // These filestream closes are handled inconsistently in the code. In some
  // cases, this is done in EndMessage, while in others it is done here in
  // EndCopy. When we do the close in EndMessage, we'll set
  // mCopyState->m_fileStream to null since it is no longer needed, and detect
  // here the null stream so we know that we don't have to close it here.
  //
  // Similarly, m_parseMsgState->GetNewMsgHdr() returns a null hdr if the hdr
  // has already been processed by EndMessage so it is not doubly added here.

  if (mCopyState->m_fileStream) {
    nsAutoCString storeToken;
    rv = mCopyState->m_msgStore->FinishNewMessage(
        this, mCopyState->m_fileStream, storeToken);
    // NOTE: you can copy into folders without a database... (sigh).
    // See also test_copyToInvalidDB.js.
    if (NS_SUCCEEDED(rv) && mCopyState->m_newHdr) {
      mCopyState->m_newHdr->SetStoreToken(storeToken);
      mCopyState->m_newHdr->GetMessageKey(&mCopyState->m_curDstKey);
    }
    mCopyState->m_fileStream = nullptr;
  }
  // Copy the header to the new database
  if (mCopyState->m_message) {
    //  CopyMessages() goes here, and CopyFileMessages() with metadata to save;
    if (!mCopyState->m_parseMsgState) {
      if (mCopyState->m_destDB) {
        nsCOMPtr<nsIMsgDBHdr> liveHdr;
        if (mCopyState->m_newHdr) {
          CopyHdrPropertiesWithSkipList(mCopyState->m_newHdr,
                                        mCopyState->m_message,
                                        "storeToken msgOffset"_ns);
          // We need to copy more than just what UpdateNewMsgHdr does. In fact,
          // I think we want to copy almost every property other than
          // storeToken and msgOffset.
          rv = mCopyState->m_destDB->AttachHdr(mCopyState->m_newHdr, true,
                                               getter_AddRefs(liveHdr));
          if (NS_FAILED(rv)) {
            liveHdr = nullptr;
          }
          mCopyState->m_newHdr = liveHdr;
        } else {
          rv = mCopyState->m_destDB->CopyHdrFromExistingHdr(
              mCopyState->m_curDstKey, mCopyState->m_message, true,
              getter_AddRefs(liveHdr));
        }
        uint32_t newHdrFlags;
        if (liveHdr) {
          // turn off offline flag - it's not valid for local mail folders.
          liveHdr->AndFlags(~nsMsgMessageFlags::Offline, &newHdrFlags);
          mCopyState->m_destMessages.AppendElement(liveHdr);
        }
      }
      // we can do undo with the dest folder db, see bug #198909
      // else
      //   mCopyState->m_undoMsgTxn = nullptr;  // null out the transaction
      //                                        // because we can't undo w/o
      //                                        // the msg db
    }

    // if we plan on allowing undo, (if we have a mCopyState->m_parseMsgState or
    // not) we need to save the source and dest keys on the undo txn. see bug
    // #179856 for details
    bool isImap;
    if (NS_SUCCEEDED(rv) && localUndoTxn) {
      localUndoTxn->GetSrcIsImap(&isImap);
      if (!isImap || !mCopyState->m_copyingMultipleMessages) {
        nsMsgKey aKey;
        mCopyState->m_message->GetMessageKey(&aKey);
        localUndoTxn->AddSrcKey(aKey);
        localUndoTxn->AddDstKey(mCopyState->m_curDstKey);
      }
    }
  }
  nsCOMPtr<nsIMsgDBHdr> newHdr;
  // CopyFileMessage() and CopyMessages() from servers other than mailbox
  if (mCopyState->m_parseMsgState) {
    nsCOMPtr<nsIMsgDatabase> msgDb;
    mCopyState->m_parseMsgState->FinishHeader();
    GetDatabaseWOReparse(getter_AddRefs(msgDb));
    if (msgDb) {
      nsresult result =
          mCopyState->m_parseMsgState->GetNewMsgHdr(getter_AddRefs(newHdr));
      // we need to copy newHdr because mCopyState will get cleared
      // in OnCopyCompleted, but we need OnCopyCompleted to know about
      // the newHdr, via mCopyState. And we send a notification about newHdr
      // after OnCopyCompleted.
      mCopyState->m_newHdr = newHdr;
      if (NS_SUCCEEDED(result) && newHdr) {
        // The parsed X-Account-Key header may have been written by the
        // sender. Only keep an account key recorded on a local source message.
        nsCString accountKey;
        if (mCopyState->m_message) {
          nsCOMPtr<nsIMsgFolder> srcFolder;
          mCopyState->m_message->GetFolder(getter_AddRefs(srcFolder));
          nsCOMPtr<nsIMsgLocalMailFolder> srcLocalFolder =
              do_QueryInterface(srcFolder);
          if (srcLocalFolder) {
            mCopyState->m_message->GetAccountKey(accountKey);
          }
        }
        newHdr->SetAccountKey(accountKey);
        // Copy message metadata.
        uint32_t newFlags;
        newHdr->GetFlags(&newFlags);
        if (mCopyState->m_message) {
          // Propagate the new flag on an imap to local folder filter action
          // Flags may get changed when deleting the original source message in
          // IMAP. We have a copy of the original flags, but parseMsgState has
          // already tried to decide what those flags should be. Who to believe?
          // Let's deal here with the flags that might get changed, Read and
          // New, and trust upstream code for everything else. However,
          // we need to carry over HasRe since the subject is copied over
          // from the original.
          uint32_t carryOver = nsMsgMessageFlags::New |
                               nsMsgMessageFlags::Read |
                               nsMsgMessageFlags::HasRe;

          // The first half of this OR operation represents the values of the
          // flags that are *not* part of `carryOver`, which `parseMsgState` has
          // identified and we want to preserve. The second half represents the
          // values of the flags defined by `carryOver` in the original message,
          // which we want to, well, carry over onto the new header (and
          // overwrite any value the parser has found for them).
          newHdr->SetFlags((newFlags & ~carryOver) |
                           ((mCopyState->m_flags) & carryOver));

          // Copy other message properties.
          CopyPropertiesToMsgHdr(newHdr, mCopyState->m_message,
                                 mCopyState->m_isMove);
        } else {
          // Other parsed flags (for example nsMsgMessageFlags::Queued or
          // nsMsgMessageFlags::MDNReportSent) are preserved.
          newHdr->SetFlags((newFlags & ~kCopyFileCallerFlags) |
                           (mCopyState->m_flags & kCopyFileCallerFlags));
        }

        // Add the new header to the database.
        {
          nsCOMPtr<nsIMsgDBHdr> liveHdr;
          nsresult rv = msgDb->AttachHdr(newHdr, true, getter_AddRefs(liveHdr));
          NS_ENSURE_SUCCESS(rv, rv);
          mCopyState->m_newHdr = liveHdr;
          newHdr = liveHdr;
        }

        if (localUndoTxn) {
          // ** jt - recording the message size for possible undo use; the
          // message size is different for pop3 and imap4 messages
          uint32_t msgSize;
          newHdr->GetMessageSize(&msgSize);
          localUndoTxn->AddDstMsgSize(msgSize);
        }

        mCopyState->m_destMessages.AppendElement(newHdr);
      }
      // msgDb->SetSummaryValid(true);
      // msgDb->Commit(nsMsgDBCommitType::kLargeCommit);
    } else
      mCopyState->m_undoMsgTxn = nullptr;  // null out the transaction because
                                           // we can't undo w/o the msg db

    mCopyState->m_parseMsgState->Clear();
    if (mCopyState->m_listener && newHdr) {  // CopyFileMessage() only
      // Tell the nsIMsgCopyServiceListener about the new key.
      nsMsgKey newKey;
      newHdr->GetMessageKey(&newKey);
      MOZ_ASSERT(newKey != nsMsgKey_None);
      mCopyState->m_listener->SetMessageKey(newKey);
    }
  }

  if (!multipleCopiesFinished && !mCopyState->m_copyingMultipleMessages) {
    // CopyMessages() goes here; CopyFileMessage() never gets in here because
    // curCopyIndex will always be less than the mCopyState->m_totalMsgCount
    nsIMsgDBHdr* aSupport = mCopyState->m_messages[mCopyState->m_curCopyIndex];
    rv = CopyMessageTo(aSupport, mCopyState->m_interactive,
                       mCopyState->m_isMove);
  } else {
    // If we have some headers, then there is a source, so notify
    // itemMoveCopyCompleted. If we don't have any headers already, (eg save as
    // draft, send) then notify itemAdded. This notification is done after the
    // messages are deleted, so that saving a new draft of a message works
    // correctly -- first an itemDeleted is sent for the old draft, then an
    // itemAdded for the new draft.
    uint32_t numHdrs = mCopyState->m_messages.Length();

    if (multipleCopiesFinished && numHdrs && !mCopyState->m_isFolder) {
      // we need to send this notification before we delete the source messages,
      // because deleting the source messages clears out the src msg db hdr.
      nsCOMPtr<nsIMsgFolderNotificationService> notifier =
          mozilla::components::FolderNotification::Service();
      notifier->NotifyMsgsMoveCopyCompleted(mCopyState->m_isMove,
                                            mCopyState->m_messages, this,
                                            mCopyState->m_destMessages);
    }

    // Now allow folder or nested folders move of their msgs from Local Folders.
    // The original source folder(s) remain, just the msgs are moved (after
    // copy they are deleted).
    if (multipleCopiesFinished) {
      nsCOMPtr<nsIMsgFolder> srcFolder;
      srcFolder = do_QueryInterface(mCopyState->m_srcSupport);
      if (mCopyState->m_isFolder) {
        // Copy or move all subfolders then notify completion
        CopyAllSubFolders(srcFolder, false, nullptr, mCopyState->m_isMove);
      }

      // If this is done on move of selected messages between "mailbox" folders,
      // the source messages are never deleted. So do this only on msg copy.
      if (!mCopyState->m_isMove) {
        if (mCopyState->m_undoMsgTxn) {
          nsCOMPtr<nsITransactionManager> txnMgr;
          nsCOMPtr<nsIMsgTransactionService> txns =
              mozilla::components::Txns::Service();
          NS_ENSURE_STATE(txns);
          txns->GetTransactionManager(getter_AddRefs(txnMgr));
          if (txnMgr) {
            RefPtr<nsLocalMoveCopyMsgTxn> txn = mCopyState->m_undoMsgTxn;
            txnMgr->DoTransaction(txn);
          }
        }

        // enable the dest folder
        EnableNotifications(allMessageCountNotifications, true);
        (void)OnCopyCompleted(mCopyState->m_srcSupport, NS_OK);
      }
    }
    // Send the itemAdded notification in case we didn't send the
    // itemMoveCopyCompleted notification earlier. Posting news messages
    // involves this, yet doesn't have the newHdr initialized, so don't send any
    // notifications in that case.
    if (!numHdrs && newHdr) {
      nsCOMPtr<nsIMsgFolderNotificationService> notifier =
          mozilla::components::FolderNotification::Service();
      notifier->NotifyMsgAdded(newHdr);
      // We do not appear to trigger classification in this case, so let's
      // paper over the abyss by just sending the classification notification.
      notifier->NotifyMsgsClassified({&*newHdr}, false, false);
      // (We do not add the NotReportedClassified processing flag since we
      // just reported it!)
    }
  }
  return rv;
}

// nsICopyMessageListener.endMove()
MOZ_CAN_RUN_SCRIPT_BOUNDARY NS_IMETHODIMP
nsMsgLocalMailFolder::EndMove(bool moveSucceeded) {
  nsresult rv;
  if (!mCopyState) return NS_OK;

  if (!moveSucceeded || mCopyState->m_writeFailed) {
    // Notify that a completion finished.
    nsCOMPtr<nsIMsgFolder> srcFolder =
        do_QueryInterface(mCopyState->m_srcSupport, &rv);
    NS_ENSURE_SUCCESS(rv, rv);
    srcFolder->NotifyFolderEvent(kDeleteOrMoveMsgFailed);

    FinalizeCopyDatabase();
    (void)OnCopyCompleted(mCopyState->m_srcSupport, NS_ERROR_FAILURE);
    // enable the dest folder
    EnableNotifications(allMessageCountNotifications, true);
    return NS_OK;
  }

  if (mCopyState && mCopyState->m_curCopyIndex >= mCopyState->m_totalMsgCount) {
    // Notify that a completion finished.
    nsCOMPtr<nsIMsgFolder> srcFolder =
        do_QueryInterface(mCopyState->m_srcSupport, &rv);
    NS_ENSURE_SUCCESS(rv, rv);
    nsCOMPtr<nsIMsgLocalMailFolder> localSrcFolder =
        do_QueryInterface(srcFolder);
    if (localSrcFolder) {
      // if we are the trash and a local msg is being moved to us, mark the
      // source for delete from server, if so configured.
      if (mFlags & nsMsgFolderFlags::Trash) {
        // if we're deleting on all moves, we'll mark this message for deletion
        // when we call DeleteMessages on the source folder. So don't mark it
        // for deletion here, in that case.
        if (!Preferences::GetBool("mail.pop3.deleteFromServerOnMove")) {
          localSrcFolder->MarkMsgsOnPop3Server(mCopyState->m_messages,
                                               POP3_DELETE);
        }
      }
    }
    // lets delete these all at once - much faster that way
    rv = srcFolder->DeleteMessages(mCopyState->m_messages,
                                   mCopyState->m_interactive, true, true,
                                   nullptr, mCopyState->m_allowUndo);
    AutoCompact();

    // enable the dest folder
    EnableNotifications(allMessageCountNotifications, true);
    // I'm not too sure of the proper location of this event. It seems to need
    // to be after the EnableNotifications, or the folder counts can be
    // incorrect during the kDeleteOrMoveMsgCompleted call.
    srcFolder->NotifyFolderEvent(NS_SUCCEEDED(rv) ? kDeleteOrMoveMsgCompleted
                                                  : kDeleteOrMoveMsgFailed);

    if (NS_SUCCEEDED(rv) && mCopyState->m_undoMsgTxn) {
      nsCOMPtr<nsITransactionManager> txnMgr;
      nsCOMPtr<nsIMsgTransactionService> txns =
          mozilla::components::Txns::Service();
      NS_ENSURE_STATE(txns);
      txns->GetTransactionManager(getter_AddRefs(txnMgr));
      if (txnMgr) {
        RefPtr<nsLocalMoveCopyMsgTxn> txn = mCopyState->m_undoMsgTxn;
        txnMgr->DoTransaction(txn);
      }
    }
    // Clear the copy state before moving messages from another folder.
    (void)OnCopyCompleted(mCopyState->m_srcSupport, rv);
  }

  return NS_OK;
}

// nsICopyMessageListener.startMessage()
// this is the beginning of the next message copied
NS_IMETHODIMP nsMsgLocalMailFolder::StartMessage() {
  // We get crashes that we don't understand (bug 284876), so stupidly prevent
  // that.
  NS_ENSURE_ARG_POINTER(mCopyState);
  nsresult rv = InitCopyMsgHdrAndFileStream();
  NS_ENSURE_SUCCESS(rv, rv);
  return WriteStartOfNewMessage();
}

// nsICopyMessageListener.endMessage()
// just finished the current message.
NS_IMETHODIMP nsMsgLocalMailFolder::EndMessage(nsMsgKey key) {
  NS_ENSURE_ARG_POINTER(mCopyState);

  RefPtr<nsLocalMoveCopyMsgTxn> localUndoTxn = mCopyState->m_undoMsgTxn;
  nsresult rv;

  if (localUndoTxn) {
    localUndoTxn->AddSrcKey(key);
    localUndoTxn->AddDstKey(mCopyState->m_curDstKey);
  }

  // Request addition of X-Mozilla-Status et al.
  mCopyState->m_addXMozillaHeaders = true;
  if (mCopyState->m_fileStream) {
    nsAutoCString storeToken;
    rv = mCopyState->m_msgStore->FinishNewMessage(
        this, mCopyState->m_fileStream, storeToken);
    // NOTE: you can copy into folders without a database... (sigh).
    // See also test_copyToInvalidDB.js.
    if (NS_SUCCEEDED(rv) && mCopyState->m_newHdr) {
      mCopyState->m_newHdr->SetStoreToken(storeToken);
    }
    mCopyState->m_fileStream = nullptr;
  }

  // CopyFileMessage() and CopyMessages() from servers other than mailbox
  if (mCopyState->m_parseMsgState) {
    nsCOMPtr<nsIMsgDatabase> msgDb;
    nsCOMPtr<nsIMsgDBHdr> detachedHdr;
    nsCOMPtr<nsIMsgDBHdr> liveHdr;

    mCopyState->m_parseMsgState->FinishHeader();

    rv = mCopyState->m_parseMsgState->GetNewMsgHdr(getter_AddRefs(detachedHdr));
    if (NS_SUCCEEDED(rv)) {
      nsCOMPtr<nsIMsgFolder> srcFolder =
          do_QueryInterface(mCopyState->m_srcSupport, &rv);
      NS_ENSURE_SUCCESS(rv, rv);
      nsCOMPtr<nsIMsgDatabase> srcDB;
      srcFolder->GetMsgDatabase(getter_AddRefs(srcDB));
      if (srcDB) {
        nsCOMPtr<nsIMsgDBHdr> srcMsgHdr;
        srcDB->GetMsgHdrForKey(key, getter_AddRefs(srcMsgHdr));
        if (srcMsgHdr)
          CopyPropertiesToMsgHdr(detachedHdr, srcMsgHdr, mCopyState->m_isMove);
      }
      rv = GetDatabaseWOReparse(getter_AddRefs(msgDb));
      if (NS_SUCCEEDED(rv) && msgDb) {
        rv = msgDb->AttachHdr(detachedHdr, true, getter_AddRefs(liveHdr));
      }
      if (NS_SUCCEEDED(rv) && msgDb && localUndoTxn) {
        // ** jt - recording the message size for possible undo use; the
        // message size is different for pop3 and imap4 messages
        uint32_t msgSize;
        liveHdr->GetMessageSize(&msgSize);
        localUndoTxn->AddDstMsgSize(msgSize);
      } else {
        mCopyState->m_undoMsgTxn = nullptr;  // null out the transaction because
                                             // we can't undo w/o the msg db
      }
    }
    mCopyState->m_parseMsgState->Clear();

    if (mCopyState->m_listener && liveHdr) {  // CopyFileMessage() only
      // Tell the nsIMsgCopyServiceListener about the new key.
      nsMsgKey newKey;
      liveHdr->GetMessageKey(&newKey);
      MOZ_ASSERT(newKey != nsMsgKey_None);
      mCopyState->m_listener->SetMessageKey(newKey);
    }
  }

  return NS_OK;
}

nsresult nsMsgLocalMailFolder::CopyMessagesTo(nsTArray<nsMsgKey>& keyArray,
                                              bool interactive, bool isMove) {
  if (!mCopyState) {
    return NS_ERROR_OUT_OF_MEMORY;
  }

  nsresult rv;
  nsCOMPtr<nsIMsgFolder> srcFolder(
      do_QueryInterface(mCopyState->m_srcSupport, &rv));
  NS_ENSURE_SUCCESS(rv, NS_ERROR_NO_INTERFACE);

  if (!mCopyState->m_messageService) {
    nsCString uri;
    srcFolder->GetURI(uri);
    rv = GetMessageServiceFromURI(uri,
                                  getter_AddRefs(mCopyState->m_messageService));
  }

  if (NS_SUCCEEDED(rv) && mCopyState->m_messageService) {
    mCopyState->m_curCopyIndex = 0;
    // we need to kick off the first message - subsequent messages
    // are kicked off by nsMailboxProtocol when it finishes a message
    // before starting the next message. Only do this if the source folder
    // is a local folder, however. IMAP will handle calling StartMessage for
    // each message that gets downloaded, and news doesn't go through here
    // because news only downloads one message at a time, and this routine
    // is for multiple message copy.
    nsCOMPtr<nsIMsgLocalMailFolder> srcLocalFolder =
        do_QueryInterface(srcFolder);
    if (srcLocalFolder) {
      StartMessage();
    }

    RefPtr<CopyMessageStreamListener> streamListener =
        new CopyMessageStreamListener(this, isMove);

    nsCOMPtr<nsIURI> dummyNull;
    // Pass moveMessage=false to the source message service to prevent it
    // from independently deleting source messages (e.g. IMAP's
    // nsImapOnlineToOfflineMove action). The destination (this local folder)
    // handles source deletion in EndMove() after confirming the copy
    // succeeded, which correctly gates on errors like "out of space".
    rv = mCopyState->m_messageService->CopyMessages(
        keyArray, srcFolder, streamListener, false, nullptr, interactive,
        getter_AddRefs(dummyNull));
  }

  return rv;
}

nsresult nsMsgLocalMailFolder::CopyMessageTo(nsISupports* message,
                                             bool interactive, bool isMove) {
  if (!mCopyState) {
    return NS_ERROR_OUT_OF_MEMORY;
  }

  nsresult rv;
  nsCOMPtr<nsIMsgDBHdr> msgHdr(do_QueryInterface(message, &rv));
  NS_ENSURE_SUCCESS(rv, NS_ERROR_NO_INTERFACE);

  mCopyState->m_message = msgHdr;

  nsCOMPtr<nsIMsgFolder> srcFolder(
      do_QueryInterface(mCopyState->m_srcSupport, &rv));
  NS_ENSURE_SUCCESS(rv, NS_ERROR_NO_INTERFACE);
  nsCString uri;
  srcFolder->GetUriForMsg(msgHdr, uri);

  if (!mCopyState->m_messageService) {
    rv = GetMessageServiceFromURI(uri,
                                  getter_AddRefs(mCopyState->m_messageService));
  }

  if (NS_SUCCEEDED(rv) && mCopyState->m_messageService) {
    RefPtr<CopyMessageStreamListener> streamListener =
        new CopyMessageStreamListener(this, isMove);

    // Pass moveMessage=false to the source message service to prevent it
    // from independently deleting source messages (e.g. IMAP's
    // nsImapOnlineToOfflineMove action). The destination (this local folder)
    // handles source deletion in EndMove() after confirming the copy
    // succeeded, which correctly gates on errors like "out of space".
    rv = mCopyState->m_messageService->CopyMessage(uri, streamListener, false,
                                                   nullptr, interactive);
  }

  return rv;
}

// A message is being deleted from a POP3 mail file, so check and see if we have
// the message being deleted in the server. If so, then we need to remove the
// message from the server as well. We have saved the UIDL of the message in the
// popstate.dat file and we must match this uidl, so read the message headers
// and see if we have it, then mark the message for deletion from the server.
// The next time we look at mail the message will be deleted from the server.

NS_IMETHODIMP
nsMsgLocalMailFolder::MarkMsgsOnPop3Server(
    const nsTArray<RefPtr<nsIMsgDBHdr>>& aMessages, int32_t aMark) {
  nsLocalFolderScanState folderScanState;
  nsCOMPtr<nsIPop3IncomingServer> curFolderPop3MailServer;
  nsCOMArray<nsIPop3IncomingServer>
      pop3Servers;  // servers with msgs deleted...

  nsCOMPtr<nsIMsgIncomingServer> incomingServer;
  nsresult rv = GetServer(getter_AddRefs(incomingServer));
  NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

  nsCOMPtr<nsIMsgAccountManager> accountManager =
      mozilla::components::AccountManager::Service();

  // I wonder if we should run through the pop3 accounts and see if any of them
  // have leave on server set. If not, we could short-circuit some of this.

  curFolderPop3MailServer = do_QueryInterface(incomingServer, &rv);
  rv = GetFolderScanState(&folderScanState);
  NS_ENSURE_SUCCESS(rv, rv);

  // Filter delete requests are always honored, others are subject
  // to the deleteMailLeftOnServer preference.
  int32_t mark;
  mark = (aMark == POP3_FORCE_DEL) ? POP3_DELETE : aMark;

  for (auto msgDBHdr : aMessages) {
    uint32_t flags = 0;
    if (msgDBHdr) {
      msgDBHdr->GetFlags(&flags);
      nsCOMPtr<nsIPop3IncomingServer> msgPop3Server = curFolderPop3MailServer;
      bool leaveOnServer = false;
      bool deleteMailLeftOnServer = false;
      // set up defaults, in case there's no x-mozilla-account header
      if (curFolderPop3MailServer) {
        curFolderPop3MailServer->GetDeleteMailLeftOnServer(
            &deleteMailLeftOnServer);
        curFolderPop3MailServer->GetLeaveMessagesOnServer(&leaveOnServer);
      }

      rv = GetUidlFromFolder(&folderScanState, msgDBHdr);
      if (!NS_SUCCEEDED(rv)) continue;

      if (folderScanState.m_uidl) {
        nsCOMPtr<nsIMsgAccount> account;
        rv = accountManager->GetAccount(folderScanState.m_accountKey,
                                        getter_AddRefs(account));
        if (NS_SUCCEEDED(rv) && account) {
          account->GetIncomingServer(getter_AddRefs(incomingServer));
          nsCOMPtr<nsIPop3IncomingServer> curMsgPop3MailServer =
              do_QueryInterface(incomingServer);
          if (curMsgPop3MailServer) {
            msgPop3Server = curMsgPop3MailServer;
            msgPop3Server->GetDeleteMailLeftOnServer(&deleteMailLeftOnServer);
            msgPop3Server->GetLeaveMessagesOnServer(&leaveOnServer);
          }
        }
      }
      // ignore this header if not partial and leaveOnServer not set...
      // or if we can't find the pop3 server.
      if (!msgPop3Server ||
          (!(flags & nsMsgMessageFlags::Partial) && !leaveOnServer))
        continue;
      // if marking deleted, ignore header if we're not deleting from
      // server when deleting locally.
      if (aMark == POP3_DELETE && leaveOnServer && !deleteMailLeftOnServer)
        continue;
      if (folderScanState.m_uidl) {
        msgPop3Server->AddUidlToMark(folderScanState.m_uidl, mark);
        // remember this pop server in list of servers with msgs deleted
        if (pop3Servers.IndexOfObject(msgPop3Server) == -1)
          pop3Servers.AppendObject(msgPop3Server);
      }
    }
  }
  if (folderScanState.m_inputStream) folderScanState.m_inputStream->Close();
  // need to do this for all pop3 mail servers that had messages deleted.
  uint32_t serverCount = pop3Servers.Count();
  for (uint32_t index = 0; index < serverCount; index++)
    pop3Servers[index]->MarkMessages();

  return rv;
}

NS_IMETHODIMP nsMsgLocalMailFolder::RetrieveHdrOfPartialMessage(
    nsIMsgDBHdr* newHdr, nsIMsgDBHdr** oldHdr) {
  NS_ENSURE_ARG_POINTER(newHdr);
  NS_ENSURE_ARG_POINTER(oldHdr);
  *oldHdr = nullptr;

  nsCString newMsgId;
  newHdr->GetMessageId(newMsgId);

  // Walk through all the selected headers, looking for a matching
  // Message-ID.
  for (uint32_t i = 0; i < mDownloadPartialMessages.Length(); i++) {
    auto msgDBHdr = mDownloadPartialMessages[i];
    nsCString oldMsgId;
    msgDBHdr->GetMessageId(oldMsgId);

    // Return the first match and remove it from the array
    if (newMsgId.Equals(oldMsgId)) {
      msgDBHdr.forget(oldHdr);
      mDownloadPartialMessages.RemoveElementAt(i);
      break;
    }
  }

  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::DownloadMessagesForOffline(
    nsTArray<RefPtr<nsIMsgDBHdr>> const& messages, bool interactive) {
  if (mDownloadInProgress) {
    return NS_ERROR_FAILURE;  // already has a download in progress
  }
  // We're starting a download...
  mDownloadInProgress = true;
  mDownloadPartialMessages.Clear();
  // Do not download already completed messages.
  std::copy_if(messages.cbegin(), messages.cend(),
               MakeBackInserter(mDownloadPartialMessages),
               [](const auto& msgHdr) {
                 uint32_t flags = 0;
                 msgHdr->GetFlags(&flags);
                 return flags & nsMsgMessageFlags::Partial;
               });
  MarkMsgsOnPop3Server(mDownloadPartialMessages, POP3_FETCH_BODY);

  nsCOMPtr<nsIMsgIncomingServer> server;
  nsresult rv = GetServer(getter_AddRefs(server));
  NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

  nsCOMPtr<nsILocalMailIncomingServer> localMailServer =
      do_QueryInterface(server, &rv);
  NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);
  nsCOMPtr<nsIURI> resultURI;
  return localMailServer->GetNewMail(interactive, this, this,
                                     getter_AddRefs(resultURI));
}

NS_IMETHODIMP nsMsgLocalMailFolder::HasMsgOffline(nsMsgKey msgKey,
                                                  bool* result) {
  NS_ENSURE_ARG(result);
  *result = false;
  GetDatabase();
  if (!mDatabase) return NS_ERROR_FAILURE;

  nsresult rv;
  nsCOMPtr<nsIMsgDBHdr> hdr;
  rv = mDatabase->GetMsgHdrForKey(msgKey, getter_AddRefs(hdr));
  if (NS_FAILED(rv)) return rv;

  if (hdr) {
    uint32_t flags = 0;
    hdr->GetFlags(&flags);
    // Would be nice to check nsMsgMessageFlags::Offline... but local
    // folders don't set it.
    // Don't want partial messages.
    if (!(flags & nsMsgMessageFlags::Partial)) {
      *result = true;
    }
  }
  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::NotifyDelete() {
  NotifyFolderEvent(kDeleteOrMoveMsgCompleted);
  return NS_OK;
}

// TODO:  once we move certain code into the IncomingServer (search for TODO)
// this method will go away.
// sometimes this gets called when we don't have the server yet, so
// that's why we're not calling GetServer()
NS_IMETHODIMP
nsMsgLocalMailFolder::GetIncomingServerType(nsACString& aServerType) {
  nsresult rv;
  if (mType.IsEmpty()) {
    nsCOMPtr<nsIURL> url;
    rv = MsgNewStandardURL(mURI, getter_AddRefs(url));
    if (NS_FAILED(rv)) return rv;

    nsCOMPtr<nsIMsgAccountManager> accountManager =
        mozilla::components::AccountManager::Service();
    nsCOMPtr<nsIMsgIncomingServer> server;
    // try "none" first
    rv = NS_MutateURI(url).SetScheme("none"_ns).Finalize(url);
    NS_ENSURE_SUCCESS(rv, rv);
    rv = accountManager->FindServerByURI(url, getter_AddRefs(server));
    if (NS_SUCCEEDED(rv) && server)
      mType.AssignLiteral("none");
    else {
      // next try "pop3"
      rv = NS_MutateURI(url).SetScheme("pop3"_ns).Finalize(url);
      NS_ENSURE_SUCCESS(rv, rv);
      rv = accountManager->FindServerByURI(url, getter_AddRefs(server));
      if (NS_SUCCEEDED(rv) && server)
        mType.AssignLiteral("pop3");
      else {
        // next try "rss"
        rv = NS_MutateURI(url).SetScheme("rss"_ns).Finalize(url);
        NS_ENSURE_SUCCESS(rv, rv);
        rv = accountManager->FindServerByURI(url, getter_AddRefs(server));
        if (NS_SUCCEEDED(rv) && server)
          mType.AssignLiteral("rss");
        else {
        }
      }
    }
  }
  aServerType = mType;
  return NS_OK;
}

nsresult nsMsgLocalMailFolder::CreateBaseMessageURI(const nsACString& aURI) {
  return nsCreateLocalBaseMessageURI(aURI, mBaseMessageURI);
}

NS_IMETHODIMP
nsMsgLocalMailFolder::OnStopRunningUrl(nsIURI* aUrl, nsresult aExitCode) {
  // If we just finished a DownloadMessages call, reset...
  if (mDownloadInProgress) {
    mDownloadInProgress = false;
    mDownloadPartialMessages.Clear();
    return nsMsgDBFolder::OnStopRunningUrl(aUrl, aExitCode);
  }

  if (mFlags & nsMsgFolderFlags::Inbox) {
    // if we are the inbox and running pop url
    bool isPop = false, isPop3 = false;
    if ((NS_SUCCEEDED(aUrl->SchemeIs("pop", &isPop)) && isPop) ||
        (NS_SUCCEEDED(aUrl->SchemeIs("pop3", &isPop3)) && isPop3)) {
      nsCOMPtr<nsIMsgIncomingServer> server;
      GetServer(getter_AddRefs(server));
      // this is the deferred to account, in the global inbox case
      if (server) server->SetPerformingBiff(false);  // biff is over
    }
  }
  return nsMsgDBFolder::OnStopRunningUrl(aUrl, aExitCode);
}

// Just show that copy/move is in-progress to destination folder. File to file
// transfer is too fast to show full progress status, e.g., "copying x of y".
// Same for the progress bargraph, don't update it.
nsresult nsMsgLocalMailFolder::DisplayMoveCopyStatusMsg() {
  nsresult rv = NS_OK;
  if (mCopyState) {
    if (!mCopyState->m_stringBundle) {
      nsCOMPtr<nsIStringBundleService> bundleService =
          mozilla::components::StringBundle::Service();
      NS_ENSURE_TRUE(bundleService, NS_ERROR_UNEXPECTED);
      rv = bundleService->CreateBundle(
          "chrome://messenger/locale/imapMsgs.properties",
          getter_AddRefs(mCopyState->m_stringBundle));
      NS_ENSURE_SUCCESS(rv, rv);
    }
    if (mCopyState->m_stringBundle) {
      nsAutoCString folderName;
      GetName(folderName);
      nsString finalString;
      // Use imap strings for this. They have correct text and formatting.
      rv = mCopyState->m_stringBundle->FormatStringFromName(
          (mCopyState->m_isMove) ? "imapMovingMessages" : "imapCopyingMessages",
          {NS_ConvertUTF8toUTF16(folderName)}, finalString);
      nsCOMPtr<nsIFeedbackService> feedback =
          mozilla::components::Feedback::Service();
      if (feedback) {
        feedback->ReportStatus(NS_ConvertUTF16toUTF8(finalString), ""_ns);
      }
    }
  }
  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::SetFlagsOnDefaultMailboxes(uint32_t flags) {
  for (auto&& [folderName, folderFlag] : kDefaultFolders) {
    if (flags & folderFlag) {
      nsCOMPtr<nsIMsgFolder> msgFolder;
      nsresult rv = GetChildNamed(folderName, getter_AddRefs(msgFolder));
      NS_ENSURE_SUCCESS(rv, rv);

      // Only set the flag if the folder exists.
      if (msgFolder) {
        rv = msgFolder->SetFlag(folderFlag);
        NS_ENSURE_SUCCESS(rv, rv);
      }
    }
  }
  return NS_OK;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::NotifyCompactCompleted() {
  // NOTE: This stuff maybe should be done in the base implementation?
  // Or better still, should be separated from notification code.
  mExpungedBytes = 0;
  m_newMsgs.Clear();  // if compacted, m_newMsgs probably aren't valid.
  // if compacted, processing flags probably also aren't valid.
  ClearProcessingFlags();
  (void)RefreshSizeOnDisk();
  (void)CloseDB();
  return nsMsgDBFolder::NotifyCompactCompleted();
}

NS_IMETHODIMP nsMsgLocalMailFolder::Shutdown(bool shutdownChildren) {
  mInitialized = false;
  return nsMsgDBFolder::Shutdown(shutdownChildren);
}

NS_IMETHODIMP
nsMsgLocalMailFolder::OnMessageClassified(const nsACString& aMsgURI,
                                          nsMsgJunkStatus aClassification,
                                          uint32_t aJunkPercent) {
  nsCOMPtr<nsIMsgIncomingServer> server;
  nsresult rv = GetServer(getter_AddRefs(server));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsISpamSettings> spamSettings;
  rv = server->GetSpamSettings(getter_AddRefs(spamSettings));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCString spamFolderURI;
  rv = spamSettings->GetSpamFolderURI(spamFolderURI);
  NS_ENSURE_SUCCESS(rv, rv);

  if (!aMsgURI.IsEmpty())  // not end of batch
  {
    nsCOMPtr<nsIMsgDBHdr> msgHdr;
    rv = GetMsgDBHdrFromURI(aMsgURI, getter_AddRefs(msgHdr));
    NS_ENSURE_SUCCESS(rv, rv);

    nsMsgKey msgKey;
    rv = msgHdr->GetMessageKey(&msgKey);
    NS_ENSURE_SUCCESS(rv, rv);

    // check if this message needs junk classification
    uint32_t processingFlags;
    GetProcessingFlags(msgKey, &processingFlags);

    if (processingFlags & nsMsgProcessingFlags::ClassifyJunk) {
      nsMsgDBFolder::OnMessageClassified(aMsgURI, aClassification,
                                         aJunkPercent);

      if (aClassification == nsIJunkMailPlugin::JUNK) {
        bool willMoveMessage = false;

        // don't do the move when we are opening up
        // the junk mail folder or the trash folder
        // or when manually classifying messages in those folders
        if (!(mFlags & nsMsgFolderFlags::Junk ||
              mFlags & nsMsgFolderFlags::Trash)) {
          bool moveOnSpam = false;
          rv = spamSettings->GetMoveOnSpam(&moveOnSpam);
          NS_ENSURE_SUCCESS(rv, rv);
          if (moveOnSpam) {
            nsCOMPtr<nsIMsgFolder> folder;
            rv = FindFolder(spamFolderURI, getter_AddRefs(folder));
            NS_ENSURE_SUCCESS(rv, rv);
            if (folder) {
              rv = folder->SetFlag(nsMsgFolderFlags::Junk);
              NS_ENSURE_SUCCESS(rv, rv);
              mSpamKeysToMove.AppendElement(msgKey);
              willMoveMessage = true;
            } else {
              // TODO: Queue this message for moving after the spam folder
              // has been created.
              rv = GetOrCreateSpamFolder(spamFolderURI);
              NS_ASSERTION(NS_SUCCEEDED(rv), "GetOrCreateSpamFolder failed");
            }
          }
        }
        rv = spamSettings->LogJunkHit(msgHdr, willMoveMessage);
        NS_ENSURE_SUCCESS(rv, rv);
      }
    }
  }

  else  // end of batch
  {
    // Parent will apply post bayes filters.
    nsMsgDBFolder::OnMessageClassified(EmptyCString(),
                                       nsIJunkMailPlugin::UNCLASSIFIED, 0);
    nsTArray<RefPtr<nsIMsgDBHdr>> messages;
    if (!mSpamKeysToMove.IsEmpty()) {
      nsCOMPtr<nsIMsgFolder> folder;
      if (!spamFolderURI.IsEmpty()) {
        rv = FindFolder(spamFolderURI, getter_AddRefs(folder));
        NS_ENSURE_SUCCESS(rv, rv);
      }
      for (uint32_t keyIndex = 0; keyIndex < mSpamKeysToMove.Length();
           keyIndex++) {
        // If an upstream filter moved this message, don't move it here.
        nsMsgKey msgKey = mSpamKeysToMove.ElementAt(keyIndex);
        nsMsgProcessingFlagType processingFlags;
        GetProcessingFlags(msgKey, &processingFlags);
        if (folder && !(processingFlags & nsMsgProcessingFlags::FilterToMove)) {
          nsCOMPtr<nsIMsgDBHdr> mailHdr;
          rv = GetMsgHdr(msgKey, getter_AddRefs(mailHdr));
          if (NS_SUCCEEDED(rv) && mailHdr) messages.AppendElement(mailHdr);
        } else {
          // We don't need the processing flag any more.
          AndProcessingFlags(msgKey, ~nsMsgProcessingFlags::FilterToMove);
        }
      }

      if (folder) {
        nsCOMPtr<nsIMsgCopyService> copySvc =
            mozilla::components::Copy::Service();
        rv = copySvc->CopyMessages(
            this, messages, folder, true,
            /*nsIMsgCopyServiceListener* listener*/ nullptr, false,
            false /*allowUndo*/);
        NS_ASSERTION(NS_SUCCEEDED(rv), "CopyMessages failed");
        if (NS_FAILED(rv)) {
          nsAutoCString logMsg(
              "failed to copy junk messages to junk folder rv = ");
          logMsg.AppendInt(static_cast<uint32_t>(rv), 16);
          spamSettings->LogJunkString(logMsg.get());
        }
      }
    }
    int32_t numNewMessages;
    GetNumNewMessages(false, &numNewMessages);
    SetNumNewMessages(numNewMessages - messages.Length());
    mSpamKeysToMove.Clear();
    // check if this is the inbox first...
    if (mFlags & nsMsgFolderFlags::Inbox) PerformBiffNotifications();
  }
  return NS_OK;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::GetFolderScanState(nsLocalFolderScanState* aState) {
  NS_ENSURE_ARG_POINTER(aState);

  nsresult rv = GetMsgStore(getter_AddRefs(aState->m_msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  aState->m_uidl = nullptr;
  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::GetUidlFromFolder(nsLocalFolderScanState* aState,
                                        nsIMsgDBHdr* aMsgDBHdr) {
  bool more = false;
  uint32_t size = 0, len = 0;
  const char* accountKey = nullptr;
  nsresult rv =
      GetMsgInputStream(aMsgDBHdr, getter_AddRefs(aState->m_inputStream));
  NS_ENSURE_SUCCESS(rv, rv);

  mozilla::UniquePtr<nsLineBuffer<char>> lineBuffer(new nsLineBuffer<char>);

  aState->m_uidl = nullptr;

  aMsgDBHdr->GetMessageSize(&len);
  while (len > 0) {
    rv = NS_ReadLine(aState->m_inputStream.get(), lineBuffer.get(),
                     aState->m_header, &more);
    if (NS_SUCCEEDED(rv)) {
      size = aState->m_header.Length();
      if (!size) break;
      // this isn't quite right - need to account for line endings
      len -= size;
      // account key header will always be before X_UIDL header
      if (!accountKey) {
        constexpr auto accountKeyPrefix =
            nsLiteralCString(HEADER_X_MOZILLA_ACCOUNT_KEY ": ");
        if (StringBeginsWith(aState->m_header, accountKeyPrefix)) {
          accountKey = aState->m_header.get() + accountKeyPrefix.Length();
          aState->m_accountKey = accountKey;
        }
      } else {
        constexpr auto uidlPrefix = nsLiteralCString(X_UIDL ": ");
        if (StringBeginsWith(aState->m_header, uidlPrefix)) {
          aState->m_uidl = aState->m_header.get() + uidlPrefix.Length();
          break;
        }
      }
    }
  }
  aState->m_inputStream->Close();
  aState->m_inputStream = nullptr;
  return rv;
}

/**
 * Adds a message to the end of the folder, parsing it as it goes, and
 * applying filters, if applicable.
 */
NS_IMETHODIMP
nsMsgLocalMailFolder::AddMessage(const char* aMessage, nsIMsgDBHdr** aHdr) {
  AUTO_PROFILER_LABEL("nsMsgLocalMailFolder::AddMessage", MAILNEWS);
  NS_ENSURE_ARG_POINTER(aHdr);
  AutoTArray<nsCString, 1> aMessages = {nsDependentCString(aMessage)};
  nsTArray<RefPtr<nsIMsgDBHdr>> hdrs;
  nsresult rv = AddMessageBatch(aMessages, hdrs);
  NS_ENSURE_SUCCESS(rv, rv);
  NS_IF_ADDREF(*aHdr = hdrs[0]);
  return rv;
}

NS_IMETHODIMP
nsMsgLocalMailFolder::AddMessageBatch(
    const nsTArray<nsCString>& aMessages,
    nsTArray<RefPtr<nsIMsgDBHdr>>& aHdrArray) {
  AUTO_PROFILER_LABEL("nsMsgLocalMailFolder::AddMessageBatch", MAILNEWS);
#ifdef MOZ_PANORAMA
  if (mail_panorama_enabled_AtStartup()) {
    return AddMessageBatch2(aMessages, aHdrArray);
  }
#endif  // MOZ_PANORAMA
  aHdrArray.ClearAndRetainStorage();
  aHdrArray.SetCapacity(aMessages.Length());

  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  nsresult rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgDatabase> db;
  rv = GetDatabaseWOReparse(getter_AddRefs(db));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgFolder> rootFolder;
  rv = GetRootFolder(getter_AddRefs(rootFolder));
  NS_ENSURE_SUCCESS(rv, rv);

  bool isLocked;

  GetLocked(&isLocked);
  if (isLocked) return NS_MSG_FOLDER_BUSY;

  AcquireSemaphore(static_cast<nsIMsgLocalMailFolder*>(this),
                   "nsMsgLocalMailFolder::AddMessageBatch"_ns);

  if (NS_SUCCEEDED(rv)) {
    NS_ENSURE_SUCCESS(rv, rv);
    for (uint32_t i = 0; i < aMessages.Length(); i++) {
      RefPtr<nsParseNewMailState> newMailParser = new nsParseNewMailState;
      NS_ENSURE_TRUE(newMailParser, NS_ERROR_OUT_OF_MEMORY);
      if (!mGettingNewMessages) newMailParser->DisableFilters();

      nsCOMPtr<nsIMsgDBHdr> newHdr;
      rv = db->CreateNewHdr(getter_AddRefs(newHdr));
      NS_ENSURE_SUCCESS(rv, rv);

      nsCOMPtr<nsIOutputStream> outStream;
      rv = msgStore->GetNewMsgOutputStream(this, getter_AddRefs(outStream));
      NS_ENSURE_SUCCESS(rv, rv);
      // Just in case we exit early.
      auto outGuard = mozilla::MakeScopeExit(
          [&] { msgStore->DiscardNewMessage(this, outStream); });
      // Not interactive: this is a copy into the folder, so there is no
      // user sitting waiting on the filters it triggers.
      rv = newMailParser->Init(rootFolder, this, false, newHdr, outStream);
      NS_ENSURE_SUCCESS(rv, rv);
      newMailParser->SetState(nsIMsgParseMailMsgState::ParseHeadersState);

      uint32_t messageLen = aMessages[i].Length();
      SyncWriteAll(outStream, aMessages[i].get(), messageLen);
      rv = newMailParser->BufferInput(aMessages[i].get(), messageLen);
      NS_ENSURE_SUCCESS(rv, rv);
      rv = newMailParser->Flush();
      NS_ENSURE_SUCCESS(rv, rv);

      nsAutoCString storeToken;
      rv = msgStore->FinishNewMessage(this, outStream, storeToken);
      NS_ENSURE_SUCCESS(rv, rv);
      outGuard.release();
      rv = newHdr->SetStoreToken(storeToken);
      NS_ENSURE_SUCCESS(rv, rv);
      newMailParser->DoneParsing();
      newMailParser->EndMsgDownload();
      // Synchronous filtering may already have removed the source header.
      // A queued move can still remove it after this method returns.
      bool isLive = false;
      rv = newHdr->GetIsLive(&isLive);
      if (NS_FAILED(rv)) {
        break;
      }
      if (!isLive) {
        newHdr = nullptr;
      }
      aHdrArray.AppendElement(newHdr);
    }
  }
  ReleaseSemaphore(static_cast<nsIMsgLocalMailFolder*>(this),
                   "nsMsgLocalMailFolder::AddMessageBatch"_ns);
  return rv;
}

#ifdef MOZ_PANORAMA

// This is currently Panorama-only. We'd like to use this for the legacy
// DB too, but we can't yet, because it doesn't have the option to apply
// filters. The AddMessageBatch() filtering is (I think) only used by the RSS
// feeds, so for now we'll just keep a separate path and unify them once the
// filtering is sorted out to a point we can use it on Panorama.
nsresult nsMsgLocalMailFolder::AddMessageBatch2(
    const nsTArray<nsCString>& rawMessages,
    nsTArray<RefPtr<nsIMsgDBHdr>>& addedHdrs) {
  nsresult rv;
  addedHdrs.ClearAndRetainStorage();
  addedHdrs.SetCapacity(rawMessages.Length());

  nsCOMPtr<nsIMsgDatabase> db;
  rv = GetDatabaseWOReparse(getter_AddRefs(db));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);

  // Make sure nobody else is trying to fiddle with the folder.
  rv = AcquireSemaphore(static_cast<nsIMsgLocalMailFolder*>(this),
                        "nsMsgLocalMailFolder::AddMessageBatch2"_ns);
  if (rv == NS_MSG_FOLDER_BUSY) {
    return rv;
  }
  NS_ENSURE_SUCCESS(rv, rv);

  auto cleanup = mozilla::MakeScopeExit([&] {
    ReleaseSemaphore(static_cast<nsIMsgLocalMailFolder*>(this),
                     "nsMsgLocalMailFolder::AddMessageBatch2"_ns);
  });

  // For each message...
  for (nsCString const& raw : rawMessages) {
    // Parse headers and add to the DB.
    // (We're using the old nsIMsgDatabase instead of going directly to
    // panorama, as we want to keep working with legacy code for now).
    RawHdr hdr = ParseRawMailHeaders(raw);
    // Malformed message might have a missing "Date:" header.
    // Policy here is to fall back to current time.
    if (hdr.date == 0) {
      hdr.date = PR_Now();
    }
    // TODO: Sanity check here? Are there cases where we'd reject a message?

    nsCOMPtr<nsIMsgDBHdr> dbHdr;
    rv = db->AddMsgHdr(&hdr, true, getter_AddRefs(dbHdr));
    NS_ENSURE_SUCCESS(rv, rv);

    // Write it to the local message store.
    nsCOMPtr<nsIOutputStream> outStream;
    rv = msgStore->GetNewMsgOutputStream(this, getter_AddRefs(outStream));
    NS_ENSURE_SUCCESS(rv, rv);
    rv = SyncWriteAll(outStream, raw.BeginReading(), raw.Length());
    if (NS_FAILED(rv)) {
      msgStore->DiscardNewMessage(this, outStream);
      return rv;
    }
    nsAutoCString storeToken;
    rv = msgStore->FinishNewMessage(this, outStream, storeToken);
    NS_ENSURE_SUCCESS(rv, rv);
    rv = dbHdr->SetStoreToken(storeToken);
    NS_ENSURE_SUCCESS(rv, rv);
    rv = dbHdr->SetMessageSize((uint32_t)raw.Length());
    NS_ENSURE_SUCCESS(rv, rv);

    addedHdrs.AppendElement(dbHdr);
  }
  return NS_OK;
}

#endif  // MOZ_PANORAMA

NS_IMETHODIMP nsMsgLocalMailFolder::CheckSpaceAndWarn(
    int64_t spaceRequested, nsIMsgUserFeedbackListener* listener) {
  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  nsresult rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  bool spaceAvailable = false;
  // check if we have a reasonable amount of space left
  rv = msgStore->HasSpaceAvailable(this, spaceRequested, &spaceAvailable);
  // NS_OK with a false result still means insufficient space. Unsupported
  // disk-space queries return NS_OK with a true result in the built-in stores.
  if (NS_SUCCEEDED(rv) && spaceAvailable) {
    return NS_OK;
  }
  if (NS_SUCCEEDED(rv)) {
    rv = NS_ERROR_FILE_NO_DEVICE_SPACE;
  }
  if (rv == NS_ERROR_FILE_TOO_BIG) {
    AlertFolderError(this, "mailboxTooLarge"_ns, listener);
  } else if (rv == NS_ERROR_FILE_NO_DEVICE_SPACE) {
    AlertFolderError(this, "outOfDiskSpaceGeneric"_ns, listener);
  } else {
    AlertFolderError(this, rv, listener);
  }
  return rv;
}

NS_IMETHODIMP nsMsgLocalMailFolder::FetchMsgPreviewText(
    nsTArray<nsMsgKey> const& aKeysToFetch, nsIUrlListener* aUrlListener,
    bool* aAsyncResults) {
  NS_ENSURE_ARG_POINTER(aAsyncResults);

  *aAsyncResults = false;
  nsCOMPtr<nsIInputStream> inputStream;

  for (uint32_t i = 0; i < aKeysToFetch.Length(); i++) {
    nsCOMPtr<nsIMsgDBHdr> msgHdr;
    nsCString prevBody;
    nsresult rv = GetMsgHdr(aKeysToFetch[i], getter_AddRefs(msgHdr));
    NS_ENSURE_SUCCESS(rv, rv);
    NS_ENSURE_TRUE(msgHdr, NS_MSG_MESSAGE_NOT_FOUND);
    // ignore messages that already have a preview body.
    msgHdr->GetStringProperty("preview", prevBody);
    if (!prevBody.IsEmpty()) continue;

    rv = GetMsgInputStream(msgHdr, getter_AddRefs(inputStream));
    NS_ENSURE_SUCCESS(rv, rv);
    rv = GetMsgPreviewTextFromStream(msgHdr, inputStream);
    NS_ENSURE_SUCCESS(rv, rv);
  }
  return NS_OK;
}

NS_IMETHODIMP nsMsgLocalMailFolder::AddKeywordsToMessages(
    const nsTArray<RefPtr<nsIMsgDBHdr>>& aMessages,
    const nsACString& aKeywords) {
  nsresult rv = nsMsgDBFolder::AddKeywordsToMessages(aMessages, aKeywords);
  NS_ENSURE_SUCCESS(rv, rv);
  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  return msgStore->ChangeKeywords(aMessages, aKeywords, true /* add */);
}

NS_IMETHODIMP nsMsgLocalMailFolder::RemoveKeywordsFromMessages(
    const nsTArray<RefPtr<nsIMsgDBHdr>>& aMessages,
    const nsACString& aKeywords) {
  nsresult rv = nsMsgDBFolder::RemoveKeywordsFromMessages(aMessages, aKeywords);
  NS_ENSURE_SUCCESS(rv, rv);
  nsCOMPtr<nsIMsgPluggableStore> msgStore;
  rv = GetMsgStore(getter_AddRefs(msgStore));
  NS_ENSURE_SUCCESS(rv, rv);
  return msgStore->ChangeKeywords(aMessages, aKeywords, false /* remove */);
}

NS_IMETHODIMP nsMsgLocalMailFolder::UpdateNewMsgHdr(nsIMsgDBHdr* aOldHdr,
                                                    nsIMsgDBHdr* aNewHdr) {
  NS_ENSURE_ARG_POINTER(aOldHdr);
  NS_ENSURE_ARG_POINTER(aNewHdr);
  // Preserve any properties set on the message.
  CopyPropertiesToMsgHdr(aNewHdr, aOldHdr, true);

  // Preserve keywords manually, since they are set as don't preserve.
  nsCString keywordString;
  aOldHdr->GetStringProperty("keywords", keywordString);
  aNewHdr->SetStringProperty("keywords", keywordString);

  // If the junk score was set by the plugin, remove junkscore to force a new
  // junk analysis, this time using the body.
  nsCString junkScoreOrigin;
  aOldHdr->GetStringProperty("junkscoreorigin", junkScoreOrigin);
  if (junkScoreOrigin.EqualsLiteral("plugin"))
    aNewHdr->SetStringProperty("junkscore", ""_ns);

  return NS_OK;
}

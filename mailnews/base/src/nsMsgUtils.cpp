/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsMsgUtils.h"

#include <algorithm>
#include <limits.h>
#include <regex>

#include "mozilla/Buffer.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/Components.h"
#include "mozilla/Encoding.h"
#include "mozilla/ErrorNames.h"
#include "mozilla/intl/FormatBuffer.h"
#include "mozilla/intl/LocaleService.h"
#include "mozilla/intl/Localization.h"
#include "mozilla/intl/NumberFormat.h"
#include "mozilla/nsRelativeFilePref.h"
#include "mozilla/Preferences.h"
#include "mozilla/StaticPtr.h"
#include "mozilla/TextUtils.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/Utf16.h"
#include "mozilla/Utf8.h"
#include "nsAppDirectoryServiceDefs.h"
#include "nsCharSeparatedTokenizer.h"
#include "nsCOMPtr.h"
#include "nsDirectoryServiceDefs.h"
#include "nsDirectoryServiceUtils.h"
#include "nsIConsoleService.h"
#include "nsIDBFolderInfo.h"
#include "nsIDocumentEncoder.h"
#include "nsIFileURL.h"
#include "nsIFolderLookupService.h"
#include "nsIImapUrl.h"
#include "nsIInputStream.h"
#include "nsIInputStreamPump.h"
#include "nsIIOService.h"
#include "nsIMimeConverter.h"
#include "nsIMsgAccountManager.h"
#include "nsIMsgDatabase.h"
#include "nsIMsgFolder.h"
#include "nsIMsgHdr.h"
#include "nsIMsgIncomingServer.h"
#include "nsIMsgLocalMailFolder.h"
#include "nsIMsgMailNewsUrl.h"
#include "nsIMsgMailSession.h"
#include "nsIMsgMessageService.h"
#include "nsIMsgSearchSession.h"
#include "nsIMsgSearchTerm.h"
#include "nsIMsgUserFeedbackListener.h"
#include "nsIOutputStream.h"
#include "nsIParserUtils.h"
#include "nsIPrefBranch.h"
#include "nsIPrefLocalizedString.h"
#include "nsIPromptService.h"
#include "nsIRelativeFilePref.h"
#include "nsIRssIncomingServer.h"
#include "nsIScriptError.h"
#include "nsISpamSettings.h"
#include "nsIStandardURL.h"
#include "nsIStreamListener.h"
#include "nsIStringBundle.h"
#include "nsIStringStream.h"
#include "nsIURIMutator.h"
#include "nsIUrlListener.h"
#include "nsLocalFile.h"
#include "nsMsgFolderFlags.h"
#include "nsMsgI18N.h"
#include "nsMsgMessageFlags.h"
#include "nsNetCID.h"
#include "nsNetUtil.h"
#include "nsReadableUtils.h"
#include "nsReadLine.h"
#include "nsString.h"
#include "nsTHashMap.h"
#include "nsUnicharUtils.h"
#include "nsURLHelper.h"
#include "prmem.h"
#include "prprf.h"

using mozilla::Preferences;

// Log an error string to the error console
// (adapted from nsContentUtils::LogSimpleConsoleError).
// Flag can indicate error, warning or info.
void MsgLogToConsole4(const nsAString& aErrorText, const nsCString& aFilename,
                      uint32_t aLinenumber, uint32_t aFlag) {
  nsCOMPtr<nsIScriptError> scriptError =
      do_CreateInstance(NS_SCRIPTERROR_CONTRACTID);
  if (NS_WARN_IF(!scriptError)) return;
  nsCOMPtr<nsIConsoleService> console = mozilla::components::Console::Service();
  if (NS_FAILED(scriptError->Init(aErrorText, aFilename, aLinenumber, 0, aFlag,
                                  "mailnews"_ns, false, false)))
    return;
  console->LogMessage(scriptError);
  return;
}

using namespace mozilla;
using namespace mozilla::intl;
using namespace mozilla::net;

#define ILLEGAL_FOLDER_CHARS ";#"
#define ILLEGAL_FOLDER_CHARS_AS_FIRST_LETTER "."
#define ILLEGAL_FOLDER_CHARS_AS_LAST_LETTER ".~ "

nsresult GetMessageServiceContractIDForURI(const char* uri,
                                           nsCString& contractID) {
  nsresult rv = NS_OK;
  // Find protocol
  nsAutoCString uriStr(uri);
  int32_t pos = uriStr.FindChar(':');
  if (pos == -1) return NS_ERROR_FAILURE;

  nsAutoCString protocol(StringHead(uriStr, pos));

  if (protocol.EqualsLiteral("file")) {
    protocol.AssignLiteral("mailbox");
  }
  // Build message service contractid
  contractID = "@mozilla.org/messenger/messageservice;1?type=";
  contractID += protocol.get();

  return rv;
}

// Note: This function is also implemented in JS, see MailServices.sys.mjs.
nsresult GetMessageServiceFromURI(const nsACString& uri,
                                  nsIMsgMessageService** aMessageService) {
  nsresult rv;

  nsAutoCString contractID;
  rv = GetMessageServiceContractIDForURI(PromiseFlatCString(uri).get(),
                                         contractID);
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgMessageService> msgService =
      do_GetService(contractID.get(), &rv);
  NS_ENSURE_SUCCESS(rv, rv);

  msgService.forget(aMessageService);
  return rv;
}

nsresult GetMsgDBHdrFromURI(const nsACString& uri, nsIMsgDBHdr** msgHdr) {
  nsCOMPtr<nsIMsgMessageService> msgMessageService;
  nsresult rv =
      GetMessageServiceFromURI(uri, getter_AddRefs(msgMessageService));
  NS_ENSURE_SUCCESS(rv, rv);
  if (!msgMessageService) return NS_ERROR_FAILURE;

  return msgMessageService->MessageURIToMsgHdr(uri, msgHdr);
}

// Where should this live? It's a utility used to convert a string priority,
//  e.g., "High, Low, Normal" to an enum.
// Perhaps we should have an interface that groups together all these
//  utilities...
nsresult NS_MsgGetPriorityFromString(const char* const priority,
                                     nsMsgPriorityValue& outPriority) {
  if (!priority) return NS_ERROR_NULL_POINTER;

  // Note: Checking the values separately and _before_ the names,
  //        hoping for a much faster match;
  //       Only _drawback_, as "priority" handling is not truly specified:
  //        some software may have the number meanings reversed (1=Lowest) !?
  if (PL_strchr(priority, '1'))
    outPriority = nsMsgPriority::highest;
  else if (PL_strchr(priority, '2'))
    outPriority = nsMsgPriority::high;
  else if (PL_strchr(priority, '3'))
    outPriority = nsMsgPriority::normal;
  else if (PL_strchr(priority, '4'))
    outPriority = nsMsgPriority::low;
  else if (PL_strchr(priority, '5'))
    outPriority = nsMsgPriority::lowest;
  else if (PL_strcasestr(priority, "Highest"))
    outPriority = nsMsgPriority::highest;
  // Important: "High" must be tested after "Highest" !
  else if (PL_strcasestr(priority, "High") || PL_strcasestr(priority, "Urgent"))
    outPriority = nsMsgPriority::high;
  else if (PL_strcasestr(priority, "Normal"))
    outPriority = nsMsgPriority::normal;
  else if (PL_strcasestr(priority, "Lowest"))
    outPriority = nsMsgPriority::lowest;
  // Important: "Low" must be tested after "Lowest" !
  else if (PL_strcasestr(priority, "Low") ||
           PL_strcasestr(priority, "Non-urgent"))
    outPriority = nsMsgPriority::low;
  else
    // "Default" case gets default value.
    outPriority = nsMsgPriority::Default;

  return NS_OK;
}

nsresult NS_MsgGetPriorityValueString(const nsMsgPriorityValue p,
                                      nsACString& outValueString) {
  switch (p) {
    case nsMsgPriority::highest:
      outValueString.Assign('1');
      break;
    case nsMsgPriority::high:
      outValueString.Assign('2');
      break;
    case nsMsgPriority::normal:
      outValueString.Assign('3');
      break;
    case nsMsgPriority::low:
      outValueString.Assign('4');
      break;
    case nsMsgPriority::lowest:
      outValueString.Assign('5');
      break;
    case nsMsgPriority::none:
    case nsMsgPriority::notSet:
      // Note: '0' is a "fake" value; we expect to never be in this case.
      outValueString.Assign('0');
      break;
    default:
      NS_ASSERTION(false, "invalid priority value");
  }

  return NS_OK;
}

nsresult NS_MsgGetUntranslatedPriorityName(const nsMsgPriorityValue p,
                                           nsACString& outName) {
  switch (p) {
    case nsMsgPriority::highest:
      outName.AssignLiteral("Highest");
      break;
    case nsMsgPriority::high:
      outName.AssignLiteral("High");
      break;
    case nsMsgPriority::normal:
      outName.AssignLiteral("Normal");
      break;
    case nsMsgPriority::low:
      outName.AssignLiteral("Low");
      break;
    case nsMsgPriority::lowest:
      outName.AssignLiteral("Lowest");
      break;
    case nsMsgPriority::none:
    case nsMsgPriority::notSet:
      // Note: 'None' is a "fake" value; we expect to never be in this case.
      outName.AssignLiteral("None");
      break;
    default:
      NS_ASSERTION(false, "invalid priority value");
  }

  return NS_OK;
}

/* this used to be XP_StringHash2 from xp_hash.c */
/* phong's linear congruential hash  */
static uint32_t StringHash(const char* ubuf, int32_t len = -1) {
  unsigned char* buf = (unsigned char*)ubuf;
  uint32_t h = 1;
  unsigned char* end = buf + (len == -1 ? strlen(ubuf) : len);
  while (buf < end) {
    h = 0x63c63cd9 * h + 0x9c39c33d + (int32_t)*buf;
    buf++;
  }
  return h;
}

inline uint32_t StringHash(const nsString& str) {
  const char16_t* strbuf = str.get();
  return StringHash(reinterpret_cast<const char*>(strbuf), str.Length() * 2);
}

void NS_MsgStripDiacritics(const nsAString& aIn, nsString& aOut) {
  aOut = aIn;
  // ToNaked() leaves ASCII alone, so skip the walk for the common case.
  if (!mozilla::IsAscii(aIn)) {
    ToNaked(aOut);
  }
}

const static uint32_t MAX_LEN = 55;

// XXX : The number of UTF-16 2byte code units are half the number of
// bytes in legacy encodings for CJK strings and non-Latin1 in UTF-8.
// The ratio can be 1/3 for CJK strings in UTF-8. However, we can
// get away with using the same MAX_LEN for nsCString and nsString
// because MAX_LEN is defined rather conservatively in the first place.
nsString NS_MsgHashIfNecessary(const nsACString& unsafeName) {
  return NS_MsgHashIfNecessary(NS_ConvertUTF8toUTF16(unsafeName));
}

nsString NS_MsgHashIfNecessary(const nsAString& unsafeName) {
  nsString name(unsafeName);
  if (name.IsEmpty()) return name;  // Nothing to do.
  int32_t illegalCharacterIndex = name.FindCharInSet(
      u"" FILE_PATH_SEPARATOR FILE_ILLEGAL_CHARACTERS ILLEGAL_FOLDER_CHARS, 0);

  // Need to check the first ('.') and last ('.', '~' and ' ') char
  if (illegalCharacterIndex == -1) {
    int32_t lastIndex = name.Length() - 1;
    if (NS_LITERAL_STRING_FROM_CSTRING(ILLEGAL_FOLDER_CHARS_AS_FIRST_LETTER)
            .FindChar(name[0]) != -1)
      illegalCharacterIndex = 0;
    else if (NS_LITERAL_STRING_FROM_CSTRING(ILLEGAL_FOLDER_CHARS_AS_LAST_LETTER)
                 .FindChar(name[lastIndex]) != -1)
      illegalCharacterIndex = lastIndex;
    else
      illegalCharacterIndex = -1;
  }

  char hashedname[9];
  int32_t keptLength = -1;
  if (illegalCharacterIndex != -1) {
    // The name is truncated at the illegal character, but never beyond the
    // length limit: the hashed name must fit within MAX_LEN like any other.
    keptLength = std::min(illegalCharacterIndex, (int32_t)MAX_LEN - 8);
  } else if (name.Length() > MAX_LEN) {
    keptLength = MAX_LEN - 8;
  }
  if (keptLength == (int32_t)MAX_LEN - 8) {
    // To avoid keeping only the high surrogate of a surrogate pair
    if (mozilla::IsHighSurrogate(name.CharAt(keptLength - 1))) --keptLength;
  }

  if (keptLength >= 0) {
    PR_snprintf(hashedname, 9, "%08lx", (unsigned long)StringHash(name));
    name.SetLength(keptLength);
    name.Append(NS_ConvertASCIItoUTF16(hashedname));
  }

  return name;
}

static constexpr std::string_view kFileSizeUnits[] = {
    "byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "petabyte",
};

/**
 * Get a cached formatter for a file size.
 *
 * @param aUnitIndex - Index into kFileSizeUnits.
 * @param aFractionDigits - The number of fraction digits to show, 0 or 1.
 */
static mozilla::intl::NumberFormat* GetFileSizeFormatter(
    size_t aUnitIndex, uint32_t aFractionDigits) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(aUnitIndex < std::size(kFileSizeUnits));
  MOZ_ASSERT(aFractionDigits <= 1);

  // Use the same locale as Intl.NumberFormat in JS does by default.
  nsAutoCString locale;
  nsresult rv =
      mozilla::intl::LocaleService::GetInstance()->GetRegionalPrefsLocale(
          locale);
  if (NS_FAILED(rv)) {
    return nullptr;
  }

  using FormatterCache =
      nsTHashMap<nsCStringHashKey,
                 mozilla::UniquePtr<mozilla::intl::NumberFormat>>;
  static mozilla::StaticAutoPtr<FormatterCache> sCache;
  if (!sCache) {
    sCache = new FormatterCache();
    mozilla::ClearOnShutdown(&sCache);
  }

  // The locale is part of the key, so that a locale change isn't ignored by
  // already cached formatters.
  nsAutoCString key(locale);
  key.Append(':');
  key.AppendInt(static_cast<uint32_t>(aUnitIndex));
  key.Append(':');
  key.AppendInt(aFractionDigits);

  return sCache
      ->LookupOrInsertWith(
          key,
          [&]() -> mozilla::UniquePtr<mozilla::intl::NumberFormat> {
            mozilla::intl::NumberFormatOptions options;
            options.mStyle = mozilla::intl::NumberFormatOptions::Style::Unit;
            options.mUnit = mozilla::Some(std::make_pair(
                kFileSizeUnits[aUnitIndex],
                mozilla::intl::NumberFormatOptions::UnitDisplay::Short));
            options.mFractionDigits =
                mozilla::Some(std::make_pair(aFractionDigits, aFractionDigits));
            return mozilla::intl::NumberFormat::TryCreate(locale, options)
                .unwrapOr(nullptr);
          })
      .get();
}

nsresult FormatFileSize(int64_t size, bool useKB, nsAString& formattedSize) {
  double unitSize = size < 0 ? 0.0 : size;
  size_t unitIndex = 0;

  if (useKB) {
    // Start by formatting in kilobytes
    unitSize /= 1024;
    if (unitSize < 0.1 && unitSize != 0) unitSize = 0.1;
    unitIndex++;
  }

  // Convert to next unit if it needs 4 digits (after rounding), but only if
  // we know the name of the next unit
  while ((unitSize >= 999.5) && (unitIndex < std::size(kFileSizeUnits) - 1)) {
    unitSize /= 1024;
    unitIndex++;
  }

  // Get rid of insignificant bits by truncating to 1 or 0 decimal points
  // 0.1 -> 0.1; 1.2 -> 1.2; 12.3 -> 12.3; 123.4 -> 123; 234.5 -> 235
  uint32_t fractionDigits =
      (unitIndex != 0) && (unitSize < 99.95 && unitSize != 0) ? 1 : 0;

  mozilla::intl::NumberFormat* formatter =
      GetFileSizeFormatter(unitIndex, fractionDigits);
  NS_ENSURE_TRUE(formatter, NS_ERROR_FAILURE);

  formattedSize.Truncate();
  mozilla::intl::nsTStringToBufferAdapter adapter(formattedSize);
  if (formatter->format(unitSize, adapter).isErr()) {
    return NS_ERROR_FAILURE;
  }
  return NS_OK;
}

nsresult NS_MsgCreatePathStringFromFolderURI(const char* aFolderURI,
                                             nsString& aPathString,
                                             bool aIsNewsFolder) {
  // A file name has to be in native charset. Here we convert
  // to UTF-16 and check for 'unsafe' characters before converting
  // to native charset.
  NS_ENSURE_TRUE(mozilla::IsUtf8(nsDependentCString(aFolderURI)),
                 NS_ERROR_UNEXPECTED);
  NS_ConvertUTF8toUTF16 oldPath(aFolderURI);

  nsAutoString pathPiece, path;

  int32_t startSlashPos = oldPath.FindChar('/');
  int32_t endSlashPos = (startSlashPos >= 0)
                            ? oldPath.FindChar('/', startSlashPos + 1) - 1
                            : oldPath.Length() - 1;
  if (endSlashPos < 0) endSlashPos = oldPath.Length();
  // trick to make sure we only add the path to the first n-1 folders
  bool haveFirst = false;
  while (startSlashPos != -1) {
    pathPiece.Assign(
        Substring(oldPath, startSlashPos + 1, endSlashPos - startSlashPos));
    // skip leading '/' (and other // style things)
    if (!pathPiece.IsEmpty()) {
      // add .sbd onto the previous path
      if (haveFirst) {
        path.AppendLiteral(FOLDER_SUFFIX "/");
      }

      // To handle safely creating database folders, some paths need to be
      // hashed. Hashing operates on an unescaped string, so we unescape each
      // string individually. We need to do this here because if we were to
      // unescape the URI string prior to separating it into path pieces,
      // characters like `/` would break the path piece parsing.
      nsAutoCString unescapedPathPiece;
      MsgUnescapeString(NS_ConvertUTF16toUTF8(pathPiece), 0,
                        unescapedPathPiece);
      CopyUTF8toUTF16(unescapedPathPiece, pathPiece);

      if (aIsNewsFolder) {
        nsAutoCString tmp;
        CopyUTF16toMUTF7(pathPiece, tmp);
        CopyASCIItoUTF16(tmp, pathPiece);
      }
      path += NS_MsgHashIfNecessary(pathPiece);
      haveFirst = true;
    }
    // look for the next slash
    startSlashPos = endSlashPos + 1;

    endSlashPos = (startSlashPos >= 0)
                      ? oldPath.FindChar('/', startSlashPos + 1) - 1
                      : oldPath.Length() - 1;
    if (endSlashPos < 0) endSlashPos = oldPath.Length();

    if (startSlashPos >= endSlashPos) break;
  }

  aPathString = path;
  return NS_OK;
}

bool WeAreOffline() {
  bool offline = false;

  nsCOMPtr<nsIIOService> ioService = mozilla::components::IO::Service();
  if (ioService) ioService->GetOffline(&offline);

  return offline;
}

nsresult FindServerForFolderURI(const nsACString& folderURI,
                                nsIMsgIncomingServer** server) {
  NS_ENSURE_ARG_POINTER(server);
  *server = nullptr;

  nsCOMPtr<nsIMsgAccountManager> accountManager =
      mozilla::components::AccountManager::Service();
  nsCOMPtr<nsIURL> url;
  nsresult rv = NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
                    .SetSpec(folderURI)
                    .Finalize(url);
  NS_ENSURE_SUCCESS(rv, rv);

  if (url->SchemeIs("mailbox")) {
    // Local folders can be backed by several server types, all of which use
    // mailbox URIs for their folders.
    if (NS_SUCCEEDED(NS_MutateURI(url).SetScheme("none"_ns).Finalize(url))) {
      accountManager->FindServerByURI(url, server);
    }
    if (!*server &&
        NS_SUCCEEDED(NS_MutateURI(url).SetScheme("pop3"_ns).Finalize(url))) {
      accountManager->FindServerByURI(url, server);
    }
    if (!*server &&
        NS_SUCCEEDED(NS_MutateURI(url).SetScheme("rss"_ns).Finalize(url))) {
      accountManager->FindServerByURI(url, server);
    }
  } else {
    accountManager->FindServerByURI(url, server);
  }

  return NS_OK;
}

// Find a folder by URL. If it doesn't exist, null will be returned
// via aFolder.
nsresult FindFolder(const nsACString& aFolderURI, nsIMsgFolder** aFolder) {
  NS_ENSURE_ARG_POINTER(aFolder);

  *aFolder = nullptr;

  nsresult rv;
  nsCOMPtr<nsIFolderLookupService> fls(
      do_GetService(NS_FOLDERLOOKUPSERVICE_CONTRACTID, &rv));
  NS_ENSURE_SUCCESS(rv, rv);

  // GetFolderForURL returns NS_OK and null for non-existent folders
  rv = fls->GetFolderForURL(aFolderURI, aFolder);
  NS_ENSURE_SUCCESS(rv, rv);

  return NS_OK;
}

// Fetch an existing folder by URL
// The returned aFolder will be non-null if and only if result is NS_OK.
// NS_OK - folder was found
// NS_MSG_FOLDER_MISSING - if aFolderURI not found
nsresult GetExistingFolder(const nsACString& aFolderURI,
                           nsIMsgFolder** aFolder) {
  nsresult rv = FindFolder(aFolderURI, aFolder);
  NS_ENSURE_SUCCESS(rv, rv);
  return *aFolder ? NS_OK : NS_MSG_ERROR_FOLDER_MISSING;
}

nsresult GetExistingFolder(nsIMsgFolder* parent, const nsACString& folderPath,
                           nsIMsgFolder** folder) {
  NS_ENSURE_ARG(parent);
  NS_ENSURE_ARG_POINTER(folder);

  nsAutoCString encodedPath;
  nsresult rv =
      MsgEscapeString(folderPath, nsINetUtil::ESCAPE_URL_PATH, encodedPath);
  NS_ENSURE_SUCCESS(rv, rv);

  nsAutoCString folderUri;
  rv = parent->GetURI(folderUri);
  NS_ENSURE_SUCCESS(rv, rv);

  folderUri.Append("/");
  folderUri.Append(encodedPath);

  return GetExistingFolder(folderUri, folder);
}

nsresult GetOrCreateFolder(const nsACString& aFolderURI,
                           nsIMsgFolder** aFolder) {
  NS_ENSURE_ARG_POINTER(aFolder);

  *aFolder = nullptr;

  nsresult rv;
  nsCOMPtr<nsIFolderLookupService> fls(
      do_GetService(NS_FOLDERLOOKUPSERVICE_CONTRACTID, &rv));
  NS_ENSURE_SUCCESS(rv, rv);

  rv = fls->GetOrCreateFolderForURL(aFolderURI, aFolder);
  NS_ENSURE_SUCCESS(rv, rv);

  return *aFolder ? NS_OK : NS_ERROR_FAILURE;
}

nsresult CreateFolderAndCache(nsIMsgFolder* parentFolder,
                              const nsACString& folderName,
                              nsIMsgFolder** folder) {
  NS_ENSURE_ARG(parentFolder);
  NS_ENSURE_ARG_POINTER(folder);

  *folder = nullptr;

  nsresult rv;
  nsCOMPtr<nsIFolderLookupService> fls(
      do_GetService(NS_FOLDERLOOKUPSERVICE_CONTRACTID, &rv));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCOMPtr<nsIMsgFolder> existingFolder;
  rv = parentFolder->GetChildNamed(folderName, getter_AddRefs(existingFolder));
  NS_ENSURE_SUCCESS(rv, rv);
  if (!existingFolder) {
    // Check whether there's a child folder with the same URI. This will happen
    // if the URI representation of the name is in any way different from the
    // desired name, including hashed names that are used to represent the
    // folder name on the filesystem. Once we git rid of the URI, we can get rid
    // of this branch, but as long as we allow the two concepts we have to check
    // both representations for a conflict. This workaround can be removed once
    // Bug 1969363 is addressed.
    nsAutoCString urlEncodedName;
    MsgEscapeString(folderName, nsINetUtil::ESCAPE_URL_PATH, urlEncodedName);
    nsAutoCString candidateUri{parentFolder->URI()};
    candidateUri.Append("/");
    candidateUri.Append(urlEncodedName);
    rv = parentFolder->GetChildWithURI(candidateUri, false, true,
                                       getter_AddRefs(existingFolder));
    NS_ENSURE_SUCCESS(rv, rv);
  }

  if (existingFolder) {
    existingFolder.forget(folder);
    return NS_MSG_FOLDER_EXISTS;
  }

  rv = fls->CreateFolderAndCache(parentFolder, folderName, folder);
  NS_ENSURE_SUCCESS(rv, rv);

  return *folder ? NS_OK : NS_ERROR_FAILURE;
}

nsresult CreateRootFolderAndCache(const nsACString& name,
                                  nsIMsgFolder** folder) {
  nsresult rv;
  nsCOMPtr<nsIFolderLookupService> fls(
      do_GetService(NS_FOLDERLOOKUPSERVICE_CONTRACTID, &rv));
  NS_ENSURE_SUCCESS(rv, rv);
  return fls->CreateRootFolderAndCache(name, folder);
}

nsresult FolderUri(nsIMsgFolder* folder, nsIURI** uri) {
  nsAutoCString folderUri;
  nsresult rv = folder->GetURI(folderUri);
  NS_ENSURE_SUCCESS(rv, rv);

  return NS_NewURI(uri, folderUri);
}

nsresult FolderPathInServer(nsIMsgFolder* folder, nsACString& path) {
  nsAutoCString folderUri;
  nsresult rv = folder->GetURI(folderUri);
  NS_ENSURE_SUCCESS(rv, rv);

  // Take the path out of the URI by hand. Parsing it needs the URI to resolve
  // to a server, which it doesn't always do, e.g. while an account is still
  // being set up, and then the path would be lost.
  int32_t authorityStart = folderUri.Find("://"_ns);
  if (authorityStart < 0) {
    return NS_ERROR_MALFORMED_URI;
  }
  int32_t pathStart = folderUri.FindChar('/', authorityStart + 3);
  if (pathStart < 0) {
    // The URI of the server's root folder, which has no path.
    path.Truncate();
    return NS_OK;
  }
  return MsgUnescapeString(Substring(folderUri, pathStart + 1),
                           nsINetUtil::ESCAPE_URL_PATH, path);
}

static nsresult NotifyFolderError(const nsAString& message,
                                  const nsACString& serverKey,
                                  nsIMsgUserFeedbackListener* listener) {
  bool handled = false;
  if (listener &&
      NS_FAILED(listener->OnAlert(message, serverKey, false, &handled))) {
    handled = false;
  }

  nsCOMPtr<nsIMsgMailSession> mailSession =
      mozilla::components::MailSession::Service();
  NS_ENSURE_TRUE(mailSession, NS_ERROR_UNEXPECTED);
  return mailSession->AlertUser(message, serverKey, handled);
}

nsresult AlertFolderError(nsIMsgFolder* folder, const nsACString& msgName,
                          nsIMsgUserFeedbackListener* listener) {
  NS_ENSURE_ARG_POINTER(folder);

  nsCOMPtr<nsIStringBundleService> bundleService =
      mozilla::components::StringBundle::Service();
  NS_ENSURE_TRUE(bundleService, NS_ERROR_UNEXPECTED);
  nsCOMPtr<nsIStringBundle> bundle;
  nsresult rv = bundleService->CreateBundle(
      "chrome://messenger/locale/messenger.properties", getter_AddRefs(bundle));
  NS_ENSURE_SUCCESS(rv, rv);
  nsCOMPtr<nsIStringBundle> brandBundle;
  rv = bundleService->CreateBundle("chrome://branding/locale/brand.properties",
                                   getter_AddRefs(brandBundle));
  NS_ENSURE_SUCCESS(rv, rv);
  nsAutoString brandShortName;
  brandBundle->GetStringFromName("brandShortName", brandShortName);

  // Assemble a pretty folder identifier including its path, e.g.
  // "Inbox/Subfolder on bob@example.com".
  nsAutoCString folderPath;
  folder->GetPrettyPath(folderPath);
  nsAutoString ident;
  nsAutoCString serverKey;
  nsCOMPtr<nsIMsgIncomingServer> server;
  if (NS_SUCCEEDED(folder->GetServer(getter_AddRefs(server)))) {
    server->GetKey(serverKey);
    nsAutoCString serverName;
    server->GetPrettyName(serverName);
    bundle->FormatStringFromName(
        "verboseFolderFormat",
        {NS_ConvertUTF8toUTF16(folderPath), NS_ConvertUTF8toUTF16(serverName)},
        ident);
  }
  if (ident.IsEmpty()) {
    CopyUTF8toUTF16(folderPath, ident);  // Fallback, just in case.
  }

  // Not all the messages use the params - extra values are just ignored.
  nsAutoString message;
  rv = bundle->FormatStringFromAUTF8Name(msgName, {ident, brandShortName},
                                         message);
  NS_ENSURE_SUCCESS(rv, rv);

  return NotifyFolderError(message, serverKey, listener);
}

nsresult AlertFolderError(nsIMsgFolder* folder, nsresult status,
                          nsIMsgUserFeedbackListener* listener) {
  NS_ENSURE_ARG_POINTER(folder);
  nsCOMPtr<nsIMsgIncomingServer> server;
  MOZ_TRY(folder->GetServer(getter_AddRefs(server)));
  nsAutoCString serverKey;
  MOZ_TRY(server->GetKey(serverKey));
  nsAutoCString serverName;
  MOZ_TRY(server->GetPrettyName(serverName));
  nsAutoCString folderPath;
  MOZ_TRY(folder->GetPrettyPath(folderPath));

  nsAutoCString id("folder-file-error");
  bool missingFile = status == NS_ERROR_FILE_NOT_FOUND;
  if (status == NS_ERROR_FAILURE) {
    // Some platforms return only a generic error for a disk-space query.
    nsCOMPtr<nsIFile> file;
    bool exists = true;
    if (NS_SUCCEEDED(folder->GetFilePath(getter_AddRefs(file))) && file &&
        NS_SUCCEEDED(file->Exists(&exists))) {
      missingFile = !exists;
    }
  }
  if (missingFile) {
    id.AssignLiteral("folder-file-not-found");
  } else if (status == NS_ERROR_FILE_ACCESS_DENIED ||
             status == NS_ERROR_FILE_READ_ONLY) {
    id.AssignLiteral("folder-file-access-denied");
  }
  nsAutoCString errorCode;
  errorCode.AppendPrintf("0x%08X", static_cast<uint32_t>(status));
  RefPtr<mozilla::intl::Localization> l10n =
      mozilla::intl::Localization::Create({"messenger/messenger.ftl"_ns}, true);
  nsCString message;
  MOZ_TRY(LocalizeMessage(l10n, id,
                          {{"folder"_ns, folderPath},
                           {"server"_ns, serverName},
                           {"errorCode"_ns, errorCode}},
                          message));
  return NotifyFolderError(NS_ConvertUTF8toUTF16(message), serverKey, listener);
}

nsresult AlertFilterChanged(nsIMsgFolder* folder) {
  return AlertFolderError(folder, "alertFilterChanged"_ns);
}

// Show a message from messenger/filterEditor.ftl about the filters for
// `folder`. Add the folder path and server name to `args` as `$folder` and
// `$server`.
static nsresult AlertFilterFolderMessage(
    nsIMsgFolder* folder, const nsACString& id,
    nsTArray<std::pair<nsCString, nsCString>>&& args) {
  NS_ENSURE_ARG_POINTER(folder);
  nsCOMPtr<nsIMsgIncomingServer> server;
  MOZ_TRY(folder->GetServer(getter_AddRefs(server)));
  nsAutoCString serverKey;
  MOZ_TRY(server->GetKey(serverKey));
  nsAutoCString serverName;
  MOZ_TRY(server->GetPrettyName(serverName));
  nsAutoCString folderPath;
  MOZ_TRY(folder->GetPrettyPath(folderPath));
  args.EmplaceBack("folder"_ns, folderPath);
  args.EmplaceBack("server"_ns, serverName);
  RefPtr<mozilla::intl::Localization> l10n =
      mozilla::intl::Localization::Create({"messenger/filterEditor.ftl"_ns},
                                          true);
  nsCString message;
  MOZ_TRY(LocalizeMessage(l10n, id, args, message));
  return NotifyFolderError(NS_ConvertUTF8toUTF16(message), serverKey, nullptr);
}

nsresult AlertFilterUpdateFailed(nsIMsgFolder* folder, nsresult status) {
  nsAutoCString errorName;
  mozilla::GetErrorName(status, errorName);
  nsTArray<std::pair<nsCString, nsCString>> args;
  args.EmplaceBack("errorName"_ns, errorName);
  return AlertFilterFolderMessage(folder, "filter-folder-update-failed"_ns,
                                  std::move(args));
}

bool IsMoveIntoTrash(nsIMsgFolder* source, nsIMsgFolder* destination) {
  bool sourceInTrash = false;
  bool destinationInTrash = false;
  return NS_SUCCEEDED(source->IsSpecialFolder(nsMsgFolderFlags::Trash, true,
                                              &sourceInTrash)) &&
         NS_SUCCEEDED(destination->IsSpecialFolder(
             nsMsgFolderFlags::Trash, true, &destinationInTrash)) &&
         destinationInTrash && !sourceInTrash;
}

nsresult AlertFilterDestinationChanged(nsIMsgFolder* source,
                                       nsIMsgFolder* destination) {
  if (!IsMoveIntoTrash(source, destination)) {
    return AlertFilterChanged(source);
  }
  return AlertFilterFolderMessage(source, "filter-folder-moved-to-trash"_ns,
                                  {});
}

/* NOTE: ~copied from uriloader/base/nsDocLoader.cpp */
/* static */
mozilla::Maybe<nsLiteralCString> StatusCodeToL10nId(nsresult aStatus) {
  switch (aStatus) {
    case NS_NET_STATUS_WRITING:
      return mozilla::Some("network-connection-status-wrote"_ns);
    case NS_NET_STATUS_READING:
      return mozilla::Some("network-connection-status-read"_ns);
    case NS_NET_STATUS_RESOLVING_HOST:
      return mozilla::Some("network-connection-status-looking-up"_ns);
    case NS_NET_STATUS_RESOLVED_HOST:
      return mozilla::Some("network-connection-status-looked-up"_ns);
    case NS_NET_STATUS_CONNECTING_TO:
      return mozilla::Some("network-connection-status-connecting"_ns);
    case NS_NET_STATUS_CONNECTED_TO:
      return mozilla::Some("network-connection-status-connected"_ns);
    case NS_NET_STATUS_TLS_HANDSHAKE_STARTING:
      return mozilla::Some("network-connection-status-tls-handshake"_ns);
    case NS_NET_STATUS_TLS_HANDSHAKE_ENDED:
      return mozilla::Some(
          "network-connection-status-tls-handshake-finished"_ns);
    case NS_NET_STATUS_SENDING_TO:
      return mozilla::Some("network-connection-status-sending-request"_ns);
    case NS_NET_STATUS_WAITING_FOR:
      return mozilla::Some("network-connection-status-waiting"_ns);
    case NS_NET_STATUS_RECEIVING_FROM:
      return mozilla::Some("network-connection-status-transferring-data"_ns);
    default:
      return mozilla::Nothing();
  }
}

/* NOTE: ~copied from uriloader/base/nsDocLoader.cpp */
nsresult FormatStatusMessage(nsresult aStatus, const nsAString& aHost,
                             nsAString& aRetVal) {
  auto l10nId = StatusCodeToL10nId(aStatus);
  if (!l10nId) {
    return NS_ERROR_FAILURE;
  }

  nsAutoCString RetVal;
  ErrorResult rv;
  nsTArray<nsCString> resIds = {
      "netwerk/necko.ftl"_ns,
  };
  RefPtr<mozilla::intl::Localization> l10n =
      mozilla::intl::Localization::Create(resIds, true);
  MOZ_RELEASE_ASSERT(l10n);

  l10n->FormatValueSync(*l10nId, {{"host"_ns, aHost}}, RetVal, rv);
  aRetVal = NS_ConvertUTF8toUTF16(RetVal);
  if (rv.Failed()) {
    return rv.StealNSResult();
  }
  return NS_OK;
}

class SpamFolderCreator final : public nsIUrlListener {
 public:
  NS_DECL_ISUPPORTS

  SpamFolderCreator(nsIMsgIncomingServer* server, const nsACString& uri)
      : mServer(server), mURI(uri) {}

  NS_IMETHOD OnStartRunningUrl(nsIURI* url) override { return NS_OK; }

  NS_IMETHOD OnStopRunningUrl(nsIURI* url, nsresult status) override {
    NS_ENSURE_SUCCESS(status, status);
    nsCOMPtr<nsIMsgFolder> folder;
    nsresult rv = mServer->GetFolderFromURI(mURI, getter_AddRefs(folder));
    NS_ENSURE_SUCCESS(rv, rv);
    NS_ENSURE_TRUE(folder, NS_MSG_ERROR_FOLDER_MISSING);
    return folder->SetFlag(nsMsgFolderFlags::Junk);
  }

 private:
  ~SpamFolderCreator() = default;

  nsCOMPtr<nsIMsgIncomingServer> mServer;
  nsCString mURI;
};
NS_IMPL_ISUPPORTS(SpamFolderCreator, nsIUrlListener)

nsresult GetOrCreateSpamFolder(const nsACString& uri) {
  nsCOMPtr<nsIMsgIncomingServer> server;
  nsresult rv = FindServerForFolderURI(uri, getter_AddRefs(server));
  NS_ENSURE_SUCCESS(rv, rv);
  NS_ENSURE_TRUE(server, NS_ERROR_UNEXPECTED);

  nsCOMPtr<nsIMsgFolder> folder;
  rv = server->GetFolderFromURI(uri, getter_AddRefs(folder));
  NS_ENSURE_SUCCESS(rv, rv);
  if (folder) {
    return folder->SetFlag(nsMsgFolderFlags::Junk);
  }

  int32_t leafPos = uri.RFindChar('/');
  NS_ENSURE_TRUE(leafPos != kNotFound, NS_ERROR_INVALID_ARG);
  nsCOMPtr<nsIMsgFolder> parent;
  rv = server->GetFolderFromURI(Substring(uri, 0, leafPos),
                                getter_AddRefs(parent));
  NS_ENSURE_SUCCESS(rv, rv);
  NS_ENSURE_TRUE(parent, NS_MSG_ERROR_FOLDER_MISSING);

  nsAutoCString name;
  rv = MsgUnescapeString(Substring(uri, leafPos + 1), 0, name);
  NS_ENSURE_SUCCESS(rv, rv);
  nsCOMPtr<nsIMsgLocalMailFolder> localParent = do_QueryInterface(parent);
  if (localParent) {
    return localParent->CreateLocalSubfolder(name, nsMsgFolderFlags::Junk,
                                             getter_AddRefs(folder));
  }
  RefPtr<SpamFolderCreator> creator = new SpamFolderCreator(server, uri);
  return parent->CreateSubfolderWithListener(name, creator);
}

nsresult IsRSSArticle(nsIURI* aMsgURI, bool* aIsRSSArticle) {
  nsresult rv;
  *aIsRSSArticle = false;

  nsCOMPtr<nsIMsgMessageUrl> msgUrl = do_QueryInterface(aMsgURI, &rv);
  if (NS_FAILED(rv)) return rv;

  nsCString resourceURI;
  msgUrl->GetUri(resourceURI);

  // get the msg service for this URI
  nsCOMPtr<nsIMsgMessageService> msgService;
  rv = GetMessageServiceFromURI(resourceURI, getter_AddRefs(msgService));
  NS_ENSURE_SUCCESS(rv, rv);

  // Check if the message is a feed message, regardless of folder.
  uint32_t flags;
  nsCOMPtr<nsIMsgDBHdr> msgHdr;
  rv = msgService->MessageURIToMsgHdr(resourceURI, getter_AddRefs(msgHdr));
  NS_ENSURE_SUCCESS(rv, rv);
  msgHdr->GetFlags(&flags);
  if (flags & nsMsgMessageFlags::FeedMsg) {
    *aIsRSSArticle = true;
    return rv;
  }

  nsCOMPtr<nsIMsgMailNewsUrl> mailnewsUrl = do_QueryInterface(aMsgURI, &rv);
  (void)mailnewsUrl;
  NS_ENSURE_SUCCESS(rv, rv);

  // get the folder and the server from the msghdr
  nsCOMPtr<nsIMsgFolder> folder;
  rv = msgHdr->GetFolder(getter_AddRefs(folder));
  if (NS_SUCCEEDED(rv) && folder) {
    nsCOMPtr<nsIMsgIncomingServer> server;
    folder->GetServer(getter_AddRefs(server));
    nsCOMPtr<nsIRssIncomingServer> rssServer = do_QueryInterface(server);

    if (rssServer) *aIsRSSArticle = true;
  }

  return rv;
}

nsresult NS_GetPersistentFile(const char* relPrefName, const char* absPrefName,
                              const char* dirServiceProp, bool& gotRelPref,
                              nsIFile** aFile, nsIPrefBranch* prefBranch) {
  NS_ENSURE_ARG_POINTER(aFile);
  *aFile = nullptr;
  NS_ENSURE_ARG(relPrefName);
  NS_ENSURE_ARG(absPrefName);
  gotRelPref = false;

  if (!prefBranch) {
    prefBranch = Preferences::GetRootBranch();
  }

  nsCOMPtr<nsIFile> localFile;

  // Get the relative first
  nsCOMPtr<nsIRelativeFilePref> relFilePref;
  prefBranch->GetComplexValue(relPrefName, NS_GET_IID(nsIRelativeFilePref),
                              getter_AddRefs(relFilePref));
  if (relFilePref) {
    relFilePref->GetFile(getter_AddRefs(localFile));
    NS_ASSERTION(localFile, "An nsIRelativeFilePref has no file.");
    if (localFile) gotRelPref = true;
  }

  // If not, get the old absolute
  if (!localFile) {
    prefBranch->GetComplexValue(absPrefName, NS_GET_IID(nsIFile),
                                getter_AddRefs(localFile));

    // If not, and given a dirServiceProp, use directory service.
    if (!localFile && dirServiceProp) {
      nsCOMPtr<nsIProperties> dirService =
          mozilla::components::Directory::Service();
      dirService->Get(dirServiceProp, NS_GET_IID(nsIFile),
                      getter_AddRefs(localFile));
      if (!localFile) return NS_ERROR_FAILURE;
    }
  }

  if (localFile) {
    localFile->Normalize();
    localFile.forget(aFile);
    return NS_OK;
  }

  return NS_ERROR_FAILURE;
}

nsresult NS_SetPersistentFile(const char* relPrefName, const char* absPrefName,
                              nsIFile* aFile, nsIPrefBranch* prefBranch) {
  NS_ENSURE_ARG(relPrefName);
  NS_ENSURE_ARG(absPrefName);
  NS_ENSURE_ARG(aFile);

  if (!prefBranch) {
    prefBranch = Preferences::GetRootBranch();
  }

  // Write the absolute for backwards compatibilty's sake.
  // Or, if aPath is on a different drive than the profile dir.
  nsresult rv =
      prefBranch->SetComplexValue(absPrefName, NS_GET_IID(nsIFile), aFile);

  // Write the relative path.
  nsCOMPtr<nsIRelativeFilePref> relFilePref = new nsRelativeFilePref();
  (void)relFilePref->SetFile(aFile);
  (void)relFilePref->SetRelativeToKey(
      nsLiteralCString(NS_APP_USER_PROFILE_50_DIR));

  nsresult rv2 = prefBranch->SetComplexValue(
      relPrefName, NS_GET_IID(nsIRelativeFilePref), relFilePref);
  if (NS_FAILED(rv2) && NS_SUCCEEDED(rv))
    prefBranch->ClearUserPref(relPrefName);

  return rv;
}

nsresult NS_GetLocalizedUnicharPreferenceWithDefault(const char* prefName,
                                                     const nsAString& defValue,
                                                     nsAString& prefValue) {
  NS_ENSURE_ARG(prefName);

  nsCOMPtr<nsIPrefLocalizedString> str;
  nsresult rv = Preferences::GetComplex(
      prefName, NS_GET_IID(nsIPrefLocalizedString), getter_AddRefs(str));
  if (NS_SUCCEEDED(rv)) {
    nsString tmpValue;
    str->ToString(getter_Copies(tmpValue));
    prefValue.Assign(tmpValue);
  } else
    prefValue = defValue;
  return NS_OK;
}

nsresult NS_GetLocalizedUnicharPreference(const char* prefName,
                                          nsAString& prefValue) {
  NS_ENSURE_ARG_POINTER(prefName);

  nsCOMPtr<nsIPrefLocalizedString> str;
  nsresult rv = Preferences::GetComplex(
      prefName, NS_GET_IID(nsIPrefLocalizedString), getter_AddRefs(str));
  NS_ENSURE_SUCCESS(rv, rv);

  nsString tmpValue;
  str->ToString(getter_Copies(tmpValue));
  prefValue.Assign(tmpValue);
  return NS_OK;
}

void PRTime2Seconds(PRTime prTime, uint32_t* seconds) {
  *seconds = (uint32_t)(prTime / PR_USEC_PER_SEC);
}

void PRTime2Seconds(PRTime prTime, int32_t* seconds) {
  *seconds = (int32_t)(prTime / PR_USEC_PER_SEC);
}

void Seconds2PRTime(uint32_t seconds, PRTime* prTime) {
  *prTime = (PRTime)seconds * PR_USEC_PER_SEC;
}

bool PRTimeFitsInSeconds(PRTime prTime) {
  return prTime >= 0 && prTime / PR_USEC_PER_SEC <= UINT32_MAX;
}

nsresult GetSummaryFileLocation(nsIFile* fileLocation,
                                nsIFile** summaryLocation) {
  nsresult rv;
  nsCOMPtr<nsIFile> newSummaryLocation = new nsLocalFile();
  rv = newSummaryLocation->InitWithFile(fileLocation);
  NS_ENSURE_SUCCESS(rv, rv);

  nsString fileName;
  rv = newSummaryLocation->GetLeafName(fileName);
  if (NS_FAILED(rv)) return rv;

  fileName.AppendLiteral(SUMMARY_SUFFIX);
  rv = newSummaryLocation->SetLeafName(fileName);
  NS_ENSURE_SUCCESS(rv, rv);

  newSummaryLocation.forget(summaryLocation);
  return NS_OK;
}

// Gets a special directory and appends the supplied file name onto it.
[[nodiscard]] nsresult GetSpecialDirectoryWithFileName(
    const char* specialDirName, const char* fileName, nsIFile** result) {
  nsresult rv = NS_GetSpecialDirectory(specialDirName, result);
  NS_ENSURE_SUCCESS(rv, rv);

  rv = (*result)->AppendNative(nsDependentCString(fileName));
  if (NS_FAILED(rv)) {
    NS_RELEASE(*result);
  }
  return rv;
}

// Cleans up temp files with matching names
nsresult MsgCleanupTempFiles(const char* fileName, const char* extension) {
  nsCOMPtr<nsIFile> tmpFile;
  nsCString rootName(fileName);
  rootName.Append('.');
  rootName.Append(extension);
  nsresult rv = GetSpecialDirectoryWithFileName(NS_OS_TEMP_DIR, rootName.get(),
                                                getter_AddRefs(tmpFile));

  NS_ENSURE_SUCCESS(rv, rv);
  int index = 1;
  bool exists;
  do {
    tmpFile->Exists(&exists);
    if (exists) {
      tmpFile->Remove(false);
      nsCString leafName(fileName);
      leafName.Append('-');
      leafName.AppendInt(index);
      leafName.Append('.');
      leafName.Append(extension);
      // start with "Picture-1.jpg" after "Picture.jpg" exists
      tmpFile->SetNativeLeafName(leafName);
    }
  } while (exists && index++ < 10000);
  return NS_OK;
}

nsresult MsgNewBufferedFileOutputStream(nsIOutputStream** aResult,
                                        nsIFile* aFile, int32_t aIOFlags,
                                        int32_t aPerm) {
  nsCOMPtr<nsIOutputStream> stream;
  nsresult rv = NS_NewLocalFileOutputStream(getter_AddRefs(stream), aFile,
                                            aIOFlags, aPerm);
  if (NS_SUCCEEDED(rv))
    rv = NS_NewBufferedOutputStream(aResult, stream.forget(),
                                    FILE_IO_BUFFER_SIZE);
  return rv;
}

nsresult MsgNewSafeBufferedFileOutputStream(nsIOutputStream** aResult,
                                            nsIFile* aFile, int32_t aIOFlags,
                                            int32_t aPerm) {
  nsCOMPtr<nsIOutputStream> stream;
  nsresult rv = NS_NewSafeLocalFileOutputStream(getter_AddRefs(stream), aFile,
                                                aIOFlags, aPerm);
  if (NS_SUCCEEDED(rv))
    rv = NS_NewBufferedOutputStream(aResult, stream.forget(),
                                    FILE_IO_BUFFER_SIZE);
  return rv;
}

bool MsgFindKeyword(const nsACString& keyword, nsCString& keywords,
                    int32_t* aStartOfKeyword, int32_t* aLength) {
// nsTString_CharT::Find(const nsCString& aString,
//                       bool aIgnoreCase=false,
//                       int32_t aOffset=0,
//                       int32_t aCount=-1 ) const;
#define FIND_KEYWORD(keywords, keyword, offset) \
  ((keywords).Find((keyword), (offset)))
  // 'keyword' is the single keyword we're looking for
  // 'keywords' is a space delimited list of keywords to be searched,
  // which may be just a single keyword or even be empty
  const int32_t kKeywordLen = keyword.Length();
  const char* start = keywords.BeginReading();
  const char* end = keywords.EndReading();
  *aStartOfKeyword = FIND_KEYWORD(keywords, keyword, 0);
  while (*aStartOfKeyword >= 0) {
    const char* matchStart = start + *aStartOfKeyword;
    const char* matchEnd = matchStart + kKeywordLen;
    // For a real match, matchStart must be the start of keywords or preceded
    // by a space and matchEnd must be the end of keywords or point to a space.
    if ((matchStart == start || *(matchStart - 1) == ' ') &&
        (matchEnd == end || *matchEnd == ' ')) {
      *aLength = kKeywordLen;
      return true;
    }
    *aStartOfKeyword =
        FIND_KEYWORD(keywords, keyword, *aStartOfKeyword + kKeywordLen);
  }

  *aLength = 0;
  return false;
#undef FIND_KEYWORD
}

bool MsgHostDomainIsTrusted(nsCString& host, nsCString& trustedMailDomains) {
  const char* end;
  uint32_t hostLen, domainLen;
  bool domainIsTrusted = false;

  const char* domain = trustedMailDomains.BeginReading();
  const char* domainEnd = trustedMailDomains.EndReading();
  const char* hostStart = host.BeginReading();
  hostLen = host.Length();

  do {
    // skip any whitespace
    while (*domain == ' ' || *domain == '\t') ++domain;

    // find end of this domain in the string
    end = strchr(domain, ',');
    if (!end) end = domainEnd;

    // to see if the hostname is in the domain, check if the domain
    // matches the end of the hostname.
    domainLen = end - domain;
    if (domainLen && hostLen >= domainLen) {
      const char* hostTail = hostStart + hostLen - domainLen;
      if (PL_strncasecmp(domain, hostTail, domainLen) == 0) {
        // now, make sure either that the hostname is a direct match or
        // that the hostname begins with a dot.
        if (hostLen == domainLen || *hostTail == '.' ||
            *(hostTail - 1) == '.') {
          domainIsTrusted = true;
          break;
        }
      }
    }

    domain = end + 1;
  } while (*end);
  return domainIsTrusted;
}

void MsgStripQuotedPrintable(nsCString& aSrc) {
  // decode quoted printable text in place

  if (aSrc.IsEmpty()) return;

  char* src = aSrc.BeginWriting();
  char* dest = src;
  int srcIdx = 0, destIdx = 0;

  while (src[srcIdx] != 0) {
    // Decode sequence of '=XY' into a character with code XY.
    if (src[srcIdx] == '=') {
      if (MsgIsHex((const char*)src + srcIdx + 1, 2)) {
        // If we got here, we successfully decoded a quoted printable sequence,
        // so bump each pointer past it and move on to the next char.
        dest[destIdx++] = MsgUnhex((const char*)src + srcIdx + 1, 2);
        srcIdx += 3;
      } else {
        // If first char after '=' isn't hex check if it's a normal char
        // or a soft line break. If it's a soft line break, eat the
        // CR/LF/CRLF.
        if (src[srcIdx + 1] == '\r' || src[srcIdx + 1] == '\n') {
          srcIdx++;  // soft line break, ignore the '=';
          if (src[srcIdx] == '\r' || src[srcIdx] == '\n') {
            srcIdx++;
            if (src[srcIdx] == '\n') srcIdx++;
          }
        } else  // The first or second char after '=' isn't hex, just copy the
                // '='.
        {
          dest[destIdx++] = src[srcIdx++];
        }
        continue;
      }
    } else
      dest[destIdx++] = src[srcIdx++];
  }

  dest[destIdx] = src[srcIdx];  // null terminate
  aSrc.SetLength(destIdx);
}

nsresult MsgEscapeString(const nsACString& aStr, uint32_t aType,
                         nsACString& aResult) {
  nsCOMPtr<nsINetUtil> nu = mozilla::components::IO::Service();
  return nu->EscapeString(aStr, aType, aResult);
}

nsresult MsgUnescapeString(const nsACString& aStr, uint32_t aFlags,
                           nsACString& aResult) {
  nsCOMPtr<nsINetUtil> nu = mozilla::components::IO::Service();
  return nu->UnescapeString(aStr, aFlags, aResult);
}

nsresult MsgEscapeURL(const nsACString& aStr, uint32_t aFlags,
                      nsACString& aResult) {
  nsCOMPtr<nsINetUtil> nu = mozilla::components::IO::Service();
  return nu->EscapeURL(aStr, aFlags, aResult);
}

nsresult MsgGetHeadersFromKeys(nsIMsgDatabase* aDB,
                               const nsTArray<nsMsgKey>& aMsgKeys,
                               nsTArray<RefPtr<nsIMsgDBHdr>>& aHeaders) {
  NS_ENSURE_ARG_POINTER(aDB);
  aHeaders.Clear();
  aHeaders.SetCapacity(aMsgKeys.Length());

  for (auto key : aMsgKeys) {
    // This function silently skips when the key is not found. This is an
    // expected case.
    bool hasKey;
    nsresult rv = aDB->ContainsKey(key, &hasKey);
    NS_ENSURE_SUCCESS(rv, rv);
    if (hasKey) {
      nsCOMPtr<nsIMsgDBHdr> msgHdr;
      rv = aDB->GetMsgHdrForKey(key, getter_AddRefs(msgHdr));
      NS_ENSURE_SUCCESS(rv, rv);
      NS_ENSURE_TRUE(msgHdr, NS_MSG_MESSAGE_NOT_FOUND);
      aHeaders.AppendElement(msgHdr);
    }
  }
  return NS_OK;
}

mozilla::Result<nsTArray<nsMsgKey>, nsresult> MsgGetKeysFromHdrs(
    nsTArray<RefPtr<nsIMsgDBHdr>> const& hdrs) {
  nsTArray<nsMsgKey> keys(hdrs.Length());
  for (nsIMsgDBHdr* hdr : hdrs) {
    nsMsgKey key;
    MOZ_TRY(hdr->GetMessageKey(&key));
    if (key == nsMsgKey_None) {
      return Err(NS_ERROR_UNEXPECTED);
    }
    keys.AppendElement(key);
  }
  return keys;
}

PRTime MsgConvertAgeInDaysToCutoffDate(int32_t ageInDays) {
  PRTime now = PR_Now();

  return now - PR_USEC_PER_DAY * ageInDays;
}

nsresult MsgTermListToString(
    nsTArray<RefPtr<nsIMsgSearchTerm>> const& aTermList,
    nsCString& aOutString) {
  nsresult rv = NS_OK;
  for (nsIMsgSearchTerm* term : aTermList) {
    nsAutoCString stream;

    if (aOutString.Length() > 1) aOutString += ' ';

    bool booleanAnd;
    bool matchAll;
    term->GetBooleanAnd(&booleanAnd);
    term->GetMatchAll(&matchAll);
    if (matchAll) {
      aOutString += "ALL";
      continue;
    } else if (booleanAnd)
      aOutString += "AND (";
    else
      aOutString += "OR (";

    rv = term->GetTermAsString(stream);
    NS_ENSURE_SUCCESS(rv, rv);

    aOutString += stream;
    aOutString += ')';
  }
  return rv;
}

nsresult MsgSearchHasOnlyVirtualFolderTerms(nsIMsgSearchSession* session,
                                            nsIMsgFolder* virtualFolder,
                                            bool* result) {
  NS_ENSURE_ARG_POINTER(session);
  NS_ENSURE_ARG_POINTER(virtualFolder);
  NS_ENSURE_ARG_POINTER(result);

  nsCOMPtr<nsIMsgDatabase> virtDatabase;
  nsCOMPtr<nsIDBFolderInfo> dbFolderInfo;
  nsresult rv = virtualFolder->GetDBFolderInfoAndDB(
      getter_AddRefs(dbFolderInfo), getter_AddRefs(virtDatabase));
  NS_ENSURE_SUCCESS(rv, rv);

  nsCString folderTerms;
  dbFolderInfo->GetCharProperty("searchStr", folderTerms);
  nsTArray<RefPtr<nsIMsgSearchTerm>> searchTerms;
  rv = session->GetSearchTerms(searchTerms);
  NS_ENSURE_SUCCESS(rv, rv);
  nsCString sessionTerms;
  rv = MsgTermListToString(searchTerms, sessionTerms);
  NS_ENSURE_SUCCESS(rv, rv);

  // Trim off the initial AND/OR, which is irrelevant and inconsistent between
  // what SearchSpec.sys.mjs generates, and what's in virtualFolders.dat.
  sessionTerms.Cut(0, StringBeginsWith(sessionTerms, "AND"_ns) ? 3 : 2);
  folderTerms.Cut(0, StringBeginsWith(folderTerms, "AND"_ns) ? 3 : 2);

  *result = sessionTerms.Equals(folderTerms);
  return NS_OK;
}

uint64_t ParseUint64Str(const char* str) {
#ifdef XP_WIN
  {
    char* endPtr;
    return _strtoui64(str, &endPtr, 10);
  }
#else
  return strtoull(str, nullptr, 10);
#endif
}

uint64_t MsgUnhex(const char* aHexString, size_t aNumChars) {
  // Large numbers will not fit into uint64_t.
  NS_ASSERTION(aNumChars <= 16, "Hex literal too long to convert!");

  uint64_t result = 0;
  for (size_t i = 0; i < aNumChars; i++) {
    unsigned char c = aHexString[i];
    uint8_t digit;
    if ((c >= '0') && (c <= '9'))
      digit = (c - '0');
    else if ((c >= 'a') && (c <= 'f'))
      digit = ((c - 'a') + 10);
    else if ((c >= 'A') && (c <= 'F'))
      digit = ((c - 'A') + 10);
    else
      break;

    result = (result << 4) | digit;
  }

  return result;
}

bool MsgIsHex(const char* aHexString, size_t aNumChars) {
  for (size_t i = 0; i < aNumChars; i++) {
    if (!isxdigit(aHexString[i])) return false;
  }
  return true;
}

nsresult MsgStreamMsgHeaders(nsIInputStream* aInputStream,
                             nsIStreamListener* aConsumer) {
  mozilla::UniquePtr<nsLineBuffer<char>> lineBuffer(new nsLineBuffer<char>);

  nsresult rv;

  nsAutoCString msgHeaders;
  nsAutoCString curLine;

  bool more = true;

  // We want to NS_ReadLine until we get to a blank line (the end of the
  // headers)
  while (more) {
    rv = NS_ReadLine(aInputStream, lineBuffer.get(), curLine, &more);
    NS_ENSURE_SUCCESS(rv, rv);
    if (curLine.IsEmpty()) break;
    msgHeaders.Append(curLine);
    msgHeaders.AppendLiteral("\r\n");
  }
  lineBuffer.reset();
  nsCOMPtr<nsIStringInputStream> hdrsStream =
      do_CreateInstance("@mozilla.org/io/string-input-stream;1", &rv);
  NS_ENSURE_SUCCESS(rv, rv);
  hdrsStream->SetByteStringData(msgHeaders);

  nsCOMPtr<nsIInputStreamPump> pump;
  rv = NS_NewInputStreamPump(getter_AddRefs(pump), hdrsStream.forget());
  NS_ENSURE_SUCCESS(rv, rv);

  return pump->AsyncRead(aConsumer);
}

/*
 * Converts a buffer to plain text. Some conversions may
 * or may not work with certain end charsets which is why we
 * need that as an argument to the function. If charset is
 * unknown or deemed of no importance NULL could be passed.
 */
nsresult ConvertBufToPlainText(nsString& aConBuf, bool formatFlowed,
                               bool formatOutput, bool disallowBreaks) {
  if (aConBuf.IsEmpty()) return NS_OK;

  int32_t wrapWidth = Preferences::GetInt("mailnews.wraplength", 72);
  // Let sanity reign!
  if (wrapWidth == 0 || wrapWidth > 990)
    wrapWidth = 990;
  else if (wrapWidth < 10)
    wrapWidth = 10;

  uint32_t converterFlags = nsIDocumentEncoder::OutputPersistNBSP;
  if (formatFlowed) converterFlags |= nsIDocumentEncoder::OutputFormatFlowed;
  if (formatOutput) converterFlags |= nsIDocumentEncoder::OutputFormatted;
  if (disallowBreaks)
    converterFlags |= nsIDocumentEncoder::OutputDisallowLineBreaking;

  nsCOMPtr<nsIParserUtils> utils = do_GetService(NS_PARSERUTILS_CONTRACTID);
  return utils->ConvertToPlainText(aConBuf, converterFlags, wrapWidth, aConBuf);
}

nsMsgKey msgKeyFromInt(uint32_t aValue) { return aValue; }

nsMsgKey msgKeyFromInt(uint64_t aValue) {
  NS_ASSERTION(aValue <= PR_UINT32_MAX, "Msg key value too big!");
  return aValue;
}

uint32_t msgKeyToInt(nsMsgKey aMsgKey) { return (uint32_t)aMsgKey; }

// Helper function to extract a query qualifier.
nsCString MsgExtractQueryPart(const nsACString& spec,
                              const char* queryToExtract) {
  nsCString queryPart;
  int32_t queryIndex = PromiseFlatCString(spec).Find(queryToExtract);
  if (queryIndex == kNotFound) return queryPart;

  int32_t queryEnd = spec.FindChar('&', queryIndex + 1);
  if (queryEnd == kNotFound) queryEnd = spec.FindChar('?', queryIndex + 1);
  if (queryEnd == kNotFound) {
    // Nothing follows, so return from where the query qualifier started.
    queryPart.Assign(Substring(spec, queryIndex));
  } else {
    // Return the substring that represents the query qualifier.
    queryPart.Assign(Substring(spec, queryIndex, queryEnd - queryIndex));
  }
  return queryPart;
}

// Helper function to remove query part from URL spec or path.
void MsgRemoveQueryPart(nsCString& aSpec) {
  // Sadly the query part can have different forms, these were seen
  // "in the wild", even with two ?:
  // /;section=2?part=1.2&filename=A01.JPG
  // ?section=2?part=1.2&filename=A01.JPG&type=image/jpeg&filename=A01.JPG
  // ?header=quotebody/;section=2.2?part=1.2.2&filename=lijbmghmkilicioj.png
  // ?part=1.2&type=image/jpeg&filename=IMG_C0030.jpg
  // ?header=quotebody&part=1.2&filename=lijbmghmkilicioj.png

  // Truncate path at the first of /; or ?
  int32_t ind = aSpec.FindChar('?');
  if (ind != kNotFound) aSpec.SetLength(ind);
  ind = aSpec.Find("/;");
  if (ind != kNotFound) aSpec.SetLength(ind);
}

bool MsgPartUrlNeedsAttachmentDisposition(nsIURI* aUrl) {
  nsAutoCString query;
  if (NS_FAILED(aUrl->GetQuery(query))) {
    return false;
  }

  mozilla::URLParams params;
  params.ParseInput(query);
  if (!params.Has("part"_ns)) {
    return false;
  }

  // The parameters may be escaped, so compare the parsed values rather than
  // searching the spec.
  nsAutoCString type;
  params.Get("type"_ns, type);
  return !type.LowerCaseEqualsLiteral("message/rfc822") &&
         !type.LowerCaseEqualsLiteral("application/x-message-display") &&
         !type.LowerCaseEqualsLiteral("application/pdf");
}

// Perform C-style string escaping.
// e.g. "foo\r\n" => "foo\\r\\n"
// (See also CEscape(), in protobuf, for similar function).
// maxLen can be set to truncate overlong strings (default is SIZE_MAX).
// E.g.
// CEscapeString("foo\r\n") => "foo\\r\\n"
// CEscapeString("foo\r\n", 5) => "fo..."
nsCString CEscapeString(nsACString const& s, size_t maxLen) {
  nsCString out;
  for (size_t i = 0; i < s.Length() && out.Length() < maxLen; ++i) {
    char c = s[i];
    switch (c) {
      case '\a':
        out += "\\a";
        break;
      case '\b':
        out += "\\b";
        break;
      case '\f':
        out += "\\f";
        break;
      case '\n':
        out += "\\n";
        break;
      case '\r':
        out += "\\r";
        break;
      case '\t':
        out += "\\t";
        break;
      case '\v':
        out += "\\v";
        break;
      default:
        if (c < ' ' || c & 0x80) {
          out.AppendPrintf("\\x%02x", (uint8_t)c);
        } else {
          out += c;
        }
        break;
    }
  }

  if (maxLen < 3) {
    maxLen = 3;
  }
  if (out.Length() > maxLen - 3) {
    out.SetLength(maxLen - 3);
    out.AppendLiteral("...");
  }
  return out;
}

nsresult SyncCopyStream(nsIInputStream* src, nsIOutputStream* dest,
                        uint64_t& bytesCopied, size_t bufSize) {
  mozilla::Buffer<char> buf(bufSize);
  nsresult rv;

  bytesCopied = 0;
  while (1) {
    uint32_t numRead;
    rv = src->Read(buf.Elements(), buf.Length(), &numRead);
    NS_ENSURE_SUCCESS(rv, rv);
    if (numRead == 0) {
      break;  // EOF.
    }
    uint32_t pos = 0;
    while (pos < numRead) {
      uint32_t n;
      rv = dest->Write(&buf[pos], numRead - pos, &n);
      NS_ENSURE_SUCCESS(rv, rv);
      pos += n;
      bytesCopied += n;
    }
  }
  return NS_OK;
}

nsresult SyncWriteAll(nsIOutputStream* dest, const char* data, uint32_t count) {
  while (count > 0) {
    uint32_t n;
    nsresult rv = dest->Write(data, count, &n);
    NS_ENSURE_SUCCESS(rv, rv);
    count -= n;
    data += n;
  }
  return NS_OK;
}

// Used for "@mozilla.org/network/sync-stream-listener;1".
already_AddRefed<nsIStreamListener> SyncStreamListenerCreate() {
  MOZ_ASSERT(NS_IsMainThread());

  nsCOMPtr<nsIStreamListener> listener;
  nsCOMPtr<nsIInputStream> stream;
  nsresult rv = NS_NewSyncStreamListener(getter_AddRefs(listener),
                                         getter_AddRefs(stream));
  NS_ENSURE_SUCCESS(rv, nullptr);
  return listener.forget();
}

// Determine if folder1 and folder2 reside on the same server
nsresult IsOnSameServer(nsIMsgFolder* folder1, nsIMsgFolder* folder2,
                        bool* sameServer) {
  NS_ENSURE_ARG_POINTER(folder1);
  NS_ENSURE_ARG_POINTER(folder2);
  NS_ENSURE_ARG_POINTER(sameServer);

  nsCOMPtr<nsIMsgIncomingServer> server1;
  nsresult rv = folder1->GetServer(getter_AddRefs(server1));
  NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

  nsCOMPtr<nsIMsgIncomingServer> server2;
  rv = folder2->GetServer(getter_AddRefs(server2));
  NS_ENSURE_SUCCESS(rv, NS_MSG_INVALID_OR_MISSING_SERVER);

  NS_ENSURE_TRUE(server2, NS_ERROR_NULL_POINTER);
  return server2->Equals(server1, sameServer);
}

nsresult GetOrCreateCompactionDir(nsIFile* srcFile, nsIFile** tempDir) {
  nsCOMPtr<nsIFile> path;
  srcFile->Clone(getter_AddRefs(path));

  // Files/dirs with a leading '.' are not treated as folders - see
  // nsMsgLocalStoreUtils::nsShouldIgnoreFile().
  nsresult rv = path->SetLeafName(u".compact-temp"_ns);
  NS_ENSURE_SUCCESS(rv, rv);

  rv = path->Create(nsIFile::DIRECTORY_TYPE, 0755, true);  // skipAncestors=true
  if (rv == NS_ERROR_FILE_ALREADY_EXISTS) {
    // OK if it already exists, but make sure it's a directory.
    bool isDir;
    rv = path->IsDirectory(&isDir);
    NS_ENSURE_SUCCESS(rv, rv);
    if (!isDir) {
      rv = NS_ERROR_FILE_NOT_DIRECTORY;
    }
  }
  NS_ENSURE_SUCCESS(rv, rv);

  path.forget(tempDir);
  return NS_OK;
}

nsString EncodeFilename(nsACString const& str) {
  // Escape any characters we can't use in filenames.
  // All the chars we want to escape are 7-bit so we can safely treat the
  // UTF-8 string as if it were ASCII - all multi-byte sequences will just
  // pass through untouched.
  // Also escape '%' to simplify decoding rules.
  //
  // Assorted guidelines:
  // https://en.wikipedia.org/wiki/Filename#Reserved_characters_and_words
  // https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file
  //
  // See also the folders-with-special-characters bug:
  // https://bugzilla.mozilla.org/show_bug.cgi?id=124287

  nsCString out = PercentEncode(str, [](char c) -> bool {
    static const nsLiteralCString badChars("%<>:\"/\\|?*");

// Some platforms (such as Linux AArch64) interpret `char` as unsigned, and will
// emit a warning if we try doing a `>= 0` comparison on them. We build with
// warnings as failures, so such warnings will cause builds to fail.
#if CHAR_MIN < 0
    bool in_range = (c >= 0x00 && c < 0x20);
#else
    bool in_range = c < 0x20;
#endif

    return (in_range || badChars.Contains(c));
  });

  // Filenames we can't use on windows (even with extensions).
  // Don't worry about device names ("CLOCK$" et al) - only a problem on DOS.
  // See also nsLocalFile::CheckForReservedFileName(), which has a similar
  // list (but is only included in windows builds).
  static const nsLiteralCString forbiddenNames[] = {
      "CON"_ns, "PRN"_ns, "AUX"_ns, "NUL"_ns, "COM1"_ns, "COM2"_ns, "COM3"_ns,
      "COM4"_ns, "COM5"_ns, "COM6"_ns, "COM7"_ns, "COM8"_ns, "COM9"_ns,
      // COM^1, COM^2, COM^3 (digit superscripts in Latin-1 range):
      "COM\u00B9"_ns, "COM\u00B2"_ns, "COM\u00B3"_ns, "LPT1"_ns, "LPT2"_ns,
      "LPT3"_ns, "LPT4"_ns, "LPT5"_ns, "LPT6"_ns, "LPT7"_ns, "LPT8"_ns,
      "LPT9"_ns,
      // LPT^1, LPT^2, LPT^3 (digit superscripts in Latin-1 range):
      "LPT\u00B9"_ns, "LPT\u00B2"_ns, "LPT\u00B3"_ns};

  for (const nsLiteralCString& forbidden : forbiddenNames) {
    if (StringBeginsWith(out, forbidden,
                         nsCaseInsensitiveUTF8StringComparator)) {
      size_t n = forbidden.Length();
      // Not forbidden if part of a larger string, unless the rest is a
      // file extension (in which case we'll encode filename but leave the
      // extension).
      if (out.Length() == n || out.CharAt(n) == '.') {
        auto safeName =
            PercentEncode(forbidden, [](char c) -> bool { return true; });
        out = safeName + Substring(out, n);
        break;
      }
    }
  }

  // NOTE:
  // It might be good to encode a leading/trailing ' ' or '.' char in the
  // filename.It's not a problem at the filesystem level, but the Windows shell
  // tends to not like it. See:
  // https://learn.microsoft.com/en-us/troubleshoot/windows-client/shell-experience/file-folder-name-whitespace-characters

  // Return UTF-16 since most of our file functions work with that.
  return NS_ConvertUTF8toUTF16(out);
}

nsCString DecodeFilename(nsAString const& filename) {
  nsCString out = NS_ConvertUTF16toUTF8(filename);
  // NS_UnescapeURL() does generic percent-decoding, not just for URLs.
  NS_UnescapeURL(out);
  return out;
}

nsTArray<nsCString> ParseIdentificationFields(nsACString const& header) {
  nsTArray<nsCString> out;
  // TODO: implement a proper parser?
  // This adhoc mess should be fine for most cases, but we're not exactly
  // following RFC5322 in exact detail here...
  // Noting that we also have to account for real-world messiness.
  // See also nsMsgHdr::GetNextReference().

  nsAutoCString h(header);
  h.ReplaceChar("\r\n\t", ' ');
  for (auto part : h.Split(' ')) {
    nsAutoCString s(part);

    s.Trim(" ");  // Trim WSP.

    // Strip (optional) angle brackets.
    size_t len = s.Length();
    if (len >= 2 && s[0] == '<' && s[len - 1] == '>') {
      s = Substring(s, 1, len - 2);
    }

    if (!s.IsEmpty()) {
      out.AppendElement(s);
    }
  }
  return out;
}

nsresult LocalizeMessage(mozilla::intl::Localization* l10n,
                         nsACString const& id,
                         nsTArray<std::pair<nsCString, nsCString>> const& args,
                         nsACString& message) {
  nsTArray<intl::FluentArg> l10nArgs(args.Length());
  for (auto&& [key, value] : args) {
    l10nArgs.AppendElement(intl::FluentArg(key, value));
  }

  ErrorResult error;
  l10n->FormatValueSync(id, l10nArgs, message, error);
  NS_ENSURE_TRUE(!error.Failed(), error.StealNSResult());
  return NS_OK;
}

nsTArray<nsCString> StringFields(nsACString const& s) {
  auto isSpace = [](char c) -> bool {
    // ASCII whitespace is: SPACE, TAB, LF, FF, CR
    return c == ' ' || c == '\t' || c == '\n' || c == '\f' || c == '\r';
  };

  nsTArray<nsCString> out;
  auto it = s.BeginReading();
  auto end = s.EndReading();
  while (it != end) {
    // Skip whitespace.
    while (it != end && isSpace(*it)) {
      ++it;
    }
    // Collect non-whitespace.
    auto field = it;
    while (it != end && !isSpace(*it)) {
      ++it;
    }
    if (field != it) {
      out.AppendElement(mozilla::Span<const char>(field, it));
    }
  }
  return out;
}

nsresult MsgNewStandardURL(const nsACString& aSpec, nsIURL** aURL,
                           int32_t aDefaultPort) {
  NS_ENSURE_ARG_POINTER(aURL);

  nsCOMPtr<nsIURL> url;
  MOZ_TRY(NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
              .Apply(&nsIStandardURLMutator::Init,
                     nsIStandardURL::URLTYPE_STANDARD, aDefaultPort,
                     PromiseFlatCString(aSpec), nullptr, nullptr, nullptr)
              .Finalize(url));
  url.forget(aURL);
  return NS_OK;
}

nsresult ParseDodgyQueryURI(const char* uriString, nsIURI** outURI) {
  NS_ENSURE_ARG(uriString);
  NS_ENSURE_ARG_POINTER(outURI);
  *outURI = nullptr;

  nsCOMPtr<nsIURI> uri;
  MOZ_TRY(NS_NewURI(getter_AddRefs(uri), uriString));
  return RepairDodgyQueryURI(uri, outURI);
}

nsresult RepairDodgyQueryURI(nsIURI* inURI, nsIURI** outURI) {
  NS_ENSURE_ARG(inURI);
  NS_ENSURE_ARG_POINTER(outURI);
  *outURI = nullptr;

  nsCString query;
  MOZ_TRY(inURI->GetQuery(query));
  nsCString ref;
  MOZ_TRY(inURI->GetRef(ref));

  if (query.IsEmpty()) {
    int32_t q = ref.FindChar('?');
    if (q != kNotFound) {
      query = Substring(ref, q + 1);
      ref.Cut(q, ref.Length() - q);

      return NS_MutateURI(inURI).SetQuery(query).SetRef(ref).Finalize(outURI);
    }
  }

  NS_ADDREF(*outURI = inURI);
  return NS_OK;
}

mozilla::Result<nsCString, nsresult> GetFolderContractId(
    const nsACString& url) {
  // Check that uri has an active scheme, in case this folder is from
  // an extension that is currently disabled or hasn't started up yet.
  const std::regex schemeRegex{R"(^([-+.\w]+):)"};
  std::smatch match;
  const std::string urlForRegex{url.BeginReading(), url.EndReading()};
  if (!std::regex_search(urlForRegex, match, schemeRegex)) {
    return mozilla::Err(NS_ERROR_UNEXPECTED);
  }

  // The scheme consists of the second capture group in the match regex (the
  // first group is the entire match).
  const nsAutoCString scheme{match[1].str().c_str()};
  nsAutoCString contractId;
  contractId.Assign("@mozilla.org/mail/folder-factory;1?name=");
  contractId.Append(scheme);
  return contractId;
}

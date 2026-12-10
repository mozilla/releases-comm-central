/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef COMM_MAILNEWS_BASE_SRC_NSMSGUTILS_H_
#define COMM_MAILNEWS_BASE_SRC_NSMSGUTILS_H_

#include "MailNewsTypes2.h"
#include "mozilla/Result.h"
#include "msgCore.h"
#include "nsEscape.h"
#include "nsIFile.h"
#include "nsILoadInfo.h"
#include "nsINetUtil.h"

class nsIPrefBranch;
class nsIMsgFolder;
class nsIMsgIncomingServer;
class nsIMsgUserFeedbackListener;
class nsIMsgMessageService;
class nsIOutputStream;
class nsIInputStream;
class nsIMsgDatabase;
class nsIStreamListener;
class nsIMsgSearchSession;
class nsIMsgSearchTerm;
class nsIURL;

namespace mozilla::intl {
class Localization;
}

#define FILE_IO_BUFFER_SIZE (16 * 1024)
#define MSGS_URL "chrome://messenger/locale/messenger.properties"

enum nsDateFormatSelectorComm : long {
  kDateFormatNone = 0,
  kDateFormatLong = 1,
  kDateFormatShort = 2,
  kDateFormatUnused = 3,
  kDateFormatWeekday = 4
};

// These are utility functions that can used throughout the mailnews code

nsresult GetMessageServiceContractIDForURI(const char* uri,
                                           nsCString& contractID);

nsresult GetMessageServiceFromURI(const nsACString& uri,
                                  nsIMsgMessageService** aMessageService);

nsresult GetMsgDBHdrFromURI(const nsACString& uri, nsIMsgDBHdr** msgHdr);

nsresult NS_MsgGetPriorityFromString(const char* const priority,
                                     nsMsgPriorityValue& outPriority);

nsresult NS_MsgGetPriorityValueString(const nsMsgPriorityValue p,
                                      nsACString& outValueString);

nsresult NS_MsgGetUntranslatedPriorityName(const nsMsgPriorityValue p,
                                           nsACString& outName);

[[nodiscard]] nsString NS_MsgHashIfNecessary(const nsACString& unsafeName);
[[nodiscard]] nsString NS_MsgHashIfNecessary(const nsAString& unsafeName);

nsresult FormatFileSize(int64_t size, bool useKB, nsAString& formattedSize);

/**
 * Given an escaped folder uri, return the path to folder in the user profile
 * directory.
 *
 * @param aFolderURI Escaped uri of folder we want the path to, without the
 * scheme
 * @param[out] aPathString result path string
 * @param aScheme scheme of the uri
 * @param[optional] aIsNewsFolder is this a news folder?
 */
nsresult NS_MsgCreatePathStringFromFolderURI(const char* aFolderURI,
                                             nsString& aPathString,
                                             bool aIsNewsFolder = false);

bool WeAreOffline();

// Find the server owning a folder URI without creating a folder object.
// Return null when the URI does not identify a configured server.
nsresult FindServerForFolderURI(const nsACString& folderURI,
                                nsIMsgIncomingServer** server);

// Get a folder by Uri, returning null if it doesn't exist (or if some
// error occurs). A missing folder is not considered an error.
nsresult FindFolder(const nsACString& aFolderURI, nsIMsgFolder** aFolder);

// Get a folder by Uri.
// A missing folder is considered to be an error.
// Returns a non-null folder if and only if result is NS_OK.
nsresult GetExistingFolder(const nsACString& aFolderURI,
                           nsIMsgFolder** aFolder);

/// Get an existing folder given its parent and its path within the parent.
///
/// This will return a non-null folder if and only if the folder exists.  To
/// decide if the folder exists, the given `folderPath` will be URI encoded and
/// will be appended to the given `parent` folder's URI. A non-null folder will
/// be returned if and only if the result is `NS_OK`.
nsresult GetExistingFolder(nsIMsgFolder* parent, const nsACString& folderPath,
                           nsIMsgFolder** folder);

// DEPRECATED (Bug 1679333): Use GetExistingFolder or CreateFolder instead.  Get
// a folder by Uri, creating it if it doesn't already exist.  An error is
// returned if a folder cannot be found or created.  Created folders will be
// 'dangling' folders (ie not connected to a parent).
nsresult GetOrCreateFolder(const nsACString& aFolderURI,
                           nsIMsgFolder** aFolder);

/// Create a new folder with the given name within the given parent.
///
/// This function will create a folder within the given parent folder with the
/// given name. Folders are identified internally using a URI, so the folder
/// name must be unique as a URI within the parent. This means that not only
/// must a folder with the given name not exist within the parent, it must also
/// be the case that the folder URI (which will include the URL encoded path of
/// the parent and the URL encoded name of the child) must be unique. If a
/// unique URI cannot be guaranteed, this function will return
/// `NS_MSG_FOLDER_EXISTS`.
nsresult CreateFolderAndCache(nsIMsgFolder* parentFolder,
                              const nsACString& folderName,
                              nsIMsgFolder** folder);

/**
 * Return the URI object for a folder on a server.
 */
nsresult FolderUri(nsIMsgFolder* folder, nsIURI** uri);

/// Create the root folder for a server and store it in the lookup cache.
nsresult CreateRootFolderAndCache(const nsACString& folderName,
                                  nsIMsgFolder** folder);

/// Return the path to a folder from the server root.
///
/// This returns a `/`-separated path to the folder as referenced from
/// the server root folder.
nsresult FolderPathInServer(nsIMsgFolder* folder, nsACString& path);

/// Tell the user about a folder-level failure.
///
/// `msgName` names a string in messenger.properties, which is formatted with
/// the folder's identity and the brand name. If supplied, `listener` can
/// handle the alert for this operation.
/// Alerts are also passed to nsIMsgMailSession.alertUser(), silently if
/// handled.
nsresult AlertFolderError(nsIMsgFolder* folder, const nsACString& msgName,
                          nsIMsgUserFeedbackListener* listener = nullptr);

/// Report a filesystem failure with the folder identity and error category.
nsresult AlertFolderError(nsIMsgFolder* folder, nsresult status,
                          nsIMsgUserFeedbackListener* listener = nullptr);

/// Tell the user that filters pointing at this folder have been updated to
/// follow it.
nsresult AlertFilterChanged(nsIMsgFolder* folder);

/// Report a failure to update or save filters for a moved folder tree.
nsresult AlertFilterUpdateFailed(nsIMsgFolder* folder, nsresult status);

/// Return true if `destination` is in Trash and `source` is not.
bool IsMoveIntoTrash(nsIMsgFolder* source, nsIMsgFolder* destination);

/// Tell the user that filters for `source` now use `destination`. If the move
/// puts the folder into Trash, tell the user that the filters are disabled.
nsresult AlertFilterDestinationChanged(nsIMsgFolder* source,
                                       nsIMsgFolder* destination);

nsresult NS_GetPersistentFile(const char* relPrefName, const char* absPrefName,
                              const char* dirServiceProp,  // Can be NULL
                              bool& gotRelPref, nsIFile** aFile,
                              nsIPrefBranch* prefBranch = nullptr);

nsresult NS_SetPersistentFile(const char* relPrefName, const char* absPrefName,
                              nsIFile* aFile,
                              nsIPrefBranch* prefBranch = nullptr);

nsresult NS_GetLocalizedUnicharPreferenceWithDefault(const char* prefName,
                                                     const nsAString& defValue,
                                                     nsAString& prefValue);

nsresult NS_GetLocalizedUnicharPreference(const char* prefName,
                                          nsAString& prefValue);

mozilla::Maybe<nsLiteralCString> StatusCodeToL10nId(nsresult aStatus);
nsresult FormatStatusMessage(nsresult aStatus, const nsAString& aHost,
                             nsAString& aRetVal);

// Set the Junk flag on the spam folder, creating it through its parent if
// needed. Remote folder creation may finish asynchronously.
nsresult GetOrCreateSpamFolder(const nsACString& uri);

// Returns true if the nsIURI is a message under an RSS account
nsresult IsRSSArticle(nsIURI* aMsgURI, bool* aIsRSSArticle);

// helper functions to convert a 64bits PRTime into a 32bits value (compatible
// time_t) and vice versa.
void PRTime2Seconds(PRTime prTime, uint32_t* seconds);
void PRTime2Seconds(PRTime prTime, int32_t* seconds);
void Seconds2PRTime(uint32_t seconds, PRTime* prTime);
// Whether a PRTime fits in the unsigned 32-bit seconds the message database
// stores dates as.
bool PRTimeFitsInSeconds(PRTime prTime);

// Appends the correct summary file extension onto the supplied fileLocation
// and returns it in summaryLocation.
// e.g. "foo/bar/folder" => "foo/bar/folder.msf"
nsresult GetSummaryFileLocation(nsIFile* fileLocation,
                                nsIFile** summaryLocation);

// Gets a special directory and appends the supplied file name onto it.
nsresult GetSpecialDirectoryWithFileName(const char* specialDirName,
                                         const char* fileName,
                                         nsIFile** result);

// cleanup temp files with the given filename and extension, including
// the consecutive -NNNN ones that we can find. If there are holes, e.g.,
// <filename>-1-10,12.<extension> exist, but <filename>-11.<extension> does not
// we'll clean up 1-10. If the leaks are common, I think the gaps will tend to
// be filled.
nsresult MsgCleanupTempFiles(const char* fileName, const char* extension);

// Automatically creates an output stream with a suitable buffer
nsresult MsgNewBufferedFileOutputStream(nsIOutputStream** aResult,
                                        nsIFile* aFile, int32_t aIOFlags = -1,
                                        int32_t aPerm = -1);

// Automatically creates an output stream with a suitable buffer, but write to a
// temporary file first, then rename to aFile
nsresult MsgNewSafeBufferedFileOutputStream(nsIOutputStream** aResult,
                                            nsIFile* aFile,
                                            int32_t aIOFlags = -1,
                                            int32_t aPerm = -1);

// fills in the position of the passed in keyword in the passed in keyword list
// and returns false if the keyword isn't present
bool MsgFindKeyword(const nsACString& keyword, nsCString& keywords,
                    int32_t* aStartOfKeyword, int32_t* aLength);

bool MsgHostDomainIsTrusted(nsCString& host, nsCString& trustedMailDomains);

void MsgStripQuotedPrintable(nsCString& aSrc);

/*
 * Utility functions that call functions from nsINetUtil
 */

nsresult MsgEscapeString(const nsACString& aStr, uint32_t aType,
                         nsACString& aResult);

nsresult MsgUnescapeString(const nsACString& aStr, uint32_t aFlags,
                           nsACString& aResult);

nsresult MsgEscapeURL(const nsACString& aStr, uint32_t aFlags,
                      nsACString& aResult);

/**
 * Copy aIn to aOut with diacritics stripped, so that "Paris" and "París"
 * compare equal. Precomposed characters are mapped to their base character,
 * combining marks are dropped, and letters with a single-character ASCII
 * fallback (ø, ł, đ, ...) are mapped to it. Letters whose fallback is more than
 * one character (æ, ß, ...) are left alone, since folding them would change the
 * length of the string. This is the same folding the Firefox find bar uses.
 */
void NS_MsgStripDiacritics(const nsAString& aIn, nsString& aOut);

/**
 * Given a message db and a set of keys, fetch the corresponding message
 * headers.
 * If a key cannot be found in the database, it will be ignored. So the
 * returned array may not correspond directly to the one passed in.
 */
nsresult MsgGetHeadersFromKeys(nsIMsgDatabase* aDB,
                               const nsTArray<nsMsgKey>& aMsgKeys,
                               nsTArray<RefPtr<nsIMsgDBHdr>>& aHeaders);

/**
 * Given a set of nsIMsgDBHdrs, return the corresponding array of nsMsgKeys.
 * The returned array will:
 *   1. Map directly to the header array passed in.
 *   2. NOT include nsMsgKey_None.
 * If these conditions cannot be met, the function will return an error.
 */
mozilla::Result<nsTArray<nsMsgKey>, nsresult> MsgGetKeysFromHdrs(
    nsTArray<RefPtr<nsIMsgDBHdr>> const& hdrs);

/**
 * Calculate a PRTime value used to determine if a date is XX
 * days ago. This is used by various retention setting algorithms.
 */
PRTime MsgConvertAgeInDaysToCutoffDate(int32_t ageInDays);

/**
 * Converts the passed in term list to its string representation.
 *
 * @param      aTermList    Array of nsIMsgSearchTerms
 * @param[out] aOutString   result representation of search terms.
 *
 */
nsresult MsgTermListToString(
    nsTArray<RefPtr<nsIMsgSearchTerm>> const& aTermList, nsCString& aOutString);

/**
 * Determines whether a search session searches with exactly the terms of a
 * virtual folder, rather than with those terms narrowed down by additional
 * ones, like the terms of a quick filter or of a mail view.
 *
 * @param      session        The search session.
 * @param      virtualFolder  The virtual folder.
 * @param[out] result         true if the session only uses the folder's terms.
 */
nsresult MsgSearchHasOnlyVirtualFolderTerms(nsIMsgSearchSession* session,
                                            nsIMsgFolder* virtualFolder,
                                            bool* result);

nsresult MsgStreamMsgHeaders(nsIInputStream* aInputStream,
                             nsIStreamListener* aConsumer);

/**
 * convert string to uint64_t
 *
 * @param str converted string
 * @returns   uint64_t value for success, 0 for parse failure
 */
uint64_t ParseUint64Str(const char* str);

/*
 * Converts a buffer to plain text. Some conversions may
 * or may not work with certain end charsets which is why we
 * need that as an argument to the function. If charset is
 * unknown or deemed of no importance NULL could be passed.
 * @param[in/out] aConBuf        Variable with the text to convert
 * @param         formatFlowed   Use format flowed?
 * @param         formatOutput   Reformat the output?
 & @param         disallowBreaks Disallow breaks when formatting
 */
nsresult ConvertBufToPlainText(nsString& aConBuf, bool formatFlowed,
                               bool formatOutput, bool disallowBreaks);

/**
 * Converts a hex string into an integer.
 * Processes up to aNumChars characters or the first non-hex char.
 * It is not an error if less than aNumChars valid hex digits are found.
 */
uint64_t MsgUnhex(const char* aHexString, size_t aNumChars);

/**
 * Checks if a string is a valid hex literal containing at least aNumChars
 * digits.
 */
bool MsgIsHex(const char* aHexString, size_t aNumChars);

/**
 * Convert an uint32_t to a nsMsgKey.
 * Currently they are mostly the same but we need to preserve the notion that
 * nsMsgKey is an opaque value that can't be treated as a generic integer
 * (except when storing it into the database). It enables type safety checks and
 * may prevent coding errors.
 */
nsMsgKey msgKeyFromInt(uint32_t aValue);

nsMsgKey msgKeyFromInt(uint64_t aValue);

uint32_t msgKeyToInt(nsMsgKey aMsgKey);

/**
 * Helper function to extract query part from URL spec.
 */
nsCString MsgExtractQueryPart(const nsACString& spec,
                              const char* queryToExtract);
/**
 * Helper function to remove query part from URL spec or path.
 */
void MsgRemoveQueryPart(nsCString& aSpec);

/**
 * Whether a channel for the given message part URL should get an attachment
 * content disposition, which forces docShell to open the part instead of
 * displaying it. Content types we have special handlers for are excluded.
 * The same logic exists in Pop3ProtocolHandler and NntpProtocolHandler, so if
 * you're changing this, update those too.
 */
bool MsgPartUrlNeedsAttachmentDisposition(nsIURI* aUrl);

/**
 * Helper macro for defining getter/setters. Ported from nsISupportsObsolete.h
 */
#define NS_IMPL_GETSET(clazz, attr, type, member) \
  NS_IMETHODIMP clazz::Get##attr(type* result) {  \
    NS_ENSURE_ARG_POINTER(result);                \
    *result = member;                             \
    return NS_OK;                                 \
  }                                               \
  NS_IMETHODIMP clazz::Set##attr(type aValue) {   \
    member = aValue;                              \
    return NS_OK;                                 \
  }

/**
 * Helper function for reporting an error, warning or informational message
 * to the Error Console. For flag constants see nsIScriptError.h.
 */
void MsgLogToConsole4(const nsAString& aErrorText, const nsCString& aFilename,
                      uint32_t aLinenumber, uint32_t aFlag);

/**
 * Perform C-style string escaping. E.g. "foo\r\n" => "foo\\r\\n"
 * This is primarily intended to ease debugging large strings.
 * CEscapeString("foo\r\n") => "foo\\r\\n"
 * CEscapeString("foo\r\n", 5) => "fo..."
 */
nsCString CEscapeString(nsACString const& s, size_t maxLen = SIZE_MAX);

/**
 * Synchronously copy the contents of src to dest, until EOF is encountered
 * or an error occurs.
 * The total number of bytes copied is returned in bytesCopied.
 */
nsresult SyncCopyStream(nsIInputStream* src, nsIOutputStream* dest,
                        uint64_t& bytesCopied,
                        size_t bufSize = FILE_IO_BUFFER_SIZE);

/**
 * Synchronously write data to the destination stream, returning only when
 * all the data is written or if an error occurs.
 * This is a helper function to handle the fact that nsIOutputStream.write()
 * isn't guaranteed to write out all the data passed in, and that multiple
 * calls might be required.
 */
nsresult SyncWriteAll(nsIOutputStream* dest, const char* data, uint32_t count);

// Used for "@mozilla.org/network/sync-stream-listener;1".
already_AddRefed<nsIStreamListener> SyncStreamListenerCreate();

nsresult IsOnSameServer(nsIMsgFolder* folder1, nsIMsgFolder* folder2,
                        bool* sameServer);

/**
 * Creates a temporary directory to use for folder compaction.
 * The directory will be created as a sibling of srcFile, with the intention
 * that they are both on the same filesystem, which is required for atomic file
 * renames (or at least as atomic as we can be guaranteed).
 * If the directory already exists, it'll be returned.
 */
nsresult GetOrCreateCompactionDir(nsIFile* srcFile, nsIFile** tempDir);

/**
 * Percent-encodes all characters in a string for which needsEncoding()
 * returns true.
 * For example:
 *
 *   PercentEncode("foo"_ns, [](char c) -> bool {return c == 'o';})
 *   => "f%6F%6F"
 */
template <typename CheckFn>
nsCString PercentEncode(nsACString const& in, CheckFn needsEncoding) {
  static const char hexDigits[] = "0123456789ABCDEF";
  const char* begin = in.BeginReading();
  const char* end = in.EndReading();
  int escCount = std::count_if(begin, end, needsEncoding);
  nsCString out;
  out.SetCapacity(in.Length() + (escCount * 2));

  for (auto it = begin; it != end; ++it) {
    char c = *it;
    if (needsEncoding(c)) {
      out.Append('%');
      out.Append(hexDigits[((uint8_t)c) >> 4]);
      out.Append(hexDigits[((uint8_t)c) & 0x0f]);
    } else {
      out.Append(c);
    }
  }
  return out;
}

/**
 * Encode an arbitrary UTF-8 string for safe use as a filename.
 *
 * The encoding can be exactly reversed by DecodeFilename().
 *
 * Uses the same filename rules on all platforms (people do move profiles
 * to different machines from time to time).
 *
 * The returned string is UTF-16 as most of our file functions use that.
 *
 * We'll use percent-encoding to escape anything problematic.
 * NOTE: this is NOT standard URI/URL encoding - the filesystems we're
 * interested in handle unicode just fine, so there's only a small
 * set of characters (e.g. path separators) that we need to escape.
 * There are also a few special filenames to avoid ("COM1" etc), so we'll
 * use percent-encoding on those too.
 *
 * Examples:
 *
 *   EncodeFilename("foo/bar") => u"foo%2Fbar"
 *   EncodeFilename("COM1"_ns) => u"%43%4F%4D%31"
 *
 * See TestMsgUtils.cpp gtests for more examples.
 *
 */
nsString EncodeFilename(nsACString const& str);

/**
 * Decode a filename encoded by EncodeFilename().
 * This should always produce exactly what was passed into EncodeFilename().
 *
 * NOTE: The reverse is not true! There are multiple ways to percent-encode a
 * string, so you can not guarantee that DecodeFilename() can be exactly
 * reversed by calling EncodeFilename(). For example:
 *   DecodeFilename("u"foo%2Fbar"_ns)  => "foo bar"
 *   DecodeFilename("u"f%6F%6F bar"_ns)  => "foo bar"
 */
nsCString DecodeFilename(nsAString const& filename);

/**
 * Parse Message-Ids from a space-separated list (or single Message-Id).
 * As per section 3.6.4 of RFC 5322.
 * i.e. Parse "Message-Id", "In-Reply-To:" and "References:" headers.
 *
 * Examples:
 * "" => {}
 * "<test@example.com>" => {"test@example.com"}
 * "<foo23@example.com> <bar99@blah.org>"
 *   => ["foo23@example.com", bar99@blah.org"}
 * "\t\t\t   <foo23@example.com>    <bar99@blah.org> \t\t "
 *    => {"foo23@example.com", bar99@blah.org"}
 * "foo bar" => {"foo","bar"}
 *
 * Some currently-undefined corner-cases...
 * "<<<foo bar" => {"<<foo","bar"}?
 * "<foo bar>" => ???
 * etc...
 */
nsTArray<nsCString> ParseIdentificationFields(nsACString const& header);

/**
 * Helper for formatting text with intl::Localization.
 *
 * @param l10n            The intl::Localization object.
 * @param id              The id of the localizable string.
 * @param args            Values to use for placeables in the text.
 * @param [out] message   The localized text.
 */
nsresult LocalizeMessage(mozilla::intl::Localization* l10n,
                         nsACString const& id,
                         nsTArray<std::pair<nsCString, nsCString>> const& args,
                         nsACString& message);

/**
 * StringFields() splits a string into fields separated by runs of consecutive
 * ASCII white space characters. It returns a list of substrings, none of
 * which will be empty.
 * Leading and trailing whitespace will be discarded. If the string is empty
 * or contains only whitespace, an empty array will be returned.
 *
 * Examples:
 * "" => {}
 * " foo bar " => {"foo", "bar"}
 * "  foo\r\n  bar" => {"foo", "bar"}
 */
nsTArray<nsCString> StringFields(nsACString const& s);

/**
 * Returns true if the given string is a news-related URI scheme.
 */
inline bool IsNewsScheme(const nsACString& scheme) {
  return scheme.EqualsLiteral("news") || scheme.EqualsLiteral("snews") ||
         scheme.EqualsLiteral("nntp") || scheme.EqualsLiteral("nntps") ||
         scheme.EqualsLiteral("news-message");
}

/**
 * Create a plain standard URL for the given spec, rather than the
 * scheme-specific `nsIURI` implementation `NS_NewURI()` would hand out. This is
 * how mailnews code picks apart server, folder and message URIs without
 * involving the protocol handler for their scheme.
 *
 * @param aDefaultPort - The port to treat as the default for the URL's scheme,
 *                       so that it is left out of the canonical spec.
 */
nsresult MsgNewStandardURL(const nsACString& aSpec, nsIURL** aURL,
                           int32_t aDefaultPort = -1);

/**
 * Our code loves to have the query and ref parts of the URL in the wrong order
 * (e.g. .../test#4?editasnew=true). Detect this and flip the parts around.
 *
 * Some code relies on this bad behaviour, so be careful to check what happens
 * to the returned URI after calling these functions.
 *
 * TODO: Fix bug 2066307 and remove these functions.
 */
nsresult ParseDodgyQueryURI(const char* uriString, nsIURI** outURI);

nsresult RepairDodgyQueryURI(nsIURI* inURI, nsIURI** outURI);

/**
 * Given a folder URI, get the XPCOM contract id for the appropriate class,
 * e.g. "imap://user@host/foo/bar" ->
 * "@mozilla.org/mail/folder-factory;1?name=imap".
 */
mozilla::Result<nsCString, nsresult> GetFolderContractId(const nsACString& url);

#endif  // COMM_MAILNEWS_BASE_SRC_NSMSGUTILS_H_

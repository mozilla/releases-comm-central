# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

run-filter-before-spam =
  .label = Filter before Spam Classification

run-filter-after-spam =
  .label = Filter after Spam Classification

# Variables:
#   $minutes - the number of minutes
run-periodically =
    .label = {
        $minutes ->
            [one] Periodically, every minute
            *[other] Periodically, every { $minutes } minutes
        }
    .accesskey = e

# Variables:
# $author (String) - The author of the message.
# $subject (String) - The subject of the message.
# $date (String) - The date of the message.
spam-message-detection-log = Detected spam from { $author } - { $subject } at { $date }

# Variables:
# $errorMsg (String) - The error message about the action that failed.
# $errorCode (String) - The hexadecimal error code.
filter-failure-warning-prefix =
    Filter action failed: “{ $errorMsg }” with error code={ $errorCode } while attempting:

filter-failure-sending-reply-error = Error sending reply
filter-failure-sending-reply-aborted = Sending reply aborted
filter-failure-move-failed = Move failed
filter-failure-copy-failed = Copy failed
filter-failure-action = Failed applying the filter action

# Variables:
# $folder (String) - The URI of the destination folder.
# $errorCode (String) - The hexadecimal error code for the batch.
filter-copy-batch-failed = Could not complete copying messages to { $folder }. Some messages may have been copied. Error: { $errorCode }. Requested message IDs: { filter-batch-message-ids }

# Variables:
# $folder (String) - The URI of the destination folder.
# $errorCode (String) - The hexadecimal error code for the batch.
filter-move-batch-failed = Could not complete moving messages to { $folder }. Some messages may have been copied without being removed from the source folder. Error: { $errorCode }. Requested message IDs: { filter-batch-message-ids }

# Referenced by filter-copy-batch-failed and filter-move-batch-failed.
# Variables:
# $messageIds (String) - Up to 20 requested message IDs, separated by commas.
# $count (Number) - The number of additional requested messages whose IDs are omitted.
filter-batch-message-ids = { $count ->
    [0] { $messageIds }
    [one] { $messageIds }, and { $count } more message
   *[other] { $messageIds }, and { $count } more messages
}

# Variables:
# $filterName (String) - The name of the filter that was applied.
# $author (String) - The sender of the message.
# $subject (String) - The subject line of the message.
# $date (String) - The date/time the filter was applied.
filter-log-match-summary =
    Applied filter “{ $filterName }” to message from { $author } - { $subject } at { $date }

# Variables:
# $id (String) - The author of the moved message.
# $folder (String) - The destination folder of the moved message.
moved-message-log = moved message id = { $id } to { $folder }

# Variables:
# $id (String) - The author of the copied message.
# $folder (String) - The destination folder of the copied message.
copied-message-log = copied message id = { $id } to { $folder }

filter-missing-custom-action = Missing Custom Action

filter-action-log-priority = priority changed
filter-action-log-deleted = deleted
filter-action-log-read = marked as read
filter-action-log-kill = thread killed
filter-action-log-watch = thread watched
filter-action-log-starred = starred
filter-action-log-replied = replied
filter-action-log-forwarded = forwarded
filter-action-log-stop = execution stopped
filter-action-log-pop3-delete = deleted from POP3 server
filter-action-log-pop3-leave = left on POP3 server
filter-action-log-spam = spam score
filter-action-log-pop3-fetch = body fetched from POP3 server
filter-action-log-tagged = tagged
filter-action-log-ignore-subthread = ignored subthread
filter-action-log-unread = marked as unread

# Variables:
# $timestamp (String) - The timestamp of the log entry.
# $message (String) - The actual log message.
filter-log-line = [{ $timestamp }] { $message }

# Variables:
# $filterName (String) - The name of the filter.
# $message (String) - The log message from the filter.
filter-log-message = Message from filter “{ $filterName }”: { $message }

filter-editor-must-select-target-folder = You must select a target folder.
filter-editor-enter-valid-email-forward = Enter a valid email address to forward to.
filter-editor-pick-template-reply = Choose a template to reply with.

filter-list-backup-message =
    Your filters do not work because the msgFilterRules.dat file, which contains your filters, could not be read. A new msgFilterRules.dat file will be created and a backup of the old file, called rulesbackup.dat, will be created in the same directory.

filter-invalid-custom-header =
    One of your filters uses a custom header that contains an invalid character, such as ‘:’, a non-printable character, a non-ascii character, or an eight-bit ascii character. Please edit the msgFilterRules.dat file, which contains your filters, to remove invalid characters from your custom headers.

# Variables:
# $folder (String) - The path of the moved folder within its account.
# $server (String) - The name of the account containing the moved folder.
# $errorName (String) - The name of the error, such as NS_ERROR_FILE_ACCESS_DENIED.
filter-folder-update-failed = Some filters associated with “{ $folder }” on { $server } could not be updated or saved ({ $errorName }). Check your message filters.

# Variables:
# $folder (String) - The path of the folder within its account, before it was moved to the trash.
# $server (String) - The name of the account containing the folder.
filter-folder-moved-to-trash = Filters associated with “{ $folder }” on { $server } have been disabled because the folder was moved to the trash.

## Filter List Dialog

filter-window-title = Message Filters

filter-name-column =
    .label = Filter Name

filter-active-column =
    .label = Enabled

filter-new-button =
    .label = New…
    .accesskey = N

filter-new-copy-button =
    .label = Copy…
    .accesskey = C

filter-edit-button =
    .label = Edit…
    .accesskey = E

filter-delete-button =
    .label = Delete
    .accesskey = t

filter-reorder-top-button =
    .label = Move to Top
    .accesskey = o
    .tooltiptext = Rearrange filter so it executes before all others

filter-reorder-up-button =
    .label = Move Up
    .accesskey = U

filter-reorder-down-button =
    .label = Move Down
    .accesskey = D

filter-reorder-bottom-button =
    .label = Move to Bottom
    .accesskey = B
    .tooltiptext = Rearrange filter so it executes after all others

filter-header-label =
    .value = Enabled filters are run automatically in the order shown below.

filter-filters-for-prefix =
    .value = Filters for:
    .accesskey = F

filter-view-log-button =
    .label = Filter Log
    .accesskey = L

filter-run-filters-button =
    .label = Run Now
    .accesskey = R

filter-folder-picker-prefix =
    .value = Run selected filter(s) on:
    .accesskey = c

filter-search-box =
    .placeholder = Search filters by name…

filter-close-key =
    .key = W

filter-delete-confirmation = Are you sure you want to delete the selected filter(s)?

filter-dont-warn-delete-checkbox = Don’t ask me again

filter-cannot-enable-incompatible = This filter was probably created by a newer or incompatible version of { -brand-product-name }. You cannot enable this filter because we don’t know how to apply it.

filter-running-title = Running Filters

filter-running-message =
    You are currently in the process of filtering messages.
    Would you like to continue applying filters?

filter-stop-button = Stop

filter-continue-button = Continue

# Shown once at the end of a filter run the user started, when at least one
# filter or action failed. The individual failures are in the filter log.
filter-run-failed = Some filters could not be applied. Check the filter log for details.

filter-run-failed-open-log-button = Open Filter Log

# Variables:
#   $count - the number items
filter-count-items = {
    $count ->
        [one] { $count } item
        *[other] { $count } items
    }

# Variables:
#   $visible - the number of visible items
#   $total - the total number of items
filter-count-visible-of-total = { $visible } of { $total }

## Filter Editor

filter-editor-window-title = Filter Rules

filter-editor-name =
    .value = Filter name:
    .accesskey = i

filter-editor-context-desc = Apply filter when:

filter-editor-context-incoming =
    .label = Getting New Mail:
    .accesskey = G

filter-editor-context-manual =
    .label = Manually Run
    .accesskey = R

filter-editor-context-outgoing =
    .label = After Sending
    .accesskey = S

filter-editor-context-archive =
    .label = Archiving
    .accesskey = A

filter-editor-action-desc =
    .value = Perform these actions:
    .accesskey = P

filter-editor-action-order-warning =
    .value = Note: Filter actions will be run in a different order.

filter-editor-action-order-link =
    .value = See execution order

filter-editor-duplicate-title = Duplicate Filter Name

filter-editor-duplicate-msg = The filter name you entered already exists. Please enter a different filter name.

filter-editor-no-event-title = No filter event selected

filter-editor-no-event-msg = You must select at least one event when this filter is applied. If you temporarily do not wish the filter to run at any event, uncheck its enabled state from the Message Filters dialog.

filter-editor-match-all-name = Match All Messages

# Variables:
#   $name (String) - The name of the filter that is being copied.
filter-editor-copy-name = Copy of { $name }

filter-editor-invalid-search-title = Search Terms Invalid

# Variables:
#   $attribute (String) - The search attribute name from the invalid rule.
#   $operator (String) - The search operator from the bad rule.
filter-editor-invalid-search-rule = This filter cannot be saved because the search term “{ $attribute } { $operator }” is invalid in the current context.

filter-editor-missing-value-title = Search Value Missing

# Variables:
#   $attribute (String) - The search attribute name from the incomplete rule.
#   $operator (String) - The search operator from the incomplete rule.
filter-editor-missing-value-rule = This filter cannot be saved because no value was entered for the search term “{ $attribute } { $operator }”.

filter-editor-action-order-explanation =
    When a message matches this filter the actions will be run in this order:

filter-editor-action-order-title = Real action order

# Variables:
#   $number (Number) - The sequence number of the action
#   $action (String) - The action label
#   $argument (String) - The folder or value associated with the action
filter-editor-action-item = { $number }. { $action } { $argument }

# Variables:
#   $attribute (String) - Header or item to match (e.g. "From")
#   $operator (String) - The comparison operator (e.g. "Contains")
#   $value (String) - The value being matched
filter-editor-auto-name = { $attribute } { $operator }: { $value }

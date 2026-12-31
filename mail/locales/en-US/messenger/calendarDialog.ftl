# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

calendar-dialog-close-button =
  .aria-label = Close
  .title = Close

calendar-event-create-edit-dialog =
  .aria-label = Event

calendar-event-title-input-new =
  .aria-label = Event title
  .placeholder = New event

calendar-event-title-input-untitled =
  .aria-label = Event title
  .placeholder = Untitled event

calendar-event-title-required = Required

calendar-event-title-too-long = Title must not exceed 180 characters

calendar-dialog-menu-button =
  .aria-label = Open menu
  .title = Open Menu

calendar-dialog-back-button =
  .aria-label = Back
  .title = Back

calendar-event-create-edit-dialog-back-button = Back

calendar-event-discard-title = Unsaved changes
calendar-event-discard-description = You have made the following changes to this event:
calendar-event-discard-changes = Discard changes

# Labels for sections listed in the unsaved changes confirmation.
calendar-event-dirty-section-availability = Availability
calendar-event-dirty-section-calendar = Calendar
calendar-event-dirty-section-title = Title

calendar-dialog-date-row-icon =
  .alt = Date and time

calendar-dialog-date-row-recurring-icon =
  .alt = Recurring

calendar-dialog-location-row-icon =
  .alt = Location

calendar-dialog-description-row-icon =
  .alt = Description

calendar-dialog-reminders-row-icon =
  .alt = Reminders

calendar-dialog-attendees-row-icon =
  .alt = Guests

# Variables:
#   $count (Number): Number of guests.
calendar-dialog-attendee-count =
  { $count ->
      [one] { $count } Guest
      *[other] { $count } Guests

  }

## These strings are formatted as a list using Intl.Listformat,
## resulting for example in "1 attending, 2 maybe, etc.".

# Variables:
#   $count (Number): Number of guests that responded "attending".
calendar-dialog-attendee-summary-going =
  {
    $count ->
      [one] {$count} attending
      *[other] {$count} attending
  }

# Variables:
#   $count (Number): Number of guests that responded "maybe".
calendar-dialog-attendee-summary-maybe =
  {
    $count ->
      [one] {$count} maybe
      *[other] {$count} maybe
  }

# Variables:
#   $count (Number): Number of guests that responded "declined".
calendar-dialog-attendee-summary-declined =
  {
    $count ->
      [one] {$count} declined
      *[other] {$count} declined
  }

# Variables:
#   $count (Number): Number of guests whose response is pending (didn't reply yet).
calendar-dialog-attendee-summary-pending =
  {
    $count ->
      [one] {$count} pending
      *[other] {$count} pending
  }

calendar-dialog-attendee-organizer =
  Organizer

calendar-dialog-attendee-optional =
  Optional

calendar-dialog-icon-attending =
  .alt = Attending

calendar-dialog-icon-declined =
  .alt = Declined

calendar-dialog-icon-maybe =
  .alt = Maybe

calendar-attendee-row-menu =
  .aria-label = Guest options
  .title = Guest options

calendar-attendee-row-remove =
  .aria-label = Remove guest
  .title = Remove guest

calendar-dialog-attendees-expand-icon =
  .alt = Show all guests

calendar-dialog-description-label = Description

calendar-dialog-description-expand-icon =
  .alt = Show full description

calendar-dialog-menu-duplicate =
  .label = Duplicate event

calendar-dialog-menu-delete =
  .label = Delete event

calendar-dialog-menu-print =
  .label = Print

calendar-dialog-menu =
  .aria-label = More actions menu
  .title = More Actions Menu

# Variables:
#   $additionalCategories (Number): Number of categoires not shown.
#   $categories (String): List of all categories.
calendar-dialog-more-categories =
  { $additionalCategories ->
    *[other] +{ $additionalCategories } more
  }
  .title = { $categories }

calendar-dialog-delete-reminder-button =
 .alt = Delete Reminder

calendar-dialog-add-reminder-button = Add reminder

calendar-dialog-reminders-label = Reminders

calendar-dialog-reminder-controls =
  .aria-label = Reminder

calendar-dialog-reminder-amount =
  .aria-label = Reminder offset

calendar-dialog-reminder-custom-amount = Custom…

calendar-dialog-reminder-unit =
  .aria-label = Reminder time unit

calendar-dialog-reminder-unit-seconds = Seconds
calendar-dialog-reminder-unit-minutes = Minutes
calendar-dialog-reminder-unit-hours = Hours
calendar-dialog-reminder-unit-days = Days
calendar-dialog-reminder-unit-weeks = Weeks

calendar-dialog-reminder-timing =
  .aria-label = Reminder timing

calendar-dialog-reminder-before-start = Before the event starts
calendar-dialog-reminder-after-start = After the event starts
calendar-dialog-reminder-before-end = Before the event ends
calendar-dialog-reminder-after-end = After the event ends

calendar-dialog-reminder-summary =
  .title = Edit reminder

calendar-dialog-remove-reminder =
  .aria-label = Remove reminder

calendar-dialog-reminder-unsupported = This reminder type is unavailable in the selected calendar.

calendar-dialog-reminder-select =
  .aria-label = Select new reminder duration

calendar-dialog-save-reminder-button = Save

calendar-dialog-reminder-event-start = 0 minutes before

# Variables:
#  $count (Number): Number of minutes before the event.
calendar-dialog-reminder-minutes-before =
  { $count ->
    [one] { $count } minute before
    *[other] { $count } minutes before
  }

# Variables:
#  $count (Number): Number of hours before the event.
calendar-dialog-reminder-hours-before =
  { $count ->
    [one] { $count } hour before
    *[other] { $count } hours before
  }
# Variables:
#  $count (Number): Number of days before the event.
calendar-dialog-reminder-days-before =
  { $count ->
    [one] { $count } day before
    *[other] { $count } days before
  }

calendar-dialog-reminder-week-before = 1 week before

# Variables:
#   $count (Number): Number of reminders.
calendar-dialog-reminder-count =
  { $count ->
      [one] { $count } Reminder
      *[other] { $count } Reminders
  }

calendar-dialog-accept = Going
  .title = Going

calendar-dialog-accept-tentative = Maybe
  .title = Maybe

calendar-dialog-decline = Not Going
  .title = Not Going

calendar-dialog-join-meeting-button = Join Meeting

calendar-dialog-join-meeting-row-icon =
  .alt = Join Meeting

calendar-dialog-attachments-row-icon =
  .alt = Attachments

calendar-dialog-attachments-label = Attachments

calendar-event-add-attachment = Add attachments

calendar-dialog-attachment-link-icon =
  .alt = Linked attachment

calendar-dialog-attachments-expand-icon =
  .alt = Show all attachments

# Variables:
#   $count (Number): Number of attachments.
calendar-dialog-attachments-summary-label =
  { $count ->
    [one] { $count } Attachment
    *[other] {$count} Attachments
  }

calendar-event-prompt-delete-title = Delete event

calendar-event-prompt-delete-header = Permanently remove the following event(s)?

calendar-single-event-prompt-delete-header = Permanently remove this event?

calendar-prompt-this-event =
  .label = This event

calendar-prompt-all-events =
  .label = All events

calendar-prompt-delete-button = Delete

calendar-dialog-edit-button = Edit

calendar-event-create-edit-save-button = Save

calendar-event-calendar-selector =
  .aria-label = Calendar

calendar-event-save = Save
# The status element announces Save and Delete progress and errors to screen readers.
calendar-event-saving = Saving…
calendar-event-save-failed = The event could not be saved. Try again.
calendar-event-calendar-unavailable = This calendar does not accept new events. Select another calendar and try again.
calendar-event-reminder-action-unsupported = Could not move the event. Remove the reminders that the destination calendar does not support, or select another calendar.
calendar-event-reminder-limit-exceeded = Could not move the event. The destination calendar allows fewer reminders. Remove reminders or select another calendar.
calendar-event-deleting = Deleting…
calendar-event-delete-failed = The event could not be deleted. Try again.
calendar-event-delete-unavailable = The event could not be loaded. It may have been removed, or its calendar may be unavailable.

calendar-event-availability-selector =
  .aria-label = Availability
calendar-event-availability-default = Default
calendar-event-availability-busy = Busy
calendar-event-availability-free = Free

calendar-event-privacy-selector =
  .aria-label = Privacy

calendar-event-privacy-public = Public

calendar-event-privacy-datetime = Show date and time

calendar-event-privacy-private = Private

calendar-event-prompt-edit-header = Edit this event or all occurrences of this event?

calendar-prompt-edit-confirm-button = Confirm

calendar-event-prompt-edit-title  = Edit event

## Category controls in the event create/edit dialog.

calendar-event-categories = Categories
calendar-event-add-category = Add category
calendar-event-category-name =
    .aria-label = Add a new category
    .placeholder = Add a new category
calendar-event-selected-categories =
    .aria-label = Selected categories

# Variables:
#   $category (String): The name of the category to remove.
calendar-event-remove-category =
    .aria-label = Remove category { $category }
    .title = Remove category { $category }

## Video row in the event create/edit dialog.

calendar-event-video-label = Video

calendar-event-video-url =
  .aria-label = Video URL
  .placeholder = Enter URL for video

calendar-event-video-url-clear =
  .aria-label = Clear video URL
  .title = Clear video URL

## Date and time controls in the event create/edit dialog.

calendar-event-date-time = Date & time

calendar-event-date-time-options =
    .aria-label = Date and time options

calendar-event-start-date =
    .aria-label = Start date

calendar-event-end-date =
    .aria-label = End date

calendar-event-start-time =
    .aria-label = Start time

calendar-event-end-time =
    .aria-label = End time

calendar-event-choose-start-time =
    .aria-label = Choose start time

calendar-event-choose-end-time =
    .aria-label = Choose end time

calendar-event-date-time-required = Enter a date and time.
calendar-event-date-time-range-error = The event must end at or after it starts.
calendar-event-date-range-error = The end date must be on or after the start date.

calendar-event-all-day =
    .label = All day event

calendar-event-multi-day =
    .label = Multi-day event

calendar-event-separate-timezones =
    .label = Separate time zones

calendar-event-start-timezone =
    .aria-label = Start time zone

calendar-event-end-timezone =
    .aria-label = End time zone

calendar-event-repeat = Repeat

calendar-event-repeat-add =
    .label = Add recurrence

calendar-event-repeat-remove =
    .label = Remove recurrence

calendar-event-repeat-preset =
    .aria-label = Repeat schedule

calendar-event-repeat-daily = Daily
calendar-event-repeat-weekdays = Daily on weekdays
calendar-event-repeat-weekly = Weekly
calendar-event-repeat-biweekly = Every 2 weeks
calendar-event-repeat-monthly = Monthly
calendar-event-repeat-quarterly = Quarterly
calendar-event-repeat-yearly = Yearly
calendar-event-repeat-custom = Custom

# The interval and unit have separate labels. The unit names stand on their own.
calendar-event-repeat-interval-label = Interval
calendar-event-repeat-unit-label = Unit
calendar-event-repeat-unit-day = Day
calendar-event-repeat-unit-week = Week
calendar-event-repeat-unit-month = Month
calendar-event-repeat-unit-year = Year
calendar-event-repeat-weekday-group =
    .aria-label = Repeat on these days
calendar-event-repeat-pattern =
    .aria-label = Repeat pattern
calendar-event-repeat-by-month-day = By day of the month
calendar-event-repeat-by-year-day = By day of the year
calendar-event-repeat-by-year-month-day = By month and day
calendar-event-repeat-by-weekday = By week and day
calendar-event-repeat-day = Day
calendar-event-repeat-day-direction =
    .aria-label = Where to start counting days
calendar-event-repeat-day-from-start = After start
calendar-event-repeat-day-from-end = Before end
calendar-event-repeat-ordinal =
    .aria-label = Week of the month
calendar-event-repeat-weekday =
    .aria-label = Day of the week
calendar-event-repeat-month-label = Month
calendar-event-repeat-first = 1st
calendar-event-repeat-second = 2nd
calendar-event-repeat-third = 3rd
calendar-event-repeat-fourth = 4th
calendar-event-repeat-fifth = 5th
calendar-event-repeat-last = Last

# The repeat-ending choices and occurrence count label stand on their own.
calendar-event-repeat-ending =
    .aria-label = Repeat ending
calendar-event-repeat-never = No limit
calendar-event-repeat-ends-on = End date
calendar-event-repeat-ends-after = Occurrence limit
calendar-event-repeat-end-date =
    .aria-label = Last date to repeat
calendar-event-repeat-end-count =
    .aria-label = Number of occurrences
calendar-event-repeat-occurrences = Number of occurrences
calendar-event-repeat-invalid-end = The repeat schedule ends before the event starts.

calendar-event-repeat-summary-custom = Custom repeat schedule

# $interval is the number of days, weeks, months, or years between repeats.
# $frequency is daily, weekly, monthly, or yearly.
calendar-event-repeat-summary-interval =
    { $frequency ->
        [daily] { $interval ->
            [one] Every day
           *[other] Every { $interval } days
        }
        [weekly] { $interval ->
            [one] Every week
           *[other] Every { $interval } weeks
        }
        [monthly] { $interval ->
            [one] Every month
           *[other] Every { $interval } months
        }
       *[yearly] { $interval ->
            [one] Every year
           *[other] Every { $interval } years
        }
    }

# Use a weekday form that fits a repeat list such as "on Wednesday and Friday".
# $weekday is the standalone name of the weekday.
# $weekdayCode is the weekday code (SU, MO, TU, WE, TH, FR, SA).
calendar-event-repeat-summary-weekday =
    { $weekdayCode ->
       *[other] { $weekday }
    }

# $summary describes the repeat interval.
# $days is a list of weekday names from calendar-event-repeat-summary-weekday.
calendar-event-repeat-summary-on-days = { $summary } on { $days }

# $ordinal is a weekday's position in a month or year. -1 means last.
# $weekday is the standalone name of the weekday.
# $weekdayCode is the weekday code (SU, MO, TU, WE, TH, FR, SA).
calendar-event-repeat-summary-ordinal =
    { $weekdayCode ->
       *[other] { $ordinal ->
            [-1] the last { $weekday }
            [1] the first { $weekday }
            [2] the second { $weekday }
            [3] the third { $weekday }
            [4] the fourth { $weekday }
           *[5] the fifth { $weekday }
        }
    }

# $name is a weekday with its position, such as "the first Monday".
# $month is the month name for yearly schedules that select a month.
# $summary describes the repeat interval.
# $monthNumber is 1 for January through 12 for December, or 0 for no month.
calendar-event-repeat-summary-ordinal-pattern =
    { $monthNumber ->
        [0] { $summary } on { $name }
       *[other] { $summary } on { $name } in { $month }
    }

# $day is a day number, counted from either end of the month or year.
# $summary describes the repeat interval.
# $direction is start or end.
calendar-event-repeat-summary-day =
    { $direction ->
        [end] { $summary } on day { $day } from the end
       *[start] { $summary } on day { $day }
    }

# $summary describes the repeat interval.
# $date is the formatted repeat date.
calendar-event-repeat-summary-on-date = { $summary } on { $date }
# $summary describes the repeat pattern.
# $time is the formatted time of day.
calendar-event-repeat-summary-time = { $summary } at { $time }
# $summary describes the repeat pattern.
# $date is the formatted date when the repeat schedule ends.
calendar-event-repeat-summary-until = { $summary }, ending { $date }
# $summary describes the repeat pattern.
# $count is the number of occurrences in the series.
calendar-event-repeat-summary-count =
    { $count ->
        [one] { $summary }, ending after one occurrence
       *[other] { $summary }, ending after { $count } occurrences
    }

## Description controls in the event create/edit dialog.

calendar-event-conference-join-details = Ways to join

calendar-event-add-description = Add description

calendar-description-formatting =
    .aria-label = Text formatting
calendar-description-bold =
    .title = Bold
    .aria-label = Bold
calendar-description-italic =
    .title = Italic
    .aria-label = Italic
calendar-description-bulleted-list =
    .title = Bulleted list
    .aria-label = Bulleted list
calendar-description-numbered-list =
    .title = Numbered list
    .aria-label = Numbered list
calendar-description-indent =
    .title = Indent
    .aria-label = Indent
calendar-description-outdent =
    .title = Outdent
    .aria-label = Outdent
calendar-description-link =
    .title = Link
    .aria-label = Link
calendar-description-link-popup = Link
calendar-description-link-address =
    .aria-label = Link address
calendar-description-invalid-link = Enter a valid link address.
calendar-description-apply-link = Apply link
calendar-description-remove-link = Remove link
calendar-description-cancel-link = Cancel
calendar-description-input =
    .aria-label = Description
calendar-description-frame =
    .title = Description editor
calendar-description-strikethrough =
    .title = Strikethrough
    .aria-label = Strikethrough
calendar-description-undo =
    .title = Undo
    .aria-label = Undo
calendar-description-redo =
    .title = Redo
    .aria-label = Redo

calendar-event-add-guests = Add guests

calendar-event-add-guests-expand-icon =
  .alt = Add guests

# Variables:
#   $count (Number): Number of invited guests, including the organizer.
calendar-event-guests-invited =
    { $count ->
        [one] { $count } guest invited
       *[other] { $count } guests invited
    }

calendar-event-create-edit-location-label = Location

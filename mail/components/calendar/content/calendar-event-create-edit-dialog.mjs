/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { getTemplate } from "moz-src:///comm/mail/base/content/modules/TemplateLoader.mjs";
import {
  DEFAULT_DIALOG_MARGIN,
  PositionedDialog,
} from "./positioned-dialog.mjs";
import { CalendarEventDialogSourceMixin } from "./calendar-event-dialog-source-mixin.mjs";
import { store } from "moz-src:///comm/mail/base/content/state/store.mjs";
import {
  initializeCreateCalendar,
  initializeCreateDraft,
  refreshCalendarOptions,
  saveCalendarEvent,
} from "./state/calendar-event-create-edit-actions.mjs";
import {
  calendarEventAvailabilitySaveField,
  calendarEventCategorySaveField,
  calendarEventLocationSaveField,
  calendarEventPrivacySaveField,
  calendarEventRecurrenceSaveField,
  calendarEventRemindersSaveField,
  calendarEventVideoSaveField,
} from "./calendar-event-save-fields.mjs";
import { loadCalendarEventSource } from "./calendar-event-source-loader.mjs";
import {
  canChangeSourceCalendar,
  loadCalendarOptions,
  observeCalendarOptions,
  snapshotCalendar,
} from "./calendar-event-calendar-options.mjs";
import {
  clearCalendarEventDraft,
  resetForCreate,
  resetFromSource,
  setSectionValidity,
  updateSection,
} from "./state/calendarEventDraftSlice.mjs";
import {
  clearCalendarEventCreateEditSession,
  operationFailed,
  operationReleased,
  operationStarted,
  operationSucceeded,
  startEditSession,
} from "./state/calendarEventCreateEditSessionSlice.mjs";
import {
  changeCalendar,
  clearCalendarOptions,
  clearCalendarSelection,
  setCalendarSelection,
} from "./state/calendarEventCalendarSlice.mjs";
import {
  selectAvailabilityControl,
  createCalendarControlSelector,
  selectCalendarAvailability,
  selectCalendarColorId,
  selectCanCloseDialog,
  selectCompletedSaveRequestId,
  selectDescriptionPreview,
  selectDirtySections,
  selectEventToDelete,
  selectIsCalendarInvalid,
  selectIsDirty,
  selectPrivacyControl,
  selectShowEventMenu,
  selectSaveViewModel,
  selectTitleViewModel,
} from "./state/calendar-event-create-edit-selectors.mjs";
import "./calendar-dialog-attendee.mjs";
import "./calendar-dialog-navigation-row.mjs";
import "./calendar-dialog-row.mjs";
import "./calendar-dialog-subview-manager.mjs";
import "./calendar-dialog-toggleable-row.mjs";
import "./calendar-event-description-subview.mjs";
import "./calendar-event-category-row.mjs";
import "./calendar-event-video-row.mjs";
import "./calendar-event-attendees-row.mjs";
import "./calendar-event-create-edit-location-row.mjs";
import "./calendar-event-create-edit-reminders-row.mjs";
import "./calendar-event-attachments-row.mjs";
import "./calendar-event-date-time-row.mjs";
import "./calendar-event-repeat-subview.mjs";

import attachmentsSubviewMarkup from "./calendar-event-create-edit-attachments-subview.html" with { type: "text" };
import discardConfirmationMarkup from "./calendar-event-discard-confirmation.html" with { type: "text" };

/** @import {CalendarEventCreateDates} from "./state/calendar-event-create-edit-actions.mjs" */

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  countOccurrences: "resource:///modules/calendar/calRecurrenceUtils.sys.mjs",
});
ChromeUtils.defineLazyGetter(lazy, "attachmentsSubviewTemplate", () =>
  getTemplate(attachmentsSubviewMarkup)
);
ChromeUtils.defineLazyGetter(lazy, "discardConfirmationTemplate", () =>
  getTemplate(discardConfirmationMarkup)
);

// If `selectDirtySections` can return a new section, add its label here.
// The confirmation skips sections without a label.
const dirtySectionLabels = new Map([
  ["availability", "calendar-event-dirty-section-availability"],
  ["calendar", "calendar-event-dirty-section-calendar"],
  ["categories", "calendar-event-categories"],
  ["dateTime", "calendar-event-date-time"],
  ["description", "calendar-dialog-description-label"],
  ["location", "calendar-event-create-edit-location-label"],
  ["recurrence", "calendar-event-repeat"],
  ["reminders", "calendar-dialog-reminders-label"],
  ["title", "calendar-event-dirty-section-title"],
  ["video", "calendar-event-video-label"],
]);

/**
 * Displays editable event values, calendar choices, category controls, Video
 * controls, and Location controls.
 *
 * Keeps unsaved values (the draft) in the document's Redux store under a fixed
 * session key. Selectors provide the values used to render the dialog.
 * The route attributes select a saved event or one occurrence in a repeating
 * series. An empty route starts a new event.
 *
 * `CalendarEventDialogSourceMixin` loads the event. The category row loads its
 * own options and observes and updates the draft for this dialog's session.
 * The dialog waits for translated category controls before opening.
 *
 * Save uses `saveFields` to copy draft values to an event, then calls the
 * top-level window's `doTransaction` to write the event with Undo and meeting
 * message support. A failed Save keeps the draft for retry. A successful Save
 * closes the dialog only if the draft is still current.
 * These Calendar transactions are separate from Redux actions.
 *
 * Dismissing or switching away from a dirty draft asks for confirmation.
 * Closing clears the draft. While Save is pending, the dialog blocks closing
 * and switching events. It also blocks duplicate Save requests.
 *
 * Template ID: #calendarEventCreateEditDialogTemplate
 *
 * @tagname calendar-event-create-edit-dialog
 * @attribute {string} calendar-id - The source calendar ID. Observed by the
 *   source mixin. Set with `event-id` to edit an event.
 * @attribute {string} event-id - The saved event ID. Observed by the source mixin.
 * @attribute {string} recurrence-id - The optional occurrence start time in
 *   microseconds, as a string. Observed by the source mixin.
 */
export class CalendarEventCreateEditDialog extends CalendarEventDialogSourceMixin(
  PositionedDialog
) {
  /**
   * The element that switches between the main view and the shared subview.
   *
   * @type {HTMLElement}
   */
  #subviewManager;

  /**
   * Resolves when the first pending control translations finish.
   *
   * @type {?Promise<Event>}
   */
  #initialLocalization = null;

  /**
   * Checks whether the route that enabled subview navigation is still current.
   *
   * @type {?function(): boolean}
   */
  #isNavigationCurrent = null;

  /**
   * Input dates for the next create route. The create route consumes them once.
   *
   * @type {?CalendarEventCreateDates}
   */
  #createDates = null;

  /**
   * The dropdown used to choose the event's calendar.
   *
   * @type {?HTMLSelectElement}
   */
  #calendarSelect = null;

  /**
   * The current draft's availability control.
   *
   * @type {?HTMLSelectElement}
   */
  #availabilitySelect = null;

  /**
   * The current draft's privacy select element.
   *
   * @type {?HTMLSelectElement}
   */
  #privacySelect = null;

  /**
   * True while the dialog holds Availability focus during draft loading.
   *
   * @type {boolean}
   */
  #restoreAvailabilityFocus = false;

  /**
   * True while the dialog holds focus during event loading.
   *
   * @type {boolean}
   */
  #restoreCalendarFocus = false;

  /**
   * Stops calendar-choice observation when this dialog disconnects.
   *
   * @type {?function(): void}
   */
  #stopObservingCalendarOptions = null;

  /**
   * The current edit route has finished initializing.
   *
   * @type {boolean}
   */
  #editReady = false;

  #routeAttributes = ["calendar-id", "event-id", "recurrence-id"];

  /**
   * Whether the current draft differs from its starting values.
   *
   * @type {boolean}
   */
  #isDirty = false;

  /**
   * Changed section names that the confirmation uses to look up labels.
   *
   * @type {string[]}
   */
  #dirtySections = [];

  /**
   * The current confirmation and its pending close or switch.
   * Null when no confirmation is active.
   *
   * @type {?{
   *   element: HTMLDivElement,
   *   trigger: ?Element,
   *   discard: function(): void,
   *   backButton: HTMLButtonElement,
   *   discardButton: HTMLButtonElement
   * }}
   */
  #discardConfirmation = null;

  /**
   * Ignore attribute callbacks while clearing saved IDs.
   *
   * @type {boolean}
   */
  #clearingSavedIds = false;

  /**
   * Whether the dialog is restoring a route attribute.
   *
   * @type {boolean}
   */
  #restoringRoute = false;

  /**
   * Maps each field section to the helper that checks and copies its values.
   * Each helper lists draft properties in `keys` and copies them to an event
   * with `apply`.
   *
   * Create Save uses helpers for all fields, including title and dates. Helpers
   * can supply `validate` to check input and display errors. Edit Save uses
   * `applyCalendarEventDraft` for title and dates and helpers for other fields.
   * An edit helper must supply `remove` if its row can be disabled. Create Save
   * skips disabled rows. Both paths keep draft values for retry.
   *
   * @type {Record<string, CalendarEventSaveField>}
   */
  saveFields = {
    availability: calendarEventAvailabilitySaveField,
    categories: calendarEventCategorySaveField,
    location: calendarEventLocationSaveField,
    privacy: calendarEventPrivacySaveField,
    recurrence: calendarEventRecurrenceSaveField,
    reminders: calendarEventRemindersSaveField,
    video: calendarEventVideoSaveField,
  };

  /**
   * The margin maintained between this dialog and the visible calendar view.
   *
   * @type {number}
   */
  margin = DEFAULT_DIALOG_MARGIN;

  /**
   * Calendar targets that are meaningful placement anchors. Controls such as
   * menu and toolbar buttons deliberately do not match, so their create
   * routes center in the calendar view instead.
   *
   * @type {string}
   */
  triggerSelector =
    "calendar-event-box,calendar-month-day-box-item,.multiday-event-listitem,calendar-month-day-box,calendar-event-column,.multiday-hour-box,[data-calendar-range-target]";

  /**
   * Keep the dialog's top edge slightly above an anchored calendar target.
   *
   * @type {number}
   */
  triggerTopOffset = DEFAULT_DIALOG_MARGIN;

  /**
   * Adds this dialog's selectors to the shared store observer.
   * Each selector reads the entries for this dialog's fixed session key.
   * The source mixin sets that key before the observer calls the selectors.
   *
   * @param {...*} args - Arguments for the dialog base classes.
   */
  constructor(...args) {
    const selectCalendarControl = createCalendarControlSelector();

    super(
      {
        availabilityControl: state =>
          selectAvailabilityControl(state, this.calendarEventSessionKey),
        saveViewModel: state =>
          selectSaveViewModel(
            state,
            this.calendarEventSessionKey,
            this.#editReady
          ),
        completedSaveRequestId: state =>
          selectCompletedSaveRequestId(state, this.calendarEventSessionKey),
        canClose: state =>
          selectCanCloseDialog(state, this.calendarEventSessionKey),
        showMenu: state =>
          selectShowEventMenu(state, this.calendarEventSessionKey),
        deleteIdentity: state =>
          selectEventToDelete(state, this.calendarEventSessionKey),
        descriptionPreview: state =>
          selectDescriptionPreview(state, this.calendarEventSessionKey),
        isDirty: state => selectIsDirty(state, this.calendarEventSessionKey),
        dirtySections: state =>
          selectDirtySections(state, this.calendarEventSessionKey),
        titleViewModel: state =>
          selectTitleViewModel(state, this.calendarEventSessionKey),
        calendarControl: state =>
          selectCalendarControl(state, this.calendarEventSessionKey),
        calendarColor: state =>
          selectCalendarColorId(state, this.calendarEventSessionKey),
        calendarAvailability: state =>
          selectCalendarAvailability(state, this.calendarEventSessionKey),
        isCalendarInvalid: state =>
          selectIsCalendarInvalid(state, this.calendarEventSessionKey),
        privacyControl: state =>
          selectPrivacyControl(state, this.calendarEventSessionKey),
      },
      ...args
    );
  }

  /**
   * Creates the dialog content and starts route observation.
   */
  connectedCallback() {
    if (!this.hasConnected) {
      this.hasConnected = true;

      const template = document.getElementById(
        "calendarEventCreateEditDialogTemplate"
      );
      this.append(template.content.cloneNode(true));
      this.#categoryRow.bindEventSession(this.calendarEventSessionKey);
      this.querySelector(
        "calendar-event-create-edit-location-row"
      ).bindEventSession(this.calendarEventSessionKey);
      this.querySelector("calendar-event-video-row").bindEventSession(
        this.calendarEventSessionKey
      );
      this.querySelector(
        "calendar-event-create-edit-reminders-row"
      ).bindEventSession(this.calendarEventSessionKey);
      this.querySelector("calendar-event-description-subview").bindEventSession(
        this.calendarEventSessionKey
      );

      this.#attendeesRow.bindEventSession(this.calendarEventSessionKey);
      this.querySelector("calendar-event-attachments-row").bindEventSession(
        this.calendarEventSessionKey
      );
      this.querySelector("calendar-event-date-time-row").bindEventSession(
        this.calendarEventSessionKey
      );
      this.querySelector("calendar-event-repeat-subview").bindEventSession(
        this.calendarEventSessionKey
      );
      this.#calendarSelect = this.querySelector(".calendar-selector");
      this.#availabilitySelect = this.querySelector(".availability-selector");
      this.#privacySelect = this.querySelector("#privacySelect");
      this.addEventListener("cancel", this);

      this.setAttribute("is", "calendar-event-create-edit-dialog");

      this.#subviewManager = this.querySelector(
        "calendar-dialog-subview-manager"
      );
      this.#subviewManager.append(
        this.ownerDocument.importNode(lazy.attachmentsSubviewTemplate, true)
      );

      this.addEventListener("change", this);
      this.addEventListener("input", this);
      this.addEventListener("focusout", this);
      this.addEventListener("mouseover", this);
      this.addEventListener("mouseout", this);
      this.addEventListener("command", this);
      this.#menu.addEventListener("popupshown", this);
      this.#menu.addEventListener("popuphidden", this);

      window.MozXULElement?.insertFTLIfNeeded("messenger/calendarDialog.ftl");
      document.l10n.setAttributes(this, "calendar-event-create-edit-dialog");

      // Wait for Fluent to name the controls before first showing the dialog.
      if (document.hasPendingL10nMutations) {
        this.#initialLocalization = new Promise(resolve =>
          document.addEventListener("L10nMutationsFinished", resolve, {
            once: true,
          })
        );
      }
    }

    this.addEventListener("calendar-dialog-open-subview", this);
    this.addEventListener("calendar-dialog-close-subview", this);
    this.addEventListener("click", this);

    if (!this.#stopObservingCalendarOptions) {
      const updateChoices = calendars => {
        this.dispatch(
          refreshCalendarOptions({
            sessionKey: this.calendarEventSessionKey,
            calendars,
          })
        );
      };

      this.#stopObservingCalendarOptions = observeCalendarOptions(
        updateChoices,
        window
      );
      updateChoices(loadCalendarOptions().calendars);
    }

    this.initializeCalendarEventRoute();
  }

  /**
   * Stops choice updates and removes the disconnected dialog's cached choices.
   */
  disconnectedCallback() {
    document.removeEventListener("keydown", this);
    this.#stopObservingCalendarOptions?.();
    this.#stopObservingCalendarOptions = null;
    super.disconnectedCallback();

    this.dispatch(
      clearCalendarOptions({ sessionKey: this.calendarEventSessionKey })
    );
  }

  /**
   * Maps selectors for click events to their handler functions.
   *
   * @type {Record<string, function(MouseEvent): void>}
   */
  #clickHandlers = {
    ".close-button": event =>
      this.#requestDismissal(event.target.closest(".close-button")),
    "#calendarEventCreateEditDialogMenuButton": () => this.#openMenu(),
    ".calendar-event-save": () => {
      this.save();
    },
  };

  handleEvent(event) {
    switch (event.type) {
      case "change":
        this.#onCalendarChange(event);
        this.#onAvailabilityChange(event);
        this.#onPrivacyChange(event);
        break;
      case "cancel":
        if (event.target === this && !event.defaultPrevented) {
          this.#requestDismissal(this.#getDismissalTrigger());
        }
        break;
      case "click":
        if (this.#discardConfirmation) {
          this.#onDiscardConfirmationClick(event);
          break;
        }

        for (const [selector, handler] of Object.entries(this.#clickHandlers)) {
          if (event.target.closest(selector)) {
            handler(event);
            break;
          }
        }
        break;
      case "keydown":
        if (!this.open || event.defaultPrevented) {
          break;
        }

        if (this.#discardConfirmation) {
          this.#onDiscardConfirmationKeyDown(event);
        } else if (this.#isDirty && event.key === "Escape") {
          const activeDialog = event.target.closest?.("dialog[open]");

          if (activeDialog && activeDialog !== this) {
            break;
          }

          event.preventDefault();
          this.#requestDismissal(this.#getDismissalTrigger());
        }
        break;
      case "focusin":
        if (!this.#discardConfirmation.element.contains(event.target)) {
          this.#focusDiscardButton(this.#discardConfirmation.backButton);
        }
        break;
      case "command":
        if (this.#discardConfirmation) {
          break;
        }

        for (const [selector, handler] of Object.entries(
          this.#commandHandlers
        )) {
          if (event.target.closest(selector)) {
            handler(event);
            break;
          }
        }
        break;
      case "popupshown":
        this.#menuButton.setAttribute("aria-expanded", "true");
        this.#menu.dispatchEvent(
          new KeyboardEvent("keydown", { keyCode: KeyboardEvent.DOM_VK_DOWN })
        );
        break;
      case "popuphidden":
        this.#menuButton.setAttribute("aria-expanded", "false");
        this.#menuButton.focus();
        break;
      case "input":
        if (event.target.matches(".event-title-input")) {
          this.#updateTitleTooltip(event.target);
          this.updateDraftSection("title", { title: event.target.value });
          this.#setTitleValidity(event.target);
        }
        break;
      case "focusout":
        if (event.target.matches(".event-title-input")) {
          this.#setTitleValidity(event.target);
        }
        break;
      case "mouseover":
      case "mouseout":
        if (event.target.matches(".event-title-input")) {
          this.#updateTitleTooltip(event.target);
        }
        break;
      case "calendar-dialog-open-subview":
        this.#openSubview(event.target);
        break;
      case "calendar-dialog-close-subview":
        this.#closeSubview(event.target);
        break;
    }
  }

  /**
   * Returns title validity from the text and the input's native length check.
   * A loaded title can exceed 180 characters until the user edits it.
   *
   * @param {string} value - The title text.
   * @param {boolean} isTooLong - The title input's native length result.
   * @returns {CalendarEventDraftSectionValidity} The title validation result.
   */
  #getTitleValidity(value, isTooLong) {
    if (!value.trim()) {
      return {
        valid: false,
        messageId: "calendar-event-title-required",
      };
    }

    if (isTooLong) {
      return {
        valid: false,
        messageId: "calendar-event-title-too-long",
      };
    }

    return { valid: true };
  }

  /**
   * Stores the title input's validation result.
   *
   * @param {HTMLInputElement} input - The title input.
   */
  #setTitleValidity(input) {
    this.dispatch(
      setSectionValidity({
        section: "title",
        sessionKey: this.calendarEventSessionKey,
        validity: this.#getTitleValidity(input.value, input.validity.tooLong),
      })
    );
  }

  /**
   * Applies calendar changes from the current, enabled dropdown.
   *
   * @param {Event} event - The change event received by this dialog.
   */
  #onCalendarChange(event) {
    const select = this.#calendarSelect;

    // Other dropdowns in the dialog must not change the calendar.
    if (!select || event.target !== select || select.disabled) {
      return;
    }

    this.dispatch(
      changeCalendar({
        sessionKey: this.calendarEventSessionKey,
        calendarId: select.value,
      })
    );
  }

  /**
   * Set the title tooltip when the input text is clipped; otherwise clear it.
   *
   * @param {HTMLInputElement} input - The title input.
   */
  #updateTitleTooltip(input) {
    input.title = input.scrollWidth > input.clientWidth ? input.value : "";
  }

  /**
   * Opens the requested subview and moves focus to it.
   *
   * @param {HTMLElement} row - The navigation row that requested the subview.
   */
  #openSubview(row) {
    // The dialog can switch events while it is open. Ignore navigation until
    // the current event draft is ready.
    if (!this.#isNavigationCurrent?.()) {
      return;
    }

    const subviewId = row.getAttribute("subview-id");

    this.#subviewManager.showSubview(subviewId);
    this.#subviewManager.querySelector(`[id="${subviewId}"]`).focus();
  }

  /**
   * Shows the main subview and focuses the row that opened the subview.
   *
   * @param {HTMLElement} subview - The subview that requested to close.
   */
  #closeSubview(subview) {
    const row = this.querySelector(`[subview-id="${subview.id}"]`);

    this.#subviewManager.showDefaultSubview();
    row?.focusRowAction();
  }

  /**
   * Returns to the main view when the route clears. Moves focus to the
   * dialog if the active subview closes.
   */
  #resetSubviewNavigation() {
    if (!this.#isNavigationCurrent) {
      return;
    }

    const shouldRestoreFocus =
      this.open && !this.#subviewManager.isDefaultSubviewVisible();

    this.#isNavigationCurrent = null;
    this.#subviewManager.showDefaultSubview();

    if (shouldRestoreFocus) {
      this.focus();
    }
  }

  /**
   * Applies one availability patch from the current enabled control.
   *
   * @param {Event} event - The received change event.
   */
  #onAvailabilityChange(event) {
    const select = this.#availabilitySelect;

    // A detached control can still deliver a queued event after a draft reset.
    if (!select || event.target !== select || select.disabled || !this.open) {
      return;
    }

    if (!["default", "busy", "free"].includes(select.value)) {
      return;
    }

    this.updateDraftSection("availability", { availability: select.value });
  }

  /**
   * Updates the draft state with the selected privacy option.
   *
   * @param {Event} event - The change event.
   */
  #onPrivacyChange(event) {
    const privacySelect = this.#privacySelect;

    // Return early in case there is a queued event after the draft has been
    // reset.
    if (
      !privacySelect ||
      event.target !== privacySelect ||
      privacySelect.disabled ||
      !this.open
    ) {
      return;
    }

    this.updateDraftSection("privacy", { privacy: privacySelect.value });
  }

  /**
   * Updates availability and replaces controls belonging to an obsolete draft.
   *
   * @param {object|undefined} oldValue - The previously observed control values.
   * @param {object} viewModel - The observed value, baseline, and disabled state.
   */
  #renderAvailability(oldValue, viewModel) {
    if (!this.#availabilitySelect) {
      return;
    }

    const restoreFocus =
      this.open &&
      (document.activeElement === this.#availabilitySelect ||
        (this.#restoreAvailabilityFocus && document.activeElement === this));

    if (oldValue?.baseline !== viewModel.baseline) {
      // Removing the old select ends its native popup interaction. Its events
      // must not change the replacement draft, even when the session key stays.
      const select = this.#availabilitySelect.cloneNode(true);

      this.#availabilitySelect.replaceWith(select);
      this.#availabilitySelect = select;
    }

    this.#availabilitySelect.value = viewModel.value ?? "default";
    this.#availabilitySelect.disabled = viewModel.disabled;
    this.#restoreAvailabilityFocus =
      restoreFocus && viewModel.baseline === null;

    if (!restoreFocus) {
      return;
    }

    const target = viewModel.disabled ? this : this.#availabilitySelect;

    target.focus();
  }
  /**
   * Updates privacy select value.
   *
   * @param {object} viewModel - The observed value, baseline, and disabled state.
   */
  #renderPrivacy(viewModel) {
    if (!this.#privacySelect) {
      return;
    }

    this.#privacySelect.value = viewModel.value ?? "default";
    this.#privacySelect.disabled = viewModel.disabled;
  }

  /**
   * Returns true so an empty route can open this dialog in create mode.
   *
   * @returns {boolean}
   */
  get allowsEmptyCalendarEventRoute() {
    return true;
  }

  /**
   * Updates a group of related fields, such as the start and end times.
   * The caller must supply every draft property for the section, including
   * unchanged values. The reducer compares only the supplied properties with
   * their starting values. If a changed property is omitted, the section can
   * lose its changed status.
   *
   * @param {string} section - The name used to track changes to this field group.
   * @param {CalendarEventDraft} patch - All draft properties for the section.
   */
  updateDraftSection(section, patch) {
    this.dispatch(
      updateSection({
        patch,
        section,
        sessionKey: this.calendarEventSessionKey,
      })
    );
  }

  /**
   * Resets the starting and current values for a create draft.
   * The caller supplies the defaults. Route code chooses the calendar default.
   *
   * @param {CalendarEventDraft} initialDraft - Field defaults for the new draft.
   */
  resetCreateDraft(initialDraft) {
    this.dispatch(
      resetForCreate({
        initialDraft,
        sessionKey: this.calendarEventSessionKey,
      })
    );
  }

  /**
   * Updates controls and schedules dialog closure when Save succeeds.
   *
   * @param {string} fieldName - The selector name supplied to the observer.
   * @param {*} oldValue - The previously observed value.
   * @param {*} newValue - The value returned by the selector after the change.
   */
  handleStateChange(fieldName, oldValue, newValue) {
    super.handleStateChange(fieldName, oldValue, newValue);

    if (fieldName == "availabilityControl") {
      this.#renderAvailability(oldValue, newValue);
    } else if (fieldName == "saveViewModel") {
      // An earlier observer callback can move focus and dispatch another action.
      this.#renderSave(this.selectValue("saveViewModel"));
    } else if (fieldName == "completedSaveRequestId") {
      this.#scheduleCloseAfterSave(newValue);
    } else if (fieldName == "showMenu") {
      this.#renderMenu(newValue);
    } else if (fieldName == "deleteIdentity") {
      this.#renderDeleteItem(newValue);
    } else if (fieldName == "descriptionPreview") {
      this.#renderDescriptionPreview(newValue);
    } else if (fieldName == "isDirty") {
      this.#isDirty = newValue;
      this.#updateClosedBy();
    } else if (fieldName == "dirtySections") {
      this.#dirtySections = newValue;
      this.#renderDirtySections();
    } else if (fieldName == "canClose") {
      this.#updateClosedBy();
    } else if (fieldName == "calendarControl") {
      this.#renderCalendarControl(oldValue, newValue);
    } else if (fieldName == "calendarColor") {
      this.#renderCalendarColor(newValue);
    } else if (fieldName == "calendarAvailability") {
      this.#renderCalendarAvailability(newValue);
    } else if (fieldName == "isCalendarInvalid") {
      this.#renderCalendarValidity(newValue);
    } else if (fieldName == "titleViewModel") {
      this.#renderTitle(newValue);
    } else if (fieldName == "privacyControl") {
      this.#renderPrivacy(newValue);
    }
  }

  /**
   * Shows a plain-text preview of the current Description in the main view.
   *
   * @param {{text: string, slot: string, labelId: string}} previewData
   *   - The text, slot, and label to display.
   */
  #renderDescriptionPreview({ text, slot, labelId }) {
    const row = this.querySelector("#descriptionNavigationRow");

    if (!row) {
      return;
    }

    const preview = row.querySelector(".calendar-event-description-preview");

    preview.textContent = text;

    if (preview.slot == slot) {
      return;
    }

    preview.slot = slot;
    document.l10n.setAttributes(row.querySelector('[slot="label"]'), labelId);
  }

  /**
   * Updates the event title input, adding required message when applicable.
   *
   * @param {CalendarEventTitleViewModel} titleViewModel - The title data.
   */
  #renderTitle({ labelId, value, isInvalid, messageId }) {
    const input = this.querySelector(".event-title-input");
    if (!input) {
      return;
    }

    if (input.value != value) {
      input.value = value;
    }
    this.#updateTitleTooltip(input);

    document.l10n.setAttributes(input, labelId);
    input.ariaInvalid = isInvalid ? "true" : null;

    const required = this.querySelector(".event-title-required");
    required.hidden = !messageId;

    if (messageId) {
      document.l10n.setAttributes(required, messageId);
      input.setAttribute("aria-errormessage", required.id);
    } else {
      input.removeAttribute("aria-errormessage");
    }
  }

  /**
   * Schedules closing if the completed Save still belongs to this session.
   *
   * @param {?string} requestId - The successful Save request, or null.
   */
  #scheduleCloseAfterSave(requestId) {
    if (!requestId) {
      return;
    }

    // Closing dispatches cleanup actions. Wait for the current observer update
    // to finish before closing.
    queueMicrotask(() => {
      if (requestId !== this.selectValue("completedSaveRequestId")) {
        return;
      }

      this.close();
      this.#clearSavedRouteAttributes();
    });
  }

  /**
   * Removes saved route IDs without starting another route load.
   */
  #clearSavedRouteAttributes() {
    // Closing already cleared the session. Remove the saved route IDs
    // without starting a new route load from each attribute callback.
    this.#clearingSavedIds = true;
    for (const attribute of this.#routeAttributes) {
      this.removeAttribute(attribute);
    }
    this.#clearingSavedIds = false;
  }

  /**
   * Sets the input dates for a new event and updates the route.
   * Ignores route changes while Save or Delete is pending.
   *
   * @param {CalendarEventDialogRouteAttributes} [route] - The requested event.
   * @param {?CalendarEventCreateDates} [createDates=null] - Date and time input
   *   for a new event.
   */
  setCalendarEventRoute(route, createDates = null) {
    if (!this.selectValue("canClose")) {
      return;
    }

    this.#createDates = createDates;
    super.setCalendarEventRoute(route);
  }

  /**
   * Updates the route when an attribute changes.
   * Restores route attributes while Save or Delete is pending.
   * Ignores attribute changes during saved-ID cleanup.
   *
   * @param {string} attribute - The changed attribute.
   * @param {?string} oldValue - Its previous value.
   * @param {?string} newValue - Its requested value.
   */
  attributeChangedCallback(attribute, oldValue, newValue) {
    // Attribute restoration and saved-ID cleanup invoke this callback again.
    // Those internal changes must not reach the route loader.
    if (this.#clearingSavedIds || this.#restoringRoute) {
      return;
    }

    if (
      this.#routeAttributes.includes(attribute) &&
      !this.selectValue("canClose")
    ) {
      // Keep the current event and draft until Save or Delete finishes.
      this.#restoringRoute = true;

      if (oldValue === null) {
        this.removeAttribute(attribute);
      } else {
        this.setAttribute(attribute, oldValue);
      }

      this.#restoringRoute = false;

      return;
    }

    super.attributeChangedCallback(attribute, oldValue, newValue);
  }

  /**
   * Discards the draft and closes the dialog unless Save is pending.
   */
  close() {
    if (!this.selectValue("canClose")) {
      return;
    }

    this.#createDates = null;

    // Leave focus inside the dialog until native close restores the opener.
    document.removeEventListener("focusin", this);
    document.removeEventListener("keydown", this);
    super.close();
  }

  #updateClosedBy() {
    // A native Escape close can proceed even if its cancel event cannot be
    // prevented. Handle Escape in the dialog while the draft needs confirmation.
    const canCloseNatively = !this.#isDirty && this.selectValue("canClose");

    this.setAttribute("closedby", canCloseNatively ? "closerequest" : "none");
  }

  /**
   * Returns the focused control, including a control inside a row.
   *
   * @returns {?Element} The element to focus if the user goes back.
   */
  #getDismissalTrigger() {
    let trigger = document.activeElement;

    while (trigger?.shadowRoot?.activeElement) {
      trigger = trigger.shadowRoot.activeElement;
    }

    return trigger;
  }

  /**
   * Opens the requested event after confirming dismissal of a dirty draft.
   * If the user goes back or the route changes, drops the request.
   *
   * @param {function(): Promise<boolean>} navigate - Opens the requested event.
   * @returns {?Promise<boolean>} The result of opening the event if
   *   navigation starts now. If the request needs confirmation, Discard starts
   *   the navigation separately.
   */
  navigateAfterDiscard(navigate) {
    if (!this.open) {
      return navigate();
    }

    return this.#requestDismissal(this.#getDismissalTrigger(), navigate);
  }

  /**
   * Closes or switches the current dialog, asking first if the draft is dirty.
   *
   * @param {?Element} trigger - The control to focus if the user goes back.
   * @param {function(): Promise<boolean>} [navigate] - Opens the requested event.
   * @returns {?Promise<boolean>} The result of immediate navigation.
   */
  #requestDismissal(trigger, navigate) {
    if (
      !this.open ||
      this.#discardConfirmation ||
      !this.selectValue("canClose")
    ) {
      return null;
    }

    if (this.#isDirty) {
      this.#showDiscardConfirmation(trigger, () => {
        this.close();
        navigate?.().catch(console.error);
      });

      return null;
    }

    if (navigate) {
      return navigate();
    }

    this.close();

    return null;
  }

  /**
   * Opens the overlay and focuses Back once its accessible name is ready.
   *
   * @param {?Element} trigger - The control that requested dismissal.
   * @param {function(): void} discard - Closes the current draft on Discard.
   */
  #showDiscardConfirmation(trigger, discard) {
    const fragment = document.importNode(
      lazy.discardConfirmationTemplate,
      true
    );
    const element = fragment.firstElementChild;
    const panel = element.querySelector(".calendar-event-discard-panel");
    const heading = panel.querySelector("h2");
    const description = panel.querySelector("p");
    const [backButton, discardButton] = panel.querySelectorAll("button");

    heading.id = `${this.calendarEventSessionKey}-discard-title`;
    description.id = `${this.calendarEventSessionKey}-discard-description`;
    panel.setAttribute("aria-labelledby", heading.id);
    panel.setAttribute("aria-describedby", description.id);

    this.#discardConfirmation = {
      element,
      trigger,
      discard,
      backButton,
      discardButton,
    };

    this.#renderDirtySections();
    this.#setDiscardBackgroundInert(true);

    // Open XUL popups can outlive the controls that opened them.
    for (const popup of this.querySelectorAll("menupopup")) {
      if (popup.state !== "closed") {
        popup.hidePopup();
      }
    }

    this.append(fragment);

    // A route change can remove the overlay while Fluent translates it.
    document.l10n
      .translateFragment(element)
      .catch(console.error)
      .then(() => {
        if (this.#discardConfirmation?.element === element) {
          document.addEventListener("focusin", this);
          this.#focusDiscardButton(backButton);
        }
      });
  }

  /**
   * Lists the changed sections with known labels in the confirmation.
   */
  #renderDirtySections() {
    if (!this.#discardConfirmation) {
      return;
    }

    const labels = [];

    for (const section of this.#dirtySections) {
      const labelId = dirtySectionLabels.get(section);

      if (!labelId) {
        continue;
      }

      const item = document.createElement("li");

      document.l10n.setAttributes(item, labelId);
      labels.push(item);
    }

    const list = this.#discardConfirmation.element.querySelector("ul");

    list.replaceChildren(...labels);

    // `#showDiscardConfirmation` translates the full overlay after adding it.
    if (!list.isConnected) {
      return;
    }

    document.l10n.translateFragment(list).catch(console.error);
  }

  /**
   * Sets whether the editor behind the confirmation can receive input.
   *
   * @param {boolean} isInert - True to block input and focus.
   */
  #setDiscardBackgroundInert(isInert) {
    this.querySelector(".calendar-event-create-edit-dialog-header").inert =
      isInert;
    this.#subviewManager.inert = isInert;
  }

  /**
   * Keeps the draft on Back. Runs the pending close or switch on Discard.
   *
   * @param {MouseEvent} event - The click in the editor.
   */
  #onDiscardConfirmationClick(event) {
    const { backButton, discardButton, discard } = this.#discardConfirmation;
    const button = event.target.closest("button");

    if (button === backButton) {
      this.#removeDiscardConfirmation(true);
    } else if (button === discardButton) {
      discard();
    }
  }

  /**
   * Returns to the draft on Escape.
   * Moves focus between Back and Discard on Tab or Shift+Tab.
   *
   * @param {KeyboardEvent} event - The key pressed while confirming.
   */
  #onDiscardConfirmationKeyDown(event) {
    const { backButton, discardButton } = this.#discardConfirmation;

    if (event.key === "Escape") {
      event.preventDefault();
      this.#removeDiscardConfirmation(true);

      return;
    }

    if (
      event.key === "Tab" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();

      const nextButton =
        document.activeElement === backButton ? discardButton : backButton;

      this.#focusDiscardButton(nextButton);
    }
  }

  /**
   * Focuses a confirmation button and scrolls it fully into view. Focus alone
   * can leave part of the button outside the visible area.
   *
   * @param {HTMLButtonElement} button - The button to focus.
   */
  #focusDiscardButton(button) {
    button.scrollIntoView({ block: "nearest", inline: "nearest" });
    button.focus({ preventScroll: true });
  }

  /**
   * Removes the confirmation and releases its pending close or switch.
   *
   * @param {boolean} [restoreFocus=false] - Whether to return to the trigger.
   */
  #removeDiscardConfirmation(restoreFocus = false) {
    if (!this.#discardConfirmation) {
      return;
    }

    const { element, trigger } = this.#discardConfirmation;

    // The dialog's session key is reused when the route changes. Remove the
    // old buttons so an action on them cannot close the replacement draft.
    this.#discardConfirmation = null;
    document.removeEventListener("focusin", this);
    element.remove();
    this.#setDiscardBackgroundInert(false);

    if (restoreFocus) {
      const focusTarget = trigger?.isConnected ? trigger : this;

      focusTarget.focus({ preventScroll: true });
    }
  }

  /**
   * Saves the unsaved values for the current create or edit session.
   * Checks dates and times in both modes before starting Save. Create mode
   * also runs the registered validators. Edit mode checks stored results.
   *
   * @returns {Promise<CalendarEventDialogSaveResult>}
   *   The Save result, with saved IDs in `identity` after a successful edit.
   *   `success` means the Calendar transaction finished. The state observer
   *   schedules closing separately. `unavailable` means the dialog is closed
   *   or the current session cannot start Save.
   */
  async save() {
    if (!this.open || this.#discardConfirmation) {
      return { status: "unavailable" };
    }

    if (
      !this.querySelector(
        "calendar-event-create-edit-reminders-row"
      ).reportValidity()
    ) {
      return { status: "invalid" };
    }

    // The top-level Thunderbird window supplies doTransaction and the prompt
    // for editing one occurrence or its whole series. Use these functions to
    // preserve Calendar's Undo and meeting-message behavior.
    const host = window.top;
    const dateTimeRow = this.querySelector("calendar-event-date-time-row");
    const isTitleTooLong =
      this.querySelector(".event-title-input").validity.tooLong;

    return store.dispatch(
      saveCalendarEvent({
        sessionKey: this.calendarEventSessionKey,
        isEditReady: this.#editReady,
        hasInvalidDateTimeInput: dateTimeRow.hasInvalidDateTimeInput(),
        fields: this.saveFields,
        titleField: {
          keys: ["title"],
          validate: ({ title = "" }) =>
            this.#getTitleValidity(title, isTitleTooLong),
          apply: (event, { title }) => {
            event.title = title;
          },
        },
        chooseOccurrence: event =>
          host.promptOccurrenceModification(event, true, "edit")[0],
        transact: (event, original) => {
          const responseMode =
            event.getProperty("X-MOZ-SEND-INVITATIONS") == "FALSE"
              ? Ci.calIItipItem.NONE
              : Ci.calIItipItem.AUTO;

          return host.doTransaction(
            original ? "modify" : "add",
            event,
            event.calendar,
            original,
            null,
            { responseMode }
          );
        },
      })
    );
  }

  /**
   * Displays Save progress and failures for keyboard and screen reader users.
   *
   * @param {CalendarEventSaveViewModel} viewModel - The selected Save values.
   */
  #renderSave(viewModel) {
    const body = this.querySelector(".calendar-event-create-edit-dialog-body");

    // Store updates can arrive before connectedCallback creates the content.
    if (!body) {
      return;
    }

    const { isSaving } = viewModel;

    body.setAttribute("aria-busy", isSaving ? "true" : "false");

    this.#renderSaveStatus(viewModel);
    this.#renderSaveButton(viewModel);
  }

  /**
   * Enables or disables the Save button from the draft and operation status.
   * If Save is pending and the button has focus, moves focus to the dialog.
   *
   * @param {CalendarEventSaveViewModel} viewModel - The selected Save values.
   */
  #renderSaveButton({ isSaveDisabled, isSaving }) {
    const button = this.querySelector(".calendar-event-save");
    if (!button) {
      return;
    }

    button.disabled = isSaveDisabled;

    // Move focus from the newly disabled button to the dialog so keyboard
    // users retain a focus target while Save is pending.
    if (isSaving && document.activeElement === button) {
      this.focus();
    }
  }

  /**
   * Sets the Save status message and the calendar error description.
   *
   * @param {CalendarEventSaveViewModel} viewModel - The selected Save values.
   */
  #renderSaveStatus({ statusMessageId, isCalendarInvalid }) {
    // aria-busy tells assistive software that body updates are incomplete.
    // Keep the status outside that body so a screen reader can announce Save
    // progress without waiting for the body to stop being busy.
    const statusMessage = this.querySelector(
      ".calendar-event-save-status-text"
    );
    if (!statusMessage) {
      return;
    }

    statusMessage.id = `${this.calendarEventSessionKey}-save-status`;
    if (statusMessageId) {
      document.l10n.setAttributes(statusMessage, statusMessageId);
    } else {
      // Removing the ID leaves the previous translation in place.
      delete statusMessage.dataset.l10nId;
      statusMessage.textContent = "";
    }

    if (!this.#calendarSelect) {
      return;
    }

    if (isCalendarInvalid) {
      this.#calendarSelect.setAttribute("aria-describedby", statusMessage.id);
    } else {
      this.#calendarSelect.ariaDescribedByElements = [];
    }
  }

  /**
   * Returns the dialog's category row.
   *
   * @returns {?CalendarEventCategoryRow} The category row, or null when absent.
   */
  get #categoryRow() {
    return this.querySelector("calendar-event-category-row");
  }

  get #attendeesRow() {
    return this.querySelector("calendar-event-attendees-row");
  }

  /**
   * Applies calendar options and the selected value.
   *
   * @param {CalendarEventCalendarControlViewModel|undefined} oldValue - The
   *   previously observed control values, or undefined before the first update.
   * @param {CalendarEventCalendarControlViewModel} viewModel - The new values.
   */
  #renderCalendarControl(oldValue, viewModel) {
    if (!this.#calendarSelect) {
      return;
    }

    if (oldValue?.options !== viewModel.options) {
      this.#renderCalendarOptions(viewModel.options);
    }

    this.#calendarSelect.value = viewModel.value;
  }

  /**
   * Replaces the option nodes with the values returned by the options selector.
   *
   * @param {CalendarEventCalendarOption[]} options - The displayed choices.
   */
  #renderCalendarOptions(options) {
    this.#calendarSelect.replaceChildren(
      ...options.map(({ value, label, disabled }) => {
        const option = document.createElement("option");

        option.value = value;
        option.textContent = label;
        option.disabled = disabled;

        return option;
      })
    );
  }

  /**
   * Sets the calendar control's disabled state and focus.
   *
   * @param {CalendarEventCalendarAvailabilityViewModel} availability - The
   *   disabled state and request number.
   */
  #renderCalendarAvailability({ disabled, generation }) {
    if (!this.#calendarSelect) {
      return;
    }

    const restoreFocus =
      this.open &&
      (document.activeElement === this.#calendarSelect ||
        (this.#restoreCalendarFocus && document.activeElement === this));

    this.#calendarSelect.disabled = disabled;
    this.#restoreCalendarFocus = restoreFocus && generation === null;

    if (!restoreFocus) {
      return;
    }

    const focusTarget = disabled ? this : this.#calendarSelect;

    focusTarget.focus();
  }

  /**
   * Displays the calendar color, or hides the swatch when no calendar is selected.
   *
   * @param {?string} calendarId - The selected calendar ID, or null.
   */
  #renderCalendarColor(calendarId) {
    if (!this.#calendarSelect) {
      return;
    }

    const swatch = this.querySelector(".calendar-color");

    swatch.hidden = calendarId === null;
    swatch.style.backgroundColor =
      calendarId === null
        ? ""
        : `var(--calendar-${cal.view.formatStringForCSSRule(calendarId)}-backcolor)`;
  }

  /**
   * Sets the calendar control's accessible validation state.
   *
   * @param {boolean} isInvalid - Whether the selected calendar failed validation.
   */
  #renderCalendarValidity(isInvalid) {
    if (!this.#calendarSelect) {
      return;
    }

    this.#calendarSelect.ariaInvalid = isInvalid ? "true" : "false";
  }

  /**
   * Shows the More button for an edit draft.
   * Closes the menu when the More button is hidden.
   *
   * @param {boolean} showMenu - Whether an edit draft exists.
   */
  #renderMenu(showMenu) {
    // Store updates can arrive before connectedCallback creates the menu button.
    if (!this.#menuButton) {
      return;
    }

    this.#menuButton.hidden = !showMenu;
    if (!showMenu) {
      this.#menu.hidePopup();
      this.#menuButton.setAttribute("aria-expanded", "false");
    }
  }

  /**
   * Disables the Delete menu item while Delete is unavailable.
   *
   * @param {?CalendarEventSourceIdentity} identity - The event to delete, or
   *   null if Delete is unavailable.
   */
  #renderDeleteItem(identity) {
    // Store updates can arrive before connectedCallback creates the menu.
    const item = this.querySelector(
      "#calendarEventCreateEditDialogDeleteEvent"
    );
    if (item) {
      item.disabled = !identity;
    }
  }

  /**
   * Returns the button for the event actions menu.
   *
   * @returns {?HTMLButtonElement} The menu button, or null when absent.
   */
  get #menuButton() {
    return this.querySelector("#calendarEventCreateEditDialogMenuButton");
  }

  /**
   * Returns the event actions popup.
   *
   * @returns {?XULPopupElement} The actions popup, or null when absent.
   */
  get #menu() {
    return this.querySelector("#calendarEventCreateEditDialogMenu");
  }

  #commandHandlers = {
    "#calendarEventCreateEditDialogDeleteEvent": () =>
      this.#requestDeleteEvent(),
  };

  /**
   * Opens the event actions menu anchored to its button.
   */
  #openMenu() {
    this.#menu.openPopup(this.#menuButton, "after_end");
  }

  /**
   * Requests deletion of the event currently being edited.
   * Dispatches `deleteevent` with the source identity in `detail`, then
   * deletes the event after the user confirms.
   */
  #requestDeleteEvent() {
    const identity = this.selectValue("deleteIdentity");

    if (!identity) {
      return;
    }

    this.dispatchEvent(
      new CustomEvent("deleteevent", { bubbles: true, detail: identity })
    );
    this.#deleteEvent(identity);
  }

  /**
   * Asks the user to confirm in `calendarPrompt.xhtml`, as the read dialog
   * does. Then deletes the event with `doTransaction`. For a recurring event,
   * the user chooses between deleting this occurrence and deleting all of them.
   *
   * The prompt is always shown for a recurring event. Otherwise it is skipped
   * if `calendar.item.promptDelete` is false.
   *
   * While Delete is pending, the dialog blocks Delete, Save, and closing.
   * It also ignores route changes. Cancel releases the pending operation.
   * If the event load or transaction fails, the dialog keeps the draft and
   * shows an error. A successful transaction closes the dialog.
   *
   * @param {CalendarEventSourceIdentity} identity - The event to delete.
   */
  async #deleteEvent(identity) {
    const operation = {
      sessionKey: this.calendarEventSessionKey,
      kind: "delete",
      requestId: Services.uuid.generateUUID().toString(),
    };
    this.dispatch(operationStarted(operation));

    let errorCode = "event-delete-unavailable";
    try {
      const { event } = await loadCalendarEventSource(identity);
      const isRecurring =
        !!event.recurrenceId &&
        !!event.parentItem.recurrenceInfo &&
        lazy.countOccurrences(event) != 1;

      const CANCEL = 0;
      const DELETE_OCCURRENCE = 1;
      const DELETE_ALL = 3;
      let response = DELETE_ALL;

      // A recurring event always prompts, because the user chooses between one
      // occurrence and all of them.
      const shouldPrompt =
        isRecurring ||
        Services.prefs.getBoolPref("calendar.item.promptDelete", true);
      if (shouldPrompt) {
        const returnValue = { value: CANCEL, isRecurring, type: "delete" };
        window.openDialog(
          "chrome://messenger/content/calendarPrompt.xhtml",
          "_blank",
          "centerscreen,chrome,titlebar,modal",
          returnValue
        );
        response = returnValue.value;
      }

      if (response == CANCEL) {
        this.dispatch(operationReleased(operation));
        return;
      }

      errorCode = "event-delete-failed";
      const extResponse = { responseMode: Ci.calIItipItem.USER };
      if (response == DELETE_OCCURRENCE && isRecurring) {
        const series = event.parentItem.clone();
        series.recurrenceInfo.removeOccurrenceAt(event.recurrenceId);
        await window.top.doTransaction(
          "modify",
          series,
          event.calendar,
          event.parentItem,
          null,
          extResponse
        );
      } else {
        await window.top.doTransaction(
          "delete",
          event.parentItem,
          event.calendar,
          null,
          null,
          extResponse
        );
      }
    } catch {
      // Store only the error code, as Save does.
      this.dispatch(
        operationFailed({ ...operation, error: { code: errorCode } })
      );
      return;
    }

    this.dispatch(operationSucceeded(operation));
    this.close();
    this.#clearSavedRouteAttributes();
  }

  /**
   * Opens the dialog after the current route finishes loading.
   * A calendar cell or selected-range event places the dialog beside that
   * target. Other callers get a dialog centered in the visible calendar view,
   * or the tab panel when the calendar view is unavailable.
   * On first opening, focuses the calendar control if enabled, or the dialog.
   * For an already open dialog, does not set focus after loading.
   *
   * @param {?Event} [event] - The event that supplies a placement target, if any.
   * @returns {Promise<boolean>} Whether the dialog was shown.
   */
  async show(event) {
    const calendarDisplayBox = document.getElementById("calendarDisplayBox");
    const calendarDisplayBoxRect = calendarDisplayBox?.getBoundingClientRect();
    const hasCalendarDisplayBox =
      calendarDisplayBoxRect?.width > 0 && calendarDisplayBoxRect.height > 0;
    const fallbackContainer =
      document.getElementById("tabpanelcontainer") ?? document.documentElement;

    this.container = hasCalendarDisplayBox
      ? calendarDisplayBox
      : fallbackContainer;

    const wasOpen = this.open;
    const shown = await super.show(event);

    // Do not reset focus here if the dialog was already open before loading.
    if (shown && !wasOpen && this.open) {
      // The editor is modeless. Escape can reach the document from outside it.
      document.addEventListener("keydown", this);

      const focusTarget =
        this.#calendarSelect?.disabled === false ? this.#calendarSelect : this;
      focusTarget.focus();
    }

    return shown;
  }

  /**
   * Starts create mode, waits for localized controls, and adds the calendar default.
   *
   * @param {CalendarEventDialogRouteRequest} route - The route number and a
   *   check that this request still belongs to the dialog.
   * @returns {Promise<void>} Resolves after the controls are translated and
   *   applying an available calendar default, or after an old route stops
   *   without applying its remaining results. Loading or translation errors
   *   reject it.
   */
  async onEmptyCalendarEventRoute(route) {
    // Reject an old request before it resets the draft.
    if (!route.isCurrent()) {
      return;
    }

    const createDates = this.#createDates;
    this.#createDates = null;

    this.dispatch(
      initializeCreateDraft({
        sessionKey: this.calendarEventSessionKey,
        route,
        createDates,
      })
    );

    // Wait for localized controls before opening and measuring the dialog.
    await Promise.all([
      this.#categoryRow.renderComplete,
      this.#initialLocalization,
    ]);

    // Apply the queued choice refresh before choosing this route's default.
    await Promise.resolve();

    // If the route changed during translation, do not apply these defaults.
    if (!route.isCurrent()) {
      return;
    }

    this.#isNavigationCurrent = route.isCurrent;

    const windowDefault = cal.view.getCompositeCalendar(window).defaultCalendar;
    const defaultCalendar =
      windowDefault && cal.manager.getCalendarById(windowDefault.id)
        ? snapshotCalendar(windowDefault)
        : null;

    this.dispatch(
      initializeCreateCalendar({
        sessionKey: this.calendarEventSessionKey,
        route,
        defaultCalendar,
      })
    );

    if (route.isCurrent()) {
      await document.l10n.translateFragment(
        this.querySelector("calendar-event-create-edit-reminders-row")
      );
    }
  }

  /**
   * Starts edit mode before event loading.
   *
   * @param {CalendarEventSourceIdentity} _identity - The source to load. The
   *   shared source mixin uses this identity.
   * @returns {Promise<void>} Resolves after starting the edit session.
   */
  async onCalendarEventSourceLoadStart(_identity) {
    this.dispatch(
      startEditSession({ sessionKey: this.calendarEventSessionKey })
    );
  }

  /**
   * Copies the saved event into a draft.
   * Waits for category controls, attendee summary, and dialog text before enabling Save.
   *
   * @param {CalendarEventDialogSource} source - The loaded source data and a
   *   check that the source still belongs to the current route.
   * @returns {Promise<void>} Resolves after the current edit display is ready,
   *   or after an old route stops without applying its remaining results.
   *   Loading or translation errors reject it.
   */
  async onCalendarEventSourceLoaded({ snapshot, isCurrent, generation }) {
    if (!isCurrent()) {
      return;
    }

    this.dispatch(
      setCalendarSelection({
        sessionKey: this.calendarEventSessionKey,
        generation,
        calendar: snapshot.calendar,
        canChange: canChangeSourceCalendar(snapshot),
      })
    );

    // An observer can replace the route during the preceding dispatch.
    if (!isCurrent()) {
      return;
    }

    this.dispatch(
      resetFromSource({
        sessionKey: this.calendarEventSessionKey,
        snapshot,
      })
    );

    await Promise.all([
      this.#categoryRow.renderComplete,
      this.#attendeesRow.renderComplete,
      this.#initialLocalization,
    ]);

    // If the route changed during translation, leave the new route alone.
    if (!isCurrent()) {
      return;
    }

    // Localize the dialog before enabling Save.
    await document.l10n.translateFragment(this);

    if (isCurrent()) {
      this.#isNavigationCurrent = isCurrent;
      this.#editReady = true;
      this.#renderSave(this.selectValue("saveViewModel"));
    }
  }

  /**
   * Clears this dialog's calendar choices, draft values, and mode.
   * The source mixin calls this hook when the route changes or closes. The
   * session key stays fixed so the next route uses the same dialog entries.
   */
  onCalendarEventRouteCleared() {
    const shouldFocusDialog = this.open && !!this.#discardConfirmation;

    this.#removeDiscardConfirmation();
    this.#resetSubviewNavigation();
    this.#editReady = false;

    if (shouldFocusDialog) {
      this.focus();
    }

    this.dispatch(
      clearCalendarSelection({ sessionKey: this.calendarEventSessionKey })
    );
    this.dispatch(
      clearCalendarEventDraft({ sessionKey: this.calendarEventSessionKey })
    );
    this.dispatch(
      clearCalendarEventCreateEditSession({
        sessionKey: this.calendarEventSessionKey,
      })
    );
  }
}

customElements.define(
  "calendar-event-create-edit-dialog",
  CalendarEventCreateEditDialog,
  { extends: "dialog" }
);

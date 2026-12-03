/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  DEFAULT_DIALOG_MARGIN,
  PositionedDialog,
} from "./positioned-dialog.mjs";
import { CalendarEventDialogSourceMixin } from "./calendar-event-dialog-source-mixin.mjs";
import { store } from "moz-src:///comm/mail/base/content/state/store.mjs";
import { saveCalendarEventEdit } from "./calendar-event-edit-save.mjs";
import { saveCalendarEventCreate } from "./calendar-event-create-save.mjs";
import { descriptionToPlainText } from "./calendar-event-description-format.mjs";
import {
  calendarEventAvailabilitySaveField,
  calendarEventCategorySaveField,
  calendarEventLocationSaveField,
  calendarEventVideoSaveField,
} from "./calendar-event-save-fields.mjs";
import { availabilityFromTransparency } from "./calendar-event-source-loader.mjs";
import {
  loadCalendarOptions,
  observeCalendarOptions,
  snapshotCalendar,
} from "./calendar-event-calendar-options.mjs";
import {
  clearCalendarEventDraft,
  createInitialCalendarEventDraft,
  initializeFields,
  resetForCreate,
  resetFromSource,
  selectCalendarEventDraftState,
  setSectionValidity,
  updateSection,
} from "./state/calendarEventDraftSlice.mjs";
import {
  clearCalendarEventCreateEditSession,
  selectCalendarEventCreateEditSession,
  startCreateSession,
  startEditSession,
} from "./state/calendarEventCreateEditSessionSlice.mjs";
import {
  changeCalendar,
  clearCalendarOptions,
  clearCalendarSelection,
  selectCalendarChoices,
  setCalendarOptions,
  setCalendarSelection,
} from "./state/calendarEventCalendarSlice.mjs";
import {
  selectAvailabilityControl,
  selectCalendarColorId,
  createCalendarControlSelector,
  selectCalendarAvailability,
  selectTitleViewModel,
  selectCalendarValidity,
  selectCanSave,
  selectDescriptionDocument,
} from "./state/calendar-event-create-edit-selectors.mjs";
import "./calendar-dialog-navigation-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-dialog-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-dialog-subview-manager.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-dialog-toggleable-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-event-description-subview.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-event-category-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-event-video-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-event-guests-row.mjs"; // eslint-disable-line import-x/no-unassigned-import
import "./calendar-event-create-edit-location-row.mjs"; // eslint-disable-line import-x/no-unassigned-import

const { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

/**
 * Displays editable event values, calendar choices, category controls, Video
 * controls, and Location controls.
 *
 * Keeps unsaved values (the draft) in the document's Redux store under a fixed
 * session key. Public getters return copies so callers cannot change the draft.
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
 * Closing clears the draft. While Save is pending, the dialog blocks closing
 * and duplicate Save requests. In edit mode, it also blocks route changes.
 * Other components add size and field rows.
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
   * The latest "create" or "edit" mode and work state for this dialog.
   *
   * @type {?CalendarEventCreateEditSession}
   */
  #createEditSession = null;

  /**
   * The latest source session for this dialog, or null when there is none.
   *
   * @type {?CalendarEventSourceSession}
   */
  #sourceSession = null;

  /**
   * A copy of the current editable values, or null before a draft exists.
   *
   * @type {?CalendarEventDraft}
   */
  #draft = null;

  /**
   * The latest draft values, starting values, changed sections, and validation
   * results for each section.
   *
   * @type {?CalendarEventDraftState}
   */
  #draftState = null;

  /**
   * Names of field sections whose values differ from their starting values.
   *
   * @type {string[]}
   */
  #dirtySections = [];

  /**
   * True when at least one field section differs from its starting values.
   *
   * @type {boolean}
   */
  #isDirty = false;

  /**
   * True when a draft exists, no work is pending, and stored results for enabled
   * sections are valid. This value does not run validation or check permissions.
   * In create mode, the Save button can stay enabled while this value is false
   * so the user can run validation again after correcting a field.
   *
   * @type {boolean}
   */
  #canSave = false;

  /**
   * The mode of the current session, or null when no session exists.
   *
   * @type {"create"|"edit"|null}
   */
  #mode = null;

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
   * Ignore attribute callbacks while clearing saved IDs.
   *
   * @type {boolean}
   */
  #clearingSavedIds = false;

  /**
   * Restore a route attribute while Save is pending.
   *
   * @type {boolean}
   */
  #restoringRoute = false;

  /**
   * Maps each field section to the helper that checks and copies its values.
   * Each helper lists draft properties in `keys` and copies them to an event
   * with `apply`. This dialog registers Availability, Categories, and Video.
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
        canSave: state => selectCanSave(state, this.calendarEventSessionKey),
        createEditSession: state =>
          selectCalendarEventCreateEditSession(
            state,
            this.calendarEventSessionKey
          ),
        draftState: state =>
          selectCalendarEventDraftState(state, this.calendarEventSessionKey),
        descriptionDocument: state =>
          selectDescriptionDocument(state, this.calendarEventSessionKey),
        titleViewModel: state =>
          selectTitleViewModel(state, this.calendarEventSessionKey),
        calendarControl: state =>
          selectCalendarControl(state, this.calendarEventSessionKey),
        calendarChoices: state =>
          selectCalendarChoices(state, this.calendarEventSessionKey),
        calendarColor: state =>
          selectCalendarColorId(state, this.calendarEventSessionKey),
        calendarAvailability: state =>
          selectCalendarAvailability(state, this.calendarEventSessionKey),
        calendarValidity: state =>
          selectCalendarValidity(state, this.calendarEventSessionKey),
      },
      ...args
    );
  }

  /**
   * Starts create mode with the initial draft values. Sets availability from
   * the timed-event preference.
   *
   * @param {CalendarEventDialogRouteRequest} route - The current create route.
   */
  #initializeDraft(route) {
    const transparency = cal.item.getEventDefaultTransparency(false);

    this.dispatch(
      startCreateSession({ sessionKey: this.calendarEventSessionKey })
    );

    // A store observer can replace the route while create mode starts.
    if (!route.isCurrent()) {
      return;
    }

    this.resetCreateDraft({
      ...createInitialCalendarEventDraft(),
      availability: availabilityFromTransparency(transparency),
    });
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
      this.querySelector("calendar-event-description-subview").bindEventSession(
        this.calendarEventSessionKey
      );

      this.#guestsRow.bindEventSession(this.calendarEventSessionKey);
      this.#calendarSelect = this.querySelector(".calendar-selector");
      this.#availabilitySelect = this.querySelector(".availability-selector");
      this.addEventListener("cancel", this);
      this.setAttribute("closedby", "closerequest");

      this.setAttribute("is", "calendar-event-create-edit-dialog");

      this.#subviewManager = this.querySelector(
        "calendar-dialog-subview-manager"
      );

      this.addEventListener("change", this);
      this.addEventListener("input", this);
      this.addEventListener("focusout", this);
      this.addEventListener("mouseover", this);
      this.addEventListener("mouseout", this);
      this.addEventListener("command", this);
      this.#menu.addEventListener("popupshown", this);
      this.#menu.addEventListener("popuphidden", this);
      this.#renderSave();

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
        const snapshot = this.selectValue("sourceSession")?.snapshot ?? null;

        this.dispatch(
          setCalendarOptions({
            sessionKey: this.calendarEventSessionKey,
            calendars,
            calendarId: this.#draft?.calendarId,
            // Check the original source even after the draft changes calendars.
            canChange: this.#canChangeCalendar(snapshot),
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
    ".close-button": () => this.close(),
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
        break;
      case "cancel":
        this.close();
        break;
      case "click":
        for (const [selector, handler] of Object.entries(this.#clickHandlers)) {
          if (event.target.closest(selector)) {
            handler(event);
            break;
          }
        }
        break;
      case "command":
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
   * Returns the current "create" or "edit" mode, or null if absent.
   *
   * @returns {"create"|"edit"|null}
   */
  get mode() {
    return this.#mode;
  }

  /**
   * Returns a copy of the unsaved event values, or null while edit data loads.
   *
   * @returns {?CalendarEventDraft}
   */
  get draft() {
    return this.#draft ? structuredClone(this.#draft) : null;
  }

  /**
   * Returns whether any field section differs from its starting values.
   *
   * @returns {boolean}
   */
  get isDirty() {
    return this.#isDirty;
  }

  /**
   * Returns the names of field sections that differ from their starting values.
   *
   * @returns {string[]}
   */
  get dirtySections() {
    return [...this.#dirtySections];
  }

  /**
   * Returns whether a draft exists, no work is pending, and stored results for
   * enabled sections are valid. Does not run validation or check permissions.
   * Create mode can enable the Save button when this value is false so Save can
   * check corrected input. Edit mode also requires the event to finish loading.
   *
   * @returns {boolean}
   */
  get canSave() {
    return this.#canSave;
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
   * Checks current source permission, or permits selection for create mode.
   *
   * @param {?CalendarEventSourceSnapshot} snapshot - The loaded source, or null
   *   for create mode or before source loading finishes.
   * @returns {boolean} Whether the source permits a calendar change.
   */
  #canChangeCalendar(snapshot) {
    if (!snapshot) {
      return true;
    }

    const calendar = cal.manager.getCalendarById(snapshot.calendar.id);

    return (
      snapshot.canChangeCalendar &&
      !!calendar &&
      cal.acl.isCalendarWritable(calendar) &&
      cal.acl.userCanDeleteItemsFromCalendar(calendar)
    );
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
   * Updates controls and public values when observed Redux values change.
   * The store observer calls this method after a selector returns a new value.
   * The getters read saved copies so reading a getter does not query the store.
   *
   * @param {string} fieldName - The selector name supplied to the observer.
   * @param {*} oldValue - The previously observed value.
   * @param {*} newValue - The value returned by the selector after the change.
   */
  handleStateChange(fieldName, oldValue, newValue) {
    super.handleStateChange(fieldName, oldValue, newValue);

    if (fieldName == "availabilityControl") {
      this.#renderAvailability(oldValue, newValue);
    } else if (fieldName == "canSave") {
      this.#canSave = newValue;
      this.#renderSave();
    } else if (fieldName == "createEditSession") {
      this.#createEditSession = newValue;
      this.#updateDraftViewModel();
      this.#renderSave();

      this.#scheduleCloseAfterSave(newValue);
    } else if (fieldName == "draftState") {
      this.#draftState = newValue;
      this.#updateDraftViewModel();
      this.#renderSave();
    } else if (fieldName == "descriptionDocument") {
      this.#renderDescriptionPreview(newValue);
    } else if (fieldName == "sourceSession") {
      this.#sourceSession = newValue;
    } else if (fieldName == "calendarControl") {
      this.#renderCalendarControl(oldValue, newValue);
    } else if (fieldName == "calendarColor") {
      this.#renderCalendarColor(newValue);
    } else if (fieldName == "calendarAvailability") {
      this.#renderCalendarAvailability(newValue);
    } else if (fieldName == "calendarValidity") {
      this.#renderCalendarValidity(newValue);
    } else if (fieldName == "titleViewModel") {
      this.#renderTitle(newValue);
    }
  }

  /**
   * Shows a plain-text preview of the current Description in the main view.
   *
   * @param {?string} description - The draft HTML, or null before a draft exists.
   */
  #renderDescriptionPreview(description) {
    const row = this.querySelector("#descriptionNavigationRow");

    if (!row) {
      return;
    }

    const preview = row.querySelector(".calendar-event-description-preview");
    const text = description ? descriptionToPlainText(description).trim() : "";
    const slot = text ? "content" : "";

    preview.textContent = text;

    if (preview.slot == slot) {
      return;
    }

    const labelId = text
      ? "calendar-dialog-description-label"
      : "calendar-event-add-description";

    preview.slot = slot;
    document.l10n.setAttributes(row.querySelector('[slot="label"]'), labelId);
  }

  /**
   * Updates the event title input, adding required message when applicable.
   *
   * @param {CalendarEventTitleViewModel} titleViewModel - The title data.
   */
  #renderTitle({ value, validity }) {
    const input = this.querySelector(".event-title-input");
    if (!input) {
      return;
    }

    if (input.value != value) {
      input.value = value;
    }
    this.#updateTitleTooltip(input);

    document.l10n.setAttributes(
      input,
      this.#mode == "edit"
        ? "calendar-event-title-input-untitled"
        : "calendar-event-title-input-new"
    );

    input.ariaInvalid = validity?.valid === false ? "true" : null;

    const required = this.querySelector(".event-title-required");
    required.hidden = !validity?.messageId;

    if (validity?.messageId) {
      document.l10n.setAttributes(required, validity.messageId);
      input.setAttribute("aria-errormessage", required.id);
    } else {
      input.removeAttribute("aria-errormessage");
    }
  }

  /**
   * Schedules closing for a successful Save. Keeps a replacement session or
   * draft open.
   *
   * @param {?CalendarEventCreateEditSession} session - The observed session.
   */
  #scheduleCloseAfterSave(session) {
    if (
      session?.operation.kind != "save" ||
      session.operation.status != "success"
    ) {
      return;
    }

    // The observer runs before dispatch returns. Closing sends more actions
    // to clear this session. queueMicrotask runs that cleanup after the current
    // JavaScript call finishes, outside the observer's current update.
    const baseline = this.#draftState?.baseline;
    queueMicrotask(() => {
      const saveWasReplaced =
        this.#createEditSession?.operation.requestId !==
        session.operation.requestId;
      const draftWasReset = this.#draftState?.baseline !== baseline;

      if (saveWasReplaced || draftWasReset) {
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
   * Ignores route changes while edit Save is pending.
   *
   * @param {CalendarEventDialogRouteAttributes} [route] - The requested event.
   */
  setCalendarEventRoute(route) {
    if (
      this.#mode != "edit" ||
      this.#createEditSession?.operation.status != "pending"
    ) {
      super.setCalendarEventRoute(route);
    }
  }

  /**
   * Restores route attributes while edit Save is pending. Ignores saved-ID cleanup.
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
      this.#mode == "edit" &&
      this.#createEditSession?.operation.status == "pending" &&
      this.#routeAttributes.includes(attribute)
    ) {
      // Keep the current route stable until the provider operation finishes.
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
    if (this.#createEditSession?.operation.status != "pending") {
      super.close();
    }
  }

  /**
   * Requests native dismissal unless Save is pending.
   *
   * @param {string} [returnValue=this.returnValue] - The value to store in the
   *   native dialog's `returnValue` property when it closes. This is not the
   *   Save status returned by `save()`.
   */
  requestClose(returnValue = this.returnValue) {
    if (this.#createEditSession?.operation.status != "pending") {
      // The cancel handler runs the shared close cleanup before native closing.
      this.returnValue = returnValue;
      super.requestClose(returnValue);
    }
  }

  /**
   * Saves the unsaved values for the current create or edit session.
   * Create mode calls the registered field validators before writing a new
   * event. Edit mode checks stored validation results, then updates the saved
   * event.
   *
   * @returns {Promise<{
   *   status: "success"|"invalid"|"unavailable"|"stale"|"cancelled"|"error",
   *   identity?: CalendarEventSourceIdentity
   * }>}
   *   The Save result, with saved IDs in `identity` after a successful edit.
   *   `success` means the Calendar transaction finished. The state observer
   *   schedules closing separately. `unavailable` means the dialog is closed
   *   or the current session cannot start Save.
   */
  async save() {
    if (!this.open) {
      return { status: "unavailable" };
    }

    // The top-level Thunderbird window supplies doTransaction and the prompt
    // for editing one occurrence or its whole series. Use these functions to
    // preserve Calendar's Undo and meeting-message behavior.
    const host = window.top;
    if (this.#mode == "create") {
      const transact = event => {
        const responseMode =
          event.getProperty("X-MOZ-SEND-INVITATIONS") == "FALSE"
            ? Ci.calIItipItem.NONE
            : Ci.calIItipItem.AUTO;

        return host.doTransaction("add", event, event.calendar, null, null, {
          responseMode,
        });
      };

      // Read the title length result before Save notifies store listeners.
      const isTitleTooLong =
        this.querySelector(".event-title-input").validity.tooLong;

      return saveCalendarEventCreate({
        store,
        sessionKey: this.calendarEventSessionKey,
        fields: {
          title: {
            keys: ["title"],
            validate: ({ title = "" }) =>
              this.#getTitleValidity(title, isTitleTooLong),
            apply: (event, { title }) => {
              event.title = title;
            },
          },
          ...this.saveFields,
        },
        transact,
      });
    }
    if (!this.#editReady || !this.#canSave) {
      return { status: "unavailable" };
    }
    return saveCalendarEventEdit({
      store,
      sessionKey: this.calendarEventSessionKey,
      fields: this.saveFields,
      chooseOccurrence: event =>
        host.promptOccurrenceModification(event, true, "edit")[0],
      transact: (event, original) =>
        host.doTransaction("modify", event, event.calendar, original, null, {
          responseMode:
            event.getProperty("X-MOZ-SEND-INVITATIONS") == "FALSE"
              ? Ci.calIItipItem.NONE
              : Ci.calIItipItem.AUTO,
        }),
    });
  }

  /**
   * Displays observed Save progress and failures for keyboard and speech users.
   */
  #renderSave() {
    const body = this.querySelector(".calendar-event-create-edit-dialog-body");

    // Store updates can arrive before connectedCallback creates the content.
    if (!body) {
      return;
    }

    const operation = this.#createEditSession?.operation;
    const isSaving = operation?.status == "pending";

    // Native dismissal includes Escape. Block dismissal while storage changes
    // the event, because closing would discard the draft needed after failure.
    this.setAttribute("closedby", isSaving ? "none" : "closerequest");
    body.setAttribute("aria-busy", isSaving ? "true" : "false");

    this.#renderSaveButton(operation, isSaving);
    this.#renderSaveStatus(operation, isSaving);
  }

  /**
   * Enables or disables the Save button from the draft and operation status.
   * If Save is pending and the button has focus, moves focus to the dialog.
   *
   * @param {CalendarEventCreateEditOperation|undefined} operation
   *   - The observed operation.
   * @param {boolean} isSaving - Whether Save is pending.
   */
  #renderSaveButton(operation, isSaving) {
    const button = this.querySelector(".calendar-event-save");
    if (!button) {
      return;
    }

    // Create Save runs field validators on each attempt. Keep the button
    // enabled after a field error so corrected input can be checked on retry.
    // Edit Save checks stored field results before starting the transaction.
    const canEnableSaveButton =
      this.#mode == "create" ? !!this.#draft : this.#editReady && this.#canSave;

    // After the transaction succeeds, keep Save disabled to prevent another
    // Save before the scheduled dialog cleanup.
    button.disabled =
      !canEnableSaveButton || isSaving || operation?.status == "success";

    // Move focus from the newly disabled button to the dialog so keyboard
    // users retain a focus target while Save is pending.
    if (isSaving && document.activeElement === button) {
      this.focus();
    }
  }

  /**
   * Sets the Save status message and the calendar error description.
   *
   * @param {CalendarEventCreateEditOperation|undefined} operation
   *   - The observed operation.
   * @param {boolean} isSaving - Whether Save is pending.
   */
  #renderSaveStatus(operation, isSaving) {
    // aria-busy tells assistive software that body updates are incomplete.
    // Keep the status outside that body so a screen reader can announce Save
    // progress without waiting for the body to stop being busy.
    const statusMessage = this.querySelector(
      ".calendar-event-save-status-text"
    );
    if (!statusMessage) {
      return;
    }

    const isCalendarInvalid =
      operation?.error?.code == "event-validation-failed" &&
      this.#draftState?.validation.calendar?.valid === false;
    statusMessage.id = `${this.calendarEventSessionKey}-save-status`;

    if (isSaving || operation?.error?.code == "event-save-failed") {
      document.l10n.setAttributes(
        statusMessage,
        isSaving ? "calendar-event-saving" : "calendar-event-save-failed"
      );
    } else if (isCalendarInvalid) {
      document.l10n.setAttributes(
        statusMessage,
        "calendar-event-calendar-unavailable"
      );
    } else {
      document.l10n.setAttributes(statusMessage, "calendar-event-save-idle");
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

  get #guestsRow() {
    return this.querySelector("calendar-event-guests-row");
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
   * @param {?CalendarEventDraftSectionValidity} validity - The stored result,
   *   or null when the field has not been validated.
   */
  #renderCalendarValidity(validity) {
    if (!this.#calendarSelect) {
      return;
    }

    this.#calendarSelect.setAttribute(
      "aria-invalid",
      validity?.valid === false ? "true" : "false"
    );
  }

  /**
   * Updates public getter values from the latest observed state.
   * Copies draft data so callers cannot change Redux state through a getter.
   */
  #updateDraftViewModel() {
    const draft = this.#draftState?.value ?? null;
    this.#draft = draft ? structuredClone(draft) : null;
    this.#dirtySections = [...(this.#draftState?.dirtySections ?? [])];
    this.#isDirty = !!this.#dirtySections.length;
    this.#mode = this.#createEditSession?.mode ?? null;
    this.#renderMenu();
  }

  /**
   * Shows the More button for an edit draft.
   * Closes the menu when the More button is hidden.
   */
  #renderMenu() {
    // Store updates can arrive before connectedCallback creates the menu button.
    if (!this.#menuButton) {
      return;
    }

    this.#menuButton.hidden = !(this.#mode === "edit" && this.#draft !== null);
    if (this.#menuButton.hidden) {
      this.#menu.hidePopup();
      this.#menuButton.setAttribute("aria-expanded", "false");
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
   * Dispatches `deleteevent` with the source identity in `detail`.
   */
  #requestDeleteEvent() {
    if (this.#menuButton.hidden) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent("deleteevent", {
        bubbles: true,
        detail: this.#sourceSession?.identity ?? null,
      })
    );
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

    this.#initializeDraft(route);
    this.#renderSave();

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

    const calendars = this.selectValue("calendarChoices");
    const windowDefault = cal.view.getCompositeCalendar(window).defaultCalendar;
    const defaultCalendar =
      windowDefault && cal.manager.getCalendarById(windowDefault.id)
        ? snapshotCalendar(windowDefault)
        : null;

    // Prefer the window's default calendar if allowed, then the first allowed
    // calendar. If neither exists, keep the unavailable default for display.
    const calendar =
      calendars.find(candidate => candidate.id == defaultCalendar?.id) ??
      calendars[0] ??
      defaultCalendar;

    this.dispatch(
      setCalendarSelection({
        sessionKey: this.calendarEventSessionKey,
        generation: route.generation,
        calendar,
        canChange: true,
      })
    );

    // Store observers run during dispatch and can replace the route. Check
    // again before adding defaults to the draft that now belongs to the dialog.
    if (!calendar || !route.isCurrent()) {
      return;
    }

    this.dispatch(
      initializeFields({
        sessionKey: this.calendarEventSessionKey,
        defaults: {
          calendarId: calendar.id,
          enabledRows: { video: false, location: false },
          videoUrl: "",
          location: "",
        },
      })
    );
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
   * Waits for category controls, guest summary, and dialog text before enabling Save.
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
        canChange: this.#canChangeCalendar(snapshot),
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
      this.#guestsRow.renderComplete,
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
      this.#renderSave();
    }
  }

  /**
   * Clears this dialog's calendar choices, draft values, and mode.
   * The source mixin calls this hook when the route changes or closes. The
   * session key stays fixed so the next route uses the same dialog entries.
   */
  onCalendarEventRouteCleared() {
    this.#resetSubviewNavigation();
    this.#editReady = false;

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

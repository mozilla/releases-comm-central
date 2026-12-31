/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { startAxeMutationObserver } = ChromeUtils.importESModule(
  "resource://testing-common/mail/AxeHelpers.sys.mjs"
);

const tabmail = document.getElementById("tabmail");
let browser;
let doc;
let dialog;
let dialogContainer;
let calendar;
let calendarEvent;
let recurringEvent;

const DIALOG_MARGIN = 12;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["calendar.events.defaultTransparency.standard.transparent", false],
      ["calendar.alarms.onforevents", 1],
      ["calendar.alarms.eventalarmlen", 15],
      ["calendar.alarms.eventalarmunit", "minutes"],
    ],
  });

  const tab = tabmail.openTab("contentTab", {
    url: "chrome://mochitests/content/browser/comm/mail/components/calendar/test/browser/files/calendarEventCreateEditDialog.xhtml",
  });

  browser = tab.browser;
  await BrowserTestUtils.browserLoaded(browser, undefined, url =>
    url.endsWith("calendarEventCreateEditDialog.xhtml")
  );
  await SimpleTest.promiseFocus(browser);
  doc = browser.contentWindow.document;
  dialogContainer = doc.getElementById("calendarDisplayBox");
  dialog = doc.querySelector('[is="calendar-event-create-edit-dialog"]');
  dialog.container = dialogContainer;

  // This document cannot open the modal Delete prompt. The stub answers Cancel.
  const { openDialog } = browser.contentWindow;
  browser.contentWindow.openDialog = () => {};

  calendar = createCalendar();
  cal.view.getCompositeCalendar(browser.contentWindow).defaultCalendar =
    calendar;
  calendarEvent = await createEvent({
    calendar,
    name: "Create/Edit Loader Event",
  });
  recurringEvent = await createEvent({
    calendar,
    name: "Create/Edit Loader Recurring Event",
    repeats: true,
  });

  await startAxeMutationObserver(browser, {
    container: '[is="calendar-event-create-edit-dialog"]',
    message:
      "The create/edit dialog shell should pass accessibility checks after changes.",
    specialPowers: SpecialPowers,
  });

  registerCleanupFunction(() => {
    browser.contentWindow.openDialog = openDialog;
    tabmail.closeOtherTabs(tabmail.tabInfo[0]);
    CalendarTestUtils.removeCalendar(calendar);
  });
});

function waitForNextSourceLoad(element = dialog) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const originalSourceLoaded = element.onCalendarEventSourceLoaded;
  element.onCalendarEventSourceLoaded = async source => {
    try {
      await originalSourceLoaded.call(element, source);
      resolve(source);
    } catch (error) {
      reject(error);
      throw error;
    }
  };
  return promise.finally(() => {
    element.onCalendarEventSourceLoaded = originalSourceLoaded;
  });
}

function waitForNextSourceError(element = dialog) {
  const { promise, resolve } = Promise.withResolvers();
  const originalRouteError = element.onCalendarEventRouteError;
  element.onCalendarEventRouteError = error => {
    originalRouteError.call(element, error);
    resolve(error);
  };
  return promise.finally(() => {
    element.onCalendarEventRouteError = originalRouteError;
  });
}

async function waitForMode(mode, element = dialog) {
  await TestUtils.waitForCondition(
    () => selectEventState(element, "selectDialogMode") == mode,
    `Waiting for the create/edit dialog to enter ${mode} mode`
  );
}

async function resetToCreateMode(element = dialog) {
  element.setCalendarEventRoute();
  await waitForMode("create", element);
}

function assertCenteredInCalendarView(message) {
  const container =
    browser.contentWindow.document.getElementById("calendarDisplayBox");
  const containerRect = container.getBoundingClientRect();
  const dialogRect = dialog.getBoundingClientRect();

  Assert.equal(
    Math.round(dialogRect.left - containerRect.left),
    Math.round(containerRect.right - dialogRect.right),
    `${message}: dialog is horizontally centered in the calendar view`
  );
  Assert.equal(
    Math.round(dialogRect.top - containerRect.top),
    Math.round(containerRect.bottom - dialogRect.bottom),
    `${message}: dialog is vertically centered in the calendar view`
  );
  Assert.greaterOrEqual(
    Math.round(dialogRect.left - containerRect.left),
    DIALOG_MARGIN,
    `${message}: dialog keeps the inline-start edge padding`
  );
  Assert.greaterOrEqual(
    Math.round(containerRect.right - dialogRect.right),
    DIALOG_MARGIN,
    `${message}: dialog keeps the inline-end edge padding`
  );
}

async function createAdditionalDialog() {
  const element = browser.contentWindow.document.createElement("dialog", {
    is: "calendar-event-create-edit-dialog",
  });
  element.container = dialogContainer;
  browser.contentWindow.document.body.append(element);
  await waitForMode("create", element);
  return element;
}

function delayCalendarEventLoad(eventId) {
  const calendarObject = calendar.wrappedJSObject;
  const originalGetItem = calendarObject.getItem;
  const requestStarted = Promise.withResolvers();
  const releaseRequest = Promise.withResolvers();
  let delayed = true;

  calendarObject.getItem = async id => {
    if (delayed && id == eventId) {
      requestStarted.resolve();
      await releaseRequest.promise;
    }
    return originalGetItem.call(calendarObject, id);
  };

  return {
    release() {
      delayed = false;
      releaseRequest.resolve();
    },
    restore() {
      calendarObject.getItem = originalGetItem;
    },
    waitForRequest() {
      return requestStarted.promise;
    },
  };
}

add_task(async function test_registrationAndStructure() {
  const { customElements } = browser.contentWindow;
  Assert.ok(
    customElements.get("calendar-event-create-edit-dialog"),
    "The create/edit dialog custom element is registered"
  );
  Assert.ok(
    dialog instanceof customElements.get("positioned-dialog"),
    "The create/edit dialog extends PositionedDialog through the shared source mixin"
  );
  Assert.ok(
    !("sourceState" in dialog),
    "Create/edit does not expose a pull-based source-state API"
  );
  Assert.ok(
    !("sourceEvent" in dialog),
    "Create/edit does not expose a pull-based raw-event API"
  );

  Assert.equal(
    dialog.querySelectorAll(".calendar-event-create-edit-dialog-header").length,
    1,
    "The dialog has one header region"
  );
  const subviewManager = dialog.querySelector(
    "calendar-dialog-subview-manager"
  );
  Assert.ok(subviewManager, "The dialog should have a subview manager");

  const mainSubview = subviewManager.querySelector(
    "#calendarEventCreateEditDialogMainSubview"
  );
  Assert.ok(mainSubview, "The subview manager should have a main subview");
  Assert.equal(
    mainSubview.querySelectorAll(".calendar-event-create-edit-dialog-body")
      .length,
    1,
    "The main subview should have one body region"
  );
  Assert.equal(
    mainSubview.querySelectorAll(".calendar-event-create-edit-dialog-footer")
      .length,
    1,
    "The main subview should have one footer region"
  );
});

add_task(async function test_sharedRowAndSubviewScaffolding() {
  const mainSubview = dialog.querySelector(
    "#calendarEventCreateEditDialogMainSubview"
  );
  const body = mainSubview.querySelector(
    ".calendar-event-create-edit-dialog-body"
  );
  const subview = body.querySelector("[data-subview='main']");

  Assert.ok(subview, "The body provides the main subview scaffold");
  const rows = subview.querySelector(".calendar-event-create-edit-dialog-rows");
  Assert.ok(rows, "The main subview should provide the shared row container.");
  Assert.ok(
    rows.querySelector(
      "calendar-event-category-row.calendar-event-category-row"
    ),
    "The main subview should contain the shared category row."
  );
});

add_task(async function test_reopeningDialogResetsSubview() {
  await resetToCreateMode();
  await dialog.show();

  const manager = dialog.querySelector("calendar-dialog-subview-manager");
  const row = dialog.querySelector("#descriptionNavigationRow");

  EventUtils.synthesizeMouseAtCenter(
    row.shadowRoot.querySelector("button"),
    {},
    browser.contentWindow
  );
  Assert.ok(
    !manager.isDefaultSubviewVisible(),
    "Description should open before closing the dialog."
  );

  await closeDialog(dialog);

  Assert.ok(
    manager.isDefaultSubviewVisible(),
    "Closing should reset the subview manager to the main view."
  );

  await dialog.show();
  const subview = dialog.querySelector(
    "#calendarEventCreateEditDescriptionSubview"
  );

  Assert.ok(
    BrowserTestUtils.isHidden(subview),
    "Description should be hidden after reopening the dialog."
  );
  await closeDialog(dialog);
});

add_task(async function test_accessibleStaticDialogShell() {
  dialog.showModal();

  try {
    await doc.l10n.translateFragment(dialog);

    Assert.equal(
      doc.l10n.getAttributes(dialog).id,
      "calendar-event-create-edit-dialog",
      "The dialog should use the localized event name"
    );
  } finally {
    dialog.close();
  }
});

add_task(async function test_dialogVisibilityChecks() {
  Assert.ok(!dialog.open, "The dialog is closed before it is shown");

  Assert.ok(
    BrowserTestUtils.isHidden(dialog),
    "The dialog is hidden before it is opened"
  );

  await dialog.show();

  Assert.ok(
    BrowserTestUtils.isVisible(dialog),
    "The dialog is visible after opening"
  );

  dialog.close();

  Assert.ok(
    BrowserTestUtils.isHidden(dialog),
    "The dialog is hidden after closing"
  );
});

add_task(async function test_closeButtonClosesDialog() {
  await dialog.show();

  Assert.ok(
    dialog.open,
    "The dialog should be open before the close button is clicked"
  );

  const closeButton = dialog.querySelector(".close-button");
  Assert.ok(closeButton, "The dialog should have a close button");

  EventUtils.synthesizeMouseAtCenter(closeButton, {}, browser.contentWindow);

  Assert.ok(!dialog.open, "The close button should close the dialog");
  Assert.ok(
    BrowserTestUtils.isHidden(dialog),
    "The dialog should be hidden after the close button is clicked"
  );
});

add_task(async function test_dialogHasMinimumWidth() {
  await dialog.show();

  try {
    await TestUtils.waitForCondition(
      () => BrowserTestUtils.isVisible(dialog),
      "The dialog is visible before measuring its rendered width"
    );

    const { width } = dialog.getBoundingClientRect();
    Assert.greaterOrEqual(
      width,
      436,
      "The dialog should be at least 436px wide"
    );
  } finally {
    dialog.close();
  }
});

add_task(async function test_bodyScrollsWhenContentIsTooTall() {
  const dialogHeader = dialog.querySelector(
    ".calendar-event-create-edit-dialog-header"
  );
  const dialogBody = dialog.querySelector(
    ".calendar-event-create-edit-dialog-body"
  );
  const dialogFooter = dialog.querySelector(
    ".calendar-event-create-edit-dialog-footer"
  );
  const rows = dialog.querySelector(".calendar-event-create-edit-dialog-rows");
  const tallContent = doc.createElement("div");

  // Limit the size of the dialog container, to mimic a limited size in the
  // calendar view.
  dialogContainer.style.blockSize = "300px";

  const shortDialogRect = dialog.getBoundingClientRect();
  const shortHeaderRect = dialogHeader.getBoundingClientRect();
  const shortFooterRect = dialogFooter.getBoundingClientRect();

  await dialog.show();

  try {
    Assert.ok(
      BrowserTestUtils.isVisible(dialogHeader),
      "The header is visible when the dialog content is short"
    );
    Assert.greaterOrEqual(
      shortHeaderRect.top,
      shortDialogRect.top,
      "The header top edge is inside the dialog when the content is short"
    );
    Assert.lessOrEqual(
      shortHeaderRect.bottom,
      shortDialogRect.bottom,
      "The header bottom edge is inside the dialog when the content is short"
    );
    Assert.ok(
      BrowserTestUtils.isVisible(dialogFooter),
      "The footer is visible when the dialog content is short"
    );
    Assert.greaterOrEqual(
      shortFooterRect.top,
      shortDialogRect.top,
      "The footer top edge is inside the dialog when the content is short"
    );
    Assert.lessOrEqual(
      shortFooterRect.bottom,
      shortDialogRect.bottom,
      "The footer bottom edge is inside the dialog when the content is short"
    );

    // Now, increase the height of the dialog body content, such that it
    // triggers a scrollbar
    tallContent.style.blockSize = "1000px";
    rows.append(tallContent);

    const tallDialogRect = dialog.getBoundingClientRect();
    const constrainedContainerRect = dialogContainer.getBoundingClientRect();

    Assert.lessOrEqual(
      tallDialogRect.height,
      constrainedContainerRect.height,
      "The dialog does not exceed the constrained container height"
    );

    Assert.greater(
      dialogBody.scrollHeight,
      dialogBody.clientHeight,
      "The dialog body becomes scrollable when its content is too tall"
    );

    const headerRectBeforeScroll = dialogHeader.getBoundingClientRect();
    const footerRectBeforeScroll = dialogFooter.getBoundingClientRect();

    // Scroll to the bottom of the dialog.
    dialogBody.scrollTop = dialogBody.scrollHeight;

    Assert.greater(
      dialogBody.scrollTop,
      0,
      "The dialog body scrolls when content is too tall"
    );

    const headerRectAfterScroll = dialogHeader.getBoundingClientRect();
    const footerRectAfterScroll = dialogFooter.getBoundingClientRect();

    Assert.equal(
      headerRectAfterScroll.top,
      headerRectBeforeScroll.top,
      "The header top edge stays fixed when the body scrolls"
    );
    Assert.equal(
      headerRectAfterScroll.bottom,
      headerRectBeforeScroll.bottom,
      "The header bottom edge stays fixed when the body scrolls"
    );
    // The header and footer are flush with the dialog edges, and fractional
    // layout positions can put them a tiny fraction of a pixel outside.
    const tolerance = 0.1;
    Assert.greaterOrEqual(
      headerRectAfterScroll.top,
      tallDialogRect.top - tolerance,
      "The header top edge stays inside the dialog after the body scrolls"
    );
    Assert.lessOrEqual(
      headerRectAfterScroll.bottom,
      tallDialogRect.bottom,
      "The header bottom edge stays inside the dialog after the body scrolls"
    );
    Assert.equal(
      footerRectAfterScroll.top,
      footerRectBeforeScroll.top,
      "The footer top edge stays fixed when the body scrolls"
    );
    Assert.equal(
      footerRectAfterScroll.bottom,
      footerRectBeforeScroll.bottom,
      "The footer bottom edge stays fixed when the body scrolls"
    );
    Assert.greaterOrEqual(
      footerRectAfterScroll.top,
      tallDialogRect.top,
      "The footer top edge stays inside the dialog after the body scrolls"
    );
    Assert.lessOrEqual(
      footerRectAfterScroll.bottom,
      tallDialogRect.bottom + tolerance,
      "The footer bottom edge stays inside the dialog after the body scrolls"
    );
  } finally {
    tallContent.remove();
    dialogBody.scrollTop = 0;
    dialogContainer.style.removeProperty("block-size");
    dialog.close();
  }
});

add_task(async function test_rowsExpandAndCollapseWithinAvailableSpace() {
  const dialogBody = dialog.querySelector(
    ".calendar-event-create-edit-dialog-body"
  );
  const rows = dialog.querySelector(".calendar-event-create-edit-dialog-rows");
  const row = doc.createElement("div");
  const details = doc.createElement("details");
  const summary = doc.createElement("summary");
  const expandedContent = doc.createElement("div");

  summary.textContent = "Expandable row";
  expandedContent.style.blockSize = "80px";
  expandedContent.textContent = "Expanded row content";
  details.append(summary, expandedContent);
  row.append(details);
  rows.append(row);
  dialogContainer.style.blockSize = "760px";

  try {
    // Leave room for both the Date and time row and the expandable row.
    dialogContainer.style.blockSize = "800px";
    await dialog.show();

    const collapsedHeight = dialog.getBoundingClientRect().height;

    details.open = true;

    const expandedHeight = dialog.getBoundingClientRect().height;

    Assert.greater(
      expandedHeight,
      collapsedHeight,
      "The dialog should grow when a row expands and vertical space is available"
    );
    Assert.lessOrEqual(
      dialogBody.scrollHeight,
      dialogBody.clientHeight,
      "The dialog body should not need to scroll when vertical space is available"
    );

    details.open = false;

    Assert.less(
      dialog.getBoundingClientRect().height,
      expandedHeight,
      "The dialog should shrink when the row collapses"
    );
  } finally {
    row.remove();
    dialogContainer.style.removeProperty("block-size");
    dialogBody.scrollTop = 0;
    dialogContainer.style.removeProperty("block-size");
    dialog.close();
  }
});

add_task(async function test_rowsScrollWhenAvailableSpaceIsConstrained() {
  const dialogBody = dialog.querySelector(
    ".calendar-event-create-edit-dialog-body"
  );
  const rows = dialog.querySelector(".calendar-event-create-edit-dialog-rows");
  const row = doc.createElement("div");
  const details = doc.createElement("details");
  const summary = doc.createElement("summary");
  const expandedContent = doc.createElement("div");

  summary.textContent = "Expandable row";
  expandedContent.style.blockSize = "260px";
  expandedContent.textContent = "Expanded row content";
  details.append(summary, expandedContent);
  row.append(details);

  dialogContainer.style.blockSize = "160px";
  dialog.style.blockSize = "100%";
  rows.append(row);

  await dialog.show();

  try {
    const constrainedHeight = dialogContainer.getBoundingClientRect().height;
    const collapsedHeight = dialog.getBoundingClientRect().height;

    Assert.lessOrEqual(
      collapsedHeight,
      constrainedHeight,
      "The collapsed dialog fits inside the constrained container"
    );

    details.open = true;

    const expandedHeight = dialog.getBoundingClientRect().height;

    Assert.lessOrEqual(
      expandedHeight,
      constrainedHeight,
      "The expanded dialog does not grow beyond the constrained height"
    );
    Assert.equal(
      expandedHeight,
      collapsedHeight,
      "The dialog height stays static when a row expands without more vertical space"
    );
    Assert.greater(
      dialogBody.scrollHeight,
      dialogBody.clientHeight,
      "The dialog body becomes scrollable when expanded content exceeds available space"
    );

    const scrollTop = dialogBody.scrollTop;
    dialogBody.scrollTop = dialogBody.scrollHeight;

    Assert.greater(
      dialogBody.scrollTop,
      scrollTop,
      "The dialog body can scroll to show the expanded row content"
    );
  } finally {
    row.remove();
    dialogBody.scrollTop = 0;
    dialogContainer.style.removeProperty("block-size");
    dialog.style.removeProperty("block-size");
    dialog.close();
  }
});
add_task(async function test_createRouteDoesNotLoadASourceEvent() {
  await resetToCreateMode();

  const originalSourceLoaded = dialog.onCalendarEventSourceLoaded;
  let sourceLoaded = false;
  dialog.onCalendarEventSourceLoaded = async source => {
    sourceLoaded = true;
    await originalSourceLoaded.call(dialog, source);
  };

  try {
    Assert.equal(
      await dialog.show(),
      true,
      "A create route can show without a source event"
    );
    Assert.equal(
      selectEventState(dialog, "selectDialogMode"),
      "create",
      "The empty route should remain in create mode"
    );
    Assert.ok(!sourceLoaded, "The create route does not load a source event");
  } finally {
    dialog.onCalendarEventSourceLoaded = originalSourceLoaded;
    dialog.close();
  }
});

add_task(async function test_opensToLeftOfExistingEvent() {
  await resetToCreateMode();

  const calendarEventTarget = doc.getElementById("calendarEvent");

  try {
    // Leave enough space below the event to show all dialog rows.
    dialogContainer.style.blockSize = "800px";

    // Open as if the user clicked inside an existing calendar event.
    // Check that the dialog opens to the left and slightly above the event.
    await dialog.show({
      target: doc.getElementById("calendarEventChild"),
    });

    const targetRect = calendarEventTarget.getBoundingClientRect();
    const dialogRect = dialog.getBoundingClientRect();

    const expectedDialogRight = targetRect.left - DIALOG_MARGIN;
    Assert.equal(
      Math.round(dialogRect.right),
      Math.round(expectedDialogRight),
      "The dialog should appear to the left of the existing calendar event"
    );

    const maxDialogTop =
      dialogContainer.getBoundingClientRect().bottom -
      DIALOG_MARGIN -
      dialogRect.height;
    const expectedDialogTop = Math.min(
      targetRect.top - DIALOG_MARGIN,
      maxDialogTop
    );
    Assert.equal(
      Math.round(dialogRect.top),
      Math.round(expectedDialogTop),
      "The dialog top should be slightly above the existing calendar event"
    );
  } finally {
    dialogContainer.style.removeProperty("block-size");
    await closeDialog(dialog);
  }
});

add_task(async function test_opensToRightOfCalendarCell() {
  await resetToCreateMode();

  const calendarCell = doc.getElementById("calendarCell");

  try {
    // Leave enough space below the cell to show all dialog rows.
    dialogContainer.style.blockSize = "800px";

    // Open as if the user clicked inside a calendar cell.
    // Check that the dialog opens to the right and slightly above the cell.
    await dialog.show({
      target: doc.getElementById("calendarCellChild"),
    });

    const targetRect = calendarCell.getBoundingClientRect();
    const dialogRect = dialog.getBoundingClientRect();

    const expectedDialogLeft = targetRect.right + DIALOG_MARGIN;
    Assert.equal(
      Math.round(dialogRect.left),
      Math.round(expectedDialogLeft),
      "The dialog should appear to the right of the calendar cell"
    );

    const maxDialogTop =
      dialogContainer.getBoundingClientRect().bottom -
      DIALOG_MARGIN -
      dialogRect.height;
    const expectedDialogTop = Math.min(
      targetRect.top - DIALOG_MARGIN,
      maxDialogTop
    );
    Assert.equal(
      Math.round(dialogRect.top),
      Math.round(expectedDialogTop),
      "The dialog top should be slightly above the calendar cell"
    );
  } finally {
    dialogContainer.style.removeProperty("block-size");
    await closeDialog(dialog);
  }
});

add_task(async function test_opensNextToSelectedRangeWithoutOverflow() {
  await resetToCreateMode();

  const calendarRange = doc.getElementById("calendarRange");

  try {
    // Open as if the user clicked inside a selected calendar range.
    // Check that the dialog opens to the left and moves up if needed to fit.
    await dialog.show({
      target: doc.getElementById("calendarRangeChild"),
    });

    const targetRect = calendarRange.getBoundingClientRect();
    const dialogRect = dialog.getBoundingClientRect();
    const containerRect = dialogContainer.getBoundingClientRect();

    const expectedDialogRight = targetRect.left - DIALOG_MARGIN;
    const preferredDialogTop = targetRect.top - DIALOG_MARGIN;
    const maxDialogTop =
      containerRect.bottom - DIALOG_MARGIN - dialogRect.height;

    const expectedDialogTop = Math.min(preferredDialogTop, maxDialogTop);

    Assert.equal(
      Math.round(dialogRect.right),
      Math.round(expectedDialogRight),
      "The dialog should appear to the left of the selected range"
    );
    Assert.equal(
      Math.round(dialogRect.top),
      Math.round(expectedDialogTop),
      "The dialog should sit slightly above the range, or higher if needed to fit inside the calendar view"
    );
  } finally {
    await closeDialog(dialog);
  }
});

add_task(async function test_createRouteWithoutCalendarTargetCenters() {
  await resetToCreateMode();
  const document = browser.contentWindow.document;
  const container = document.getElementById("calendarDisplayBox");

  try {
    for (const [entryPoint, event] of [
      ["Menu create", { target: document.getElementById("menuCreate") }],
      ["Toolbar create", { target: document.getElementById("toolbarCreate") }],
      ["Keyboard create", undefined],
    ]) {
      await dialog.show(event);
      assertCenteredInCalendarView(entryPoint);
      await closeDialog(dialog);
    }

    const containerRect = container.getBoundingClientRect();
    dialog.style.width = `${containerRect.width - DIALOG_MARGIN * 2}px`;
    await dialog.show();
    const dialogRect = dialog.getBoundingClientRect();
    Assert.equal(
      Math.round(dialogRect.left - containerRect.left),
      DIALOG_MARGIN,
      "The maximum-width dialog has the expected left margin"
    );
    Assert.equal(
      Math.round(containerRect.right - dialogRect.right),
      DIALOG_MARGIN,
      "The maximum-width dialog has the expected right margin"
    );
  } finally {
    await closeDialog(dialog);
    dialog.style.removeProperty("width");
  }
});

add_task(async function test_createRouteKeepsItsOpenPositionWhenScrolled() {
  await resetToCreateMode();
  const document = browser.contentWindow.document;
  const container = document.getElementById("calendarDisplayBox");

  try {
    await dialog.show({
      target: document.getElementById("calendarCellChild"),
    });
    const initialPosition = {
      left: dialog.style.left,
      top: dialog.style.top,
    };
    container.scrollTop = 100;
    await new Promise(browser.contentWindow.requestAnimationFrame);

    Assert.equal(
      dialog.style.left,
      initialPosition.left,
      "Scrolling does not recalculate the dialog's horizontal position"
    );
    Assert.equal(
      dialog.style.top,
      initialPosition.top,
      "Scrolling does not recalculate the dialog's vertical position"
    );
  } finally {
    container.scrollTop = 0;
    await closeDialog(dialog);
  }
});

add_task(async function test_attributeDrivenSourceLoader() {
  await resetToCreateMode();

  const sourceLoaded = waitForNextSourceLoad();
  dialog.setAttribute("calendar-id", calendar.id);
  dialog.setAttribute("event-id", calendarEvent.id);
  const source = await sourceLoaded;

  Assert.equal(
    selectEventState(dialog, "selectDialogMode"),
    "edit",
    "The identifying attributes should select edit mode"
  );
  Assert.equal(
    source.identity.calendarId,
    calendar.id,
    "The source transition retains the calendar identity"
  );
  Assert.equal(
    source.identity.eventId,
    calendarEvent.id,
    "The source transition retains the event identity"
  );
  Assert.equal(
    source.snapshot.event.title,
    calendarEvent.title,
    "The source transition carries a serializable event snapshot"
  );
  Assert.ok(
    !("event" in source),
    "The Redux create/edit consumer does not receive a raw platform event"
  );
  const serializedSnapshot = JSON.stringify(source.snapshot);
  Assert.equal(
    JSON.parse(serializedSnapshot).event.title,
    calendarEvent.title,
    "The snapshot passed through the state transition is serializable"
  );

  const nextOccurrence = recurringEvent.recurrenceInfo.getNextOccurrence(
    recurringEvent.startDate
  );
  Assert.ok(nextOccurrence, "The recurring event has a next occurrence");
  const expectedRecurrenceId = String(nextOccurrence.recurrenceId.nativeTime);
  const expectedOccurrenceStartNativeTime = String(
    nextOccurrence.startDate.nativeTime
  );
  const recurringSourceLoaded = waitForNextSourceLoad();
  dialog.setAttribute("event-id", recurringEvent.id);
  dialog.setAttribute("recurrence-id", expectedRecurrenceId);
  const recurringSource = await recurringSourceLoaded;

  Assert.strictEqual(
    recurringSource.identity.recurrenceId,
    expectedRecurrenceId,
    "The source transition accepts recurrence-id as the route's native-time value"
  );
  Assert.strictEqual(
    recurringSource.snapshot.event.recurrenceId,
    expectedRecurrenceId,
    "The snapshot identifies the requested occurrence"
  );
  Assert.strictEqual(
    recurringSource.snapshot.event.start.nativeTime,
    expectedOccurrenceStartNativeTime,
    "The source snapshot represents the requested occurrence"
  );

  await resetToCreateMode();
});

add_task(async function test_atomicRouteUpdatesClearModeAndRecurrence() {
  await resetToCreateMode();

  const recurringSourceLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: recurringEvent.id,
    recurrenceId: String(recurringEvent.startDate.nativeTime),
  });
  await recurringSourceLoaded;
  Assert.equal(
    selectEventState(dialog, "selectDialogMode"),
    "edit",
    "The atomic route should select edit mode"
  );

  const sourceLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: calendarEvent.id,
  });
  Assert.equal(
    dialog.getAttribute("recurrence-id"),
    null,
    "An atomic non-recurring route removes the prior recurrence ID"
  );
  const source = await sourceLoaded;
  Assert.equal(
    source.snapshot.event.eventId,
    calendarEvent.id,
    "The new route loads without the prior occurrence selector"
  );

  dialog.setCalendarEventRoute();
  Assert.equal(
    selectEventState(dialog, "selectDialogMode"),
    null,
    "Clearing a route should reset edit mode immediately"
  );
  await waitForMode("create");
});

add_task(async function test_loadingStateDrivesEditPresentation() {
  await resetToCreateMode();

  const delayedLoad = delayCalendarEventLoad(calendarEvent.id);
  const originalSourceLoaded = dialog.onCalendarEventSourceLoaded;
  const sourceLoaded = Promise.withResolvers();
  dialog.onCalendarEventSourceLoaded = async source => {
    sourceLoaded.resolve(source);
    await originalSourceLoaded.call(dialog, source);
  };

  try {
    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: calendarEvent.id,
    });
    await delayedLoad.waitForRequest();
    await waitForMode("edit");

    Assert.ok(
      !dialog.open,
      "The loading state selects edit presentation before the source is ready"
    );

    delayedLoad.release();
    const source = await sourceLoaded.promise;
    Assert.equal(
      source.snapshot.event.eventId,
      calendarEvent.id,
      "The ready transition receives the event after the loading transition"
    );
  } finally {
    delayedLoad.release();
    delayedLoad.restore();
    dialog.onCalendarEventSourceLoaded = originalSourceLoaded;
    await resetToCreateMode();
  }
});

add_task(async function test_supersededSourceHookCannotApplyStaleState() {
  await resetToCreateMode();

  const originalSourceLoaded = dialog.onCalendarEventSourceLoaded;
  const firstHookStarted = Promise.withResolvers();
  const releaseFirstHook = Promise.withResolvers();
  const currentSourceLoaded = Promise.withResolvers();
  let renderedEventId = null;
  let firstHookWasCurrent = true;

  dialog.onCalendarEventSourceLoaded = async source => {
    if (source.snapshot.event.eventId == calendarEvent.id) {
      firstHookStarted.resolve();
      await releaseFirstHook.promise;
      firstHookWasCurrent = source.isCurrent();
    }
    if (source.isCurrent()) {
      renderedEventId = source.snapshot.event.eventId;
      if (source.snapshot.event.eventId == recurringEvent.id) {
        currentSourceLoaded.resolve();
      }
    }
  };

  try {
    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: calendarEvent.id,
    });
    await firstHookStarted.promise;

    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: recurringEvent.id,
      recurrenceId: String(recurringEvent.startDate.nativeTime),
    });
    await currentSourceLoaded.promise;
    Assert.equal(
      renderedEventId,
      recurringEvent.id,
      "The current route renders while the old hook is pending"
    );

    releaseFirstHook.resolve();
    await new Promise(browser.contentWindow.requestAnimationFrame);
    Assert.ok(!firstHookWasCurrent, "The superseded hook is marked stale");
    Assert.equal(
      renderedEventId,
      recurringEvent.id,
      "The stale hook does not overwrite current presentation state"
    );
  } finally {
    dialog.onCalendarEventSourceLoaded = originalSourceLoaded;
    await resetToCreateMode();
  }
});

add_task(async function test_staleCalendarLookupCannotReplaceCurrentRoute() {
  await resetToCreateMode();

  const delayedLoad = delayCalendarEventLoad(calendarEvent.id);
  const originalSourceLoaded = dialog.onCalendarEventSourceLoaded;
  const currentSourceLoaded = Promise.withResolvers();
  const sourceSnapshotEventIds = [];
  dialog.onCalendarEventSourceLoaded = async source => {
    sourceSnapshotEventIds.push(source.snapshot.event.eventId);
    if (source.snapshot.event.eventId == recurringEvent.id) {
      currentSourceLoaded.resolve(source);
    }
  };

  try {
    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: calendarEvent.id,
    });
    await delayedLoad.waitForRequest();

    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: recurringEvent.id,
      recurrenceId: String(recurringEvent.startDate.nativeTime),
    });
    const currentSource = await currentSourceLoaded.promise;
    Assert.equal(
      currentSource.snapshot.event.eventId,
      recurringEvent.id,
      "The replacement route receives its own source snapshot"
    );

    delayedLoad.release();
    await new Promise(browser.contentWindow.requestAnimationFrame);
    await new Promise(browser.contentWindow.requestAnimationFrame);
    Assert.deepEqual(
      sourceSnapshotEventIds,
      [recurringEvent.id],
      "The stale calendar lookup cannot render over the current route"
    );
  } finally {
    delayedLoad.release();
    delayedLoad.restore();
    dialog.onCalendarEventSourceLoaded = originalSourceLoaded;
    await resetToCreateMode();
  }
});

add_task(async function test_dialogSessionsAreIsolatedAndReloadedAfterClose() {
  await resetToCreateMode();
  const otherDialog = await createAdditionalDialog();

  try {
    const firstSourceLoaded = waitForNextSourceLoad();
    const secondSourceLoaded = waitForNextSourceLoad(otherDialog);
    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: calendarEvent.id,
    });
    otherDialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: recurringEvent.id,
      recurrenceId: String(recurringEvent.startDate.nativeTime),
    });

    const [firstSource, secondSource] = await Promise.all([
      firstSourceLoaded,
      secondSourceLoaded,
    ]);
    Assert.equal(
      firstSource.snapshot.event.eventId,
      calendarEvent.id,
      "The first dialog receives its own source snapshot"
    );
    Assert.equal(
      secondSource.snapshot.event.eventId,
      recurringEvent.id,
      "The second dialog receives its own source snapshot"
    );

    Assert.equal(await dialog.show(), true, "The first dialog opens");
    dialog.close();
    Assert.ok(!dialog.open, "Closing clears the first dialog session");

    Assert.equal(
      await otherDialog.show(),
      true,
      "Closing one dialog does not invalidate another dialog's source session"
    );
    Assert.ok(otherDialog.open, "The isolated second dialog opens");
    otherDialog.close();

    const reloadedSource = waitForNextSourceLoad();
    const reopened = dialog.show();
    Assert.ok(!dialog.open, "The closed dialog waits for a fresh source load");
    const source = await reloadedSource;
    Assert.equal(
      source.snapshot.event.eventId,
      calendarEvent.id,
      "The closed dialog reloads its own source before reopening"
    );
    Assert.equal(await reopened, true, "The first dialog reopens after reload");
  } finally {
    if (dialog.open) {
      dialog.close();
    }
    if (otherDialog.open) {
      otherDialog.close();
    }
    otherDialog.remove();
    await resetToCreateMode();
  }
});

add_task(async function test_createAndEditDraftLifecycle() {
  await resetToCreateMode();

  const { start, end, ...otherFields } = selectEventState(
    dialog,
    "selectCurrentDraft"
  );

  Assert.deepEqual(
    otherFields,
    {
      availability: "busy",
      calendarId: calendar.id,
      categories: [],
      description: "",
      enabledRows: { video: false, location: false },
      videoUrl: "",
      location: "",
      privacy: "default",
      reminders: [
        {
          id: selectEventState(dialog, "selectReminders")[0].id,
          offset: {
            amount: 15,
            unit: "minutes",
            relation: "before",
            anchor: "start",
          },
        },
      ],
    },
    "Create mode should start with the default draft values."
  );
  Assert.ok(!start.isDate, "New Event should default to a timed event");
  Assert.ok(
    ["0000", "3000"].includes(start.icalString.slice(11, 15)),
    "The default start should fall on a half-hour boundary"
  );
  Assert.equal(
    Number(end.nativeTime) - Number(start.nativeTime),
    30 * 60 * 1000000,
    "The default event should last 30 minutes"
  );

  dialog.resetCreateDraft({
    calendarId: calendar.id,
    title: "Field provider title",
  });
  await assertEventState(
    dialog,
    "selectCurrentDraft",
    {
      calendarId: calendar.id,
      title: "Field provider title",
    },
    "The create draft should accept field defaults."
  );
  Assert.ok(
    !selectEventState(dialog, "selectIsDirty"),
    "Create defaults should set the starting values"
  );

  const sourceLoaded = waitForNextSourceLoad();
  dialog.setAttribute("calendar-id", calendar.id);
  dialog.setAttribute("event-id", calendarEvent.id);
  const source = await sourceLoaded;
  await TestUtils.waitForCondition(
    () =>
      selectEventState(dialog, "selectCurrentDraft")?.title ==
      calendarEvent.title,
    "Waiting for source data to set the edit draft"
  );

  await assertEventState(
    dialog,
    "selectCurrentDraft",
    {
      attendees: [],
      calendarId: calendar.id,
      availability: source.snapshot.event.availability,
      categories: source.snapshot.event.categories,
      description: "",
      end: source.snapshot.event.end,
      organizer: null,
      start: source.snapshot.event.start,
      title: calendarEvent.title,
      videoUrl: source.snapshot.event.videoUrl,
      location: source.snapshot.event.location,
      privacy: source.snapshot.event.privacy,
      reminders: source.snapshot.event.reminders,
      enabledRows: { video: false, location: false },
    },
    "Edit mode should copy source data into a draft."
  );

  Assert.ok(
    !selectEventState(dialog, "selectIsDirty"),
    "A newly loaded edit draft should be clean"
  );

  dialog.updateDraftSection("title", { title: "Unsaved title" });
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").title,
    "Unsaved title",
    "The draft should use the updated title"
  );
  await assertEventState(
    dialog,
    "selectDirtySections",
    ["title"],
    "Only the title should differ from its starting value"
  );
  Assert.equal(
    source.snapshot.event.title,
    calendarEvent.title,
    "Draft input does not change copied source data"
  );

  const recurringSourceLoaded = waitForNextSourceLoad();
  dialog.setAttribute("event-id", recurringEvent.id);
  dialog.setAttribute("recurrence-id", recurringEvent.startDate.nativeTime);
  await recurringSourceLoaded;
  await TestUtils.waitForCondition(
    () =>
      selectEventState(dialog, "selectCurrentDraft")?.title ==
      recurringEvent.title,
    "Waiting for new source data to reset the draft"
  );
  await assertEventState(
    dialog,
    "selectDirtySections",
    [],
    "Loading new source data should clear the list of changed sections"
  );

  await resetToCreateMode();
  const {
    start: reopenedStart,
    end: reopenedEnd,
    ...reopenedFields
  } = selectEventState(dialog, "selectCurrentDraft");

  Assert.deepEqual(
    reopenedFields,
    {
      availability: "busy",
      calendarId: calendar.id,
      categories: [],
      description: "",
      enabledRows: { video: false, location: false },
      videoUrl: "",
      location: "",
      privacy: "default",
      reminders: [
        {
          id: selectEventState(dialog, "selectReminders")[0].id,
          offset: {
            amount: 15,
            unit: "minutes",
            relation: "before",
            anchor: "start",
          },
        },
      ],
    },
    "Clearing an edit route should restore the create defaults."
  );

  Assert.ok(reopenedStart, "Clearing the edit route should set a start date");
  Assert.ok(reopenedEnd, "Clearing the edit route should set an end date");
});

add_task(async function test_showWaitsForTheCurrentSourceRoute() {
  await resetToCreateMode();

  const sourceLoaded = waitForNextSourceLoad();
  dialog.setAttribute("calendar-id", calendar.id);
  dialog.setAttribute("event-id", calendarEvent.id);
  const showPromise = dialog.show();

  Assert.ok(
    !dialog.open,
    "The dialog is not shown before the source route has loaded"
  );
  await sourceLoaded;
  await showPromise;
  Assert.ok(dialog.open, "The dialog opens after the source route is ready");

  dialog.close();
});

add_task(async function test_incompleteSourceIdentityIsNotLoaded() {
  await resetToCreateMode();

  const sourceError = waitForNextSourceError();
  dialog.setAttribute("calendar-id", calendar.id);
  const error = await sourceError;

  Assert.equal(
    selectEventState(dialog, "selectDialogMode"),
    null,
    "An incomplete route should select neither dialog mode"
  );
  Assert.equal(
    error.code,
    "incomplete-identity",
    "The incomplete route is reported without a calendar lookup"
  );

  Assert.equal(
    await dialog.show(),
    false,
    "An incomplete route resolves without opening the dialog"
  );
  Assert.ok(!dialog.open, "The failed route did not show the dialog");

  await resetToCreateMode();
});

add_task(async function test_missingOrInvalidSourceFailuresAreControlled() {
  await resetToCreateMode();

  const missingCalendar = waitForNextSourceError();
  dialog.setCalendarEventRoute({
    calendarId: "missing-calendar",
    eventId: calendarEvent.id,
  });
  const missingCalendarError = await missingCalendar;
  Assert.equal(
    missingCalendarError.code,
    "calendar-not-found",
    "A missing calendar has a controlled Redux error"
  );
  Assert.equal(
    await dialog.show(),
    false,
    "A missing calendar does not reject a fire-and-forget show call"
  );

  const missingEvent = waitForNextSourceError();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: "missing-event",
  });
  const missingEventError = await missingEvent;
  Assert.equal(
    missingEventError.code,
    "event-not-found",
    "A missing event has a controlled Redux error"
  );
  Assert.equal(
    await dialog.show(),
    false,
    "A missing event does not reject a fire-and-forget show call"
  );

  const invalidRecurrence = waitForNextSourceError();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: recurringEvent.id,
    recurrenceId: "not-a-native-time",
  });
  const invalidRecurrenceError = await invalidRecurrence;
  Assert.equal(
    invalidRecurrenceError.code,
    "invalid-recurrence-id",
    "An invalid recurrence identity has a controlled error"
  );
  Assert.equal(
    await dialog.show(),
    false,
    "An invalid recurrence identity does not show the dialog"
  );

  const missingOccurrence = waitForNextSourceError();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: recurringEvent.id,
    recurrenceId: String(
      Number(recurringEvent.startDate.nativeTime) +
        90 * 24 * 60 * 60 * 1_000_000
    ),
  });
  const missingOccurrenceError = await missingOccurrence;
  Assert.equal(
    missingOccurrenceError.code,
    "occurrence-not-found",
    "A missing recurrence occurrence has a controlled error"
  );
  Assert.equal(
    await dialog.show(),
    false,
    "A missing recurrence occurrence does not show the dialog"
  );

  await resetToCreateMode();
});

add_task(async function test_moreButtonHasAccessibleName() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );

  await doc.l10n.translateFragment(dialog);

  Assert.equal(
    doc.l10n.getAttributes(menuButton).id,
    "calendar-dialog-menu",
    "The More button should use the localized menu name"
  );
});

add_task(async function test_moreMenuContainsOnlyDelete() {
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const items = menu.querySelectorAll("menuitem");

  Assert.equal(items.length, 1, "The More menu has a single command");
  Assert.equal(
    items[0].id,
    "calendarEventCreateEditDialogDeleteEvent",
    "The only More menu command is Delete event"
  );
});

add_task(async function test_moreHiddenWhileCreating() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );

  await resetToCreateMode();

  Assert.ok(
    menuButton.hidden,
    "The More button is unavailable while creating an event"
  );
});

add_task(async function test_moreAvailabilityFollowsEditLoad() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );

  await resetToCreateMode();

  const delayedLoad = delayCalendarEventLoad(calendarEvent.id);
  const sourceLoaded = waitForNextSourceLoad();

  try {
    dialog.setCalendarEventRoute({
      calendarId: calendar.id,
      eventId: calendarEvent.id,
    });
    await delayedLoad.waitForRequest();
    await waitForMode("edit");

    Assert.ok(
      menuButton.hidden,
      "The More button stays unavailable while the edit source is loading"
    );

    delayedLoad.release();
    await sourceLoaded;
    await TestUtils.waitForCondition(
      () => !menuButton.hidden,
      "The More button becomes available once the edit source is loaded"
    );
  } finally {
    delayedLoad.release();
    delayedLoad.restore();
    await resetToCreateMode();
  }

  Assert.ok(
    menuButton.hidden,
    "The More button becomes unavailable again after returning to create mode"
  );
});

add_task(async function test_moreMenuOpensClosesAndRestoresFocus() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");

  await resetToCreateMode();

  const sourceLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: calendarEvent.id,
  });
  await sourceLoaded;
  await TestUtils.waitForCondition(
    () => !menuButton.hidden,
    "The More button is available in loaded edit mode"
  );
  await dialog.show();

  try {
    Assert.ok(
      BrowserTestUtils.isHidden(menu),
      "The More menu is hidden before it is opened"
    );

    EventUtils.synthesizeMouseAtCenter(menuButton, {}, browser.contentWindow);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    Assert.ok(
      BrowserTestUtils.isVisible(menu),
      "The More menu opens when the button is clicked"
    );

    menu.hidePopup();
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
    Assert.equal(
      doc.activeElement,
      menuButton,
      "Focus returns to the More button when the menu closes"
    );
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_deleteRequestsCurrentEventIdentity() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );

  await resetToCreateMode();

  const sourceLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: calendarEvent.id,
  });
  const source = await sourceLoaded;
  await TestUtils.waitForCondition(
    () => !menuButton.hidden,
    "The More button is available in loaded edit mode"
  );
  await dialog.show();

  try {
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, browser.contentWindow);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");

    const deleteEvent = BrowserTestUtils.waitForEvent(
      dialog,
      "deleteevent",
      true
    );
    menu.activateItem(deleteItem);
    const { detail } = await deleteEvent;

    Assert.deepEqual(
      detail,
      source.identity,
      "Delete requests the identity of the event currently being edited"
    );
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_deleteAfterSwitchTargetsNewEvent() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );

  await resetToCreateMode();

  const firstLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: calendarEvent.id,
  });
  const firstSource = await firstLoaded;

  const secondLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: recurringEvent.id,
    recurrenceId: String(recurringEvent.startDate.nativeTime),
  });
  const secondSource = await secondLoaded;

  await TestUtils.waitForCondition(
    () => !menuButton.hidden,
    "The More button is available for the switched-to event"
  );
  await dialog.show();

  try {
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, browser.contentWindow);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");

    const deleteEvent = BrowserTestUtils.waitForEvent(
      dialog,
      "deleteevent",
      true
    );
    menu.activateItem(deleteItem);
    const { detail } = await deleteEvent;

    Assert.deepEqual(
      detail,
      secondSource.identity,
      "Delete targets the switched-to event"
    );
    Assert.notDeepEqual(
      detail,
      firstSource.identity,
      "Delete does not target the previously loaded event"
    );
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

async function showLoadedEditDialog() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );

  await resetToCreateMode();

  const sourceLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: calendarEvent.id,
  });
  await sourceLoaded;
  await TestUtils.waitForCondition(
    () => !menuButton.hidden,
    "The More button is available in loaded edit mode"
  );
  await dialog.show();
}

add_task(async function test_moreButtonExpandedStateFollowsKeyboard() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");

  await showLoadedEditDialog();

  try {
    menuButton.focus();
    Assert.equal(
      menuButton.getAttribute("aria-expanded"),
      "false",
      "The More button is collapsed before the menu opens"
    );

    for (const key of [" ", "KEY_Enter"]) {
      EventUtils.synthesizeKey(key, {}, browser.contentWindow);
      await BrowserTestUtils.waitForPopupEvent(menu, "shown");
      Assert.equal(
        menuButton.getAttribute("aria-expanded"),
        "true",
        `The More button is expanded after opening the menu with ${key}`
      );

      EventUtils.synthesizeKey("KEY_Escape", {}, browser.contentWindow);
      await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      Assert.equal(
        menuButton.getAttribute("aria-expanded"),
        "false",
        `The More button is collapsed after closing the menu opened with ${key}`
      );
      Assert.equal(
        doc.activeElement,
        menuButton,
        `Focus returns to the More button after closing the menu opened with ${key}`
      );
    }
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_moreMenuClosesWhenEventChangesWhileOpen() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  const changeEvent = {
    "the route setter": () =>
      dialog.setCalendarEventRoute({
        calendarId: calendar.id,
        eventId: recurringEvent.id,
        recurrenceId: String(recurringEvent.startDate.nativeTime),
      }),
    "a route attribute": () =>
      dialog.setAttribute("event-id", recurringEvent.id),
  };

  for (const [method, change] of Object.entries(changeEvent)) {
    await showLoadedEditDialog();

    let deleteRequests = 0;
    const countDeleteRequest = () => deleteRequests++;
    dialog.addEventListener("deleteevent", countDeleteRequest);
    const delayedLoad = delayCalendarEventLoad(recurringEvent.id);

    try {
      EventUtils.synthesizeMouseAtCenter(menuButton, {}, browser.contentWindow);
      await BrowserTestUtils.waitForPopupEvent(menu, "shown");

      const menuHidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      change();
      await delayedLoad.waitForRequest();
      await menuHidden;

      Assert.ok(
        menuButton.hidden,
        `The More button is unavailable after changing the event with ${method}`
      );
      Assert.equal(
        menuButton.getAttribute("aria-expanded"),
        "false",
        `The More button is collapsed after changing the event with ${method}`
      );

      deleteItem.doCommand();
      await TestUtils.waitForTick();
      Assert.equal(
        deleteRequests,
        0,
        `Delete is not requested while the event changed with ${method} loads`
      );
    } finally {
      dialog.removeEventListener("deleteevent", countDeleteRequest);
      delayedLoad.release();
      delayedLoad.restore();
      dialog.close();
      await resetToCreateMode();
    }
  }
});

add_task(async function test_moreMenuSelectsFirstItemOnEveryOpen() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );
  const openMenu = {
    mouse: () =>
      EventUtils.synthesizeMouseAtCenter(menuButton, {}, browser.contentWindow),
    space: () => EventUtils.synthesizeKey(" ", {}, browser.contentWindow),
    enter: () =>
      EventUtils.synthesizeKey("KEY_Enter", {}, browser.contentWindow),
  };

  await showLoadedEditDialog();

  let deleteRequests = 0;
  const countDeleteRequest = () => deleteRequests++;
  dialog.addEventListener("deleteevent", countDeleteRequest);

  try {
    for (let round = 1; round <= 2; round++) {
      for (const [method, open] of Object.entries(openMenu)) {
        menuButton.focus();
        Assert.ok(
          !deleteItem.hasAttribute("_moz-menuactive"),
          `No item is selected before opening with ${method} (round ${round})`
        );

        const itemActive = BrowserTestUtils.waitForEvent(
          deleteItem,
          "DOMMenuItemActive"
        );
        open();
        await BrowserTestUtils.waitForPopupEvent(menu, "shown");
        await itemActive;

        Assert.equal(
          deleteItem.getAttribute("_moz-menuactive"),
          "true",
          `Delete is selected as soon as the menu opens with ${method} (round ${round})`
        );
        Assert.equal(
          menu.state,
          "open",
          `The menu stays open after selecting Delete with ${method} (round ${round})`
        );

        EventUtils.synthesizeKey("KEY_ArrowDown", {}, browser.contentWindow);
        EventUtils.synthesizeKey("KEY_ArrowUp", {}, browser.contentWindow);
        Assert.equal(
          deleteItem.getAttribute("_moz-menuactive"),
          "true",
          `Arrow keys keep the only item selected after opening with ${method}`
        );

        const itemInactive = BrowserTestUtils.waitForEvent(
          deleteItem,
          "DOMMenuItemInactive"
        );
        EventUtils.synthesizeKey("KEY_Escape", {}, browser.contentWindow);
        await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
        await itemInactive;
        Assert.ok(
          !deleteItem.hasAttribute("_moz-menuactive"),
          `Closing with Escape clears the selection after opening with ${method}`
        );
        Assert.equal(
          menuButton.getAttribute("aria-expanded"),
          "false",
          `The More button is collapsed after Escape (opened with ${method})`
        );
        Assert.equal(
          doc.activeElement,
          menuButton,
          `Focus returns to the More button after Escape (opened with ${method})`
        );
      }
    }

    Assert.equal(deleteRequests, 0, "Opening the menu never requests Delete");
  } finally {
    dialog.removeEventListener("deleteevent", countDeleteRequest);
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_enterRequestsDeleteForSelectedFirstItem() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );

  await showLoadedEditDialog();

  try {
    for (let round = 1; round <= 2; round++) {
      menuButton.focus();
      const itemActive = BrowserTestUtils.waitForEvent(
        deleteItem,
        "DOMMenuItemActive"
      );
      EventUtils.synthesizeKey("KEY_Enter", {}, browser.contentWindow);
      await BrowserTestUtils.waitForPopupEvent(menu, "shown");
      await itemActive;

      const deleteEvent = BrowserTestUtils.waitForEvent(
        dialog,
        "deleteevent",
        true
      );
      const menuHidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      const itemInactive = BrowserTestUtils.waitForEvent(
        deleteItem,
        "DOMMenuItemInactive"
      );
      EventUtils.synthesizeKey("KEY_Enter", {}, browser.contentWindow);
      const { detail } = await deleteEvent;
      await menuHidden;
      await itemInactive;

      Assert.equal(
        detail.eventId,
        calendarEvent.id,
        `Enter on the selected first item requests Delete for the current event (round ${round})`
      );
      Assert.ok(
        !deleteItem.hasAttribute("_moz-menuactive"),
        `Choosing Delete clears the selection (round ${round})`
      );
      Assert.equal(
        doc.activeElement,
        menuButton,
        `Focus returns to the More button after choosing Delete (round ${round})`
      );
    }
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_moreMenuStateResetsWhenDialogClosesWhileOpen() {
  const menuButton = dialog.querySelector(
    "#calendarEventCreateEditDialogMenuButton"
  );
  const menu = dialog.querySelector("#calendarEventCreateEditDialogMenu");
  const deleteItem = menu.querySelector(
    "#calendarEventCreateEditDialogDeleteEvent"
  );

  await showLoadedEditDialog();

  try {
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, browser.contentWindow);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    Assert.equal(
      menuButton.getAttribute("aria-expanded"),
      "true",
      "The More button is expanded while the menu is open"
    );

    dialog.close();
    await TestUtils.waitForCondition(
      () => menu.state == "closed",
      "The More menu closes with the dialog"
    );
    Assert.ok(
      menuButton.hidden,
      "The More button is unavailable after the dialog closes"
    );
    Assert.equal(
      menuButton.getAttribute("aria-expanded"),
      "false",
      "The More button is collapsed after the dialog closes while the menu is open"
    );

    await showLoadedEditDialog();
    Assert.equal(
      menuButton.getAttribute("aria-expanded"),
      "false",
      "The More button is still collapsed after reopening the dialog"
    );
    Assert.equal(
      menu.state,
      "closed",
      "The More menu stays closed after reopening the dialog"
    );

    const itemActive = BrowserTestUtils.waitForEvent(
      deleteItem,
      "DOMMenuItemActive"
    );
    EventUtils.synthesizeMouseAtCenter(menuButton, {}, browser.contentWindow);
    await BrowserTestUtils.waitForPopupEvent(menu, "shown");
    await itemActive;
    Assert.equal(
      menuButton.getAttribute("aria-expanded"),
      "true",
      "The More button expands again when the menu reopens"
    );

    EventUtils.synthesizeKey("KEY_Escape", {}, browser.contentWindow);
    await BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_saveButtonDisabledValidityState() {
  const redux = browser.contentWindow.ReduxTestUtils;

  await resetToCreateMode();
  await dialog.show();

  const saveButton = dialog.querySelector("#save");

  Assert.ok(saveButton, "The dialog should have a Save button");

  // Create Save checks field validity on each attempt.
  dialog.resetCreateDraft({
    calendarId: calendar.id,
    title: "Field provider title",
  });

  Assert.ok(
    !selectEventState(dialog, "selectIsDirty"),
    "Create defaults should set the starting values"
  );
  Assert.ok(
    selectEventState(dialog, "selectCanSave"),
    "The create draft should pass field validation"
  );
  Assert.ok(!saveButton.disabled, "Save should be enabled in create mode");

  // Simulate an invalid title in the create draft.
  dialog.updateDraftSection("title", { title: "" });

  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs",
    "setSectionValidity",
    {
      sessionKey: dialog.calendarEventSessionKey,
      section: "title",
      validity: { valid: false },
    }
  );

  await assertEventState(
    dialog,
    "selectDirtySections",
    ["title"],
    "The calendar title should be dirty"
  );
  Assert.ok(
    !selectEventState(dialog, "selectCanSave"),
    "An invalid title should fail field validation"
  );
  Assert.ok(
    !saveButton.disabled,
    "Create Save should stay enabled so corrected fields can be checked again"
  );

  const sourceLoaded = waitForNextSourceLoad();

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: calendarEvent.id,
  });

  const source = await sourceLoaded;

  await assertEventState(
    dialog,
    "selectCurrentDraft",
    {
      attendees: [],
      calendarId: calendar.id,
      availability: source.snapshot.event.availability,
      categories: source.snapshot.event.categories,
      description: "",
      end: source.snapshot.event.end,
      organizer: null,
      start: source.snapshot.event.start,
      title: calendarEvent.title,
      videoUrl: source.snapshot.event.videoUrl,
      location: source.snapshot.event.location,
      privacy: source.snapshot.event.privacy,
      reminders: source.snapshot.event.reminders,
      enabledRows: { video: false, location: false },
    },
    "Edit mode should copy source data into a draft"
  );
  Assert.ok(
    !selectEventState(dialog, "selectIsDirty"),
    "A newly loaded edit draft should be clean"
  );
  Assert.ok(!saveButton.disabled, "The save button should be enabled");

  // Simulate an invalid title in the loaded edit draft.
  dialog.updateDraftSection("title", { title: "" });

  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs",
    "setSectionValidity",
    {
      sessionKey: dialog.calendarEventSessionKey,
      section: "title",
      validity: { valid: false },
    }
  );

  await assertEventState(
    dialog,
    "selectDirtySections",
    ["title"],
    "The calendar title should be dirty"
  );
  Assert.ok(saveButton.disabled, "The save button should be disabled");

  // Restore the title and its field validation result.
  dialog.updateDraftSection("title", { title: "Unsaved title" });
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").title,
    "Unsaved title",
    "The draft title should change"
  );
  await assertEventState(
    dialog,
    "selectDirtySections",
    ["title"],
    "The calendar title should be dirty"
  );

  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs",
    "setSectionValidity",
    {
      sessionKey: dialog.calendarEventSessionKey,
      section: "title",
      validity: { valid: true },
    }
  );

  Assert.ok(!saveButton.disabled, "The save button should be enabled");

  await resetToCreateMode();
  dialog.close();
});

add_task(async function test_saveButtonStateForOperationStatus() {
  const redux = browser.contentWindow.ReduxTestUtils;

  await showLoadedEditDialog();

  const saveButton = dialog.querySelector("#save");
  const operation = {
    sessionKey: dialog.calendarEventSessionKey,
    kind: "save",
    requestId: "save-button-state",
  };

  Assert.ok(saveButton, "The dialog should have a Save button");
  Assert.ok(!saveButton.disabled, "Save should be enabled after edit loading");

  // Simulate a pending Save without starting a provider transaction.
  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventCreateEditSessionSlice.mjs",
    "operationStarted",
    operation
  );

  Assert.ok(saveButton.disabled, "Save should be disabled while pending");

  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: recurringEvent.id,
  });

  Assert.equal(
    dialog.getAttribute("event-id"),
    calendarEvent.id,
    "Pending Save should keep the current event route"
  );

  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventCreateEditSessionSlice.mjs",
    "operationFailed",
    {
      ...operation,
      error: { code: "event-save-failed" },
    }
  );

  Assert.ok(dialog.open, "A failed Save should leave the dialog open");
  Assert.ok(!saveButton.disabled, "A failed Save should enable retry");
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").title,
    calendarEvent.title,
    "A failed Save should retain the draft title"
  );

  const retry = { ...operation, requestId: "save-button-retry" };

  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventCreateEditSessionSlice.mjs",
    "operationStarted",
    retry
  );

  Assert.ok(saveButton.disabled, "Save should be disabled during retry");

  // Success queues dialog closure, so observe close before dispatching it.
  const closed = BrowserTestUtils.waitForEvent(dialog, "close");

  await redux.dispatchAction(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventCreateEditSessionSlice.mjs",
    "operationSucceeded",
    retry
  );

  Assert.ok(saveButton.disabled, "Successful Save should keep Save disabled");

  await closed;

  Assert.ok(!dialog.open, "Successful Save should close the dialog");

  await resetToCreateMode();
});

async function loadTitleEvent(calendarEventToLoad) {
  const sourceLoaded = waitForNextSourceLoad();
  dialog.setCalendarEventRoute({
    calendarId: calendar.id,
    eventId: calendarEventToLoad.id,
  });
  await sourceLoaded;
}

add_task(async function test_emptyCreateTitleCannotSave() {
  await resetToCreateMode();
  await dialog.show();

  try {
    Assert.strictEqual(
      selectEventState(dialog, "selectCanSave"),
      false,
      "An untouched empty title should prevent saving"
    );
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_titleLoadsDraftValuesAndHints() {
  const input = dialog.querySelector(".event-title-input");
  const untitledEvent = await createEvent({ calendar, name: "" });

  await resetToCreateMode();
  await doc.l10n.translateFragment(dialog);
  Assert.equal(
    doc.l10n.getAttributes(input).id,
    "calendar-event-title-input-new",
    "A new, empty event title should have a placeholder hint"
  );
  Assert.equal(
    selectEventState(dialog, "selectCurrentDraft").title,
    undefined,
    "New events should have an empty title"
  );
  Assert.ok(
    dialog.querySelector(".event-title-required").hidden,
    "The required message should be hidden when dialog opens"
  );

  await loadTitleEvent(calendarEvent);
  Assert.equal(
    input.value,
    calendarEvent.title,
    "Editing an event should load its title"
  );

  await loadTitleEvent(untitledEvent);
  await doc.l10n.translateFragment(dialog);
  Assert.equal(
    input.value,
    "",
    "An untitled event should replace the previous title"
  );

  await resetToCreateMode();
});

add_task(async function test_titleEditingAndValidation() {
  const input = dialog.querySelector(".event-title-input");
  const required = dialog.querySelector(".event-title-required");
  const otherEvent = await createEvent({ calendar, name: "Other event" });

  await loadTitleEvent(calendarEvent);
  await dialog.show();

  try {
    input.focus();
    input.select();
    EventUtils.sendString("Changed title", browser.contentWindow);
    Assert.equal(
      selectEventState(dialog, "selectCurrentDraft").title,
      "Changed title",
      "Entering text should update the event's draft title"
    );
    const savedEvent = await calendar.getItem(calendarEvent.id);
    Assert.equal(
      savedEvent.title,
      calendarEvent.title,
      "Entering text should not change the saved event title"
    );

    input.select();
    EventUtils.synthesizeKey("KEY_Backspace", {}, browser.contentWindow);
    dialog.querySelector(".close-button").focus();
    await doc.l10n.translateFragment(dialog);
    Assert.equal(
      doc.l10n.getAttributes(required).id,
      "calendar-event-title-required",
      "A 'Required' message should be available"
    );
    Assert.ok(
      BrowserTestUtils.isVisible(required),
      "An empty title should show the 'Required' message"
    );
    Assert.equal(
      input.getAttribute("aria-invalid"),
      "true",
      "An empty title should be marked invalid"
    );
    Assert.ok(
      !selectEventState(dialog, "selectCanSave"),
      "An empty title should prevent saving"
    );

    input.focus();
    EventUtils.sendString("   ", browser.contentWindow);
    Assert.ok(
      BrowserTestUtils.isVisible(required),
      "A whitespace-only title should show the 'Required' message"
    );
    Assert.equal(
      selectEventState(dialog, "selectCurrentDraft").title,
      "   ",
      "Entering whitespace should update the draft title"
    );

    EventUtils.sendString("A", browser.contentWindow);
    Assert.ok(
      BrowserTestUtils.isHidden(required),
      "Entering a valid title should hide the required message"
    );
    Assert.ok(
      selectEventState(dialog, "selectCanSave"),
      "A valid title should allow saving"
    );

    input.select();
    EventUtils.synthesizeKey("KEY_Backspace", {}, browser.contentWindow);
    await loadTitleEvent(otherEvent);
    Assert.ok(
      BrowserTestUtils.isHidden(required),
      "Switching events should hide any previous title errors"
    );
    Assert.ok(
      !input.hasAttribute("aria-invalid"),
      "Switching events should clear the invalid title state"
    );
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_titleLengthLimitAndTooltip() {
  const input = dialog.querySelector(".event-title-input");
  const longTitle = "a".repeat(200);
  const longTitleEvent = await createEvent({ calendar, name: longTitle });
  const required = dialog.querySelector(".event-title-required");

  await loadTitleEvent(longTitleEvent);
  await dialog.show();

  try {
    Assert.equal(
      input.value,
      longTitle,
      "A stored, long event title should not be shortened"
    );

    const accService = Cc["@mozilla.org/accessibilityService;1"].getService(
      Ci.nsIAccessibilityService
    );
    let inputAccessible;
    await TestUtils.waitForCondition(
      () => (inputAccessible = accService.getAccessibleFor(input)),
      "The title input should be available to screen reader users"
    );
    Assert.equal(
      inputAccessible.value,
      longTitle,
      "Screen reader users should get the full title"
    );

    EventUtils.synthesizeMouseAtCenter(
      input,
      { type: "mousemove" },
      browser.contentWindow
    );
    Assert.equal(
      input.title,
      longTitle,
      "A cut-off title should have a tooltip"
    );

    Assert.ok(
      selectEventState(dialog, "selectCanSave"),
      "An unchanged loaded long title should allow saving"
    );

    dialog.updateDraftSection("calendar", { calendarId: "other-calendar" });
    Assert.equal(
      selectEventState(dialog, "selectCurrentDraft").title,
      longTitle,
      "Changing another field should not shorten the title"
    );
    Assert.ok(
      selectEventState(dialog, "selectCanSave"),
      "Changing another field should keep the unchanged long title valid"
    );

    input.focus();
    input.setSelectionRange(200, 200);
    EventUtils.synthesizeKey("KEY_Backspace", {}, browser.contentWindow);

    Assert.equal(
      input.value,
      longTitle.slice(0, -1),
      "Backspace should remove the last character from the title"
    );
    Assert.equal(
      input.getAttribute("aria-invalid"),
      "true",
      "Editing a title over 180 characters should mark it invalid"
    );
    Assert.ok(
      !selectEventState(dialog, "selectCanSave"),
      "A title over 180 characters should prevent saving"
    );

    Assert.equal(
      doc.l10n.getAttributes(required).id,
      "calendar-event-title-too-long",
      "A 'Too Long' message should be available"
    );
    Assert.ok(
      BrowserTestUtils.isVisible(required),
      "A title over 180 characters should show the 'Too Long' message"
    );
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

add_task(async function test_titleTooltipClearsForChangedTitleAndEvent() {
  const input = dialog.querySelector(".event-title-input");
  const longTitle = "a".repeat(200);
  const longTitleEvent = await createEvent({ calendar, name: longTitle });
  const otherEvent = await createEvent({ calendar, name: "Other event" });

  await loadTitleEvent(longTitleEvent);
  await dialog.show();

  try {
    input.title = longTitle;

    input.focus();
    input.select();
    EventUtils.sendString("Short title", browser.contentWindow);
    Assert.equal(input.title, "", "Changing a title should clear its tooltip");

    await loadTitleEvent(longTitleEvent);
    input.title = longTitle;

    await loadTitleEvent(otherEvent);
    Assert.equal(
      input.title,
      "",
      "Loading another event should clear the previous title tooltip"
    );
  } finally {
    dialog.close();
    await resetToCreateMode();
  }
});

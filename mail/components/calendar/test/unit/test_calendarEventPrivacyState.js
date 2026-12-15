/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { store } = ChromeUtils.importESModule(
  "moz-src:///comm/mail/base/content/state/store.mjs"
);
const { resetForCreate, updateSection, clearCalendarEventDraft } =
  ChromeUtils.importESModule(
    "moz-src:///comm/mail/components/calendar/content/state/calendarEventDraftSlice.mjs"
  );
const { selectPrivacyControl, selectCurrentDraft, selectDirtySections } =
  ChromeUtils.importESModule(
    "moz-src:///comm/mail/components/calendar/content/state/calendar-event-create-edit-selectors.mjs"
  );

const sessionKey = "privacy-test";

add_setup(function () {
  registerCleanupFunction(() => {
    store.dispatch(clearCalendarEventDraft({ sessionKey }));
  });
});

add_task(function test_privacyDraft() {
  store.dispatch(
    resetForCreate({ sessionKey, initialDraft: { title: "Event" } })
  );

  // The initial draft should not have privacy, so the selector should return null.
  let initialPrivacyControl = selectPrivacyControl(
    store.getState(),
    sessionKey
  );

  Assert.equal(
    initialPrivacyControl.value,
    null,
    "No value for privacy should be selected from draft state"
  );

  Assert.deepEqual(
    selectCurrentDraft(store.getState(), sessionKey),
    { title: "Event" },
    "The draft should not contain a privacy property"
  );

  // Loop through the different enum values of the privacy property and ensure
  // they are set correctly in the draft state.
  for (const privacy of ["default", "datetime", "private"]) {
    store.dispatch(
      updateSection({
        sessionKey,
        section: "privacy",
        patch: { privacy },
      })
    );

    const privacyControl = selectPrivacyControl(store.getState(), sessionKey);

    Assert.equal(
      privacyControl.value,
      privacy,
      "The privacy control value should return the correct privacy value"
    );

    Assert.strictEqual(
      privacyControl.baseline,
      initialPrivacyControl.baseline,
      "The baseline should be the same"
    );

    Assert.deepEqual(
      selectDirtySections(store.getState(), sessionKey),
      ["privacy"],
      "Setting privacy should dirty only privacy"
    );

    Assert.deepEqual(
      selectCurrentDraft(store.getState(), sessionKey),
      { title: "Event", privacy },
      "Updating the privacy property should not change any other properties in the draft"
    );
  }

  // Updating other draft properties should ensure the selector return value
  // remains unchanged.
  initialPrivacyControl = selectPrivacyControl(store.getState(), sessionKey);

  store.dispatch(
    updateSection({ sessionKey, section: "title", patch: { title: "Other" } })
  );

  Assert.strictEqual(
    selectPrivacyControl(store.getState(), sessionKey),
    initialPrivacyControl,
    "A draft with an updated title should keep the same privacy value"
  );

  store.dispatch(
    resetForCreate({ sessionKey, initialDraft: { privacy: "default" } })
  );

  Assert.notStrictEqual(
    selectPrivacyControl(store.getState(), sessionKey).baseline,
    initialPrivacyControl.baseline,
    "Resetting the draft should replace the baseline"
  );

  Assert.deepEqual(
    selectDirtySections(store.getState(), sessionKey),
    [],
    "Reset should clear the dirty sections"
  );

  // Change the privacy value once and then back to the initial value to clear
  // dirty sections
  store.dispatch(
    updateSection({
      sessionKey,
      section: "privacy",
      patch: { privacy: "private" },
    })
  );

  store.dispatch(
    updateSection({
      sessionKey,
      section: "privacy",
      patch: { privacy: "default" },
    })
  );

  Assert.deepEqual(
    selectDirtySections(store.getState(), sessionKey),
    [],
    "Returning to the base privacy value should clear privacy dirtiness"
  );
});

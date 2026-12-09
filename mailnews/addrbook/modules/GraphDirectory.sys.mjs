/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AddrBookDirectory } from "resource:///modules/AddrBookDirectory.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {});

/**
 * GraphDirectory - Address book provider for Microsoft Graph API.
 *
 * @augments {AddrBookDirectory}
 * @implements {nsIAbDirectory}
 */
export class GraphDirectory extends AddrBookDirectory {
  QueryInterface = ChromeUtils.generateQI(["nsIAbDirectory"]);

  /**
   * Initialize the directory.
   *
   * The given URI is *not* the Graph endpoint URI, but the Thunderbird-internal
   * object URI. It should have the moz-abgraphdirectory scheme and represents
   * the unique pref identifier for this directory.
   *
   * @param {string} uri
   */
  init(uri) {
    this._dirPrefId = uri.substring("moz-abgraphdirectory://".length);
    this._uri = uri;
    super.init(uri);
  }

  get readOnly() {
    return true;
  }

  get isRemote() {
    return true;
  }

  get isSecure() {
    return true;
  }

  get dirName() {
    return this.getStringValue("name");
  }

  set dirName(value) {
    this.setStringValue("name", value);
  }

  get dirType() {
    return Ci.nsIAbManager.GRAPH_DIRECTORY_TYPE;
  }

  get UID() {
    return this.getStringValue("uid");
  }

  set UID(value) {
    this.setStringValue("uid", value);
  }

  get URI() {
    return this._uri;
  }

  get lastModifiedDate() {
    return this.getIntValue("lastModifiedDate", 0);
  }

  get isMailList() {
    return this.getBoolValue("isMailList", false);
  }

  set isMailList(value) {
    this.setBoolValue("isMailList", value);
  }

  get childNodes() {
    // Empty implementation needed for display.
    return [];
  }

  get childCardCount() {
    // Zero return needed for display.
    return 0;
  }

  get childCards() {
    // Empty implementation needed for display.
    return [];
  }

  get listNickName() {
    return this.getStringValue("listNickName") || "";
  }

  set listNickName(value) {
    this.setStringValue("listNickName", value);
  }

  get description() {
    return this.getStringValue("description") || "";
  }

  set description(value) {
    this.setStringValue("description", value);
  }

  getIntValue(aName, aDefaultValue) {
    return this._prefBranch.getIntPref(aName, aDefaultValue);
  }

  getBoolValue(aName, aDefaultValue) {
    return this._prefBranch.getBoolPref(aName, aDefaultValue);
  }

  getStringValue(aName, aDefaultValue) {
    return this._prefBranch.getStringPref(aName, aDefaultValue);
  }

  getLocalizedStringValue(aName, aDefaultValue) {
    return this._prefBranch.getLocalizedStringPref(aName, aDefaultValue);
  }

  setIntValue(aName, aValue) {
    this._prefBranch.setIntPref(aName, aValue);
  }

  setBoolValue(aName, aValue) {
    this._prefBranch.setBoolPref(aName, aValue);
  }

  setStringValue(aName, aValue) {
    this._prefBranch.setStringPref(aName, aValue);
  }

  setLocalizedStringValue(aName, aValue) {
    this._prefBranch.setLocalizedStringPref(aName, aValue);
  }
}

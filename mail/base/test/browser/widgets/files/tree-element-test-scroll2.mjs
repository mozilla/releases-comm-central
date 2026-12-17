/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  TreeDataAdapter,
  TreeDataRow,
} from "chrome://messenger/content/TreeDataAdapter.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://messenger/content/tree-view.mjs";

class TestCardRow extends customElements.get("tree-view-table-row") {
  static ROW_HEIGHT = 30;
  static COLUMNS = [{ id: "testCol" }];

  connectedCallback() {
    if (this.hasConnected) {
      return;
    }

    super.connectedCallback();

    this.cell = this.appendChild(document.createElement("td"));
    const container = this.cell.appendChild(document.createElement("div"));

    this.twisty = container.appendChild(document.createElement("button"));
    this.twisty.type = "button";
    this.twisty.classList.add("twisty");

    this.text = container.appendChild(document.createElement("div"));
    this.text.classList.add("text");
  }

  fillRow() {
    super.fillRow();

    this.id = this.view.getRowProperties(this._index);
    this.classList.remove("level0", "level1", "level2");
    this.classList.add(`level${this.view.getLevel(this._index)}`);
    this.text.textContent = this.view.getCellText(this._index, "text");
  }
}
customElements.define("test-row", TestCardRow, { extends: "tr" });

const testView = new TreeDataAdapter();
for (let i = 0; i < 5; i++) {
  const rootItem = new TreeDataRow({ text: `group ${i}` });
  testView._rowMap.push(rootItem);
  for (let j = 0; j < (i % 2 ? 9 : 3); j++) {
    rootItem.children.push(new TreeDataRow({ text: `group ${i} + ${j + 1}` }));
  }
}

const tree = document.getElementById("testTree");
tree.headerHidden = true;
tree.table.setBodyID("testBody");
tree.setAttribute("rows", "test-row");
tree.table.setColumns(TestCardRow.COLUMNS);
tree.view = testView;

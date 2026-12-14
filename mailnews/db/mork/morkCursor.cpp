/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef _MDB_
#  include "mdb.h"
#endif

#ifndef _MORK_
#  include "mork.h"
#endif

#ifndef _MORKNODE_
#  include "morkNode.h"
#endif

#ifndef _MORKMAP_
#  include "morkMap.h"
#endif

#ifndef _MORKENV_
#  include "morkEnv.h"
#endif

#ifndef _MORKCURSOR_
#  include "morkCursor.h"
#endif

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

// ````` ````` ````` ````` `````
// { ===== begin morkNode interface =====

/*public virtual*/ void morkCursor::CloseMorkNode(
    morkEnv* ev)  // CloseCursor() only if open
{
  if (this->IsOpenNode()) {
    this->MarkClosing();
    this->CloseCursor(ev);
    this->MarkShut();
  }
}

/*public virtual*/
morkCursor::~morkCursor()  // assert CloseCursor() executed earlier
{}

/*public non-poly*/
morkCursor::morkCursor(morkEnv* ev, const morkUsage& inUsage,
                       nsIMdbHeap* ioHeap)
    : morkObject(ev, inUsage, ioHeap, morkColor_kNone),
      mCursor_Seed(0),
      mCursor_Pos(-1) {
  if (ev->Good()) mNode_Derived = morkDerived_kCursor;
}

/*public non-poly*/ void morkCursor::CloseCursor(
    morkEnv* ev)  // called by CloseMorkNode();
{
  if (this->IsNode()) {
    mCursor_Seed = 0;
    mCursor_Pos = -1;
    this->MarkShut();
  } else
    this->NonNodeError(ev);
}

// } ===== end morkNode methods =====
// ````` ````` ````` ````` `````

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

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

#ifndef _MORKENV_
#  include "morkEnv.h"
#endif

#ifndef _MORKOBJECT_
#  include "morkObject.h"
#endif

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

NS_IMPL_ISUPPORTS(morkObject, nsIMdbObject)

// ````` ````` ````` ````` `````
// { ===== begin morkNode interface =====

/*public virtual*/ void morkObject::CloseMorkNode(
    morkEnv* ev)  // CloseObject() only if open
{
  if (this->IsOpenNode()) {
    this->MarkClosing();
    this->CloseObject(ev);
    this->MarkShut();
  }
}

/*public virtual*/
morkObject::~morkObject()  // assert CloseObject() executed earlier
{
  if (!IsShutNode()) CloseMorkNode(this->mMorkEnv);
}

/*public non-poly*/
morkObject::morkObject(const morkUsage& inUsage, nsIMdbHeap* ioHeap,
                       mork_color inBeadColor)
    : morkBead(inUsage, ioHeap, inBeadColor) {
  mMorkEnv = nullptr;
}

/*public non-poly*/
morkObject::morkObject(morkEnv* ev, const morkUsage& inUsage,
                       nsIMdbHeap* ioHeap, mork_color inBeadColor)
    : morkBead(ev, inUsage, ioHeap, inBeadColor) {
  mMorkEnv = ev;
  if (ev->Good()) {
    mNode_Derived = morkDerived_kObject;
  }
}

/*public non-poly*/ void morkObject::CloseObject(
    morkEnv* ev)  // called by CloseMorkNode();
{
  if (this->IsNode()) {
    if (!this->IsShutNode()) {
      mBead_Color = 0;  // this->CloseBead(ev);
      this->MarkShut();
    }
  } else
    this->NonNodeError(ev);
}

// } ===== end morkNode methods =====
// ````` ````` ````` ````` `````

// { ----- begin ref counting for well-behaved cyclic graphs -----
#ifndef _MSC_VER
NS_IMETHODIMP_(mork_uses)
morkObject::AddStrongRef(morkEnv* mev) { return morkNode::AddStrongRef(mev); }
#endif

NS_IMETHODIMP_(mork_uses)
morkObject::AddStrongRef(nsIMdbEnv* mev) {
  return morkNode::AddStrongRef((morkEnv*)mev);
}

NS_IMETHODIMP
morkObject::CutWeakRef(nsIMdbEnv* mev) {
  // XXX Casting mork_refs to nsresult
  return static_cast<nsresult>(morkNode::CutWeakRef((morkEnv*)mev));
}

#ifndef _MSC_VER
NS_IMETHODIMP_(mork_uses)
morkObject::CutStrongRef(morkEnv* mev) { return morkNode::CutStrongRef(mev); }
#endif

NS_IMETHODIMP
morkObject::CutStrongRef(nsIMdbEnv* mev) {
  // XXX Casting mork_refs to nsresult
  return static_cast<nsresult>(morkNode::CutStrongRef((morkEnv*)mev));
}

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

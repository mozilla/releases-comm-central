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

#ifndef _MORKOBJECT_
#  include "morkObject.h"
#endif

#ifndef _MORKENV_
#  include "morkEnv.h"
#endif

#ifndef _MORKCELLOBJECT_
#  include "morkCellObject.h"
#endif

#ifndef _MORKROWOBJECT_
#  include "morkRowObject.h"
#endif

#ifndef _MORKROW_
#  include "morkRow.h"
#endif

#ifndef _MORKCELL_
#  include "morkCell.h"
#endif

#ifndef _MORKSTORE_
#  include "morkStore.h"
#endif

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

// ````` ````` ````` ````` `````
// { ===== begin morkNode interface =====

/*public virtual*/ void morkCellObject::CloseMorkNode(
    morkEnv* ev)  // CloseCellObject() only if open
{
  if (this->IsOpenNode()) {
    this->MarkClosing();
    this->CloseCellObject(ev);
    this->MarkShut();
  }
}

/*public virtual*/
morkCellObject::~morkCellObject()  // assert CloseCellObject() executed earlier
{
  CloseMorkNode(mMorkEnv);
  MORK_ASSERT(mCellObject_Row == 0);
}

/*public non-poly*/
morkCellObject::morkCellObject(morkEnv* ev, const morkUsage& inUsage,
                               nsIMdbHeap* ioHeap, morkRow* ioRow,
                               morkCell* ioCell, mork_column inCol,
                               mork_pos inPos)
    : morkObject(ev, inUsage, ioHeap, morkColor_kNone),
      mCellObject_RowObject(0),
      mCellObject_Row(0),
      mCellObject_Cell(0),
      mCellObject_Col(inCol),
      mCellObject_RowSeed(0),
      mCellObject_Pos((mork_u2)inPos) {
  if (ev->Good()) {
    if (ioRow && ioCell) {
      if (ioRow->IsRow()) {
        morkStore* store = ioRow->GetRowSpaceStore(ev);
        if (store) {
          morkRowObject* rowObj = ioRow->AcquireRowObject(ev, store);
          if (rowObj) {
            mCellObject_Row = ioRow;
            mCellObject_Cell = ioCell;
            mCellObject_RowSeed = ioRow->mRow_Seed;

            // morkRowObject::SlotStrongRowObject(rowObj, ev,
            //  &mCellObject_RowObject);

            mCellObject_RowObject = rowObj;  // assume control of strong ref
          }
          if (ev->Good()) mNode_Derived = morkDerived_kCellObject;
        }
      } else
        ioRow->NonRowTypeError(ev);
    } else
      ev->NilPointerError();
  }
}

NS_IMPL_ISUPPORTS_INHERITED(morkCellObject, morkObject, nsIMdbCell)

/*public non-poly*/ void morkCellObject::CloseCellObject(
    morkEnv* ev)  // called by CloseMorkNode();
{
  if (this->IsNode()) {
    NS_RELEASE(mCellObject_RowObject);
    mCellObject_Row = 0;
    mCellObject_Cell = 0;
    mCellObject_RowSeed = 0;
    this->CloseObject(ev);
    this->MarkShut();
  } else
    this->NonNodeError(ev);
}

// } ===== end morkNode methods =====
// ````` ````` ````` ````` `````

mork_bool morkCellObject::ResyncWithRow(morkEnv* ev) {
  morkRow* row = mCellObject_Row;
  mork_pos pos = 0;
  morkCell* cell = row->GetCell(ev, mCellObject_Col, &pos);
  if (cell) {
    mCellObject_Pos = (mork_u2)pos;
    mCellObject_Cell = cell;
    mCellObject_RowSeed = row->mRow_Seed;
  } else {
    mCellObject_Cell = 0;
    this->MissingRowColumnError(ev);
  }
  return ev->Good();
}

/*static*/ void morkCellObject::WrongRowObjectRowError(morkEnv* ev) {
  ev->NewError("mCellObject_Row != mCellObject_RowObject->mRowObject_Row");
}

/*static*/ void morkCellObject::NilRowError(morkEnv* ev) {
  ev->NewError("nil mCellObject_Row");
}

/*static*/ void morkCellObject::NilRowObjectError(morkEnv* ev) {
  ev->NewError("nil mCellObject_RowObject");
}

/*static*/ void morkCellObject::NilCellError(morkEnv* ev) {
  ev->NewError("nil mCellObject_Cell");
}

/*static*/ void morkCellObject::NonCellObjectTypeError(morkEnv* ev) {
  ev->NewError("non morkCellObject");
}

/*static*/ void morkCellObject::MissingRowColumnError(morkEnv* ev) {
  ev->NewError("mCellObject_Col not in mCellObject_Row");
}

nsIMdbCell* morkCellObject::AcquireCellHandle(morkEnv* ev) {
  nsIMdbCell* outCell = this;
  NS_ADDREF(outCell);
  return outCell;
}

morkEnv* morkCellObject::CanUseCell(nsIMdbEnv* mev, mork_bool inMutable,
                                    nsresult* outErr, morkCell** outCell) {
  morkEnv* outEnv = 0;
  morkCell* cell = 0;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    if (IsCellObject()) {
      if (IsMutable() || !inMutable) {
        morkRowObject* rowObj = mCellObject_RowObject;
        if (rowObj) {
          morkRow* row = mCellObject_Row;
          if (row) {
            if (rowObj->mRowObject_Row == row) {
              mork_u2 oldSeed = mCellObject_RowSeed;
              if (row->mRow_Seed == oldSeed || ResyncWithRow(ev)) {
                cell = mCellObject_Cell;
                if (cell) {
                  outEnv = ev;
                } else
                  NilCellError(ev);
              }
            } else
              WrongRowObjectRowError(ev);
          } else
            NilRowError(ev);
        } else
          NilRowObjectError(ev);
      } else
        NonMutableNodeError(ev);
    } else
      NonCellObjectTypeError(ev);
  }
  *outErr = ev->AsErr();
  MORK_ASSERT(outEnv);
  *outCell = cell;

  return outEnv;
}

// { ----- begin attribute methods -----
NS_IMETHODIMP morkCellObject::AliasYarn(nsIMdbEnv* mev, mdbYarn* outYarn) {
  nsresult outErr = NS_OK;
  morkCell* cell = 0;
  morkEnv* ev =
      this->CanUseCell(mev, /*inMutable*/ morkBool_kTrue, &outErr, &cell);
  if (ev) {
    morkAtom* atom = cell->GetAtom();
    morkAtom::AliasYarn(atom, outYarn);
    outErr = ev->AsErr();
  }

  return outErr;
}  // writes ALL yarn slots

// } ----- end attribute methods -----

// } ===== end nsIMdbBlob methods =====

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

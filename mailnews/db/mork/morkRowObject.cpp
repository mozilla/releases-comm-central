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

#ifndef _MORKROWOBJECT_
#  include "morkRowObject.h"
#endif

#ifndef _MORKENV_
#  include "morkEnv.h"
#endif

#ifndef _MORKSTORE_
#  include "morkStore.h"
#endif

#ifndef _MORKROWCELLCURSOR_
#  include "morkRowCellCursor.h"
#endif

#ifndef _MORKCELLOBJECT_
#  include "morkCellObject.h"
#endif

#ifndef _MORKROW_
#  include "morkRow.h"
#endif

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

// ````` ````` ````` ````` `````
// { ===== begin morkNode interface =====

/*public virtual*/ void morkRowObject::CloseMorkNode(
    morkEnv* ev)  // CloseRowObject() only if open
{
  if (this->IsOpenNode()) {
    this->MarkClosing();
    this->CloseRowObject(ev);
    this->MarkShut();
  }
}

/*public virtual*/
morkRowObject::~morkRowObject()  // assert CloseRowObject() executed earlier
{
  CloseMorkNode(mMorkEnv);
  MORK_ASSERT(this->IsShutNode());
}

/*public non-poly*/
morkRowObject::morkRowObject(morkEnv* ev, const morkUsage& inUsage,
                             nsIMdbHeap* ioHeap, morkRow* ioRow,
                             morkStore* ioStore)
    : morkObject(ev, inUsage, ioHeap, morkColor_kNone),
      mRowObject_Row(0),
      mRowObject_Store(0) {
  if (ev->Good()) {
    if (ioRow && ioStore) {
      mRowObject_Row = ioRow;
      mRowObject_Store =
          ioStore;  // morkRowObjects don't ref-cnt the owning store.

      if (ev->Good()) mNode_Derived = morkDerived_kRowObject;
    } else
      ev->NilPointerError();
  }
}

NS_IMPL_ISUPPORTS_INHERITED(morkRowObject, morkObject, nsIMdbRow)
// { ===== begin nsIMdbCollection methods =====

// { ----- begin attribute methods -----
NS_IMETHODIMP
morkRowObject::GetCount(nsIMdbEnv* mev, mdb_count* outCount) {
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    *outCount = (mdb_count)mRowObject_Row->mRow_Length;
    outErr = ev->AsErr();
  }
  return outErr;
}
// } ----- end attribute methods -----

// { ----- begin ID methods -----
NS_IMETHODIMP
morkRowObject::GetOid(nsIMdbEnv* mev, mdbOid* outOid) {
  // A morkRowObject is the refcounted wrapper handed out to callers, but
  // the morkRow it wraps belongs to the store and is pool-allocated. When
  // the store tears down, it severs the wrapper instead of waiting for it
  // (see morkRowSpace::CutAllRows), so mRowObject_Row may be null here
  // while callers still hold a perfectly alive-looking row object. Check
  // before touching the row; the memory behind it is gone.
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (!ev) return NS_ERROR_FAILURE;
  if (!mRowObject_Row) {
    NilRowError(ev);
    return ev->AsErr();
  }
  *outOid = mRowObject_Row->mRow_Oid;
  return ev->AsErr();
}
// } ----- end ID methods -----

// } ===== end nsIMdbCollection methods =====

// { ===== begin nsIMdbRow methods =====

// { ----- begin cursor methods -----
NS_IMETHODIMP
morkRowObject::GetRowCellCursor(  // make a cursor starting iteration at
                                  // inCellPos
    nsIMdbEnv* mev,               // context
    mdb_pos inPos,                // zero-based ordinal position of cell in row
    nsIMdbRowCellCursor** acqCursor) {
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  nsIMdbRowCellCursor* outCursor = 0;
  if (ev) {
    // The store may have severed this wrapper from its row; see GetOid()
    // above.
    if (!mRowObject_Row) {
      NilRowError(ev);
      if (acqCursor) *acqCursor = outCursor;
      return ev->AsErr();
    }
    morkRowCellCursor* cursor = mRowObject_Row->NewRowCellCursor(ev, inPos);
    if (cursor) {
      if (ev->Good()) {
        cursor->mCursor_Seed = (mork_seed)inPos;
        outCursor = cursor;
        NS_ADDREF(cursor);
      }
    }
    outErr = ev->AsErr();
  }
  if (acqCursor) *acqCursor = outCursor;
  return outErr;
}
// } ----- end cursor methods -----

// { ----- begin column methods -----
NS_IMETHODIMP
morkRowObject::AddColumn(  // make sure a particular column is inside row
    nsIMdbEnv* mev,        // context
    mdb_column inColumn,   // column to add
    const mdbYarn* inYarn) {
  nsresult outErr = NS_ERROR_FAILURE;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    if (mRowObject_Store && mRowObject_Row)
      mRowObject_Row->AddColumn(ev, inColumn, inYarn, mRowObject_Store);

    outErr = ev->AsErr();
  }
  return outErr;
}

NS_IMETHODIMP
morkRowObject::CutColumn(  // make sure a column is absent from the row
    nsIMdbEnv* mev,        // context
    mdb_column inColumn) {
  nsresult outErr = NS_ERROR_FAILURE;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    mRowObject_Row->CutColumn(ev, inColumn);
    outErr = ev->AsErr();
  }
  return outErr;
}

NS_IMETHODIMP
morkRowObject::CutAllColumns(  // remove all columns from the row
    nsIMdbEnv* mev) {
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    mRowObject_Row->CutAllColumns(ev);
    outErr = ev->AsErr();
  }
  return outErr;
}
// } ----- end column methods -----

// { ----- begin cell methods -----
NS_IMETHODIMP
morkRowObject::GetCell(   // find a cell in this row
    nsIMdbEnv* mev,       // context
    mdb_column inColumn,  // column to find
    nsIMdbCell** acqCell) {
  nsresult outErr = NS_OK;
  nsIMdbCell* outCell = 0;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);

  if (ev) {
    if (inColumn) {
      mork_pos pos = 0;
      morkCell* cell = mRowObject_Row->GetCell(ev, inColumn, &pos);
      if (cell) {
        outCell = mRowObject_Row->AcquireCellHandle(ev, cell, inColumn, pos);
      }
    } else
      mRowObject_Row->ZeroColumnError(ev);

    outErr = ev->AsErr();
  }
  if (acqCell) *acqCell = outCell;
  return outErr;
}
// } ----- end cell methods -----

// { ----- begin row methods -----
NS_IMETHODIMP
morkRowObject::AddRow(  // add all cells in another row to this one
    nsIMdbEnv* mev,     // context
    nsIMdbRow* ioSourceRow) {
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    morkRow* unsafeSource = (morkRow*)ioSourceRow;  // unsafe cast
    //    if ( unsafeSource->CanUseRow(mev, morkBool_kFalse, &outErr, &source) )
    {
      mRowObject_Row->AddRow(ev, unsafeSource);
    }
    outErr = ev->AsErr();
  }
  return outErr;
}

NS_IMETHODIMP
morkRowObject::SetRow(  // make exact duplicate of another row
    nsIMdbEnv* mev,     // context
    nsIMdbRow* ioSourceRow) {
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    morkRowObject* sourceObject = (morkRowObject*)ioSourceRow;  // unsafe cast
    morkRow* unsafeSource = sourceObject->mRowObject_Row;
    //    if ( unsafeSource->CanUseRow(mev, morkBool_kFalse, &outErr, &source) )
    {
      mRowObject_Row->SetRow(ev, unsafeSource);
    }
    outErr = ev->AsErr();
  }
  return outErr;
}
// } ----- end row methods -----

// { ----- begin blob methods -----
NS_IMETHODIMP
morkRowObject::AliasCellYarn(nsIMdbEnv* mev,       // context
                             mdb_column inColumn,  // column to alias
                             mdbYarn* outYarn)     // writes ALL yarn slots
{
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    if (mRowObject_Store && mRowObject_Row) {
      morkAtom* atom = mRowObject_Row->GetColumnAtom(ev, inColumn);
      morkAtom::AliasYarn(atom, outYarn);
      // note nil atom works and sets yarn correctly
    }
    outErr = ev->AsErr();
  }
  return outErr;
}

NS_IMETHODIMP
morkRowObject::NextCellYarn(
    nsIMdbEnv* mev,        // iterative version of GetCellYarn()
    mdb_column* ioColumn,  // next column to read
    mdbYarn* outYarn)      // writes some yarn slots
// copy content into the yarn buffer, and update mYarn_Fill and mYarn_Form
//
// The ioColumn argument is an inout parameter which initially contains the
// last column accessed and returns the next column corresponding to the
// content read into the yarn.  Callers should start with a zero column
// value to say 'no previous column', which causes the first column to be
// read.  Then the value returned in ioColumn is perfect for the next call
// to NextCellYarn(), since it will then be the previous column accessed.
// Callers need only examine the column token returned to see which cell
// in the row is being read into the yarn.  When no more columns remain,
// and the iteration has ended, ioColumn will return a zero token again.
// So iterating over cells starts and ends with a zero column token.
{
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    if (mRowObject_Store && mRowObject_Row)
      mRowObject_Row->NextColumn(ev, ioColumn, outYarn);

    outErr = ev->AsErr();
  }
  return outErr;
}

NS_IMETHODIMP
morkRowObject::SeekCellYarn(  // resembles nsIMdbRowCellCursor::SeekCell()
    nsIMdbEnv* mev,           // context
    mdb_pos inPos,            // position of cell in row sequence
    mdb_column* outColumn,    // column for this particular cell
    mdbYarn* outYarn)         // writes some yarn slots
// copy content into the yarn buffer, and update mYarn_Fill and mYarn_Form
// Callers can pass nil for outYarn to indicate no interest in content, so
// only the outColumn value is returned.  NOTE to subclasses: you must be
// able to ignore outYarn when the pointer is nil; please do not crash.

{
  nsresult outErr = NS_OK;
  morkEnv* ev = morkEnv::FromMdbEnv(mev);
  if (ev) {
    if (mRowObject_Store && mRowObject_Row)
      mRowObject_Row->SeekColumn(ev, inPos, outColumn, outYarn);

    outErr = ev->AsErr();
  }
  return outErr;
}

// } ----- end blob methods -----

// } ===== end nsIMdbRow methods =====

/*public non-poly*/ void morkRowObject::CloseRowObject(
    morkEnv* ev)  // called by CloseMorkNode();
{
  if (this->IsNode()) {
    morkRow* row = mRowObject_Row;
    mRowObject_Row = 0;
    this->CloseObject(ev);
    this->MarkShut();

    if (row) {
      MORK_ASSERT(row->mRow_Object == this);
      if (row->mRow_Object == this) {
        row->mRow_Object = 0;  // just nil this slot -- cut ref down below

        mRowObject_Store = 0;  // morkRowObjects don't ref-cnt the owning store.

        this->CutWeakRef(
            ev->AsMdbEnv());  // do last, because it might self destroy
      }
    }
  } else
    this->NonNodeError(ev);
}

// } ===== end morkNode methods =====
// ````` ````` ````` ````` `````

/*static*/ void morkRowObject::NonRowObjectTypeError(morkEnv* ev) {
  ev->NewError("non morkRowObject");
}

/*static*/ void morkRowObject::NilRowError(morkEnv* ev) {
  ev->NewError("nil mRowObject_Row");
}

/*static*/ void morkRowObject::NilStoreError(morkEnv* ev) {
  ev->NewError("nil mRowObject_Store");
}

/*static*/ void morkRowObject::RowObjectRowNotSelfError(morkEnv* ev) {
  ev->NewError("mRowObject_Row->mRow_Object != self");
}

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

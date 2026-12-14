/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef COMM_MAILNEWS_DB_MORK_MORKATOMMAP_H_
#define COMM_MAILNEWS_DB_MORK_MORKATOMMAP_H_

#ifndef _MORK_
#  include "mork.h"
#endif

#ifndef _MORKNODE_
#  include "morkNode.h"
#endif

#ifndef _MORKMAP_
#  include "morkMap.h"
#endif

#ifndef _MORKINTMAP_
#  include "morkIntMap.h"
#endif

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

#define morkDerived_kAtomAidMap /*i*/ 0x6141 /* ascii 'aA' */

#define morkAtomAidMap_kStartSlotCount 23

/*| morkAtomAidMap: keys of morkBookAtom organized by atom ID
|*/
class morkAtomAidMap : public morkMap {  // for mapping tokens to maps

  // { ===== begin morkNode interface =====
 public:  // morkNode virtual methods
  virtual void CloseMorkNode(
      morkEnv* ev) override;  // CloseAtomAidMap() only if open
  virtual ~morkAtomAidMap();  // assert that CloseAtomAidMap() executed earlier

 public:  // morkMap construction & destruction
  morkAtomAidMap(morkEnv* ev, const morkUsage& inUsage, nsIMdbHeap* ioHeap,
                 nsIMdbHeap* ioSlotHeap);
  void CloseAtomAidMap(morkEnv* ev);  // called by CloseMorkNode();

  // } ===== end morkNode methods =====

 public:
  // { ===== begin morkMap poly interface =====
  virtual mork_bool  // note: equal(a,b) implies hash(a) == hash(b)
  Equal(morkEnv* ev, const void* inKeyA, const void* inKeyB) const override;
  // implemented using morkBookAtom::HashAid()

  virtual mork_u4  // note: equal(a,b) implies hash(a) == hash(b)
  Hash(morkEnv* ev, const void* inKey) const override;
  // implemented using morkBookAtom::EqualAid()
  // } ===== end morkMap poly interface =====

 public:  // other map methods
  mork_bool AddAtom(morkEnv* ev, morkBookAtom* ioAtom);
  // AddAtom() returns ev->Good()

  morkBookAtom* GetAtom(morkEnv* ev, const morkBookAtom* inAtom);
  // GetAtom() returns the atom equal to inAtom, or else nil

  morkBookAtom* GetAid(morkEnv* ev, mork_aid inAid);
  // GetAid() returns the atom equal to inAid, or else nil

  // note the atoms are owned elsewhere, usually by morkAtomSpace
};

class morkAtomAidMapIter : public morkMapIter {  // typesafe wrapper class

 public:
  morkAtomAidMapIter(morkEnv* ev, morkAtomAidMap* ioMap)
      : morkMapIter(ev, ioMap) {}

  morkAtomAidMapIter() : morkMapIter() {}

  void InitAtomAidMapIter(morkEnv* ev, morkAtomAidMap* ioMap) {
    this->InitMapIter(ev, ioMap);
  }

  mork_change* FirstAtom(morkEnv* ev, morkBookAtom** outAtomPtr) {
    return this->First(ev, outAtomPtr, /*val*/ (void*)0);
  }

  mork_change* NextAtom(morkEnv* ev, morkBookAtom** outAtomPtr) {
    return this->Next(ev, outAtomPtr, /*val*/ (void*)0);
  }
};

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

#define morkDerived_kAtomBodyMap /*i*/ 0x6142 /* ascii 'aB' */

#define morkAtomBodyMap_kStartSlotCount 23

/*| morkAtomBodyMap: keys of morkBookAtom organized by body bytes
|*/
class morkAtomBodyMap : public morkMap {  // for mapping tokens to maps

  // { ===== begin morkNode interface =====
 public:  // morkNode virtual methods
  virtual void CloseMorkNode(
      morkEnv* ev) override;   // CloseAtomBodyMap() only if open
  virtual ~morkAtomBodyMap();  // assert CloseAtomBodyMap() executed earlier

 public:  // morkMap construction & destruction
  morkAtomBodyMap(morkEnv* ev, const morkUsage& inUsage, nsIMdbHeap* ioHeap,
                  nsIMdbHeap* ioSlotHeap);
  void CloseAtomBodyMap(morkEnv* ev);  // called by CloseMorkNode();

  // } ===== end morkNode methods =====

 public:
  // { ===== begin morkMap poly interface =====
  virtual mork_bool  // note: equal(a,b) implies hash(a) == hash(b)
  Equal(morkEnv* ev, const void* inKeyA, const void* inKeyB) const override;
  // implemented using morkBookAtom::EqualFormAndBody()

  virtual mork_u4  // note: equal(a,b) implies hash(a) == hash(b)
  Hash(morkEnv* ev, const void* inKey) const override;
  // implemented using morkBookAtom::HashFormAndBody()
  // } ===== end morkMap poly interface =====

 public:  // other map methods
  mork_bool AddAtom(morkEnv* ev, morkBookAtom* ioAtom);
  // AddAtom() returns ev->Good()

  morkBookAtom* GetAtom(morkEnv* ev, const morkBookAtom* inAtom);
  // GetAtom() returns the atom equal to inAtom, or else nil

  // note the atoms are owned elsewhere, usually by morkAtomSpace
};

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

#define morkDerived_kAtomRowMap /*i*/ 0x6152 /* ascii 'aR' */

/*| morkAtomRowMap: maps morkAtom* -> morkRow*
|*/
class morkAtomRowMap : public morkIntMap {  // for mapping atoms to rows

 public:
  mork_column mAtomRowMap_IndexColumn;  // row column being indexed

 public:
  virtual ~morkAtomRowMap();
  morkAtomRowMap(morkEnv* ev, const morkUsage& inUsage, nsIMdbHeap* ioHeap,
                 nsIMdbHeap* ioSlotHeap, mork_column inIndexColumn);

 public:  // other map methods
  mork_bool AddAid(morkEnv* ev, mork_aid inAid, morkRow* ioRow) {
    return this->AddInt(ev, inAid, ioRow);
  }
  // the AddAid() boolean return equals ev->Good().

  mork_bool CutAid(morkEnv* ev, mork_aid inAid) {
    return this->CutInt(ev, inAid);
  }
  // The CutAid() boolean return indicates whether removal happened.

  morkRow* GetAid(morkEnv* ev, mork_aid inAid) {
    return (morkRow*)this->GetInt(ev, inAid);
  }
  // Note the returned space does NOT have an increase in refcount for this.

 public:  // typesafe refcounting inlines calling inherited morkNode methods
  static void SlotStrongAtomRowMap(morkAtomRowMap* me, morkEnv* ev,
                                   morkAtomRowMap** ioSlot) {
    morkNode::SlotStrongNode((morkNode*)me, ev, (morkNode**)ioSlot);
  }
};

// 456789_123456789_123456789_123456789_123456789_123456789_123456789_123456789

#endif  // COMM_MAILNEWS_DB_MORK_MORKATOMMAP_H_

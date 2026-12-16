/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef COMM_MAILNEWS_MIME_SRC_MIMEMREL_H_
#define COMM_MAILNEWS_MIME_SRC_MIMEMREL_H_

#include "mimemult.h"
#include "mimepbuf.h"
#include "plhash.h"
#include "prio.h"
#include "nsCOMPtr.h"
#include "nsIURI.h"
#include "nsNetUtil.h"
#include "nsTArray.h"
#include "modmimee.h"  // for MimeConverterOutputCallback

/* The MimeMultipartRelated class implements the multipart/related MIME
   container, which allows `sibling' sub-parts to refer to each other.
 */

typedef struct MimeMultipartRelatedClass MimeMultipartRelatedClass;
typedef struct MimeMultipartRelated MimeMultipartRelated;

struct MimeMultipartRelatedClass {
  MimeMultipartClass multipart;
};

extern "C" MimeMultipartRelatedClass mimeMultipartRelatedClass;

struct MimeMultipartRelated {
  MimeMultipart multipart;  // superclass variables.

  // Base URI (if any) for the whole multipart/related.
  nsCOMPtr<nsIURI> base_uri;

  bool head_loaded;     // Whether we've already passed the 'head' part.
  MimeObject* headobj;  // The actual text/html head object.

  PLHashTable* hash;

  MimeConverterOutputCallback real_output_fn;
  MimeClosure real_output_closure;
  bool is_part_in_hidden_alternative;

  char* curtag;
  int32_t curtag_max;
  int32_t curtag_length;

  // Inside a comment, or the content of an element which isn't parsed as
  // markup, like <style>: the text ending it, and how much of that has been
  // seen. Null otherwise.
  const char* rawtext_end;
  int32_t rawtext_end_matched;

  // Per-child buffering of the head and, during draft decomposition, of the
  // other parts. Replayed in parse_eof, the latter only for parts the reader
  // marks as attachments.
  nsTArray<MimePartBufferPtr> child_bufs;
};

#define MimeMultipartRelatedClassInitializer(ITYPE, CSUPER) \
  {MimeMultipartClassInitializer(ITYPE, CSUPER)}

#endif  // COMM_MAILNEWS_MIME_SRC_MIMEMREL_H_

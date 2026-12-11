INSERT INTO folders (id, parent, name) VALUES
  (1, NULL, 'server1'),
  (2, 1, 'folderA'),
  (3, 1, 'folderB'),
  (4, 1, 'folderC');

INSERT INTO messages (id, folderId, threadId, threadParent, messageId, date, subject, flags) VALUES
  (1, 2, 1, NULL, 'message1@invalid', UNIXEPOCH('2025-09-01') * 1000000, 'Enhanced context-sensitive model', 0),
  (2, 2, 7, 7, 'message2@invalid', UNIXEPOCH('2025-09-02') * 1000000, 'Fully-configurable foreground implementation', 0),
  (3, 3, 3, NULL, 'message3@invalid', UNIXEPOCH('2025-09-03') * 1000000, 'Multi-channelled background core', 1),
  (4, 3, 7, 7, 'message4@invalid', UNIXEPOCH('2025-09-04') * 1000000, 'Fully-configurable foreground implementation', 0),
  (5, 3, 3, 3, 'message5@invalid', UNIXEPOCH('2025-09-05') * 1000000, 'Multi-channelled background core', 1),
  (6, 3, 3, 5, 'message6@invalid', UNIXEPOCH('2025-09-06') * 1000000, 'Multi-channelled background core', 1),
  (7, 4, 7, NULL, 'message7@invalid', UNIXEPOCH('2025-01-07') * 1000000, 'Fully-configurable foreground implementation', 1),
  (8, 4, 8, NULL, 'message8@invalid', UNIXEPOCH('2025-09-08') * 1000000, 'Robust explicit Graphical User Interface', 0),
  (9, 4, 9, NULL, 'message9@invalid', UNIXEPOCH('2025-09-09') * 1000000, 'Digitized background focus group', 1),
  (10, 4, 10, NULL, 'message10@invalid', UNIXEPOCH('2025-09-10') * 1000000, 'Ergonomic 24/7 toolset', 1);

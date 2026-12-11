INSERT INTO folders (id, parent, name) VALUES
  (1, NULL, 'server1');

INSERT INTO messages (messageId, date, sender, subject, flags) VALUES
  ('message1@invalid', UNIXEPOCH('2013-09-15') * 1000000, '"Otto Muller" <otto@invalid>', 'Organized 3rd generation alliance', 1),
  ('message2@invalid', UNIXEPOCH('2015-01-20') * 1000000, '"Angus Murphy" <angus@invalid>', 'Intuitive 24/7 hardware', 0),
  ('message3@invalid', UNIXEPOCH('2015-12-18') * 1000000, '"Marianna Baumbach" <marianna@invalid>', 'Reduced directional secured line', 1),
  ('message4@invalid', UNIXEPOCH('2013-05-15') * 1000000, '"Pearline Heller" <pearline@invalid>', 'Object-based disintermediate analyzer', 0),
  ('message5@invalid', UNIXEPOCH('2016-09-14') * 1000000, '"Justen Daniel" <justen@invalid>', 'Automated uniform internet solution', 1),
  ('message6@invalid', UNIXEPOCH('2017-05-10') * 1000000, '"Terence Mosciski" <terence@invalid>', 'Automated uniform internet solution', 0),
  ('message7@invalid', UNIXEPOCH('2016-09-29') * 1000000, '"Kobe Becker" <kobe@invalid>', 'Automated uniform internet solution', 1),
  ('message8@invalid', UNIXEPOCH('2017-09-15') * 1000000, '"Anita Connelly" <anita@invalid>', 'Automated uniform internet solution', 0),
  ('message9@invalid', UNIXEPOCH('2021-12-27') * 1000000, '"Marianna Baumbach" <marianna@invalid>', 'Expanded disintermediate service-desk', 1),
  ('message10@invalid', UNIXEPOCH('2016-02-19') * 1000000, '"Marianna Baumbach" <marianna@invalid>', 'Down-sized disintermediate solution', 0),
  ('message11@invalid', UNIXEPOCH('2016-05-21') * 1000000, '"Otto Muller" <otto@invalid>', 'Open-architected radical system engine', 1),
  ('message12@invalid', UNIXEPOCH('2011-10-10') * 1000000, '"Allan Rempel" <allan@invalid>', 'Automated uniform internet solution', 0),
  ('message13@invalid', UNIXEPOCH('2023-02-19') * 1000000, '"Justen Daniel" <justen@invalid>', 'Organized 3rd generation alliance', 1);

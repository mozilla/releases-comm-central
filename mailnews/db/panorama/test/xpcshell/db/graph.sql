INSERT INTO folders (id, parent, name, flags) VALUES
  (1, NULL, 'server1', 0),
  (2, 1, 'Inbox', 4100),
  (3, 1, 'Deleted Items', 260),
  (4, 1, 'Drafts', 1028),
  (5, 1, 'Outbox', 2052),
  (6, 1, 'Sent', 516),
  (7, 1, 'Junk', 1073741828),
  (8, 1, 'Archives', 16388);

INSERT INTO folder_properties (id, name, value) VALUES
  (1, 'ewsId', 'root'),
  (2, 'ewsId', 'inbox'),
  (3, 'ewsId', 'deleteditems'),
  (4, 'ewsId', 'drafts'),
  (5, 'ewsId', 'outbox'),
  (6, 'ewsId', 'sentitems'),
  (7, 'ewsId', 'junkemail'),
  (8, 'ewsId', 'archive'),
  (2, 'MRUTime', 1794467999),
  (2, 'ewsSyncStateToken', "http://test.test:8080/v1.0/user/user/mailFolders('inbox')/messages/delta?%24select=bccRecipients%2CbodyPreview%2CccRecipients%2Cfrom%2Cflag%2Cimportance%2CinternetMessageHeaders%2CinternetMessageId%2CisDraft%2CisRead%2CparentFolderId%2CreceivedDateTime%2CreplyTo%2Csender%2CsentDateTime%2Csubject%2CtoRecipients&expand=singleValueExtendedProperties%28%24filter%3Did+eq+%27Integer+0x0E08%27%29&%24deltatoken=2");

INSERT INTO messages (id, folderId, messageId, date, sender, recipients, subject, flags) VALUES
  (1, 2, 'MEBtYWRlLnVwLmludmFsaWQ1', DATE_0000000, '"Andy Anway" <andy@anway.invalid>', '"Bob Bell" <bob@bell.invalid>', 'Big Meeting Today', 65664),
  (2, 2, 'MUBtYWRlLnVwLmludmFsaWQ1', DATE_1000000, '"Chris Clarke" <chris@clarke.invalid>', '"David Davol" <david@davol.invalid>', 'Small Party Tomorrow', 65664);

INSERT INTO message_properties (id, name, value) VALUES
  (1, 'ewsId', 'MEBtYWRlLnVwLmludmFsaWQ1'),
  (1, 'messageSize', 'SIZE_0'),
  (1, 'preview', 'Hello Bob Bell!\r\n  '),
  (2, 'ewsId', 'MUBtYWRlLnVwLmludmFsaWQ1'),
  (2, 'messageSize', 'SIZE_1'),
  (2, 'preview', 'Hello David Davol!\r\n'),
  (1, 'storeToken', 'STORE_TOKEN_0'),
  (1, 'offlineMessageSize', 'SIZE_0'),
  (2, 'storeToken', 'STORE_TOKEN_1'),
  (2, 'offlineMessageSize', 'SIZE_1');

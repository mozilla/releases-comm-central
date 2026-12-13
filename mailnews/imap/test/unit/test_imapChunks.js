/**
 * Test bug 92111 - imap download-by-chunks doesn't download complete file if the
 * server lies about rfc822.size (known to happen for Exchange and gmail)
 */

const { ServerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/mailnews/ServerTestUtils.sys.mjs"
);

add_task(async function testSaveMessageToDisk() {
  const imapServer = await ServerTestUtils.createServer({ type: "imap" });

  const account = MailServices.accounts.createAccount();
  const identity = MailServices.accounts.createIdentity();
  account.addIdentity(identity);
  account.defaultIdentity = identity;

  const incomingServer = MailServices.accounts.createIncomingServer(
    "user",
    "localhost",
    "imap"
  );
  incomingServer.port = imapServer.port;
  incomingServer.password = "password";
  account.incomingServer = incomingServer;
  MailServices.accounts.defaultAccount = account;

  // pref tuning: one connection only, turn off notifications
  Services.prefs.setBoolPref(
    "mail.server.server1.autosync_offline_stores",
    false
  );
  Services.prefs.setIntPref("mail.server.server1.max_cached_connections", 1);
  Services.prefs.setBoolPref("mail.biff.play_sound", false);
  Services.prefs.setBoolPref("mail.biff.show_alert", false);
  Services.prefs.setBoolPref("mail.biff.show_tray_icon", false);
  Services.prefs.setBoolPref("mail.biff.animate_dock_icon", false);

  // Crank down the message chunk size to make test cases easier
  Services.prefs.setBoolPref("mail.server.default.fetch_by_chunks", true);
  Services.prefs.setIntPref("mail.imap.testing.chunk_size", 1000);

  // Sync the folder list with server.
  {
    const listener = new PromiseTestUtils.PromiseUrlListener();
    MailServices.imap.discoverAllFolders(
      incomingServer.rootFolder,
      listener,
      false
    );
    await listener.promise;
  }
  const inbox = incomingServer.rootFolder
    .getChildNamed("INBOX")
    .QueryInterface(Ci.nsIMsgImapMailFolder);

  // Load a message on the server side.
  const fileName = "bug92111";
  const originalFile = do_get_file("../../../data/" + fileName);
  const originalFileUri = Services.io
    .newFileURI(originalFile)
    .QueryInterface(Ci.nsIFileURL);

  const mailbox = imapServer.daemon.getMailbox("INBOX");
  const message = new ImapMessage(originalFileUri.spec, mailbox.uidnext++, []);
  // report an artificially low size, like gmail and Exchange do
  message.setSize(originalFile.fileSize - 100);
  mailbox.addMessage(message);

  // Sync the message list.
  {
    const listener = new PromiseTestUtils.PromiseUrlListener();
    inbox.updateFolderWithListener(false, listener);
    await listener.promise;
  }

  // Sanity checks.
  Assert.equal([...inbox.messages].length, 1, "Inbox should contain 1 message");
  const msg = [...inbox.messages][0];
  Assert.equal(
    msg.flags & Ci.nsMsgMessageFlags.Offline,
    0,
    "Message should not be stored offline."
  );

  // Save the message to a local file.
  const saveFile = Services.dirsvc.get("IMapMD", Ci.nsIFile);
  saveFile.append(fileName + ".eml");

  const msgUri = inbox.generateMessageURI(msg.messageKey);
  const msgService = MailServices.messageServiceFromURI(msgUri);

  // The original bug behind this test (Bug 92111) was only triggered when
  // nsMsgSaveAsListener is used. The imapService saveMessageToDisk() will take
  // that path.
  // Enforcing canonicalLineEnding (CRLF) to make sure that the
  // test also runs successfully on platforms not using CRLF by default.
  const saveListener = new PromiseTestUtils.PromiseUrlListener();
  msgService.saveMessageToDisk(
    msgUri,
    saveFile,
    saveListener,
    true /* canonicalLineEnding */,
    false
  );
  await saveListener.promise;

  // File contents should not have been modified.
  const originalContent = await IOUtils.readUTF8(originalFile.path);
  const saveContent = await IOUtils.readUTF8(saveFile.path);
  Assert.equal(
    originalContent,
    saveContent,
    "Message content should be intact"
  );

  saveFile.remove(false);
  incomingServer.closeCachedConnections();
  Services.prefs.clearUserPref("mail.imap.testing.chunk_size");
});

add_task(async function testAdaptiveChunkingAndHostCache() {
  const INITIAL_CHUNK = 512 * 1024;
  const threshold = INITIAL_CHUNK * 1.5;
  const daemon = new ImapDaemon();
  const server = makeServer(daemon, "");
  registerCleanupFunction(() => server.stop());
  const mailbox = daemon.getMailbox("INBOX");

  async function addMessage(size, reportedSize = size) {
    const uid = mailbox.uidnext++;
    const header =
      "From: sender@example.invalid\r\n" +
      "To: recipient@example.invalid\r\n" +
      `Subject: Chunk test ${uid}\r\n` +
      `Message-ID: <chunk-${uid}@example.invalid>\r\n\r\n`;

    // Split a CRLF across the first 512 KiB boundary.
    const first = header.padEnd(INITIAL_CHUNK - 1, "A".repeat(76) + "\r\n");
    const content =
      (first + "\r\n").padEnd(size - 2, "B".repeat(76) + "\r\n") + "\r\n";
    const path = await IOUtils.createUniqueFile(PathUtils.tempDir, "chunk.eml");
    registerCleanupFunction(() => IOUtils.remove(path));
    await IOUtils.writeUTF8(path, content);
    const message = new ImapMessage(PathUtils.toFileURI(path), uid, []);
    message.setSize(reportedSize);
    mailbox.addMessage(message);
    return { uid, content, reportedSize };
  }

  async function openInbox(host) {
    const incoming = createLocalIMAPServer(server.port, host);
    const account = MailServices.accounts.findAccountForServer(incoming);
    account.addIdentity(MailServices.accounts.createIdentity());
    incoming.maximumConnectionsNumber = 1;
    incoming.setBoolValue("autosync_offline_stores", false);
    registerCleanupFunction(() => incoming.closeCachedConnections());

    const discovery = new PromiseTestUtils.PromiseUrlListener();
    MailServices.imap.discoverAllFolders(incoming.rootFolder, discovery, false);
    await discovery.promise;
    const inbox = incoming.rootFolder
      .getChildNamed("INBOX")
      .QueryInterface(Ci.nsIMsgImapMailFolder);
    const update = new PromiseTestUtils.PromiseUrlListener();
    inbox.updateFolderWithListener(false, update);
    await update.promise;
    return inbox;
  }

  function connections() {
    return [server.playTransaction()].flat();
  }

  function bodyFetches() {
    return connections()
      .flatMap(transaction => transaction.them)
      .filter(line => /UID fetch .*BODY(?:\.PEEK)?\[\]/i.test(line));
  }

  async function stream(inbox, { uid, content }) {
    const before = bodyFetches().length;
    const uri = inbox.generateMessageURI(uid);
    const data = new PromiseTestUtils.PromiseStreamListener();
    const url = new PromiseTestUtils.PromiseUrlListener();
    const service = MailServices.messageServiceFromURI(uri);
    service.streamMessage(uri, data, url, false, "", false);
    const [actual] = await Promise.all([data.promise, url.promise]);
    Assert.strictEqual(actual, content, `Complete message for ${uri}`);
    return bodyFetches()
      .slice(before)
      .map(line => line.match(/<\d+\.\d+>/)?.[0] ?? "whole");
  }

  const size = 2 * 1024 * 1024;
  const large = await addMessage(size, size - 50);
  const below = await addMessage(threshold - 1);
  const at = await addMessage(threshold);
  const above = await addMessage(threshold + 1);

  // The second request should cover the reported remainder plus one byte.
  // A full response means the server understated RFC822.SIZE. Keep fetching.
  const local = await openInbox("localhost");
  const ranges = await stream(local, large);
  const end = large.reportedSize + 1;
  Assert.equal(
    ranges.length,
    3,
    "Initial chunk, coalesced tail and missing bytes"
  );
  Assert.equal(ranges[0], `<0.${INITIAL_CHUNK}>`);
  Assert.equal(ranges[1], `<${INITIAL_CHUNK}.${end - INITIAL_CHUNK}>`);
  Assert.ok(ranges[2].startsWith(`<${end}.`), "Fetch the unreported tail");

  const before = connections().length;
  local.server.closeCachedConnections();
  Assert.deepEqual(
    await stream(local, above),
    ["whole"],
    "Reuse the host cache"
  );
  Assert.greater(connections().length, before, "Used a new connection");

  // A different hostname starts at 512 KiB, even on the same server.
  const fresh = await openInbox("127.0.0.1");
  for (const message of [below, at]) {
    Assert.deepEqual(
      await stream(fresh, message),
      ["whole"],
      `Fetch all ${message.reportedSize} bytes at once`
    );
  }
  Assert.deepEqual(
    await stream(fresh, above),
    [
      `<0.${INITIAL_CHUNK}>`,
      `<${INITIAL_CHUNK}.${above.reportedSize - INITIAL_CHUNK + 1}>`,
    ],
    "Above threshold, fetch the tail without another round trip"
  );
});

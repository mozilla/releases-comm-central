/**
 * @manifest_version 2
 */
// Find links whose text is a URL of another host than the link target.
const suspicious = [...document.querySelectorAll("a[href^='http']")].filter(
  a => {
    try {
      return new URL(a.textContent.trim()).host != a.host;
    } catch {
      // The text of the link is not a URL.
      return false;
    }
  }
);
messenger.runtime.sendMessage({
  type: "suspiciousLinks",
  count: suspicious.length,
});

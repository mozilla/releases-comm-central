/**
 * @manifest_version 3
 */
for (const quote of document.querySelectorAll("blockquote[type=cite]")) {
  // Hide the quoted text and add a button in front of it to show it again.
  quote.hidden = true;
  const toggle = document.createElement("button");
  toggle.textContent = "Show quoted text";
  toggle.addEventListener("click", () => {
    quote.hidden = !quote.hidden;
    toggle.textContent = quote.hidden ? "Show quoted text" : "Hide quoted text";
  });
  quote.before(toggle);
}

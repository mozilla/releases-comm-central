/**
 * @manifest_version 3
 */
messenger.runtime.onMessage.addListener(message => {
  if (message == "getLargeImages") {
    // Count the images by their natural width, not by the size they are shown
    // in.
    const images = [...document.querySelectorAll("img")];
    return Promise.resolve(
      images.filter(img => img.naturalWidth > 1000).length
    );
  }
  // Leave other messages to other listeners.
  return false;
});

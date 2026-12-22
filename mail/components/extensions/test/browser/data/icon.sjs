/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12P4//8/AAX+Av7czFnnAAAAAElFTkSuQmCC";

// "?count=<name>" returns how often "?<name>" was requested. "?missing..."
// fails, "?slow..." returns an image after a delay, anything else returns an
// image right away.
function handleRequest(request, response) {
  const query = request.queryString;
  if (query.startsWith("count=")) {
    response.setHeader("Cache-Control", "no-store", false);
    response.setHeader("Access-Control-Allow-Origin", "*", false);
    response.write(getSharedState(query.slice(6)) || "0");
    return;
  }
  setSharedState(query, String(+getSharedState(query) + 1));
  if (query.startsWith("missing")) {
    response.setStatusLine(request.httpVersion, 404, "Not Found");
    return;
  }
  response.setHeader("Content-Type", "image/png", false);
  response.setHeader("Cache-Control", "max-age=3600", false);
  if (!query.startsWith("slow")) {
    response.write(atob(PNG));
    return;
  }
  response.processAsync();
  const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
  timer.initWithCallback(
    () => {
      response.write(atob(PNG));
      response.finish();
    },
    500,
    Ci.nsITimer.TYPE_ONE_SHOT
  );
}

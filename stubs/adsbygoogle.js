// AegisBlock minimal AdSense stub to prevent anti-adblock errors without loading ads
(function () {
  "use strict";
  try {
    if (!Array.isArray(window.adsbygoogle)) {
      var stub = [];
      stub.loaded = true;
      stub.push = function () { return stub.length; };
      window.adsbygoogle = stub;
    } else {
      window.adsbygoogle.loaded = true;
    }
  } catch (e) {
    // Ignore read-only properties
  }
})();

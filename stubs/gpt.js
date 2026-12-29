// AegisBlock minimal Google Publisher Tag (GPT) stub to avoid anti-adblock breakage
(function () {
  "use strict";
  try {
    var noop = function () { return stub; };
    var stub = {
      cmd: [],
      apiReady: true,
      pubadsReady: true,
      defineSlot: function () { return slot; },
      defineOutOfPageSlot: function () { return slot; },
      defineSizeMapping: noop,
      enableServices: noop,
      display: noop,
      destroySlots: function () { return true; },
      sizeMapping: function () {
        var sm = { addSize: function () { return sm; }, build: function () { return []; } };
        return sm;
      },
      pubads: function () { return pubadsStub; },
      companionAds: function () { return { setRefreshUnfilledSlots: noop }; },
      content: function () { return { setContent: noop }; },
      setAdIframeTitle: noop
    };
    var slot = {
      addService: function () { return slot; },
      setTargeting: function () { return slot; },
      clearTargeting: function () { return slot; },
      setCollapseEmptyDiv: function () { return slot; },
      defineSizeMapping: function () { return slot; },
      setCategoryExclusion: function () { return slot; },
      getSlotElementId: function () { return ""; }
    };
    var pubadsStub = {
      addEventListener: function () { return pubadsStub; },
      removeEventListener: function () { return pubadsStub; },
      enableSingleRequest: function () { return pubadsStub; },
      enableAsyncRendering: function () { return pubadsStub; },
      collapseEmptyDivs: function () { return pubadsStub; },
      disableInitialLoad: function () { return pubadsStub; },
      enableLazyLoad: function () { return pubadsStub; },
      setTargeting: function () { return pubadsStub; },
      clearTargeting: function () { return pubadsStub; },
      setCentering: function () { return pubadsStub; },
      setPrivacySettings: function () { return pubadsStub; },
      refresh: function () {},
      getSlots: function () { return []; }
    };
    if (!window.googletag || !window.googletag.apiReady) {
      var prevCmd = Array.isArray(window.googletag?.cmd) ? window.googletag.cmd : [];
      window.googletag = stub;
      window.googletag.cmd = {
        push: function (fn) {
          if (typeof fn === "function") {
            try { fn(); } catch (e) {}
          }
          return 0;
        }
      };
      for (var i = 0; i < prevCmd.length; i++) {
        if (typeof prevCmd[i] === "function") {
          try { prevCmd[i](); } catch (e) {}
        }
      }
    }
  } catch (e) {
    // Ignore read-only globals
  }
})();

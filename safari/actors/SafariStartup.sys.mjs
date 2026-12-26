/* Branche la page de départ façon Safari sur about:newtab et about:home.
 * Ce module n'est exécuté qu'une fois, à son premier import. */

ChromeUtils.registerWindowActor("SafariStartPage", {
  parent: {
    esModuleURI: "resource:///actors/SafariStartPageParent.sys.mjs",
  },
  child: {
    esModuleURI: "resource:///actors/SafariStartPageChild.sys.mjs",
    events: {
      DOMContentLoaded: {},
      visibilitychange: {},
    },
  },
  matches: ["about:home*", "about:newtab*"],
  remoteTypes: ["privilegedabout"],
});

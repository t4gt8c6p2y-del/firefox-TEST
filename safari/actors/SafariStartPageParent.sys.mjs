/* Côté navigateur de la page de départ : lit les favoris, les sites les plus
 * visités et le nombre de traqueurs bloqués. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  NewTabUtils: "resource://gre/modules/NewTabUtils.sys.mjs",
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
});

const MAX_FAVORITES = 16;
const MAX_FREQUENT = 8;

// Affichés tant que la barre des favoris (marque-pages) est vide.
const DEFAULT_FAVORITES = [
  { title: "Google", url: "https://www.google.com/" },
  { title: "YouTube", url: "https://www.youtube.com/" },
  { title: "Wikipédia", url: "https://fr.wikipedia.org/" },
  { title: "GitHub", url: "https://github.com/" },
];

const isWebURL = url => /^https?:\/\//i.test(url);

async function addIcon({ title, url }) {
  let icon = null;
  let iconWidth = 0;
  try {
    const favicon = await lazy.PlacesUtils.favicons.getFaviconForPage(
      Services.io.newURI(url),
      128
    );
    if (favicon) {
      icon = favicon.dataURI.spec;
      iconWidth = favicon.width;
    }
  } catch (e) {
    // Pas d'icône : la page affichera la première lettre.
  }
  return { title, url, icon, iconWidth };
}

async function getFavorites() {
  const toolbar = await lazy.PlacesUtils.promiseBookmarksTree(
    lazy.PlacesUtils.bookmarks.toolbarGuid
  );
  const bookmarks = (toolbar?.children ?? [])
    .filter(node => node.uri && isWebURL(node.uri))
    .map(node => ({ title: node.title || node.uri, url: node.uri }));
  return bookmarks.length ? bookmarks : DEFAULT_FAVORITES;
}

async function getFrequent() {
  const sites = await lazy.NewTabUtils.activityStreamProvider.getTopFrecentSites({
    numItems: MAX_FREQUENT,
    includeFavicon: false,
  });
  return sites
    .filter(site => isWebURL(site.url))
    .map(site => ({ title: site.title || site.url, url: site.url }));
}

async function getBlockedCount() {
  try {
    return await Cc["@mozilla.org/tracking-db-service;1"]
      .getService(Ci.nsITrackingDBService)
      .sumAllEvents();
  } catch (e) {
    return 0;
  }
}

export class SafariStartPageParent extends JSWindowActorParent {
  async receiveMessage({ name }) {
    switch (name) {
      case "SafariStart:GetData": {
        const [favorites, frequent, blocked] = await Promise.all([
          getFavorites().catch(() => DEFAULT_FAVORITES),
          getFrequent().catch(() => []),
          getBlockedCount(),
        ]);
        return {
          lang: Services.locale.appLocaleAsBCP47,
          favorites: await Promise.all(
            favorites.slice(0, MAX_FAVORITES).map(addIcon)
          ),
          frequent: await Promise.all(frequent.map(addIcon)),
          blocked,
        };
      }
      case "SafariStart:OpenProtections": {
        this.browsingContext.topChromeWindow?.switchToTabHavingURI(
          "about:protections",
          true,
          {
            triggeringPrincipal:
              Services.scriptSecurityManager.getSystemPrincipal(),
          }
        );
        break;
      }
    }
    return null;
  }
}

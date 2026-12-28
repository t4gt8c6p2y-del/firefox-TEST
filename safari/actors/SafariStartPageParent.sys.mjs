/* Côté navigateur de la page de départ : favoris, pages récentes, rapport de
 * confidentialité, transparence et réglages. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  SafariBlur: "resource:///actors/SafariBlur.sys.mjs",
});

const MAX_FAVORITES = 18;
const MAX_RECENT = 8;
const DAY = 24 * 60 * 60 * 1000;
const TIPPYTOP = "chrome://activity-stream/content/data/content/tippytop/";
const SETTINGS = ["intro", "favorites", "recent", "privacy", "blur"];

// Les favoris de Safari, affichés tant que ta barre des favoris est vide.
const DEFAULT_FAVORITES = [
  ["Apple", "https://www.apple.com/fr/", "#f2f2f4", "#6e6e73"],
  ["iCloud", "https://www.icloud.com/", "#ffffff", "#2f95e8"],
  ["Yahoo", "https://fr.yahoo.com/", "#7326e8", "#ffffff"],
  ["Bing", "https://www.bing.com/", "#1b86f4", "#ffffff"],
  ["Google", "https://www.google.com/", "#ffffff", "#3c4043"],
  ["Wikipedia", "https://fr.wikipedia.org/", "#ffffff", "#202122"],
  ["Facebook", "https://www.facebook.com/", "#1877f2", "#ffffff"],
  ["Twitter", "https://x.com/", "#000000", "#ffffff", "X"],
  ["LinkedIn", "https://www.linkedin.com/", "#0a66a8", "#ffffff"],
  ["The Weather Channel", "https://weather.com/", "#002f8e", "#ffffff", "W"],
  ["Yelp", "https://www.yelp.fr/", "#e6202e", "#ffffff"],
  ["TripAdvisor", "https://www.tripadvisor.fr/", "#2ee0a1", "#000000"],
].map(([title, url, color, ink, letter]) => ({ title, url, color, ink, letter }));

const isWebURL = url => /^https?:\/\//i.test(url);

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (e) {
    return "";
  }
}

function blobToDataURL(win, blob) {
  return new Promise((resolve, reject) => {
    const reader = new win.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function toDataURL(win, url) {
  return blobToDataURL(win, await (await win.fetch(url)).blob());
}

/* Les icônes des favoris, comme Safari : la « grande icône » (apple-touch-icon)
 * que chaque site publie. Elle est téléchargée une fois, sans cookies, puis
 * gardée dans le profil. */
const iconDir = () => PathUtils.join(PathUtils.profileDir, "safari-icons");
const iconPath = host =>
  PathUtils.join(iconDir(), host.replace(/[^a-z0-9.-]/gi, "_"));
// Site -> image en « data: », ou "" s'il n'en a pas (jusqu'au redémarrage).
const siteIcons = new Map();
const downloads = new Map();

async function getSiteIcon(host) {
  if (!siteIcons.has(host)) {
    try {
      siteIcons.set(host, await IOUtils.readUTF8(iconPath(host)));
    } catch (e) {
      return undefined; // jamais essayé
    }
  }
  return siteIcons.get(host);
}

async function fetchSiteIcon(win, url) {
  for (const path of [
    "/apple-touch-icon.png",
    "/apple-touch-icon-precomposed.png",
  ]) {
    try {
      const response = await win.fetch(new URL(path, url).href, {
        credentials: "omit",
        signal: win.AbortSignal.timeout(8000),
      });
      const blob = response.ok ? await response.blob() : null;
      if (!blob?.type.startsWith("image/") || blob.size > 500000) {
        continue;
      }
      const image = await win.createImageBitmap(blob);
      if (image.width >= 48) {
        return blobToDataURL(win, blob);
      }
    } catch (e) {
      // Site injoignable ou image illisible.
    }
  }
  return "";
}

function downloadSiteIcon(win, { host, url }) {
  if (!downloads.has(host)) {
    downloads.set(
      host,
      (async () => {
        const data = await fetchSiteIcon(win, url);
        siteIcons.set(host, data);
        if (data) {
          await IOUtils.makeDirectory(iconDir());
          await IOUtils.writeUTF8(iconPath(host), data);
        }
        return data;
      })()
        .catch(() => "")
        .finally(() => downloads.delete(host))
    );
  }
  return downloads.get(host);
}

// Les grandes icônes de sites livrées avec Firefox.
let bundledIcons = null;
function getBundledIcons(win) {
  bundledIcons ??= win
    .fetch(TIPPYTOP + "top_sites.json")
    .then(response => response.json())
    .then(
      sites =>
        new Map(
          sites.flatMap(site =>
            (site.domains ?? []).map(domain => [domain, site.image_url])
          )
        )
    )
    .catch(() => new Map());
  return bundledIcons;
}

/* Fond à mettre sous une grande icône. Une icône déjà arrondie ou ronde
 * laisserait voir des angles : on les remplit avec la couleur de son propre
 * bord. Seul un logo sur fond transparent est posé sur du blanc. */
const fills = new Map();

async function measureFill(win, url) {
  const size = 32;
  const image = new win.Image();
  image.src = url;
  await image.decode();
  const context = new win.OffscreenCanvas(size, size).getContext("2d");
  context.drawImage(image, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  const pixel = (x, y) => {
    const start = (y * size + x) * 4;
    return data.subarray(start, start + 4);
  };
  const last = size - 1;
  const corners = [
    pixel(0, 0),
    pixel(last, 0),
    pixel(0, last),
    pixel(last, last),
  ];
  if (corners.every(p => p[3] == 255)) {
    return ""; // l'icône remplit sa case : aucun fond
  }

  // Boîte occupée par le dessin, et part réellement remplie.
  let left = size;
  let top = size;
  let right = -1;
  let bottom = -1;
  let filled = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (pixel(x, y)[3] > 128) {
        filled++;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
  }
  const width = right - left + 1;
  const height = bottom - top + 1;
  const badge =
    width >= 0.7 * size &&
    height >= 0.7 * size &&
    filled >= 0.7 * width * height;
  if (!badge) {
    return "#ffffff";
  }
  // Couleur du bord : plusieurs points par côté, puis la valeur du milieu,
  // pour ignorer un motif qui touche le bord (le « f » de Facebook).
  const edges = [];
  for (const part of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const x = Math.round(left + part * (width - 1));
    const y = Math.round(top + part * (height - 1));
    edges.push(
      pixel(x, top + 1),
      pixel(x, bottom - 1),
      pixel(left + 1, y),
      pixel(right - 1, y)
    );
  }
  const median = i =>
    edges.map(p => p[i]).sort((a, b) => a - b)[edges.length >> 1];
  return `rgb(${median(0)} ${median(1)} ${median(2)})`;
}

function iconFill(win, url) {
  if (!fills.has(url)) {
    fills.set(
      url,
      measureFill(win, url).catch(() => "")
    );
  }
  return fills.get(url);
}

async function addIcon(win, site, isFavorite) {
  const result = { ...site, host: hostOf(site.url), icon: "", small: false };

  // 1. Favoris : la grande icône que le site publie pour Safari.
  if (isFavorite) {
    const data = await getSiteIcon(result.host);
    if (data) {
      result.icon = data;
      return result;
    }
    result.missing = data === undefined;
  }

  let favicon = null;
  try {
    favicon = await lazy.PlacesUtils.favicons.getFaviconForPage(
      Services.io.newURI(site.url),
      128
    );
  } catch (e) {
    // Pas encore d'icône pour ce site.
  }

  // 2. Une grande icône venue du site lui-même.
  if (favicon && favicon.width >= 48) {
    result.icon = favicon.dataURI.spec;
    return result;
  }

  // 3. Une grande icône livrée avec Firefox.
  try {
    const icons = await getBundledIcons(win);
    const labels = result.host.split(".");
    for (let i = 0; i < labels.length - 1; i++) {
      const image = icons.get(labels.slice(i).join("."));
      if (image) {
        result.icon = await toDataURL(win, TIPPYTOP + image);
        return result;
      }
    }
  } catch (e) {
    // Icône illisible : on continue.
  }

  // 4. La petite icône du site, sinon une lettre.
  if (favicon && !site.color) {
    result.icon = favicon.dataURI.spec;
    result.small = true;
  }
  return result;
}

async function getFavorites() {
  const toolbar = await lazy.PlacesUtils.promiseBookmarksTree(
    lazy.PlacesUtils.bookmarks.toolbarGuid
  );
  const bookmarks = (toolbar?.children ?? [])
    .filter(node => node.uri && isWebURL(node.uri))
    .map(node => ({ title: node.title || hostOf(node.uri), url: node.uri }));
  return bookmarks.length ? bookmarks : DEFAULT_FAVORITES;
}

async function getRecent() {
  const db = await lazy.PlacesUtils.promiseDBConnection();
  const rows = await db.executeCached(
    `SELECT url, title FROM moz_places
     WHERE last_visit_date NOT NULL AND hidden = 0
       AND substr(url, 1, 4) = 'http'
     ORDER BY last_visit_date DESC
     LIMIT :limit`,
    { limit: MAX_RECENT }
  );
  return rows.map(row => {
    const url = row.getResultByName("url");
    return { title: row.getResultByName("title") || hostOf(url), url };
  });
}

async function getPrivacy() {
  const database = Cc["@mozilla.org/tracking-db-service;1"].getService(
    Ci.nsITrackingDBService
  );
  const now = Date.now();
  const from = now - 30 * DAY;
  const report = { total: 0, cookies: 0, top: "" };

  try {
    for (const row of await database.getEventsByDateRange(from, now)) {
      const count = row.getResultByName("count");
      report.total += count;
      if (
        row.getResultByName("type") ==
        Ci.nsITrackingDBService.TRACKING_COOKIES_ID
      ) {
        report.cookies += count;
      }
    }
  } catch (e) {
    // Statistiques indisponibles : on affiche zéro.
  }

  try {
    const hosts = new Map();
    for (const row of await database.getTrackerHostsByDateRange(from, now)) {
      const host = row.getResultByName("host");
      hosts.set(host, (hosts.get(host) ?? 0) + row.getResultByName("count"));
    }
    report.top = [...hosts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  } catch (e) {
    // Fonction absente de cette version de Firefox.
  }
  return report;
}

function getSettings() {
  return Object.fromEntries(
    SETTINGS.map(name => [
      name,
      Services.prefs.getBoolPref(`safari.startpage.${name}`, true),
    ])
  );
}

export class SafariStartPageParent extends JSWindowActorParent {
  async #downloadMissing(win, tiles) {
    const missing = tiles.filter(site => site.missing);
    if (!missing.length) {
      return;
    }
    const icons = await Promise.all(
      missing.map(site => downloadSiteIcon(win, site))
    );
    if (icons.some(Boolean)) {
      try {
        this.sendAsyncMessage("SafariStart:Refresh");
      } catch (e) {
        // La page a été fermée entre-temps.
      }
    }
  }

  async receiveMessage({ name, data }) {
    const win = this.browsingContext.topChromeWindow;
    switch (name) {
      case "SafariStart:GetData": {
        if (!win) {
          return null;
        }
        const settings = getSettings();
        const [favorites, recent, privacy] = await Promise.all([
          getFavorites().catch(() => DEFAULT_FAVORITES),
          getRecent().catch(() => []),
          getPrivacy(),
        ]);
        const decorate = (sites, isFavorite) =>
          Promise.all(
            sites.map(async site => {
              const tile = await addIcon(win, site, isFavorite);
              if (tile.icon && !tile.small) {
                tile.fill = await iconFill(win, tile.icon);
              }
              return tile;
            })
          );
        const tiles = await decorate(favorites.slice(0, MAX_FAVORITES), true);
        // La page s'affiche tout de suite ; les icônes manquantes arrivent après.
        this.#downloadMissing(win, tiles);
        return {
          // « appLocaleAsBCP47 » s'appelle « appLocale » depuis Firefox 164.
          lang: Services.locale.appLocale || Services.locale.appLocaleAsBCP47,
          settings,
          favorites: tiles,
          recent: await decorate(recent, false),
          privacy,
          // La page ne devient translucide que si KDE peut flouter derrière.
          blur:
            settings.blur &&
            Services.prefs.getBoolPref("safari.blur", true) &&
            lazy.SafariBlur.available(win),
        };
      }
      case "SafariStart:SetSetting": {
        if (SETTINGS.includes(data.name)) {
          Services.prefs.setBoolPref(
            `safari.startpage.${data.name}`,
            !!data.value
          );
        }
        break;
      }
      case "SafariStart:OpenProtections": {
        win?.switchToTabHavingURI("about:protections", true, {
          triggeringPrincipal:
            Services.scriptSecurityManager.getSystemPrincipal(),
        });
        break;
      }
    }
    return null;
  }
}

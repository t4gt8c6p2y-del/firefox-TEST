/* Comportements du thème Safari, chargés dans chaque fenêtre du navigateur. */

"use strict";

/* global gBrowser, delayedStartupPromise, PrivateBrowsingUtils */

// Déclare la page de départ (une seule fois pour toute l'application).
ChromeUtils.importESModule("resource:///actors/SafariStartup.sys.mjs");

delayedStartupPromise.then(() => {
  const root = document.documentElement;

  // Fond d'écran flouté derrière les barres.
  const { SafariWallpaper } = ChromeUtils.importESModule(
    "resource:///actors/SafariWallpaper.sys.mjs"
  );
  async function paint() {
    try {
      const url = await SafariWallpaper.get(window);
      if (url) {
        root.style.setProperty("--safari-wallpaper", `url("${url}")`);
      } else {
        root.style.removeProperty("--safari-wallpaper");
      }
    } catch (e) {
      console.error("Thème Safari, fond d'écran :", e);
    }
  }
  paint();
  // Si le fond d'écran a changé, on le reprend en revenant sur la fenêtre.
  window.addEventListener("activate", paint);

  // Comme Safari, un onglet neuf s'appelle « Page de départ ».
  if (!PrivateBrowsingUtils.isWindowPrivate(window)) {
    const french = Services.locale.appLocale?.startsWith("fr");
    const title = french ? "Page de départ" : "Start Page";
    const previous = gBrowser.tabContainer.emptyTabTitle;
    Object.defineProperty(gBrowser.tabContainer, "emptyTabTitle", {
      get: () => title,
      configurable: true,
    });
    for (const tab of gBrowser.tabs) {
      if (tab.label == previous) {
        gBrowser.setTabTitle(tab);
      }
    }
  }

  const urlbar = document.getElementById("urlbar");
  if (!urlbar) {
    return;
  }

  // Comme Safari : quand on ne tape pas, la barre d'adresse montre seulement
  // le nom du site, au centre.
  const label = document.createElement("div");
  label.className = "safari-domain";
  label.setAttribute("aria-hidden", "true");

  // Ligne bleue de chargement, en bas de la barre d'adresse.
  const clip = document.createElement("div");
  clip.className = "safari-progress";
  clip.setAttribute("aria-hidden", "true");
  clip.appendChild(document.createElement("div"));
  urlbar.append(label, clip);

  function update(uri) {
    let host = "";
    if (uri && (uri.schemeIs("http") || uri.schemeIs("https"))) {
      host = uri.displayHostPort.replace(/^www\./, "");
    }
    label.textContent = host;
    urlbar.toggleAttribute("safari-domain", !!host);
  }

  function progress(state) {
    if (state) {
      urlbar.setAttribute("safari-loading", state);
    } else {
      urlbar.removeAttribute("safari-loading");
    }
  }

  const { STATE_START, STATE_STOP, STATE_IS_NETWORK } =
    Ci.nsIWebProgressListener;

  gBrowser.addProgressListener({
    onLocationChange(webProgress, request, uri) {
      if (webProgress.isTopLevel) {
        update(uri);
      }
    },
    onStateChange(webProgress, request, flags) {
      if (!webProgress.isTopLevel || !(flags & STATE_IS_NETWORK)) {
        return;
      }
      if (flags & STATE_START) {
        progress("");
        // Recalcule le style pour que la ligne reparte de zéro.
        clip.getBoundingClientRect();
        progress("busy");
      } else if (flags & STATE_STOP && urlbar.hasAttribute("safari-loading")) {
        progress("done");
      }
    },
  });

  clip.addEventListener("transitionend", event => {
    if (event.propertyName == "opacity") {
      progress("");
    }
  });
  gBrowser.tabContainer.addEventListener("TabSelect", () => {
    progress(gBrowser.selectedTab.hasAttribute("busy") ? "busy" : "");
  });

  update(gBrowser.selectedBrowser.currentURI);
});

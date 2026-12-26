/* Comportements du thème Safari, chargés dans chaque fenêtre du navigateur. */

"use strict";

/* global gBrowser, delayedStartupPromise */

// Déclare la page de départ (une seule fois pour toute l'application).
ChromeUtils.importESModule("resource:///actors/SafariStartup.sys.mjs");

// Comme Safari : quand on ne tape pas, la barre d'adresse montre seulement
// le nom du site, au centre.
delayedStartupPromise.then(() => {
  const urlbar = document.getElementById("urlbar");
  if (!urlbar) {
    return;
  }

  const label = document.createElement("div");
  label.className = "safari-domain";
  label.setAttribute("aria-hidden", "true");
  urlbar.appendChild(label);

  function update(uri) {
    let host = "";
    if (uri && (uri.schemeIs("http") || uri.schemeIs("https"))) {
      host = uri.displayHostPort.replace(/^www\./, "");
    }
    label.textContent = host;
    urlbar.toggleAttribute("safari-domain", !!host);
  }

  gBrowser.addProgressListener({
    onLocationChange(webProgress, request, uri) {
      if (webProgress.isTopLevel) {
        update(uri);
      }
    },
  });
  update(gBrowser.selectedBrowser.currentURI);
});

/* Comportements du thème Safari, chargés dans chaque fenêtre du navigateur. */

"use strict";

/* global gBrowser, delayedStartupPromise, PrivateBrowsingUtils */

// Déclare la page de départ (une seule fois pour toute l'application).
ChromeUtils.importESModule("resource:///actors/SafariStartup.sys.mjs");

delayedStartupPromise.then(() => {
  const root = document.documentElement;

  /* Vrai flou de KDE : la page de départ et les barres laissent voir ce qu'il y a
   * derrière la fenêtre. Les sites web restent opaques. Voir SafariBlur.sys.mjs :
   * on ne fait qu'indiquer à KWin les zones à flouter. */
  function setUpBlur() {
    const { SafariBlur } = ChromeUtils.importESModule(
      "resource:///actors/SafariBlur.sys.mjs"
    );
    const toolbox = document.getElementById("navigator-toolbox");
    const pref = name => Services.prefs.getBoolPref(name, true);
    const isStartPage = browser =>
      /^about:(newtab|home)\b/.test(browser.currentURI?.spec ?? "");

    let available = false;
    let scheduled = false;
    let applied = "";

    function markBrowser(browser) {
      const see =
        available && pref("safari.startpage.blur") && isStartPage(browser);
      if (see) {
        browser.setAttribute("transparent", "true");
      } else if (browser.hasAttribute("safari-transparent")) {
        browser.removeAttribute("transparent");
      }
      browser.toggleAttribute("safari-transparent", see);
    }

    // Une bande par ligne pour suivre l'arrondi des coins de la fenêtre.
    function inset(radius, row) {
      return Math.ceil(
        radius - Math.sqrt(radius ** 2 - (radius - row - 0.5) ** 2)
      );
    }

    function rectangles(full) {
      const style = getComputedStyle(document.body);
      const top = Math.round(parseFloat(style.borderTopLeftRadius) || 0);
      const bottom = full
        ? Math.round(parseFloat(style.borderBottomLeftRadius) || 0)
        : 0;
      const width = window.innerWidth;
      const height = full
        ? window.innerHeight
        : Math.round(toolbox.getBoundingClientRect().bottom);
      if (height <= top + bottom) {
        return [];
      }
      const rects = [[0, top, width, height - top - bottom]];
      for (let row = 0; row < top; row++) {
        const x = inset(top, row);
        rects.push([x, row, width - 2 * x, 1]);
      }
      for (let row = 0; row < bottom; row++) {
        const x = inset(bottom, row);
        rects.push([x, height - 1 - row, width - 2 * x, 1]);
      }
      return rects;
    }

    function update() {
      scheduled = false;
      const full = root.hasAttribute("safari-start");
      const rects = available ? rectangles(full) : [];
      const key = JSON.stringify([rects, window.devicePixelRatio]);
      if (key == applied) {
        return;
      }
      applied = key;
      if (rects.length) {
        SafariBlur.apply(window, rects);
      } else {
        SafariBlur.release(window);
      }
    }

    function refresh() {
      const browser = gBrowser.selectedBrowser;
      markBrowser(browser);
      root.toggleAttribute(
        "safari-start",
        browser.hasAttribute("safari-transparent")
      );
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(update);
      }
    }

    // « Flou » peut être activé ou coupé dans KDE pendant que Firefox tourne.
    function check() {
      available = pref("safari.blur") && SafariBlur.available(window);
      root.toggleAttribute("safari-blur", available);
      for (const tab of gBrowser.tabs) {
        markBrowser(tab.linkedBrowser);
      }
      applied = "";
      refresh();
    }

    gBrowser.addTabsProgressListener({
      onLocationChange(browser, webProgress) {
        if (webProgress.isTopLevel) {
          markBrowser(browser);
          if (browser == gBrowser.selectedBrowser) {
            refresh();
          }
        }
      },
    });
    gBrowser.tabContainer.addEventListener("TabSelect", refresh);
    window.addEventListener("resize", refresh);
    window.addEventListener("sizemodechange", refresh);
    window.addEventListener("activate", check);
    const observer = new ResizeObserver(refresh);
    observer.observe(toolbox);

    Services.prefs.addObserver("safari.", check);
    window.addEventListener(
      "unload",
      () => {
        Services.prefs.removeObserver("safari.", check);
        observer.disconnect();
        SafariBlur.forget(window);
      },
      { once: true }
    );

    check();
  }

  setUpBlur();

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

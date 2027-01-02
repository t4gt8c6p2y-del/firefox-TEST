/* Comportements du thème Safari, chargés dans chaque fenêtre du navigateur. */

"use strict";

/* global gBrowser, delayedStartupPromise, PrivateBrowsingUtils,
   switchToTabHavingURI */

// Déclare la page de départ (une seule fois pour toute l'application).
// En premier : rien de ce qui suit ne doit pouvoir l'empêcher.
ChromeUtils.importESModule("resource:///actors/SafariStartup.sys.mjs");

/* Chaque fonction du thème est lancée à part : si Firefox change et que l'une
 * échoue, les autres continuent. L'erreur s'affiche dans les paramètres. */
function safariStep(run) {
  try {
    run();
  } catch (e) {
    console.error(e);
  }
}

/* Couleurs et liserés choisis dans les paramètres. Posés tout de suite, avant
 * le premier affichage, pour ne pas voir l'aspect d'origine au démarrage. */
safariStep(() => {
  const apply = () => {
    const { style } = document.documentElement;
    for (const name of ["toolbar", "urlbar", "tab-selected", "tab"]) {
      const value = Services.prefs.getStringPref("safari.color." + name, "");
      if (/^#[0-9a-f]{6}$/i.test(value)) {
        style.setProperty(`--safari-user-${name}`, value);
      } else {
        style.removeProperty(`--safari-user-${name}`);
      }
    }
    // Intensité des liserés, en pourcentage de l'origine.
    for (const name of ["urlbar", "tab"]) {
      const value = Services.prefs.getIntPref("safari.rim." + name, 100);
      style.setProperty(
        `--safari-rim-${name}-strength`,
        Math.min(Math.max(value, 0), 300) / 100
      );
    }
  };
  apply();
  Services.prefs.addObserver("safari.", apply);
  window.addEventListener(
    "unload",
    () => Services.prefs.removeObserver("safari.", apply),
    { once: true }
  );
});

/* Une fenêtre qui remplit l'écran sans se déclarer maximisée doit elle aussi
 * avoir des angles droits (voir safari.css). */
safariStep(() => {
  const checkFilled = () => {
    document.documentElement.toggleAttribute(
      "safari-filled",
      window.outerWidth >= window.screen.availWidth &&
        window.outerHeight >= window.screen.availHeight
    );
  };
  window.addEventListener("resize", checkFilled);
  window.addEventListener("load", checkFilled, { once: true });
});

const safariFrench = Services.locale.appLocale?.startsWith("fr");
const safariSettings = {
  url: "chrome://browser/content/safari/settings.html",
  title: safariFrench
    ? "Paramètres de Firefox Safari"
    : "Firefox Safari Settings",
};

/* Menu ☰ : nos réglages sous les « Paramètres » de Firefox. L'entrée est posée
 * au moment où le menu s'ouvre, dans le menu réellement affiché. */
safariStep(() => {
  const addEntry = () => {
    const view = document.getElementById("appMenu-mainView");
    if (!view || view.querySelector("#appMenu-safari-settings-button")) {
      return;
    }
    const entry = document.createXULElement("toolbarbutton");
    entry.id = "appMenu-safari-settings-button";
    entry.className = "subviewbutton";
    entry.setAttribute("label", safariSettings.title);
    entry.addEventListener("command", () =>
      switchToTabHavingURI(safariSettings.url, true)
    );
    const settings = view.querySelector("#appMenu-settings-button");
    if (settings) {
      settings.after(entry);
    } else {
      view.querySelector(".panel-subview-body")?.append(entry);
    }
  };
  for (const [type, id] of [
    ["ViewShowing", "appMenu-mainView"],
    ["popupshowing", "appMenu-popup"],
    ["popupshown", "appMenu-popup"],
  ]) {
    document.addEventListener(
      type,
      event => {
        if (event.target.id == id) {
          addEntry();
        }
      },
      true
    );
  }
});

delayedStartupPromise.then(() => {
  const root = document.documentElement;

  /* Vrai flou de KDE : la page de départ laisse voir ce qu'il y a derrière la
   * fenêtre. La barre du haut et les sites web restent opaques. Voir
   * SafariBlur.sys.mjs :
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
    let confirm = 0;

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

    // La barre du haut est opaque : seule la page, en dessous, est à flouter.
    // La zone remonte un peu sous la barre : si KDE arrondit les angles du
    // flou, cet arrondi reste caché et la page garde des angles droits.
    function rectangles() {
      const style = getComputedStyle(document.body);
      const radius = Math.round(parseFloat(style.borderBottomLeftRadius) || 0);
      const width = window.innerWidth;
      const height = window.innerHeight;
      const top = Math.max(
        0,
        Math.floor(toolbox.getBoundingClientRect().bottom) - 32
      );
      if (height - top <= radius) {
        return [];
      }
      const rects = [[0, top, width, height - top - radius]];
      for (let row = 0; row < radius; row++) {
        const x = inset(radius, row);
        rects.push([x, height - 1 - row, width - 2 * x, 1]);
      }
      return rects;
    }

    function update() {
      scheduled = false;
      const rects =
        available && root.hasAttribute("safari-start") ? rectangles() : [];
      const key = JSON.stringify([rects, window.devicePixelRatio]);
      if (key == applied) {
        return;
      }
      applied = key;
      clearTimeout(confirm);
      if (rects.length) {
        SafariBlur.apply(window, rects);
        // Comme dans Siri IA : KWin ne tient parfois compte de la demande
        // qu'une fois la fenêtre en place, on la renvoie un court instant après.
        confirm = setTimeout(() => SafariBlur.apply(window, rects), 350);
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

    /* Réduction par le bouton jaune : pendant l'animation, KWin coupe le flou
     * et on verrait au travers de la fenêtre. On lui donne donc un fond plein
     * juste avant de la réduire, et on l'enlève une fois revenue. */
    let restoring = 0;
    let minimizedAt = 0;

    function minimize() {
      clearTimeout(restoring);
      minimizedAt = performance.now();
      root.setAttribute("safari-solid", "true");
      // Deux images, pour que le fond plein soit bien à l'écran.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setTimeout(() => window.minimize(), 30))
      );
    }

    function restore() {
      if (
        !root.hasAttribute("safari-solid") ||
        performance.now() - minimizedAt < 800
      ) {
        return;
      }
      clearTimeout(restoring);
      // Le temps que KWin finisse l'animation de retour.
      restoring = setTimeout(() => root.removeAttribute("safari-solid"), 450);
    }

    // Avant le gestionnaire de Firefox, qui réduirait tout de suite.
    document.addEventListener(
      "command",
      event => {
        if (
          event.target.id == "cmd_minimizeWindow" &&
          root.hasAttribute("safari-start")
        ) {
          event.stopPropagation();
          minimize();
        }
      },
      true
    );
    window.addEventListener("activate", restore);
    // Au cas où la fenêtre reviendrait sans être activée.
    window.addEventListener("mousemove", restore);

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

    // Les couleurs et liserés ne changent rien au flou : inutile de recalculer.
    const onPref = (subject, topic, name) => {
      if (!/^safari\.(color|rim)\./.test(name)) {
        check();
      }
    };
    Services.prefs.addObserver("safari.", onPref);
    window.addEventListener(
      "unload",
      () => {
        Services.prefs.removeObserver("safari.", onPref);
        observer.disconnect();
        clearTimeout(confirm);
        clearTimeout(restoring);
        SafariBlur.forget(window);
      },
      { once: true }
    );

    check();
  }

  safariStep(setUpBlur);

  // Le ☰ de Firefox prend, à gauche de l'adresse, la place de la loupe. Les
  // petites fenêtres surgissantes, sans barre d'outils, n'en ont pas.
  safariStep(() => {
    const menu = document.getElementById("PanelUI-button");
    const field = document.querySelector("#urlbar .urlbar-input-container");
    if (window.toolbar.visible && menu && field) {
      field.prepend(menu);
    }
  });

  // Comme Safari, un onglet neuf s'appelle « Page de départ ».
  safariStep(() => {
    if (!PrivateBrowsingUtils.isWindowPrivate(window)) {
      const title = safariFrench ? "Page de départ" : "Start Page";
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
  });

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
    if (uri?.spec == safariSettings.url) {
      host = safariSettings.title;
    } else if (uri && (uri.schemeIs("http") || uri.schemeIs("https"))) {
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

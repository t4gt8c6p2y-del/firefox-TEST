/* Construit la page de départ façon Safari dans about:newtab / about:home. */

const STRINGS = {
  fr: {
    title: "Page de départ",
    introTitle: "Page de départ",
    introText:
      "Choisissez le fond et les rubriques qui apparaissent dans les nouveaux onglets.",
    introButton: "Personnaliser la page de départ",
    close: "Fermer",
    favorites: "Favoris",
    recent: "Consultés récemment",
    noRecent: "Aucune page récente",
    noRecentText: "Les pages que vous consultez apparaîtront ici.",
    privacy: "Rapport de confidentialité",
    days: "30 derniers jours",
    none: "Firefox n’a rencontré aucun traqueur ces 30 derniers jours.",
    some: count =>
      `Firefox a bloqué ${count} traqueurs ces 30 derniers jours.`,
    protection: "La protection renforcée contre le pistage les bloque.",
    more: "En savoir plus",
    prevented: "Traqueurs empêchés de vous profiler",
    cookies: "Cookies de pistage bloqués",
    top: "Traqueur le plus contacté",
    noTracker: "Aucun",
    edit: "Modifier",
    settings: {
      intro: "Carte de présentation",
      favorites: "Favoris",
      recent: "Consultés récemment",
      privacy: "Rapport de confidentialité",
      wallpaper: "Fond d’écran flouté",
    },
  },
  en: {
    title: "Start Page",
    introTitle: "Start Page",
    introText:
      "Choose the wallpaper and sections that appear when creating new tabs.",
    introButton: "Customize Start Page",
    close: "Close",
    favorites: "Favorites",
    recent: "Recently Viewed",
    noRecent: "No recent pages",
    noRecentText: "The pages you visit will show up here.",
    privacy: "Privacy Report",
    days: "Last 30 days",
    none: "Firefox has not encountered any trackers in the last thirty days.",
    some: count => `Firefox blocked ${count} trackers in the last thirty days.`,
    protection: "Enhanced Tracking Protection blocks them for you.",
    more: "Show More",
    prevented: "Trackers prevented from profiling you",
    cookies: "Tracking cookies blocked",
    top: "Most contacted tracker",
    noTracker: "None",
    edit: "Edit",
    settings: {
      intro: "Introduction card",
      favorites: "Favorites",
      recent: "Recently Viewed",
      privacy: "Privacy Report",
      wallpaper: "Blurred wallpaper",
    },
  },
};

const SVG = "http://www.w3.org/2000/svg";

export class SafariStartPageChild extends JSWindowActorChild {
  #lastData = "";
  #editing = false;

  handleEvent(event) {
    if (
      event.type == "DOMContentLoaded" ||
      (event.type == "visibilitychange" &&
        this.document.visibilityState == "visible")
    ) {
      this.#refresh();
    }
  }

  receiveMessage({ name }) {
    if (name == "SafariStart:Refresh") {
      this.#refresh();
    }
  }

  async #refresh() {
    try {
      if (!this.document.documentElement.hasAttribute("safari-start-page")) {
        return;
      }
      const data = await this.sendQuery("SafariStart:GetData");
      if (!data) {
        return;
      }
      const json = JSON.stringify(data);
      if (json != this.#lastData) {
        this.#render(data);
        this.#lastData = json;
      }
    } catch (e) {
      // Onglet fermé pendant la lecture, ou erreur à voir dans la console.
      console.error("Page de départ Safari :", e);
    }
  }

  #element(tag, className, text) {
    const element = this.document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text !== undefined) {
      element.textContent = text;
    }
    return element;
  }

  #button(className, text, onClick) {
    const button = this.#element("button", className, text);
    button.type = "button";
    button.addEventListener("click", onClick);
    return button;
  }

  #section(heading, ...content) {
    const section = this.#element("section");
    section.append(this.#element("h1", "", heading), ...content);
    return section;
  }

  #render(data) {
    const { settings, favorites, recent, privacy, wallpaper } = data;
    const lang = data.lang || "en";
    const strings = STRINGS[lang.startsWith("fr") ? "fr" : "en"];
    const root = this.document.documentElement;
    this.document.title = strings.title;
    if (wallpaper) {
      root.style.setProperty("--wallpaper", `url("${wallpaper}")`);
    } else {
      root.style.removeProperty("--wallpaper");
    }

    const main = this.#element("main");
    if (settings.intro) {
      main.append(this.#intro(strings));
    }
    if (settings.favorites && favorites.length) {
      const list = this.#element("ul", "favorites");
      for (const site of favorites) {
        const item = this.#element("li");
        item.append(this.#tile(site));
        list.append(item);
      }
      main.append(this.#section(strings.favorites, list));
    }
    if (settings.recent) {
      main.append(this.#section(strings.recent, this.#recent(strings, recent)));
    }
    if (settings.privacy) {
      main.append(
        this.#section(strings.privacy, this.#privacy(strings, privacy, lang))
      );
    }
    this.document.body.replaceChildren(main, ...this.#editor(strings, settings));
  }

  #intro(strings) {
    const card = this.#element("div", "card intro");

    const close = this.#button("close", "×", () =>
      this.#set("intro", false)
    );
    close.title = strings.close;

    // Trois petites pages empilées.
    const art = this.#element("div", "art");
    art.setAttribute("aria-hidden", "true");
    for (const name of ["back", "middle", "front"]) {
      art.append(this.#element("span", name));
    }
    for (let i = 0; i < 10; i++) {
      art.lastChild.append(this.#element("i"));
    }

    const text = this.#element("div", "intro-text");
    text.append(
      this.#element("h2", "", strings.introTitle),
      this.#element("p", "muted", strings.introText),
      this.#button("blue", strings.introButton, () => {
        this.#editing = true;
        this.#rerender();
      })
    );

    card.append(close, art, text);
    return card;
  }

  #icon({ title, host, icon, small, color, ink, letter }) {
    const box = this.#element("span", "icon");
    if (icon) {
      const image = this.#element("img", small ? "small" : "");
      image.src = icon;
      image.alt = "";
      box.append(image);
      if (small) {
        box.classList.add("plate");
      }
    } else {
      box.classList.add("letter");
      box.textContent = letter || (title || host).charAt(0).toUpperCase();
      if (color) {
        box.style.backgroundColor = color;
        box.style.color = ink;
      }
    }
    return box;
  }

  #tile(site) {
    const link = this.#element("a", "tile");
    link.href = site.url;
    link.title = site.title;
    link.append(this.#icon(site), this.#element("span", "label", site.title));
    return link;
  }

  #recent(strings, sites) {
    if (!sites.length) {
      const empty = this.#element("div", "card empty");
      empty.append(
        this.#element("h2", "", strings.noRecent),
        this.#element("p", "muted", strings.noRecentText)
      );
      return empty;
    }
    const list = this.#element("ul", "card recent");
    for (const site of sites) {
      const link = this.#element("a");
      link.href = site.url;
      link.title = site.title;
      const text = this.#element("span", "text");
      text.append(
        this.#element("span", "name", site.title),
        this.#element("span", "host muted", site.host)
      );
      link.append(this.#icon(site), text);
      const item = this.#element("li");
      item.append(link);
      list.append(item);
    }
    return list;
  }

  #shield() {
    const svg = this.document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 32 38");
    svg.setAttribute("class", "shield");
    for (const [fill, path] of [
      ["#7ee08a", "M16 1 2 6v12c0 9 6 16 14 19Z"],
      ["#32b24c", "M16 1l14 5v12c0 9-6 16-14 19Z"],
    ]) {
      const shape = this.document.createElementNS(SVG, "path");
      shape.setAttribute("fill", fill);
      shape.setAttribute("d", path);
      svg.append(shape);
    }
    return svg;
  }

  #privacy(strings, { total, cookies, top }, lang) {
    const card = this.#element("div", "card privacy");
    const open = () => this.sendAsyncMessage("SafariStart:OpenProtections");

    const summary = this.#element("div", "summary");
    summary.append(
      this.#shield(),
      this.#element(
        "p",
        "",
        total ? strings.some(total.toLocaleString(lang)) : strings.none
      ),
      this.#element("p", "", strings.protection),
      this.#button("link", strings.more, open)
    );

    const figures = this.#element("div", "figures");
    figures.append(this.#element("span", "muted days", strings.days));
    for (const [className, label, value] of [
      ["box", strings.prevented, total.toLocaleString(lang)],
      ["box", strings.cookies, cookies.toLocaleString(lang)],
      ["box wide", strings.top, top || strings.noTracker],
    ]) {
      const box = this.#element("div", className);
      box.append(
        this.#element("span", "muted", label),
        this.#element("strong", "", value)
      );
      figures.append(box);
    }

    card.append(summary, figures);
    return card;
  }

  #editor(strings, settings) {
    const toggle = this.#button("edit", strings.edit, () => {
      this.#editing = !this.#editing;
      this.#rerender();
    });
    if (!this.#editing) {
      return [toggle];
    }
    const panel = this.#element("div", "panel");
    for (const [name, label] of Object.entries(strings.settings)) {
      const box = this.#element("input");
      box.type = "checkbox";
      box.checked = settings[name];
      box.addEventListener("change", () => this.#set(name, box.checked));
      const line = this.#element("label");
      line.append(box, this.#element("span", "", label));
      panel.append(line);
    }
    return [panel, toggle];
  }

  #rerender() {
    if (this.#lastData) {
      this.#render(JSON.parse(this.#lastData));
    }
  }

  async #set(name, value) {
    await this.sendQuery("SafariStart:SetSetting", { name, value });
    await this.#refresh();
  }
}

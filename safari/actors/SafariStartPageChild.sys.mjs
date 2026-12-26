/* Construit la page de départ façon Safari dans about:newtab / about:home. */

const STRINGS = {
  fr: {
    title: "Page de départ",
    favorites: "Favoris",
    frequent: "Fréquemment visités",
    privacy: "Rapport de confidentialité",
    blocked: "traqueurs bloqués sur ce navigateur",
  },
  en: {
    title: "Start Page",
    favorites: "Favorites",
    frequent: "Frequently Visited",
    privacy: "Privacy Report",
    blocked: "trackers blocked in this browser",
  },
};

export class SafariStartPageChild extends JSWindowActorChild {
  #lastData = "";

  handleEvent(event) {
    if (
      event.type == "DOMContentLoaded" ||
      (event.type == "visibilitychange" &&
        this.document.visibilityState == "visible")
    ) {
      this.#refresh();
    }
  }

  async #refresh() {
    try {
      if (!this.document.documentElement.hasAttribute("safari-start-page")) {
        return;
      }
      const data = await this.sendQuery("SafariStart:GetData");
      const json = JSON.stringify(data);
      if (json != this.#lastData) {
        this.#lastData = json;
        this.#render(data);
      }
    } catch (e) {
      // L'onglet a été fermé pendant la lecture.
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

  #render({ lang, favorites, frequent, blocked }) {
    const strings = STRINGS[lang.startsWith("fr") ? "fr" : "en"];
    this.document.title = strings.title;

    const main = this.#element("main");
    for (const [heading, sites] of [
      [strings.favorites, favorites],
      [strings.frequent, frequent],
    ]) {
      if (!sites.length) {
        continue;
      }
      const list = this.#element("ul");
      for (const site of sites) {
        const item = this.#element("li");
        item.append(this.#tile(site));
        list.append(item);
      }
      const section = this.#element("section");
      section.append(this.#element("h1", "", heading), list);
      main.append(section);
    }

    main.append(this.#privacy(strings, blocked, lang));
    this.document.body.replaceChildren(main);
  }

  #tile({ title, url, icon, iconWidth }) {
    const link = this.#element("a", "tile");
    link.href = url;
    link.title = title;

    const box = this.#element("span", "icon");
    if (icon) {
      const image = this.#element("img", iconWidth >= 96 ? "large" : "");
      image.src = icon;
      image.alt = "";
      box.append(image);
    } else {
      let host = url;
      try {
        host = new URL(url).hostname.replace(/^www\./, "");
      } catch (e) {}
      box.classList.add("letter");
      box.textContent = (title || host).charAt(0).toUpperCase();
    }

    link.append(box, this.#element("span", "label", title));
    return link;
  }

  #privacy(strings, blocked, lang) {
    const card = this.#element("button", "privacy");
    card.type = "button";
    card.addEventListener("click", () => {
      this.sendAsyncMessage("SafariStart:OpenProtections");
    });
    card.append(
      this.#element("span", "count", blocked.toLocaleString(lang)),
      this.#element("span", "muted", strings.blocked)
    );

    const section = this.#element("section");
    section.append(this.#element("h1", "", strings.privacy), card);
    return section;
  }
}

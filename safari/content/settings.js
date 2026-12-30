/* Page « Paramètres de Firefox Safari ». Chaque choix est gardé dans une
 * préférence ; safari.js l'applique aussitôt à toutes les fenêtres. */

"use strict";

const PREFIX = "safari.color.";

// Pour ajouter une couleur : une ligne ici, sa valeur d'origine dans safari.css
// (--safari-default-…) et son nom dans la liste de safari.js.
const COLORS = [
  ["toolbar", "Fond de la barre du haut", "Derrière les onglets et l’adresse"],
  ["urlbar", "Barre d’adresse", "Le champ où tu tapes"],
  ["tab-selected", "Onglet sélectionné", "La bulle de l’onglet affiché"],
  ["tab", "Onglets non sélectionnés", "La bande derrière les autres onglets"],
];

// Les valeurs d'origine sont lues dans safari.css, via la fenêtre du navigateur.
const browserWindow = window.browsingContext.topChromeWindow;
const browserStyle = browserWindow.getComputedStyle(
  browserWindow.document.documentElement
);
const defaultOf = name =>
  browserStyle.getPropertyValue(`--safari-default-${name}`).trim().toLowerCase();

/* « 2B2A2C » ou « #2b2a2c » donne « #2b2a2c » ; le reste donne null. */
function parseColor(text) {
  const match = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

function save(name, color) {
  if (color == defaultOf(name)) {
    // Rien à garder : la couleur suivra les prochaines versions du thème.
    Services.prefs.clearUserPref(PREFIX + name);
  } else {
    Services.prefs.setStringPref(PREFIX + name, color);
  }
}

function element(tag, attributes) {
  return Object.assign(document.createElement(tag), attributes);
}

const rows = COLORS.map(([name, label, hint]) => {
  const swatch = element("input", { type: "color", ariaLabel: label });
  const code = element("input", {
    type: "text",
    ariaLabel: `${label}, code hexadécimal`,
    maxLength: 7,
    spellcheck: false,
  });
  const reset = element("button", {
    type: "button",
    className: "reset",
    textContent: "↺",
    title: "Couleur d’origine",
    ariaLabel: `Couleur d’origine : ${label}`,
  });

  swatch.addEventListener("input", () => save(name, swatch.value));
  code.addEventListener("input", () => {
    const color = parseColor(code.value);
    if (color) {
      save(name, color);
    }
  });
  // En quittant le champ, une saisie incomplète revient à la couleur actuelle.
  code.addEventListener("blur", () => render());
  reset.addEventListener("click", () =>
    Services.prefs.clearUserPref(PREFIX + name)
  );

  const text = element("div", { className: "text" });
  text.append(
    element("strong", { textContent: label }),
    element("span", { textContent: hint })
  );
  const row = element("li", {});
  row.append(text, code, swatch, reset);
  document.getElementById("colors").append(row);

  return { name, swatch, code, reset };
});

function render() {
  for (const { name, swatch, code, reset } of rows) {
    const saved = parseColor(Services.prefs.getStringPref(PREFIX + name, ""));
    const color = saved ?? defaultOf(name);
    swatch.value = color;
    // Ne pas déplacer le curseur pendant qu'on tape.
    if (document.activeElement != code || parseColor(code.value) != color) {
      code.value = color;
    }
    reset.disabled = !saved;
  }
}

document.getElementById("reset-all").addEventListener("click", () => {
  for (const { name } of rows) {
    Services.prefs.clearUserPref(PREFIX + name);
  }
});

Services.prefs.addObserver(PREFIX, render);
window.addEventListener(
  "unload",
  () => Services.prefs.removeObserver(PREFIX, render),
  { once: true }
);
render();

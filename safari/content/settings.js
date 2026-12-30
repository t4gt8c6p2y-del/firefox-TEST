/* Page « Paramètres de Firefox Safari ». Chaque choix est gardé dans une
 * préférence ; safari.js l'applique aussitôt à toutes les fenêtres. */

"use strict";

const { Subprocess } = ChromeUtils.importESModule(
  "resource://gre/modules/Subprocess.sys.mjs"
);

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

/* La pipette de KDE (KWin) vise n'importe quel pixel de l'écran, donc aussi
 * les autres fenêtres. Renvoie « #rrggbb », ou null si on annule avec Échap. */
async function pickScreenColor() {
  const proc = await Subprocess.call({
    command: await Subprocess.pathSearch("gdbus"),
    arguments: [
      "call",
      "--session",
      "--timeout=120",
      "--dest=org.kde.KWin",
      "--object-path=/ColorPicker",
      "--method=org.kde.kwin.ColorPicker.pick",
    ],
    stderr: "pipe",
  });
  const readAll = async pipe => {
    let text = "";
    let chunk;
    while ((chunk = await pipe.readString())) {
      text += chunk;
    }
    return text;
  };
  const [output, error] = await Promise.all([
    readAll(proc.stdout),
    readAll(proc.stderr),
  ]);
  await proc.wait();

  // Réponse de KWin : un entier ARGB, par exemple « ((uint32 4279506197,),) ».
  const match = /uint32 (\d+)/.exec(output);
  if (match) {
    const rgb = Number(match[1]) & 0xffffff;
    return `#${rgb.toString(16).padStart(6, "0")}`;
  }
  if (/cancelled/i.test(error)) {
    return null;
  }
  throw new Error(error.trim() || "réponse vide");
}

const status = document.getElementById("status");

async function pipette(name) {
  const buttons = document.querySelectorAll(".pipette");
  buttons.forEach(button => (button.disabled = true));
  status.textContent = "Clique n’importe où à l’écran (Échap pour annuler).";
  try {
    const color = await pickScreenColor();
    if (color) {
      save(name, color);
    }
    status.textContent = "";
  } catch (e) {
    console.error(e);
    status.textContent = `La pipette de KDE ne répond pas : ${e.message}`;
  } finally {
    buttons.forEach(button => (button.disabled = false));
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

  const pick = element("button", {
    type: "button",
    className: "pipette",
    textContent: "Pipette",
    title: "Prendre une couleur à l’écran, dans n’importe quelle fenêtre",
    ariaLabel: `Pipette : ${label}`,
  });
  pick.addEventListener("click", () => pipette(name));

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
  row.append(text, pick, code, swatch, reset);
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

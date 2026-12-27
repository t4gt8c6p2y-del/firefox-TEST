/* Le « flou » façon macOS : lit le fond d'écran de KDE et en fait une petite
 * image très floue. Étirée derrière la barre et la page de départ, elle donne
 * l'effet verre dépoli sans rien coûter à l'affichage. */

let cache = { key: "", url: "" };

const HOME = () => Services.dirsvc.get("Home", Ci.nsIFile).path;

// Fond d'écran par défaut, quand KDE n'en a enregistré aucun.
const SYSTEM_DEFAULTS = [
  "/usr/share/wallpapers/Default",
  "/usr/share/wallpapers/Fedora",
  "/usr/share/wallpapers/Next",
];

function parseIni(text) {
  const sections = new Map();
  let current = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("[")) {
      current = {};
      sections.set(line.trim(), current);
    } else if (current) {
      const equal = line.indexOf("=");
      if (equal > 0) {
        current[line.slice(0, equal).trim()] = line.slice(equal + 1).trim();
      }
    }
  }
  return sections;
}

async function configuredWallpaper() {
  const config =
    Services.env.get("XDG_CONFIG_HOME") || PathUtils.join(HOME(), ".config");
  let sections;
  try {
    sections = parseIni(
      await IOUtils.readUTF8(
        PathUtils.join(config, "plasma-org.kde.plasma.desktop-appletsrc")
      )
    );
  } catch (e) {
    return null;
  }

  const desktops = [];
  for (const [name, values] of sections) {
    if (
      /^\[Containments\]\[\d+\]$/.test(name) &&
      values.plugin != "org.kde.panel" &&
      values.wallpaperplugin == "org.kde.image"
    ) {
      const image = sections.get(
        `${name}[Wallpaper][org.kde.image][General]`
      )?.Image;
      if (image) {
        desktops.push({ first: values.lastScreen == "0", image });
      }
    }
  }
  desktops.sort((a, b) => b.first - a.first);

  const image = desktops[0]?.image;
  if (!image) {
    return null;
  }
  if (!image.startsWith("file://")) {
    return image;
  }
  try {
    return decodeURIComponent(image.slice("file://".length));
  } catch (e) {
    return image.slice("file://".length);
  }
}

// Un fond d'écran KDE peut être un dossier contenant plusieurs tailles.
async function candidates(path, dark) {
  const info = await IOUtils.stat(path);
  if (info.type != "directory") {
    return [path];
  }
  const found = [];
  const folders = dark ? ["images_dark", "images"] : ["images", "images_dark"];
  for (const folder of folders) {
    const directory = PathUtils.join(path, "contents", folder);
    if (!(await IOUtils.exists(directory))) {
      continue;
    }
    const width = file => parseInt(PathUtils.filename(file), 10) || 0;
    const files = (await IOUtils.getChildren(directory))
      .filter(file => /\.(jpe?g|png|webp|avif|jxl)$/i.test(file))
      .sort((a, b) => Math.abs(width(a) - 1920) - Math.abs(width(b) - 1920));
    found.push(...files);
  }
  return found;
}

async function blur(win, path) {
  const file = await win.File.createFromFileName(path);
  const bitmap = await win.createImageBitmap(file, {
    resizeWidth: 160,
    resizeQuality: "high",
  });
  const canvas = new win.OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d");
  context.filter = "blur(7px) saturate(1.6)";
  // Dépasse un peu des bords pour que le flou ne les éclaircisse pas.
  context.drawImage(
    bitmap,
    -14,
    -14,
    canvas.width + 28,
    canvas.height + 28
  );
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Promise((resolve, reject) => {
    const reader = new win.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export const SafariWallpaper = {
  /**
   * @param {Window} win  Une fenêtre du navigateur.
   * @returns {Promise<string>} Une URL « data: », ou "" sans fond d'écran.
   */
  async get(win) {
    const dark = win.matchMedia("(prefers-color-scheme: dark)").matches;
    const configured = await configuredWallpaper();
    for (const source of [configured, ...SYSTEM_DEFAULTS]) {
      if (!source) {
        continue;
      }
      try {
        const { lastModified } = await IOUtils.stat(source);
        const key = `${source}|${lastModified}|${dark}`;
        if (cache.key == key) {
          return cache.url;
        }
        for (const path of await candidates(source, dark)) {
          try {
            cache = { key, url: await blur(win, path) };
            return cache.url;
          } catch (e) {
            // Format illisible : on essaie l'image suivante.
          }
        }
      } catch (e) {
        // Fichier absent : on essaie le suivant.
      }
    }
    return "";
  },
};

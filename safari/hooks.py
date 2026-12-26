#!/usr/bin/env python3
"""Branche (apply) ou débranche (remove) le thème Safari sur le code de Firefox.

Seules trois lignes-crochets sont ajoutées à des fichiers de Mozilla, le temps
de la compilation. Le dépôt reste donc identique à Mozilla + le dossier safari/,
et « Sync fork » ne crée pas de conflit.
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MARK = "SAFARI-HOOK"

# (fichier, repère, position, lignes à ajouter) ; repère None = fin du fichier.
HOOKS = [
    (
        "browser/moz.build",
        None,
        "end",
        ['DIRS += ["/safari"]  # SAFARI-HOOK\n'],
    ),
    (
        "browser/base/content/browser.xhtml",
        "</head>",
        "before",
        [
            '  <link rel="stylesheet" href="chrome://browser/content/safari/safari.css" />'
            "<!-- SAFARI-HOOK -->\n",
            '  <script src="chrome://browser/content/safari/safari.js"></script>'
            "<!-- SAFARI-HOOK -->\n",
        ],
    ),
    (
        "browser/components/newtab/AboutNewTabRedirector.sys.mjs",
        "get defaultURL() {",
        "after",
        ['    return "chrome://browser/content/safari/start.html"; // SAFARI-HOOK\n'],
    ),
]


def without_hooks(lines):
    return [line for line in lines if MARK not in line]


def with_hooks(name, lines, anchor, where, extra):
    lines = without_hooks(lines)
    if where == "end":
        return lines + extra
    found = [i for i, line in enumerate(lines) if line.strip() == anchor]
    if len(found) != 1:
        sys.exit(
            f"Erreur : le repère « {anchor} » est introuvable ou en double dans {name}.\n"
            "Mozilla a modifié ce fichier : le crochet est à mettre à jour."
        )
    index = found[0] + (1 if where == "after" else 0)
    return lines[:index] + extra + lines[index:]


def main():
    if sys.argv[1:] not in (["apply"], ["remove"]):
        sys.exit("Usage : hooks.py apply|remove")

    # Tout est calculé avant d'écrire : en cas d'erreur, rien n'est modifié.
    results = []
    for name, anchor, where, extra in HOOKS:
        path = ROOT / name
        lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
        if sys.argv[1] == "apply":
            new = with_hooks(name, lines, anchor, where, extra)
        else:
            new = without_hooks(lines)
        results.append((path, lines, new))

    for path, old, new in results:
        if new != old:
            path.write_text("".join(new), encoding="utf-8")


if __name__ == "__main__":
    main()

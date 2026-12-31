#!/usr/bin/env bash
# Installe ou met à jour « Firefox Safari » (ce fork) à côté du Firefox normal.
#
#   ./install.sh                  installe ou met à jour
#   ./install.sh --sans-pull      idem, sans récupérer les nouveautés de GitHub
#   ./install.sh --desinstaller   retire l'application (le profil est conservé)
#
# Première fois : bash install.sh   (GitHub ne garde pas le droit d'exécution)
#
# Firefox Safari apparaît dans le menu des applications (aucune icône sur le bureau).

set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

APP=firefox-safari
DEST="$HOME/.local/opt/$APP"
DATA="$HOME/.local/share/$APP"
PROFILE="$DATA/profil"
APPS="$HOME/.local/share/applications"
LAUNCHER="$HOME/.local/bin/$APP"
OBJ="$PWD/obj-safari"

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33mAttention : %s\033[0m\n' "$*" >&2; }
die() { printf '\033[1;31mErreur : %s\033[0m\n' "$*" >&2; exit 1; }
desktop_dir() { xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop"; }
# Les premières versions de ce script posaient des icônes sur le bureau.
remove_desktop_icons() {
  local desk file copy
  desk=$(desktop_dir)
  rm -f "$desk/$APP.desktop"
  # La copie du Firefox normal n'est retirée que si elle est restée identique.
  for file in /usr/share/applications/org.mozilla.firefox.desktop \
    /usr/share/applications/firefox.desktop \
    /var/lib/flatpak/exports/share/applications/org.mozilla.firefox.desktop; do
    copy="$desk/$(basename "$file")"
    if [[ -f $copy && ! -L $copy && ! $copy -ef $file ]] && cmp -s "$file" "$copy"; then
      rm -f "$copy"
    fi
  done
}
check_closed() {
  if pgrep -u "$(id -u)" -f "^$DEST/" >/dev/null; then
    die "Firefox Safari est ouvert. Ferme-le puis relance ./install.sh"
  fi
}

[[ $EUID -ne 0 ]] || die "Lance ./install.sh sans sudo."

if [[ ${1:-} == --desinstaller ]]; then
  check_closed
  rm -rf "$DEST" "$DEST.new"
  rm -f "$LAUNCHER" "$APPS/$APP.desktop"
  remove_desktop_icons
  kbuildsycoca6 >/dev/null 2>&1 || true
  echo "Firefox Safari est retiré. Ton profil reste dans $PROFILE"
  exit 0
fi

check_closed

# Permet « ./install.sh » les fois suivantes sans que git y voie une modification.
git config core.fileMode false
chmod +x install.sh

# Retire les crochets si une installation précédente a été interrompue.
python3 safari/hooks.py remove

if [[ ${1:-} != --sans-pull ]]; then
  say "Récupération des nouveautés"
  before=$(git rev-parse HEAD)
  if git pull --ff-only; then
    # Le script lui-même a peut-être changé : on repart avec la nouvelle version.
    [[ $(git rev-parse HEAD) == "$before" ]] || exec bash ./install.sh --sans-pull
  else
    warn "git pull impossible : j'installe la version présente sur ce PC."
  fi
fi

export MOZCONFIG="$PWD/safari/mozconfig"

if [[ ! -e $DATA/bootstrap-ok ]]; then
  say "Première installation : outils de compilation (sudo peut être demandé)"
  ./mach --no-interactive bootstrap \
    --application-choice=browser_artifact_mode --no-agentic-tools
  mkdir -p "$DATA"
  touch "$DATA/bootstrap-ok"
fi

say "Assemblage de Firefox"
on_exit() {
  local code=$?
  python3 safari/hooks.py remove
  [[ $code == 0 ]] ||
    warn "Installation interrompue : c'est toujours l'ancienne version qui est installée."
}
trap on_exit EXIT
python3 safari/hooks.py apply
rm -f "$OBJ"/dist/firefox-*.tar.*
had_obj=$([[ -d $OBJ ]] && echo oui || echo non)
if ! ./mach --no-interactive build; then
  [[ $had_obj == oui ]] || die "La construction a échoué (voir le message ci-dessus)."
  # Après une grosse mise à jour, les restes de l'ancienne version peuvent gêner.
  warn "La mise à jour a échoué : je repars d'une construction propre."
  rm -rf "$OBJ"
  ./mach --no-interactive build || die "La construction a échoué (voir le message ci-dessus)."
fi
./mach --no-interactive package

archive=$(ls -t "$OBJ"/dist/firefox-*.linux-*.tar.* 2>/dev/null | head -n 1 || true)
[[ -n $archive ]] || die "Aucun paquet trouvé dans $OBJ/dist"

say "Installation dans $DEST"
rm -rf "$DEST.new"
mkdir -p "$DEST.new/distribution/extensions"
tar -xf "$archive" -C "$DEST.new" --strip-components=1

# Les mises à jour passent par ./install.sh, pas par Firefox.
echo '{ "policies": { "DisableAppUpdate": true } }' > "$DEST.new/distribution/policies.json"

# Traduction française, si le système est en français.
langpack="$DEST.new/distribution/extensions/langpack-fr@firefox.mozilla.org.xpi"
if [[ ${LANG:-} == fr* ]]; then
  version=$(sed -n 's/^Version=//p' "$DEST.new/application.ini")
  url="https://ftp.mozilla.org/pub/firefox/nightly/latest-mozilla-central-l10n/linux-x86_64/xpi/firefox-$version.fr.langpack.xpi"
  if ! curl -fsSL --max-time 120 -o "$langpack" "$url"; then
    rm -f "$langpack"
    warn "Traduction française introuvable : l'interface restera en anglais."
  fi
fi

check_closed
rm -rf "$DEST"
mv "$DEST.new" "$DEST"
langpack="$DEST/distribution/extensions/langpack-fr@firefox.mozilla.org.xpi"

say "Profil et raccourcis"
mkdir -p "$PROFILE" "$APPS" "$(dirname "$LAUNCHER")"
# Sans cela, Firefox peut garder l'ancienne interface en cache.
rm -rf "$PROFILE/startupCache"

# user.js est relu à chaque démarrage : seulement l'indispensable ici.
echo 'user_pref("browser.startup.homepage.abouthome_cache.enabled", false);' > "$PROFILE/user.js"
# Garde un mois de traqueurs bloqués pour le rapport de la page de départ.
echo 'user_pref("browser.contentblocking.database.trackerHosts.retentionDays", 30);' >> "$PROFILE/user.js"
if [[ -e $langpack ]]; then
  echo 'user_pref("intl.locale.requested", "fr");' >> "$PROFILE/user.js"
fi

# Réglages de départ, écrits une seule fois : tu peux les changer ensuite.
if [[ ! -e $PROFILE/prefs.js ]]; then
  cat > "$PROFILE/prefs.js" <<'PREFS'
user_pref("browser.tabs.inTitlebar", 1);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.toolbars.bookmarks.visibility", "never");
PREFS
fi
# Apparence sombre, comme Safari en mode sombre. Écrit une seule fois.
if [[ ! -e $DATA/sombre-ok ]]; then
  printf '\nuser_pref("ui.systemUsesDarkTheme", 1);\n' >> "$PROFILE/prefs.js"
  mkdir -p "$DATA"
  touch "$DATA/sombre-ok"
fi

cat > "$LAUNCHER" <<SH
#!/bin/sh
# Nom distinct : KDE ne le confond pas avec le Firefox normal.
export MOZ_APP_REMOTINGNAME=$APP
exec "$DEST/firefox" --profile "$PROFILE" "\$@"
SH
chmod +x "$LAUNCHER"

cat > "$APPS/$APP.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Firefox Safari
Comment=Mon fork de Firefox, façon Safari
Exec="$LAUNCHER" %u
Icon=$DEST/browser/chrome/icons/default/default128.png
Terminal=false
Categories=Network;WebBrowser;
StartupNotify=true
StartupWMClass=$APP
DESKTOP

remove_desktop_icons
kbuildsycoca6 >/dev/null 2>&1 || true

# Vérifie que ce qui est installé est bien le thème de ce dossier.
different=""
for file in safari.js safari.css settings.js; do
  installed=$(unzip -p "$DEST/browser/omni.ja" \
    "chrome/browser/content/browser/safari/$file" 2>/dev/null || true)
  [[ $installed == "$(cat "safari/content/$file")" ]] || different+=" $file"
done
if [[ -z $different ]]; then
  say "Vérifié : la version installée correspond à ton dossier."
else
  warn "La version installée diffère de ton dossier :$different (envoie ce message)."
fi

say "Terminé : version « $(git log -1 --format='%s') » ($(git rev-parse --short HEAD)) dans le menu des applications (Internet)."

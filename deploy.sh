#!/usr/bin/env bash
#
# deploy.sh - make a target directory an exact copy of a source directory (Linux; plain bash, no rsync needed)
#
#   scripts/standalone/deploy.sh [options]                         uses DEPLOY_SOURCE_DIR / DEPLOY_TARGET_DIR (.env file)
#   scripts/standalone/deploy.sh [options] SOURCE_DIR TARGET_DIR   these two folders instead
#
# What it does (every sub directory included):
#   1. Directories that are in SOURCE but not in TARGET are created in TARGET.
#   2. Files that are new in SOURCE, or whose content differs from TARGET, are copied to TARGET
#      (modified time kept; unchanged files are left alone).
#   Folders created and files copied get permission 775 (NEW_MODE in this script).
#   3. Files (and then directories) in TARGET that are not in SOURCE are removed from TARGET.
#
# Options:
#   -n, --dry-run          only show what would be done; nothing is changed
#   -y, --yes              do not ask before removing files from TARGET
#   -e, --exclude PATTERN  leave matching paths alone on BOTH sides: not copied, not removed (added to
#                          DEFAULT_EXCLUDES in this script). PATTERN is a bash pattern on the path relative to the
#                          directory, e.g. 'tmp', '*.log'. Repeat for several. A folder covers everything inside it.
#   -q, --quiet            print only the summary
#   -h, --help             show this help
#
# Examples:
#   ./deploy.sh --dry-run                       preview with the folders in the .env file
#   ./deploy.sh                                 sync them (asks before removing files)
#   ./deploy.sh -y -e 'tmp' /home/app/release/sre-portal /CBGM/SREPORTAL
#
# Exit codes: 0 done (or nothing to do), 1 bad arguments / unsafe directories, 2 a copy or removal failed.

set -u
set -o pipefail

# ============================== SETTINGS ==============================
# Values come from this server's file in backend/src/config next to this script (chosen from the hostname as the
# portal does: x01scbgm* .env.uat, x01gcbgm* .env.prod, else .env). Run the copy in the portal folder, or give the
# two folders on the command line. Keys:
#   DEPLOY_SOURCE_DIR  folder to copy FROM (e.g. the new release), full path
#   DEPLOY_TARGET_DIR  folder to copy TO (the running application), e.g. /CBGM/SREPORTAL
# Fixed in this script (NEW_MODE / DEFAULT_EXCLUDES below, not in .env):
#   permission of every folder created and file copied (new or changed): 775 (keep = the source file's permission)
#   paths (relative to the folders) never copied and never removed in the target: ssl,logs,Attachment,Input,Reports,
#   node_modules,.* (bash patterns; a folder covers everything inside it). --exclude adds more.
# Always excluded, whatever the file says: backend/src/config/.env* (each server's settings and passwords).
case "$(hostname 2>/dev/null | tr '[:upper:]' '[:lower:]')" in
  x01scbgm*) ENV_NAME=".env.uat" ;;
  x01gcbgm*) ENV_NAME=".env.prod" ;;
  *) ENV_NAME=".env" ;;
esac
ENV_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../backend/src/config" 2>/dev/null && pwd)"
env_get() {
  local key=$1 f line v
  for f in "$ENV_DIR/$ENV_NAME"; do
    [ -f "$f" ] || continue
    line="$(grep -E "^(export[[:space:]]+)?${key}[[:space:]]*=" "$f" | tail -n 1)" || true
    [ -n "$line" ] || continue
    v="${line#*=}"; v="${v#"${v%%[![:space:]]*}"}"
    case "$v" in
      \"*) v="${v#\"}"; v="${v%\"*}" ;;
      \'*) v="${v#\'}"; v="${v%\'*}" ;;
      \#*) v="" ;;
      *) v="${v%%[[:space:]]#*}"; v="${v%"${v##*[![:space:]]}"}" ;;
    esac
    [ -n "$v" ] && { printf '%s' "$v"; return 0; }
  done
  return 0
}
env_or() { local v; v="$(env_get "$1")"; printf '%s' "${v:-$2}"; } # env_or KEY DEFAULT
SOURCE_DIR="$(env_get DEPLOY_SOURCE_DIR)"
TARGET_DIR="$(env_get DEPLOY_TARGET_DIR)"
# Fixed settings (not in .env): permission for new files / folders (775, or "keep" = as in the release) and the
# paths never copied or removed (comma-separated bash patterns; --exclude adds more)
NEW_MODE="775"; [ "$NEW_MODE" = "keep" ] && NEW_MODE=""
DEFAULT_EXCLUDES=()
set -f # the patterns must stay patterns while the list is split
IFS=',' read -r -a DEFAULT_EXCLUDES <<< 'ssl,logs,Attachment,Input,Reports,node_modules,.*'
set +f
for i in "${!DEFAULT_EXCLUDES[@]}"; do DEFAULT_EXCLUDES[$i]="$(printf '%s' "${DEFAULT_EXCLUDES[$i]}" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"; done
DEFAULT_EXCLUDES+=("backend/src/config/.env*") # each server's settings and passwords: never copied, never removed
# =============================================================================================

DRY_RUN=0
ASSUME_YES=0
QUIET=0
EXCLUDES=("${DEFAULT_EXCLUDES[@]+"${DEFAULT_EXCLUDES[@]}"}")

usage() { sed -n '2,/^# Exit codes/p' "$0" | sed 's/^# \{0,1\}//'; }
log() { [ "$QUIET" -eq 1 ] || printf '%s\n' "$*"; }
die() { printf 'deploy.sh: %s\n' "$*" >&2; exit 1; }

# ---- arguments ----
ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    -n|--dry-run) DRY_RUN=1 ;;
    -y|--yes) ASSUME_YES=1 ;;
    -q|--quiet) QUIET=1 ;;
    -e|--exclude) [ $# -ge 2 ] || die "--exclude needs a pattern"; EXCLUDES+=("$2"); shift ;;
    --exclude=*) EXCLUDES+=("${1#--exclude=}") ;;
    -h|--help) usage; exit 0 ;;
    --) shift; while [ $# -gt 0 ]; do ARGS+=("$1"); shift; done; break ;;
    -*) die "unknown option: $1 (see --help)" ;;
    *) ARGS+=("$1") ;;
  esac
  shift
done
# No folders on the command line: DEPLOY_SOURCE_DIR / DEPLOY_TARGET_DIR from the .env file
if [ "${#ARGS[@]}" -eq 0 ]; then
  [ -n "$SOURCE_DIR" ] && [ -n "$TARGET_DIR" ] || die "set DEPLOY_SOURCE_DIR and DEPLOY_TARGET_DIR in backend/src/config/$ENV_NAME (or give both folders: deploy.sh SOURCE TARGET)"
  ARGS=("$SOURCE_DIR" "$TARGET_DIR")
fi
[ "${#ARGS[@]}" -eq 2 ] || { usage >&2; exit 1; }

[ -z "$NEW_MODE" ] || [[ $NEW_MODE =~ ^[0-7]{3,4}$ ]] || die "NEW_MODE must be an octal permission like 775, or keep (got '$NEW_MODE')"

# ---- safety checks ----
[ -d "${ARGS[0]}" ] || die "source directory not found: ${ARGS[0]}"
SRC=$(cd "${ARGS[0]}" && pwd -P) || die "cannot open source: ${ARGS[0]}"
if [ ! -d "${ARGS[1]}" ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    log "Target does not exist yet (would be created): ${ARGS[1]}"
    TGT_NEW=1
  else
    mkdir -p -- "${ARGS[1]}" || die "cannot create target: ${ARGS[1]}"
    [ -z "$NEW_MODE" ] || chmod "$NEW_MODE" "$(cd "${ARGS[1]}" && pwd -P)" || die "cannot set permission $NEW_MODE on ${ARGS[1]}"
  fi
fi
if [ "${TGT_NEW:-0}" -eq 1 ]; then
  TGT="${ARGS[1]%/}"
else
  TGT=$(cd "${ARGS[1]}" && pwd -P) || die "cannot open target: ${ARGS[1]}"
fi
case "$TGT" in
  /|/bin|/boot|/dev|/etc|/home|/lib|/lib64|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var|"$HOME")
    die "refusing to use '$TGT' as the target (it would remove files that are not in the source)" ;;
esac
[ "$SRC" != "$TGT" ] || die "source and target are the same directory"
case "$TGT/" in "$SRC"/*) die "target is inside the source: $TGT" ;; esac
case "$SRC/" in "$TGT"/*) die "source is inside the target: $SRC" ;; esac

# ---- helpers ----
# Is the relative path excluded (the path itself, or a directory above it, matches a pattern)?
excluded() {
  local rel=$1 pat part
  [ "${#EXCLUDES[@]}" -gt 0 ] || return 1
  for pat in "${EXCLUDES[@]}"; do
    pat=${pat#./}; pat=${pat%/}
    # shellcheck disable=SC2053
    [[ $rel == $pat ]] && return 0
    part=$rel
    while [[ $part == */* ]]; do
      part=${part%/*}
      [[ $part == $pat ]] && return 0
    done
  done
  return 1
}

# Do the two files differ (type, link target, size or content)?
differs() {
  local a=$1 b=$2
  if [ -L "$a" ] || [ -L "$b" ]; then
    [ -L "$a" ] && [ -L "$b" ] && [ "$(readlink -- "$a")" = "$(readlink -- "$b")" ] && return 1
    return 0
  fi
  [ -f "$b" ] || return 0
  [ "$(wc -c < "$a")" -eq "$(wc -c < "$b")" ] || return 0
  cmp -s -- "$a" "$b" && return 1
  return 0
}

# Permission NEW_MODE on a folder / copied file (not on links)
set_mode() {
  [ -n "$NEW_MODE" ] || return 0
  [ -L "$1" ] && return 0
  chmod "$NEW_MODE" "$1"   # paths are absolute (start with /), so no "--" needed
}

run() { # run a command, or only show it in dry-run mode
  if [ "$DRY_RUN" -eq 1 ]; then return 0; fi
  "$@"
}

DIRS_CREATED=0; FILES_NEW=0; FILES_CHANGED=0; FILES_REMOVED=0; DIRS_REMOVED=0; FAILED=0; SKIPPED=0
PREFIX=""; [ "$DRY_RUN" -eq 1 ] && PREFIX="[dry-run] "

log "Source : $SRC"
log "Target : $TGT"
[ "${#EXCLUDES[@]}" -gt 0 ] && log "Exclude: ${EXCLUDES[*]}"
[ -n "$NEW_MODE" ] && log "Mode   : $NEW_MODE for created folders and copied files"
log ""

# ---- 1. directories: create the ones missing in the target ----
while IFS= read -r -d '' d; do
  rel=${d#"$SRC"/}
  [ "$d" = "$SRC" ] && continue
  if excluded "$rel"; then continue; fi
  if [ ! -d "$TGT/$rel" ]; then
    if [ -e "$TGT/$rel" ] || [ -L "$TGT/$rel" ]; then # a file where the source has a directory
      log "${PREFIX}remove file (now a directory): $rel"
      run rm -f -- "$TGT/$rel" || { FAILED=$((FAILED + 1)); continue; }
      FILES_REMOVED=$((FILES_REMOVED + 1))
    fi
    log "${PREFIX}create dir : $rel/"
    run mkdir -p -- "$TGT/$rel" || { FAILED=$((FAILED + 1)); continue; }
    run set_mode "$TGT/$rel" || { log "  FAILED to set permission on $rel/"; FAILED=$((FAILED + 1)); continue; }
    DIRS_CREATED=$((DIRS_CREATED + 1))
  fi
done < <(find "$SRC" -type d -print0 | sort -z)

# ---- 2. files: copy the new and the changed ones ----
while IFS= read -r -d '' f; do
  rel=${f#"$SRC"/}
  if excluded "$rel"; then SKIPPED=$((SKIPPED + 1)); continue; fi
  t="$TGT/$rel"
  if [ -d "$t" ] && [ ! -L "$t" ]; then # a directory where the source has a file
    log "${PREFIX}remove dir (now a file): $rel/"
    run rm -rf -- "$t" || { FAILED=$((FAILED + 1)); continue; }
    DIRS_REMOVED=$((DIRS_REMOVED + 1))
  fi
  if [ ! -e "$t" ] && [ ! -L "$t" ]; then
    log "${PREFIX}new        : $rel"
    run cp -P -p -- "$f" "$t" || { log "  FAILED to copy $rel"; FAILED=$((FAILED + 1)); continue; }
    run set_mode "$t" || { log "  FAILED to set permission on $rel"; FAILED=$((FAILED + 1)); continue; }
    FILES_NEW=$((FILES_NEW + 1))
  elif differs "$f" "$t"; then
    log "${PREFIX}changed    : $rel"
    if [ "$DRY_RUN" -eq 0 ]; then
      rm -f -- "$t" && cp -P -p -- "$f" "$t" || { log "  FAILED to copy $rel"; FAILED=$((FAILED + 1)); continue; }
      set_mode "$t" || { log "  FAILED to set permission on $rel"; FAILED=$((FAILED + 1)); continue; }
    fi
    FILES_CHANGED=$((FILES_CHANGED + 1))
  fi
done < <(find "$SRC" \( -type f -o -type l \) -print0 | sort -z)

# ---- 3. remove what is in the target but not in the source ----
if [ "${TGT_NEW:-0}" -eq 0 ]; then
  # files and links first
  TO_REMOVE=()
  while IFS= read -r -d '' f; do
    rel=${f#"$TGT"/}
    if excluded "$rel"; then continue; fi
    [ -e "$SRC/$rel" ] || [ -L "$SRC/$rel" ] || TO_REMOVE+=("$rel")
  done < <(find "$TGT" \( -type f -o -type l \) -print0 | sort -z)
  # then directories not in the source (deepest first)
  DIRS_TO_REMOVE=()
  while IFS= read -r -d '' d; do
    [ "$d" = "$TGT" ] && continue
    rel=${d#"$TGT"/}
    if excluded "$rel"; then continue; fi
    [ -d "$SRC/$rel" ] || DIRS_TO_REMOVE+=("$rel")
  done < <(find "$TGT" -depth -type d -print0)

  if [ "${#TO_REMOVE[@]}" -gt 0 ] || [ "${#DIRS_TO_REMOVE[@]}" -gt 0 ]; then
    if [ "$DRY_RUN" -eq 0 ] && [ "$ASSUME_YES" -eq 0 ]; then
      printf '\n%s file(s) and %s director(ies) in the target are not in the source:\n' "${#TO_REMOVE[@]}" "${#DIRS_TO_REMOVE[@]}"
      for x in "${TO_REMOVE[@]+"${TO_REMOVE[@]}"}"; do printf '  %s\n' "$x"; done | head -50
      for x in "${DIRS_TO_REMOVE[@]+"${DIRS_TO_REMOVE[@]}"}"; do printf '  %s/\n' "$x"; done | head -50
      if [ -t 0 ]; then
        printf 'Remove them from %s? [y/N] ' "$TGT"
        read -r answer
      else
        answer=n
        printf 'Not removed (no terminal to confirm; run with -y to remove without asking).\n'
      fi
      case "$answer" in y|Y|yes|YES) ;; *) TO_REMOVE=(); DIRS_TO_REMOVE=(); log "Nothing removed." ;; esac
    fi
    for rel in "${TO_REMOVE[@]+"${TO_REMOVE[@]}"}"; do
      log "${PREFIX}remove     : $rel"
      run rm -f -- "$TGT/$rel" || { FAILED=$((FAILED + 1)); continue; }
      FILES_REMOVED=$((FILES_REMOVED + 1))
    done
    for rel in "${DIRS_TO_REMOVE[@]+"${DIRS_TO_REMOVE[@]}"}"; do
      # only when empty now (an excluded file inside keeps the directory)
      if [ "$DRY_RUN" -eq 1 ] || [ -z "$(ls -A -- "$TGT/$rel" 2>/dev/null)" ]; then
        log "${PREFIX}remove dir : $rel/"
        run rmdir -- "$TGT/$rel" || { FAILED=$((FAILED + 1)); continue; }
        DIRS_REMOVED=$((DIRS_REMOVED + 1))
      fi
    done
  fi
fi

# ---- summary ----
printf '\n%sSummary: %s new file(s), %s changed file(s), %s new dir(s), %s file(s) removed, %s dir(s) removed' \
  "$PREFIX" "$FILES_NEW" "$FILES_CHANGED" "$DIRS_CREATED" "$FILES_REMOVED" "$DIRS_REMOVED"
[ "$SKIPPED" -gt 0 ] && printf ', %s excluded' "$SKIPPED"
[ "$FAILED" -gt 0 ] && printf ', %s FAILED' "$FAILED"
printf '\n'
[ "$DRY_RUN" -eq 1 ] && printf 'Dry run: nothing was changed.\n'
[ "$FAILED" -eq 0 ] || exit 2
exit 0

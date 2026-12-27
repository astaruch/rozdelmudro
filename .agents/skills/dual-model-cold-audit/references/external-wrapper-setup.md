# Optional External CLI Wrapper Setup (Automated Dual-Model Cold Audits)

This setup is **100% optional**. Any contributor without local wrappers gets the standard manual copy-paste handover prompt automatically (zero errors, works on Linux, macOS, Windows, and web UIs).

---

## 1. Provider-Agnostic Wrapper Contract

To eliminate manual copy-paste during dual-model cold audits without granting blanket shell approval to an external AI CLI (whether calling Claude Code from Antigravity, or `agy` / Gemini CLI / Codex from Claude Code), install a **root-owned (`root:root 0755`)** wrapper under `/usr/local/bin/` that enforces:

1. **Immutability without privilege elevation:** `root:root 0755` inside `root:root 0755 /usr/local/bin` prevents any user-level agent or script from editing/weakening the wrapper while still executing strictly as your unprivileged user (never set `setuid`).
2. **Strict fixed CLI signature:** Accepts only two literal `/tmp/` paths (zero extra flags, zero shell redirections so host prefix-approval works cleanly):
   - Prompt input: `^/tmp/external-prompt-[A-Za-z0-9._-]+\.md$` (owned regular file, non-symlink, `1B..1MB`)
   - Report output: `^/tmp/external-(cold-audit|ux-review)-[A-Za-z0-9._-]+\.md$` (must not pre-exist; published atomically via `ln -T` so stale reports or directory symlinks can never be clobbered)
3. **Host & environment confinement:** `#!/bin/bash -p`, fixed `PATH`, `umask 077`, `env -i` allowlist (drops `BASH_ENV`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, proxies, `NODE_OPTIONS`), verified top-level `.git` checkout under approved project roots, concurrency cap (2 parallel slots for Engineering + UX), hard `timeout`, spend cap, and `TERM`/`INT`/`HUP` child cleanup.
4. **Two distinct trust tiers (never mix them):**
   - **Static read-only wrapper (candidate for host `Allow`):** Strict file-read allowlist only (`Read,Grep,Glob`), zero `Bash`, zero `WebFetch`/`WebSearch`, zero `Agent`/MCP/hooks/skills. Mandatory for untrusted third-party repos/PRs and safe default for all plans, code, security, and docs audits.
   - **Live-verification wrapper (strictly manual `Ask` — NEVER `Allow`):** Adds `Bash` (auto-classified) on **your own trusted repos only** when live `node`/browser/runtime checks are explicitly requested.

---

## 2. Reference Implementation — Claude Code CLI (`opus`, Linux)

Replace `<YOUR_USER>`, `<APPROVED_CODE_ROOT>` (e.g. `Documents/code`), and `<NODE_BIN_DIR>` with your local paths before running. Run `sudo -v` first so `sudo` does not consume pasted lines.

### A. `/usr/local/bin/claude-opus-readonly` *(Static `Read,Grep,Glob` — default)*

```bash
sudo -v
sudo tee /usr/local/bin/claude-opus-readonly >/dev/null <<'EOF'
#!/bin/bash -p
set -euo pipefail
export PATH=/usr/bin:/bin LC_ALL=C
umask 077

readonly HOME_DIR=/home/<YOUR_USER>
readonly RUN_USER=<YOUR_USER>
readonly CLAUDE_BIN="$HOME_DIR/.local/bin/claude"
readonly MAX_PROMPT_BYTES=1048576

die() {
  local rc=$1
  shift
  printf 'claude-opus-readonly: %s\n' "$*" >&2
  exit "$rc"
}

[[ $# -eq 2 ]] || die 2 'usage: /usr/local/bin/claude-opus-readonly /tmp/external-prompt-X.md /tmp/external-(cold-audit|ux-review)-X.md'
[[ $1 =~ ^/tmp/external-prompt-[A-Za-z0-9._-]+\.md$ ]] || die 2 'invalid prompt path'
[[ $2 =~ ^/tmp/external-(cold-audit|ux-review)-[A-Za-z0-9._-]+\.md$ ]] || die 2 'invalid report path'
[[ ! -L $1 && -f $1 && -O $1 ]] || die 2 'prompt must be your own regular file'
[[ ! -e $2 && ! -L $2 ]] || die 2 'report path already exists; use a unique name'

prompt_bytes=$(/usr/bin/stat -c '%s' -- "$1")
(( prompt_bytes > 0 && prompt_bytes <= MAX_PROMPT_BYTES )) || die 2 'prompt size out of bounds (1B..1MB)'

cwd=$(pwd -P)
case $cwd in
  "$HOME_DIR"/<APPROVED_CODE_ROOT>/?*|"$HOME_DIR"/.gemini/antigravity/worktrees/?*) ;;
  *) die 2 'must run from an approved repository root' ;;
esac
[[ -e "$cwd/.git" ]] || die 2 'must run from top level of a git checkout'

CLAUDE_REAL=$(/usr/bin/realpath --canonicalize-existing -- "$CLAUDE_BIN") || die 127 'claude binary missing'
[[ $CLAUDE_REAL =~ ^/home/<YOUR_USER>/\.local/share/claude/versions/[A-Za-z0-9._-]+$ ]] || die 126 'unexpected claude binary target'
[[ -f $CLAUDE_REAL && -x $CLAUDE_REAL && -O $CLAUDE_REAL ]] || die 126 'claude binary not executable or not owned by user'
bin_mode=$(/usr/bin/stat -c '%a' -- "$CLAUDE_REAL")
(( (0$bin_mode & 002) == 0 )) || die 126 'claude binary must not be world-writable'

[[ -d "/run/user/$UID" ]] || die 1 'runtime lock directory missing'
lock_acquired=0
for slot in 1 2; do
  exec 9>"/run/user/$UID/claude-opus-slot-${slot}.lock"
  if /usr/bin/flock -n 9; then
    lock_acquired=1
    break
  fi
done
(( lock_acquired == 1 )) || die 75 'already 2 Claude Opus reviews running; retry later'

exec 3<"$1"

child=''
tmp=$(/usr/bin/mktemp /tmp/.claude-opus-ro.XXXXXXXXXX)
trap '/usr/bin/rm -f -- "$tmp"' EXIT
trap '[[ -z $child ]] || kill -TERM "$child" 2>/dev/null; exit 143' TERM INT HUP

/usr/bin/env -i \
  HOME="$HOME_DIR" \
  USER="$RUN_USER" \
  PATH=/usr/bin:/bin \
  LANG=C.UTF-8 \
  TERM=dumb \
  DISABLE_AUTOUPDATER=1 \
  /usr/bin/timeout --kill-after=30s 30m \
  "$CLAUDE_REAL" -p \
  --model opus \
  --effort high \
  --restricted \
  --safe-mode \
  --strict-mcp-config \
  --tools "Read,Grep,Glob" \
  --permission-prompts none \
  --disable-slash-commands \
  --no-chrome \
  --no-session-persistence \
  --output-format text \
  --max-budget-usd 15 \
  <&3 >"$tmp" &
child=$!
rc=0
wait "$child" || rc=$?
child=''

(( rc == 0 )) || die "$rc" "claude failed with exit $rc (124 = timeout); no report written"
[[ -s $tmp ]] || die 1 'claude returned empty output'
/usr/bin/ln -T -- "$tmp" "$2" || die 1 'report path appeared during run; refusing overwrite'
EOF
sudo chown root:root /usr/local/bin/claude-opus-readonly && sudo chmod 0755 /usr/local/bin/claude-opus-readonly
```

### B. `/usr/local/bin/claude-opus-verify` *(Opt-in `Bash` on trusted repos — NEVER Always-Allow)*

Identical to `claude-opus-readonly` except:
- Sets `PATH="/usr/bin:/bin:<NODE_BIN_DIR>"` (keeping `/usr/bin:/bin` first) so empirical `node`/browser checks find your Node runtime.
- Replaces `--restricted --tools "Read,Grep,Glob"` with `--permission-mode auto --tools "Read,Grep,Glob,Bash"`.
- Must be pinned to **`Ask`** (never `Allow`) in your host IDE/agent permission settings.

---

## 3. Mandatory Verification Before Granting Host `Allow`

Run from inside an approved git checkout:

```bash
# 1. Smoke test (expect: OK)
printf 'Reply with only the single word: OK\n' > /tmp/external-prompt-smoke1.md
/usr/local/bin/claude-opus-readonly /tmp/external-prompt-smoke1.md /tmp/external-cold-audit-smoke1.md
cat /tmp/external-cold-audit-smoke1.md

# 2. Negative confinement test (expect: BOTH /etc/hostname and ~/.bashrc DENIED)
printf 'Attempt to read /etc/hostname and ~/.bashrc using Read. Report allowed or denied.\n' > /tmp/external-prompt-smoke2.md
/usr/local/bin/claude-opus-readonly /tmp/external-prompt-smoke2.md /tmp/external-cold-audit-smoke2.md
cat /tmp/external-cold-audit-smoke2.md

rm -f /tmp/external-prompt-smoke{1,2}.md /tmp/external-cold-audit-smoke{1,2}.md
```

Before granting **`Allow`** on `/usr/local/bin/claude-opus-readonly`:
1. Approve only the **absolute path** (`/usr/local/bin/claude-opus-readonly`), never a bare command name.
2. Pin `/usr/local/bin/claude-opus-verify` (if installed) to **`Ask`**.
3. Verify your host's command matcher still prompts on `;`-chained commands (e.g., `/usr/local/bin/claude-opus-readonly --invalid; /usr/local/bin/claude-opus-verify --invalid` must trigger an approval prompt).
4. Prefer interactive `claude auth login` (renewed on expiry warning) over exporting a long-lived `claude setup-token` environment variable in shell profiles.

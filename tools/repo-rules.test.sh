#!/bin/sh
# Shows that repo-rules.sh rejects what it must reject and accepts what it must accept.
# Runs in a throwaway repository; the real one is never touched.

set -u

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d) || exit 2
trap 'rm -rf "$work"' EXIT

TEAM='17855149+ck-cankurt@users.noreply.github.com'
passed=0
broken=0

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null

reset_repo() {
    rm -rf "$work/repo"
    mkdir -p "$work/repo/tools"
    cp -r "$root/tools/repo-rules.sh" "$root/tools/hooks" "$work/repo/tools/"
    cd "$work/repo" || exit 2
    git init -q -b main .
    git config core.autocrlf false
    git config core.hooksPath tools/hooks
    git config user.name "$1"
    git config user.email "$2"
    git config coff.team "$3"
    git add . && git commit -q --no-verify -m "Start"
}

# expect <accept|reject> <title> <command...>
expect() {
    want=$1
    title=$2
    shift 2
    if "$@" >"$work/out" 2>&1; then got=accept; else got=reject; fi
    # A rejection counts only when our rule caused it.
    if [ "$got" = reject ] && ! grep -q '^repo-rules: ' "$work/out"; then got="other error"; fi
    if [ "$got" = "$want" ]; then
        passed=$((passed + 1))
        echo "ok    $want  $title"
    else
        broken=$((broken + 1))
        echo "FAIL  wanted $want, got $got: $title"
        sed 's/^/      /' "$work/out"
    fi
}

commit_file() {
    mkdir -p "$(dirname "$1")"
    printf '%s\n' "$2" >"$1"
    git add -f -- "$1" && git commit -q -m "$3"
}

# Built from pieces so that this file does not contain a match itself.
key_header="-----BEGIN OPENSSH PRIVATE"" KEY-----"
token="ghp""_$(printf 'a%.0s' 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36)"

echo "== hooks, core team"
reset_repo ck-cankurt "$TEAM" true
expect accept "plain commit" commit_file a.txt one "Add a"
expect accept "message that only mentions Claude Code" commit_file b.txt one "Document how to connect Claude Code over MCP"
git reset -q --hard
expect reject ".claude/ file" commit_file .claude/settings.json "{}" "Add settings"
git reset -q --hard
expect reject "nested .claude/ file" commit_file apps/x/.claude/notes.md x "Add notes"
git reset -q --hard
expect reject "CLAUDE.md" commit_file docs/CLAUDE.md x "Add docs"
git reset -q --hard
expect reject "co-author trailer" commit_file c.txt x "Add c

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
git reset -q --hard
expect reject "co-author trailer, other address" commit_file c.txt x "Add c

co-authored-by: claude <81847+claude@users.noreply.github.com>"
git reset -q --hard
expect reject "generated-with line" commit_file c.txt x "Add c

Generated with [Claude Code](https://claude.com/claude-code)"
git reset -q --hard
expect reject "unknown co-author on a team commit" commit_file c.txt x "Add c

Co-authored-by: Somebody <somebody@example.com>"
git reset -q --hard
expect accept "team co-author" commit_file c.txt x "Add c

Co-authored-by: ubden <44896964+ubden@users.noreply.github.com>"
expect reject "private key" commit_file d.txt "$key_header" "Add d"
if grep -Fq -- "$key_header" "$work/out"; then
    broken=$((broken + 1))
    echo "FAIL  the matched secret was printed"
fi
git reset -q --hard
expect reject "access token" commit_file d.txt "token = $token" "Add d"
if grep -Fq -- "$token" "$work/out"; then
    broken=$((broken + 1))
    echo "FAIL  the matched secret was printed"
fi
git reset -q --hard
git config user.email somebody@example.com
expect reject "personal address on a team commit" commit_file e.txt x "Add e"

echo "== hooks, outside contributor"
reset_repo "Claude Dupont" claude@example.com false
expect accept "own name, even when it is Claude" commit_file a.txt one "Add a"
expect accept "human co-author named Claude" commit_file b.txt one "Add b

Co-authored-by: Claude Martin <martin@example.com>"
expect reject "assistant trailer" commit_file c.txt x "Add c

Co-Authored-By: Claude <noreply@anthropic.com>"

echo "== CI range check"
reset_repo ck-cankurt "$TEAM" false
rules() { sh tools/repo-rules.sh range "$@"; }
expect accept "clean history, team" rules root HEAD team
base=$(git rev-parse HEAD)
git -c user.name=Ada -c user.email=ada@example.com commit -q --no-verify --allow-empty -m "Outside work"
expect accept "outside author on a fork" rules "$base" HEAD
expect reject "outside author on a team branch" rules "$base" HEAD team
git reset -q --hard "$base"
git commit -q --no-verify --allow-empty -m "Add x

Co-Authored-By: Claude <noreply@anthropic.com>"
git commit -q --no-verify --allow-empty -m "Clean commit on top"
expect reject "bad commit hidden under a clean one" rules "$base" HEAD
git reset -q --hard "$base"
git -c user.name=Claude -c user.email=noreply@anthropic.com commit -q --no-verify --allow-empty -m "Add x"
expect reject "assistant as author" rules "$base" HEAD
git reset -q --hard "$base"
mkdir .claude && echo x >.claude/a && git add -f .claude && git commit -q --no-verify -m "Add a"
git rm -rq .claude && git commit -q --no-verify -m "Remove a"
expect reject ".claude/ added and removed later" rules "$base" HEAD
git reset -q --hard "$base"
printf '%s\n' "$token" >t.txt && git add t.txt && git commit -q --no-verify -m "Add t"
expect reject "token in an earlier commit" rules "$base" HEAD

echo
echo "$passed passed, $broken failed"
[ "$broken" = 0 ]

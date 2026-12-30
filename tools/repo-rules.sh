#!/bin/sh
# Repository rules, shared by the git hooks and CI.
#
#   repo-rules.sh staged                     check what is about to be committed
#   repo-rules.sh message <file>             check one commit message
#   repo-rules.sh range <base> <head> [team] check every commit in base..head
#                                            (base may be "root" for the full history)
#
# Rules for everyone:
#   1. Assistant files (.claude/, CLAUDE.md) never enter the repository.
#   2. No commit message credits an AI assistant as author or co-author.
#   3. No private key or access token is committed (third_party/ is not scanned).
# Extra rule for the core team ("team", or `git config coff.team true`):
#   4. Author, committer and co-authors are the team's GitHub noreply addresses.
# Outside contributors keep their own name; rule 4 does not apply to them.
#
# Exit codes: 0 rules hold, 1 a rule is broken, 2 the check itself could not run.

set -u

TEAM_EMAILS='17855149+ck-cankurt@users.noreply.github.com
44896964+ubden@users.noreply.github.com'

PATH_RULE='(^|/)(\.claude(/|$)|CLAUDE(\.local)?\.md$)'
# "Claude" is also a real first name, so the name alone is matched only as a product name.
AI_NAME='claude( (code|opus|sonnet|haiku|fable|[0-9])[^<]*)?'
AI_MAIL='@anthropic\.com|\+claude(\[bot\])?@users\.noreply\.github\.com'
CREDIT_RULE="co-authored-by: *$AI_NAME *(<|\$)|co-authored-by:.*($AI_MAIL)|generated (with|by) \\[?claude|claude\\.(com|ai)/(claude-)?code|^claude-session:"
SECRET_RULE='-----BEGIN ([A-Z]+ )*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60}|sk-ant-[A-Za-z0-9_-]{20}|(^|[^A-Za-z0-9])sk-(proj-)?[A-Za-z0-9_-]{40}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{20}|untrusted comment: (rsign|minisign) encrypted secret key'

failed=0

# Prints the problem and returns 1. The checks run inside pipelines, where a
# variable would be lost, so callers collect the result with "|| failed=1".
fail() {
    echo "repo-rules: $1" >&2
    return 1
}

die() {
    echo "repo-rules: $1" >&2
    exit 2
}

is_team_email() {
    printf '%s\n' "$TEAM_EMAILS" | grep -Fxq -- "$1"
}

# stdin: list of paths; $1: where they come from
check_paths() {
    bad=$(grep -Ei -- "$PATH_RULE" || true)
    [ -z "$bad" ] || fail "$1: assistant files must not be committed:
$bad"
}

# stdin: unified diff; $1: where it comes from
# Only the location is printed, never the matched value.
check_secrets() {
    bad=$(awk '
        /^\+\+\+ / { file = substr($0, 7); next }
        /^\+/      { print file ": " $0 }
    ' | grep -E -- "$SECRET_RULE" | sed 's/: +.*//' | sort -u || true)
    [ -z "$bad" ] || fail "$1: looks like a private key or access token in:
$bad"
}

# stdin: commit message; $1: where it comes from; $2: 1 when the team rule applies
check_message() {
    msg=$(cat)
    broken=0
    if printf '%s\n' "$msg" | grep -Eiq -- "$CREDIT_RULE"; then
        fail "$1: the message credits an AI assistant; remove that line" || broken=1
    fi
    if [ "$2" = 1 ]; then
        for mail in $(printf '%s\n' "$msg" | sed -nE 's/^[Cc][Oo]-[Aa][Uu][Tt][Hh][Oo][Rr][Ee][Dd]-[Bb][Yy]:.*<([^>]*)>.*/\1/p'); do
            is_team_email "$mail" || fail "$1: co-author is not a team account" || broken=1
        done
    fi
    return "$broken"
}

command -v git >/dev/null 2>&1 || die "git not found"

team=0
[ "$(git config --bool coff.team 2>/dev/null)" = true ] && team=1

case "${1:-}" in
staged)
    names=$(git diff --cached --name-only --diff-filter=ACMR --no-renames) || die "cannot read the index"
    printf '%s\n' "$names" | check_paths "staged files" || failed=1
    patch=$(git diff --cached --no-color --no-ext-diff --diff-filter=ACMR -U0 -- . ':(exclude)third_party' | tr -d '\000') || die "cannot read the staged diff"
    printf '%s\n' "$patch" | check_secrets "staged files" || failed=1
    if [ "$team" = 1 ]; then
        for who in GIT_AUTHOR_IDENT GIT_COMMITTER_IDENT; do
            mail=$(git var "$who" | sed -E 's/.*<([^>]*)>.*/\1/')
            is_team_email "$mail" || fail "$who is not a team noreply address" || failed=1
        done
    fi
    ;;
message)
    [ -r "${2:-}" ] || die "message file missing"
    # Comment lines and everything under the scissors line are not part of the message.
    sed -e '/^# -* >8 -*$/,$d' -e '/^#/d' "$2" | check_message "commit message" "$team" || failed=1
    ;;
range)
    [ $# -ge 3 ] || die "usage: repo-rules.sh range <base|root> <head> [team]"
    if [ "$2" = root ]; then spec=$3; else spec="$2..$3"; fi
    [ "${4:-}" = team ] && team=1 || team=0
    commits=$(git rev-list "$spec") || die "cannot list commits in $spec"
    count=0
    for c in $commits; do
        count=$((count + 1))
        short=$(git rev-parse --short "$c")
        git diff-tree --root -m -r --no-commit-id --name-only --no-renames --diff-filter=ACMR "$c" | check_paths "$short" || failed=1
        git show --no-color --no-ext-diff --format= -m -U0 "$c" -- . ':(exclude)third_party' | tr -d '\000' | check_secrets "$short" || failed=1
        git show -s --format=%B "$c" | check_message "$short" "$team" || failed=1
        # An assistant is never the author, whoever sends the commit.
        if git show -s --format='%an <%ae>%n%cn <%ce>' "$c" | grep -Eiq -- "$AI_MAIL|^$AI_NAME *<"; then
            fail "$short: the author or committer is an AI assistant" || failed=1
        fi
        if [ "$team" = 1 ]; then
            mail=$(git show -s --format=%ae "$c")
            is_team_email "$mail" || fail "$short: author is not a team noreply address" || failed=1
            mail=$(git show -s --format=%ce "$c")
            # GitHub itself is the committer when a pull request is merged on the site.
            is_team_email "$mail" || [ "$mail" = noreply@github.com ] || fail "$short: committer is not a team noreply address" || failed=1
        fi
    done
    [ "$failed" = 1 ] || echo "repo-rules: $count commit(s) checked, all rules hold"
    ;;
*)
    die "usage: repo-rules.sh staged | message <file> | range <base|root> <head> [team]"
    ;;
esac

exit "$failed"

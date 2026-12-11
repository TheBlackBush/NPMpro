#!/usr/bin/env sh
# Tests wiki-check.js on a small fixture repository: a passing and a failing case for every rule. Run from the
# repository root.
# shellcheck disable=SC2016 # the fixture lines hold literal backticks and a literal ${page}
check="$(pwd)/.github/scripts/wiki-check.js"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
failed=0

base() {
    rm -rf "$dir/r" && mkdir -p "$dir/r/wiki/images" "$dir/r/frontend/translations/help/en" "$dir/r/frontend/src"
    cat > "$dir/r/wiki/Home.md" <<'MD'
# Home

See [Page one](Page-One), [its notes](Page-One#notes-1) and [code](Page-One#cookie_secret-optional).

```yaml
# a comment that is not a heading
url: https://github.com/TheBlackBush/NPMpro/wiki/Missing
```

![x](images/a-light.png)
MD
    cat > "$dir/r/wiki/Page-One.md" <<'MD'
# Page: *One*

```
## Notes
```

## Notes

## Notes

## `COOKIE_SECRET` (optional)

## <a name="x"></a>Bold **and** [linked](Home) title

Back to [the top notes](#notes).
MD
    printf '**[Home](Home)**\n\n<details open>\n<summary><b>Start</b></summary>\n\n- [Page one](Page-One)\n\n</details>\n' > "$dir/r/wiki/_Sidebar.md"
    printf '[GitHub](https://github.com/TheBlackBush/NPMpro)\n' > "$dir/r/wiki/_Footer.md"
    : > "$dir/r/wiki/images/a-light.png"
    printf 'Docs: https://github.com/TheBlackBush/NPMpro/wiki/Page-One#notes.\n' > "$dir/r/README.md"
    printf '# see (https://github.com/TheBlackBush/NPMpro/wiki/Home)\n' > "$dir/r/compose.yaml"
    printf 'Text.\n\nMore in the wiki: Page One (Notes) and Home.\n' > "$dir/r/frontend/translations/help/en/A.md"
}
run() { node "$check" --root "$dir/r" "$@" > "$dir/out" 2>&1; }
good() { name="$1"; shift; if ! run "$@"; then echo "FAIL: refused ($name):"; cat "$dir/out"; failed=1; fi; }
bad() { name="$1"; shift; if run "$@"; then echo "FAIL: accepted ($name)"; failed=1; fi; }
warns() { name="$1"; shift; run "$@"; grep -q '::warning' "$dir/out" || { echo "FAIL: no warning ($name)"; failed=1; }; }

base; good "fixture"
base; echo '[x](Nope)' >> "$dir/r/wiki/Home.md"; bad "missing page"
base; echo '[x](Page-One#nope)' >> "$dir/r/wiki/Home.md"; bad "missing anchor on another page"
base; echo '[x](#nope)' >> "$dir/r/wiki/Page-One.md"; bad "missing same-page anchor"
base; echo '[x](Page-One#notes-2)' >> "$dir/r/wiki/Home.md"; bad "duplicate suffix that does not exist"
base; echo 'https://github.com/TheBlackBush/NPMpro/wiki/Page-One#nope' >> "$dir/r/README.md"; bad "README anchor"
base; mkdir -p "$dir/r/rootfs" && echo 'echo "see https://github.com/TheBlackBush/NPMpro/wiki/Gone for more"' > "$dir/r/rootfs/x.sh"; bad "rootfs page"
base; echo 'More in the wiki: Nowhere.' >> "$dir/r/frontend/translations/help/en/A.md"; bad "help pointer"
base; printf '# Two\n\nText.\n' > "$dir/r/wiki/Two.md"; bad "page not in the sidebar"
base; printf '<details>\n<summary>X</summary>\n- [Page one](Page-One)\n</details>\n' >> "$dir/r/wiki/_Sidebar.md"; bad "summary without a blank line"
base; echo '![y](images/missing.png)' >> "$dir/r/wiki/Home.md"; bad "missing image"
base; printf 'a \342\200\224 b\n' >> "$dir/r/wiki/Home.md"; bad "em dash"
base; awk 'BEGIN { for (i = 0; i < 1900; i++) printf "word "; print "" }' >> "$dir/r/wiki/Page-One.md"; warns "1800 words"; good "1800 words is no error"
base; awk 'BEGIN { for (i = 0; i < 2600; i++) printf "word "; print "" }' >> "$dir/r/wiki/Page-One.md"; good "2600 words without strict"; bad "2600 words strict" --strict-size
base; { echo '<!-- wiki-check: long -->'; cat "$dir/r/wiki/Page-One.md"; awk 'BEGIN { for (i = 0; i < 2600; i++) printf "word "; print "" }'; } > "$dir/r/p" && mv "$dir/r/p" "$dir/r/wiki/Page-One.md"; good "long marker" --strict-size

# every file group that is scanned for wiki links
base; echo 'https://github.com/TheBlackBush/NPMpro/wiki/Gone' >> "$dir/r/compose.yaml"; bad "compose page"
base; echo '<description>https://github.com/TheBlackBush/NPMpro/wiki/Gone</description>' > "$dir/r/unraid-npmpro.xml"; bad "unraid template page"
base; mkdir -p "$dir/r/backend" && echo '// https://github.com/TheBlackBush/NPMpro/wiki/Gone' > "$dir/r/backend/x.js"; bad "backend page"
base; echo 'const u = "https://github.com/TheBlackBush/NPMpro/wiki/Gone#x";' > "$dir/r/frontend/src/x.jsx"; bad "frontend page"
base; echo 'const u = "https://github.com/TheBlackBush/NPMpro/wiki/Page-One#notes-1";' > "$dir/r/frontend/src/x.jsx"; good "frontend page that exists"

# anchors written as HTML
base; printf '<a name="foo"></a>\n<a id="bar"></a>\n' >> "$dir/r/wiki/Page-One.md"; printf '[a](Page-One#foo) [b](Page-One#bar)\n' >> "$dir/r/wiki/Home.md"; good "a name and a id anchors"
base; printf '<a name="foo"></a>\n' >> "$dir/r/wiki/Page-One.md"; echo '[a](Page-One#baz)' >> "$dir/r/wiki/Home.md"; bad "html anchor missing"

# images from src and srcset
base; echo '<img src="images/a-light.png">' >> "$dir/r/wiki/Home.md"; good "img src"
base; echo '<img src="images/missing.png">' >> "$dir/r/wiki/Home.md"; bad "img src missing"
base; echo '<img srcset="images/a-light.png 1x, images/a-light.png 2x">' >> "$dir/r/wiki/Home.md"; good "img srcset"
base; echo '<img srcset="images/a-light.png 1x, images/missing.png 2x">' >> "$dir/r/wiki/Home.md"; bad "img srcset missing"

# link forms
base; echo '[x](Page-One.md)' >> "$dir/r/wiki/Home.md"; bad "unknown link form"
base; echo '[x](tel:+123456)' >> "$dir/r/wiki/Home.md"; good "tel link"
base; echo "[x](mailto:a@example.com)" >> "$dir/r/wiki/Home.md"; good "mailto link"
base; printf '**[Home](Home)**\n\n- [Page one](https://github.com/TheBlackBush/NPMpro/wiki/Page-One)\n' > "$dir/r/wiki/_Sidebar.md"; good "sidebar full URL"
base; : > "$dir/r/wiki/images/a-light(1).png"; echo '![z](images/a-light(1).png)' >> "$dir/r/wiki/Home.md"; good "parentheses in a target"
base; echo '![z](images/b(1).png)' >> "$dir/r/wiki/Home.md"; bad "parentheses in a missing target"

# code that hides links
base; printf '~~~\n[x](Nope)\n~~~\n' >> "$dir/r/wiki/Home.md"; good "tilde fence"
base; printf '%s\n' "Write \`[x](Nope)\` in markdown." >> "$dir/r/wiki/Home.md"; good "link in inline code"

# headings: fenced lines are no headings, markup is removed before the slug, at most 3 spaces of indent
base; echo '[x](Home#a-comment-that-is-not-a-heading)' >> "$dir/r/wiki/Page-One.md"; bad "fenced comment is no heading"
base; echo '[x](Page-One#bold-and-linked-title)' >> "$dir/r/wiki/Home.md"; good "html, bold and link removed from a heading"
base; printf '\n    ## Indented\n' >> "$dir/r/wiki/Page-One.md"; echo '[x](Page-One#indented)' >> "$dir/r/wiki/Home.md"; bad "indented code is no heading"

# help pointers: the H1 title (markup removed) and the ", " separator
base; echo 'More in the wiki: Page: One, Home.' >> "$dir/r/frontend/translations/help/en/A.md"; good "help pointer H1 title and comma"
base; echo 'More in the wiki: Page: One, Nowhere.' >> "$dir/r/frontend/translations/help/en/A.md"; bad "help pointer comma and a missing page"

# fences close only on the same character, at least as long, without an info string
base; printf '```\n~~~\n[x](Nope)\n```\n' >> "$dir/r/wiki/Home.md"; good "tilde line inside a backtick fence"
base; printf '````\n```\n[x](Nope)\n````\n' >> "$dir/r/wiki/Home.md"; good "shorter fence inside a longer one"
base; printf '```\n```yaml\n[x](Nope)\n```\n' >> "$dir/r/wiki/Home.md"; good "fence with an info string does not close"

# link titles in every CommonMark form
base; echo "[x](Nope 'title')" >> "$dir/r/wiki/Home.md"; bad "single-quoted title"
base; echo '[x](Nope (title))' >> "$dir/r/wiki/Home.md"; bad "parenthesised title"
base; echo '[x](Nope "title")' >> "$dir/r/wiki/Home.md"; bad "double-quoted title"
base; echo "[x](Page-One#notes-1 'title') [y](Page-One (t)) [z](Home \"t\")" >> "$dir/r/wiki/Home.md"; good "titles on existing targets"

# wiki URLs end at characters that cannot be part of a page name
base; printf '%s\n' 'Use `https://github.com/TheBlackBush/NPMpro/wiki/Home` here.' >> "$dir/r/README.md"; good "URL in inline code"
base; printf '%s\n' 'Use `https://github.com/TheBlackBush/NPMpro/wiki/Home` here.' >> "$dir/r/wiki/Home.md"; good "URL in inline code in the wiki"
base; printf '%s\n' 'Use `https://github.com/TheBlackBush/NPMpro/wiki/Gone` here.' >> "$dir/r/README.md"; bad "missing page in inline code"
base; echo '**[x](https://github.com/TheBlackBush/NPMpro/wiki/Page-One)** and **https://github.com/TheBlackBush/NPMpro/wiki/Home**' >> "$dir/r/README.md"; good "URL in bold"
base; echo '[https://github.com/TheBlackBush/NPMpro/wiki/Home](https://github.com/TheBlackBush/NPMpro/wiki/Home)' >> "$dir/r/README.md"; good "URL as link text"
base; printf '%s\n' 'const u = `https://github.com/TheBlackBush/NPMpro/wiki/${page}`;' > "$dir/r/frontend/src/x.js"; good "template literal placeholder"
base; echo 'See https://github.com/TheBlackBush/NPMpro/wiki/Home. Or https://github.com/TheBlackBush/NPMpro/wiki/Page-One, then' >> "$dir/r/README.md"; good "punctuation after a page"

# files that are not scanned: binaries and files over 1 MB
base; mkdir -p "$dir/r/backend" && printf '\000https://github.com/TheBlackBush/NPMpro/wiki/Gone\n' > "$dir/r/backend/b.bin"; good "binary file skipped"
base; mkdir -p "$dir/r/backend" && { echo 'https://github.com/TheBlackBush/NPMpro/wiki/Gone'; awk 'BEGIN { for (i = 0; i < 1100; i++) { for (j = 0; j < 1000; j++) printf "a"; print "" } }'; } > "$dir/r/backend/big.txt"; good "file over 1 MB skipped"

# em dash in the README
base; printf 'a \342\200\224 b\n' >> "$dir/r/README.md"; bad "em dash in the README"

# a link to a slug that several headings share is ambiguous: a warning, no error
base; run; grep -q 'wiki/Home.md.*ambiguous' "$dir/out" && { echo "FAIL: ambiguity warned for a link to a unique slug"; failed=1; }
base; echo '[x](Page-One#notes)' >> "$dir/r/wiki/Home.md"; good "ambiguous anchor is no error"; grep -q 'wiki/Home.md.*ambiguous' "$dir/out" || { echo "FAIL: no ambiguity warning"; failed=1; }
base; echo '[x](#notes)' >> "$dir/r/wiki/Page-One.md"; run; grep -q 'wiki/Page-One.md.*ambiguous' "$dir/out" || { echo "FAIL: no ambiguity warning (same page)"; failed=1; }
base; echo 'https://github.com/TheBlackBush/NPMpro/wiki/Page-One#notes' >> "$dir/r/compose.yaml"; run; grep -q 'compose.yaml.*ambiguous' "$dir/out" || { echo "FAIL: no ambiguity warning (URL)"; failed=1; }

[ "$failed" = 0 ] && echo "wiki-check.test.sh: all cases pass"
exit "$failed"

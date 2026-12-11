#!/usr/bin/env sh
# Tests wiki-check.js on a small fixture repository: a passing and a failing case for every rule. Run from the
# repository root.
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
# Page: One

## Notes

## Notes

## `COOKIE_SECRET` (optional)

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

# em dash in the README
base; printf 'a \342\200\224 b\n' >> "$dir/r/README.md"; bad "em dash in the README"

# a link to a slug that several headings share is ambiguous: a warning, no error
base; run; grep -q 'wiki/Home.md.*ambiguous' "$dir/out" && { echo "FAIL: ambiguity warned for a link to a unique slug"; failed=1; }
base; echo '[x](Page-One#notes)' >> "$dir/r/wiki/Home.md"; good "ambiguous anchor is no error"; grep -q 'wiki/Home.md.*ambiguous' "$dir/out" || { echo "FAIL: no ambiguity warning"; failed=1; }
base; echo '[x](#notes)' >> "$dir/r/wiki/Page-One.md"; run; grep -q 'wiki/Page-One.md.*ambiguous' "$dir/out" || { echo "FAIL: no ambiguity warning (same page)"; failed=1; }
base; echo 'https://github.com/TheBlackBush/NPMpro/wiki/Page-One#notes' >> "$dir/r/compose.yaml"; run; grep -q 'compose.yaml.*ambiguous' "$dir/out" || { echo "FAIL: no ambiguity warning (URL)"; failed=1; }

[ "$failed" = 0 ] && echo "wiki-check.test.sh: all cases pass"
exit "$failed"

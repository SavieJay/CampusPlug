# Fonts for generated share cards

`NotoSans-Regular.subset.ttf` and `NotoSans-Bold.subset.ttf` are Noto Sans (SIL Open Font License 1.1, see
`OFL-NotoSans.txt`), subset to Basic Latin, Latin-1, common punctuation, ™ and the naira sign (₦, U+20A6).
The font bundled with `next/og` has no ₦, so share cards would show a blank box instead of the currency.

Rebuilt with:

    pyftsubset NotoSans_700Bold.ttf --unicodes="U+0020-007E,U+00A0-00FF,U+2010-2027,U+2030-203A,U+20A6,U+2122" \
      --layout-features='kern,liga' --output-file=NotoSans-Bold.subset.ttf

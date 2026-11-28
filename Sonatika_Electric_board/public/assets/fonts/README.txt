Put your own font files in this folder.

1. Copy the files here, for example:
     MyDisplayFont-Bold.woff2      (headlines)
     MyBodyFont-Regular.woff2      (body text)
     MyBodyFont-SemiBold.woff2     (labels and buttons)
   woff2 is the important one; .woff is an optional extra for very old browsers.

2. Open public/css/typography.css:
     - remove the /* and */ around the @font-face blocks (section 1)
     - change the file names in the url(...) lines to match your files
     - change "MyDisplayFont" / "MyBodyFont" to your font names, both in the
       @font-face blocks and in the "FILL IN: MY FONTS" lines (section 2)

Tamil and Arabic text automatically fall back to Noto Sans Tamil and
Noto Sans Arabic / Noto Kufi Arabic, so you only need Latin fonts here.

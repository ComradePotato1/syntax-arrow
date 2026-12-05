"""Build the preview's four-symbol MnSymbol subsets (requires fonttools + brotli).

Usage: python tools/build-feature-fonts.py /path/to/MnSymbol/otf
The source MnSymbol distribution, including its fonts, is public domain.
"""
from pathlib import Path
import sys
from fontTools import subset
from fontTools.ttLib import TTFont

source = Path(sys.argv[1])
destination = Path(__file__).resolve().parents[1] / 'fonts'
for size in (6, 8, 10):
    font = TTFont(source / f'MnSymbol{size}.otf')
    # The preview spells \bullet as U+2022; TeX uses MnSymbol's blackcircle.
    for table in font['cmap'].tables:
        if table.isUnicode():
            table.cmap[0x2022] = 'blackcircle'
    options = subset.Options()
    options.layout_features = []
    options.recalc_timestamp = False
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=[ord(char) for char in '•+⋆∧'])
    subsetter.subset(font)
    font.flavor = 'woff2'
    font.save(destination / f'MnSymbol{size}-features.woff2')

import { buildPreset } from '../js/presets.js';
import { makeToken, makeLine, makeConnector, makeSpanAnnotation } from '../js/state.js';
import { generateArrowLatex } from '../js/latex-gen.js';
import { parseForestAst, flattenForestToArrowState } from '../js/forest-flatten.js';

const passed = [];
const failed = [];
const snippets = {};

function assert(cond, msg) {
  if (cond) passed.push(msg);
  else failed.push(msg);
}

// 1. Test all lined presets generate valid inner \ex...\xe code without \ex/\xe or \pic{mvt...} or \begingl
const presetKeys = ['blank_lined', 'ex7', 'ex8', 'ex9', 'ex10', 'agree_stacked'];
for (const k of presetKeys) {
  const st = buildPreset(k);
  const latex = generateArrowLatex(st);
  snippets[`preset_${k}`] = latex;

  assert(!/\\ex\b/.test(latex) && !/\\xe\b/.test(latex), `${k}: must not contain \\ex or \\xe`);
  assert(!/\\pic\s*\{mvt/.test(latex), `${k}: must never use \\pic {mvt...} macro`);
  assert(!/\\begingl/.test(latex), `${k}: glossing removed, must not emit \\begingl`);
  assert(!/\\documentclass/.test(latex), `${k}: must not contain \\documentclass`);
}

// 2. Verify Ex (7), (8), (9), (10) manual draw structures
assert(snippets.preset_ex7.includes('\\draw [mvt] (b.south) -- ++(0, -\\ArrowHeight) -| (a.south);'), 'ex7 uses manual \\draw [mvt]');
assert(snippets.preset_ex7.includes('\\vspace{\\BelowArrowSkip}'), 'ex7 includes \\BelowArrowSkip');
assert(snippets.preset_ex8.includes('\\draw [mvt] (b.north) -- ++(0, \\ArrowHeight) -| (a.north);'), 'ex8 uses manual \\draw [mvt] above');
assert(!snippets.preset_ex8.includes('\\AboveArrowSkip'), 'ex8 does not emit \\AboveArrowSkip inside \\ex...\\xe');
assert(snippets.preset_ex9.includes('node [arrow-label] {foo}'), 'ex9 uses manual draw with arrow-label');
assert(snippets.preset_ex10.includes('\\draw [binding] (b.south) -- ++(0, -\\ArrowHeight) -| (a.south);'), 'ex10 uses manual [binding]');

// 3. Test forest flattening with parent hierarchy (\lb{Parent}{...}) and linear subscript features
const forestEx11 = `\\begin{forest}
  [TP
    [D\\\\I]
    [\\xbar{T}, name=Tbar
      [T\\\\have\\\\\\smf{v}\\\\\\mf{d}]
      [VP
        [V\\\\drawn\\\\\\smf{d}]
        [DP
          [D\\\\a\\\\\\smf{n}]
          [N\\\\tree]
        ]
      ]
    ]
  ]
  \\pic {proj-feature={Tbar}{\\smf{d}}};
\\end{forest}`;

const ast11 = parseForestAst(forestEx11);
const flat11 = flattenForestToArrowState(ast11, { outputFormat: 'lb', bracketTerminals: true, includeFeatures: true });
const flat11Latex = generateArrowLatex(flat11);
snippets.flat_ex11_lb = flat11Latex;
assert(flat11Latex.includes('\\lb{TP}{\\lb{D}{I}'), 'flat_ex11_lb keeps TP and D parents');
assert(flat11Latex.includes('have\\textsubscript{\\mf{v}\\ja}\\textsubscript{\\mf{d}}'), 'flat_ex11_lb emits each leaf feature as a separate subscript token');
assert(flat11Latex.includes('\\lb{\\xbar{T}}{') && flat11Latex.includes('}\\textsubscript{\\mf{d}\\ja}'), 'flat_ex11_lb emits proj-feature as separate subscript token');
assert(flat11Latex.includes('\\lb{VP}{\\lb{V}{drawn\\textsubscript{\\mf{d}\\ja}} \\lb{DP}{\\lb{D}{a\\textsubscript{\\mf{n}\\ja}} \\lb{N}{tree}}}'), 'flat_ex11_lb preserves full VP/DP/D/N hierarchy');

// 4. Test forest flattening with movement arrow (Ex 13 Affix Hopping)
const forestEx13 = `\\begin{forest}
  [CP, for tree={s sep=0.5em}
    [C\\\\$\\emptyset$]
    [TP
      [DP [D\\\\the] [N\\\\cat]]
      [\\xbar{T}
        [T\\\\\\past\\\\\\shf{aux}\\\\\\shf{neg}, name=T]
        [VP [V\\\\think, name=V] [CP [C\\\\that] [TP [DP [D\\\\the] [N\\\\dog]] [\\xbar{T} [T\\\\should] [VP [V\\\\stay]]]]]]
      ]
    ]
  ]
  \\draw [->, mvt, dashed] (T.south) -- ++(0, -2em) -| (V.south) node [pos=0.25, font=\\itshape, below] {Affix Hopping};
\\end{forest}`;

const ast13 = parseForestAst(forestEx13);
const flat13 = flattenForestToArrowState(ast13, { outputFormat: 'lb', bracketTerminals: true, preserveArrows: true, includeFeatures: true });
const flat13Latex = generateArrowLatex(flat13);
snippets.flat_ex13_lb = flat13Latex;
assert(flat13Latex.includes('\\tkn{T}{\\past}\\textsubscript{\\hf{aux}\\ja}\\textsubscript{\\hf{neg}\\ja}'), 'flat_ex13 preserves T node and separate subscript feature tokens');
assert(flat13Latex.includes('\\tkn{V}{think}'), 'flat_ex13 preserves V node');
assert(flat13Latex.includes('\\draw [mvt, dashed] (T.south)'), 'flat_ex13 preserves manual dashed mvt arrow');
assert(flat13Latex.includes('Affix Hopping'), 'flat_ex13 preserves arrow label');
assert(flat13Latex.includes('\\lb{DP}{\\lb{D}{the} \\lb{N}{dog}}'), 'flat_ex13 keeps nested parent hierarchy');

// 5. Test stacked focus + flat underline spans never overwrite each other
const stSpans = buildPreset('blank_lined');
const toks = stSpans.lines[0].tokens;
stSpans.annotations.push(
  makeSpanAnnotation(toks[0].id, toks[2].id, { kind: 'focus', color: 'blue' }),
  makeSpanAnnotation(toks[1].id, toks[4].id, { kind: 'underline', color: 'red' }),
  makeSpanAnnotation(toks[0].id, toks[1].id, { kind: 'focus', color: 'teal' })
);
const spanLatex = generateArrowLatex(stSpans);
snippets.stacked_spans = spanLatex;
assert(spanLatex.includes('\\draw [focus, blue]'), 'first focus on track 0');
assert(spanLatex.includes('[yshift=-2.15ex]'), 'overlapping flat underline staggered to track 1');
assert(spanLatex.includes('transform canvas={yshift=-3.7ex}'), 'third overlapping focus staggered to track 2');

// 6. Test X-shift fine-tune generation
const xShiftState = buildPreset('ex7');
xShiftState.connectors[0].fromXShift = -0.3;
xShiftState.connectors[0].toXShift = 0.4;
const xShiftLatex = generateArrowLatex(xShiftState);
snippets.xshift_ex = xShiftLatex;
assert(xShiftLatex.includes('([xshift=-0.3em]b.south)'), `fromXShift emitted (got: ${xShiftLatex})`);
assert(xShiftLatex.includes('([xshift=0.4em]a.south)'), `toXShift emitted (got: ${xShiftLatex})`);

// 7. Test separate subscript feature token + arrow targeting a feature node directly
const subState = buildPreset('blank_lined');
const fTok1 = makeToken('\\mf{v}\\ja', { subscript: true, name: 'f1' });
const fTok2 = makeToken('\\mf{d}', { subscript: true, name: 'f2' });
subState.lines = [makeLine([
  makeToken('have', { name: 'w1' }),
  fTok1,
  makeToken('drawn', { name: 'w2' }),
  fTok2,
])];
subState.connectors = [makeConnector(fTok1.id, fTok2.id, {
  stylePreset: 'agree',
  direction: 'below',
  linePattern: 'dashed',
  color: 'blue',
})];
const quickSubLatex = generateArrowLatex(subState);
snippets.quick_feat_sub = quickSubLatex;
assert(quickSubLatex.includes('\\tkn{w1}{have}\\tkn{f1}{\\textsubscript{\\mf{v}\\ja}} \\tkn{w2}{drawn}\\tkn{f2}{\\textsubscript{\\mf{d}}}'), `quick_feat_sub omits spaces only before subscript tokens (got: ${quickSubLatex})`);
assert(quickSubLatex.includes('\\draw [mvt, dashed, blue] (f1.south)'), `quick_feat_sub draws arrow between subscript feature nodes (got: ${quickSubLatex})`);

print(JSON.stringify({ passed, failed, snippets }));

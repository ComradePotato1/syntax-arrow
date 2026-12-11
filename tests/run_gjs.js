import { buildPreset } from '../js/presets.js';
import {
  makeToken,
  makeLbOpen,
  makeLbClose,
  makeLine,
  makeConnector,
  makeSpanAnnotation,
  findMatchingBracketId,
  removeTokensWithMatchingBrackets,
  repairMissingTokenIds,
  findToken,
} from '../js/state.js?v=20261201c';
import { generateArrowLatex } from '../js/latex-gen.js';
import { parseForestAst, flattenForestToArrowState } from '../js/forest-flatten.js';
import { parseLinedLatexToArrowState } from '../js/latex-import.js';
import { featureStack, featureLineLayout, subscriptLoweringPt, parseStackRow } from '../js/feature-stack.js';
import Gio from 'gi://Gio';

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
assert(snippets.preset_ex10.includes('\\draw [*-*, rounded corners=1pt, semithick] (b.south) -- ++(0, -\\ArrowHeight) -| (a.south);'), 'ex10 uses native filled-circle endpoints');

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
assert(spanLatex.includes('yshift=-2.15ex]'), 'overlapping flat underline staggered to track 1');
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

// 8. Test direct lined LaTeX import (part inside \ex ... \xe, and wrapped \ex...\xe)
const directInnerLatex = `\\ljudge{*} $[_\\text{TP}\\,$\\tkn{dp}{the cat} \\lb{T}{\\tkn{w1}{did}\\textsubscript{\\mf{v}\\ja}} \\tkn{t1}{\\gap}$\\,]$ \\\\[1.2ex]
$[\\textsubscript{\\xbar{C}}]$ % ignore inline or regular words
`;
const directFull = `\\ex
\\ljudge{*} $[_\\text{TP}\\,$\\tkn{dp}{\\primary{What}} did \\tkn{w1}{you} buy\\textsubscript{\\mf{d}} \\tkn{t1}{\\gap}$\\,]$ \\\\[1.2ex]
$[_\\text{VP}\\,$\\st{read} $\\ldots$ \\tkn{b}{this}$\\,]$
%
\\begin{tikzbracket}
    \\draw [mvt, blue] ([xshift=-0.2em]t1.south) -- ++(0, -\\ArrowHeight) -| ([xshift=0.3em]dp.south)
        node [arrow-label] {wh-mvt};
    \\draw [binding, dashed] (b.north) to[out=70, in=110, looseness=1.2] node [pos=0.5, font=\\itshape\\small, below] {agree} (w1.north);
    \\draw [focus, red] (w1.south west) -- (t1.south east);
\\end{tikzbracket}
\\vspace{\\BelowArrowSkip}
\\xe`;
const importedDirect = parseLinedLatexToArrowState(directFull);
const reExportedDirect = generateArrowLatex(importedDirect);
snippets.direct_lined_import = reExportedDirect;
assert(importedDirect.lines.length === 2, `direct_lined_import parsed 2 lines (got ${importedDirect.lines.length})`);
assert(importedDirect.lines[0].judgment === '*', 'direct_lined_import keeps line judgment *');
assert(importedDirect.lines[0].spaceAfter === '1.2ex', 'direct_lined_import keeps custom spaceAfter');
assert(importedDirect.lines[0].tokens.some((t) => t.kind === 'lb-open' && t.text === 'TP'), 'direct_lined_import parses $[_\\text{TP}\\,$ as lb-open');
assert(importedDirect.lines[0].tokens.some((t) => t.text === '\\mf{d}' && t.subscript === true), 'direct_lined_import separates trailing \\textsubscript{\\mf{d}}');
assert(importedDirect.connectors.length === 2, `direct_lined_import parses 2 connectors (got ${importedDirect.connectors.length})`);
assert(importedDirect.connectors[0].fromXShift === -0.2 && importedDirect.connectors[0].toXShift === 0.3, 'direct_lined_import preserves xshift');
assert(importedDirect.connectors[0].label === 'wh-mvt', 'direct_lined_import preserves arrow-label');
assert(importedDirect.connectors[1].routing === 'curved' && importedDirect.connectors[1].outAngle === 70, 'direct_lined_import preserves curved connector angles');
assert(importedDirect.annotations.length === 1 && importedDirect.annotations[0].kind === 'focus', 'direct_lined_import preserves focus span');
assert(reExportedDirect.includes('\\draw [mvt, blue]') && reExportedDirect.includes('\\draw [focus, red]'), 'direct_lined_import re-exports valid tikzbracket LaTeX');

// Also verify \pic import converts into manual \draw on export
const picInput = `X $\\ldots$ \\tkn{a}{Y} $\\ldots$ Z $\\ldots$ \\tkn{b}{\\gap}
%
\\begin{tikzbracket}
    \\pic {mvt-label={b}{a}{foo}};
\\end{tikzbracket}
\\vspace{\\BelowArrowSkip}`;
const picImported = parseLinedLatexToArrowState(picInput);
const picReExported = generateArrowLatex(picImported);
snippets.direct_pic_import = picReExported;
assert(!picReExported.includes('\\pic') && picReExported.includes('\\draw [mvt] (b.south)'), 'direct_pic_import converts \\pic to manual \\draw');

// 9. Test matching bracket detection & atomic bracket pair removal
const openTP = makeLbOpen('TP');
const openDP = makeLbOpen('DP');
const wCat = makeToken('cat');
const closeDP = makeLbClose();
const closeTP = makeLbClose();
const brState = {
  judgment: '',
  belowSkipMode: 'auto',
  belowSkipCustom: '2.75ex',
  lines: [makeLine([openTP, openDP, wCat, closeDP, closeTP])],
  connectors: [],
  annotations: [],
  callouts: [],
};
assert(findMatchingBracketId(brState.lines[0].tokens, openTP.id) === closeTP.id, 'findMatchingBracketId matches outer lb-open to outer lb-close');
assert(findMatchingBracketId(brState.lines[0].tokens, closeDP.id) === openDP.id, 'findMatchingBracketId matches inner lb-close to inner lb-open');
assert(findMatchingBracketId(brState.lines[0].tokens, wCat.id) === null, 'findMatchingBracketId returns null for non-bracket token');

// Deleting outer lb-close also deletes outer lb-open, leaving valid inner DP bracket
removeTokensWithMatchingBrackets(brState, [closeTP.id]);
const afterOuterDel = generateArrowLatex(brState);
snippets.bracket_pair_del = afterOuterDel;
assert(brState.lines[0].tokens.length === 3 && brState.lines[0].tokens[0].id === openDP.id && brState.lines[0].tokens[2].id === closeDP.id, 'deleting outer lb-close removes both outer brackets');
assert(afterOuterDel === '\\lb{DP}{cat}', `remaining inner bracket exports cleanly (got: ${afterOuterDel})`);

// Deleting inner lb-open removes inner lb-close too
removeTokensWithMatchingBrackets(brState, [openDP.id]);
assert(brState.lines[0].tokens.length === 1 && brState.lines[0].tokens[0].id === wCat.id, 'deleting inner lb-open removes inner lb-close too');

// Duplicated tokens must remain addressable after creation and JSON persistence.
const original = makeToken('word', { name: 'original', bold: true, subscript: true });
const duplicates = Array.from({ length: 3 }, () => makeToken(original.text, { ...original, id: undefined, name: '' }));
const duplicateState = {
  lines: [makeLine([original, ...duplicates])],
  connectors: [makeConnector(original.id, duplicates[0].id)],
  annotations: [],
  callouts: [],
};
assert(new Set([original, ...duplicates].map((token) => token.id)).size === 4 && duplicates.every((token) => Boolean(token.id)), 'duplicates receive distinct nonempty IDs');
assert(duplicates.every((token) => token.bold && token.subscript && token.name === ''), 'duplicates preserve formatting and clear the TikZ name');
assert(duplicates.every((token) => findToken(duplicateState, token.id) === token), 'duplicates can be found by their rendered selection IDs');
const restoredDuplicates = JSON.parse(JSON.stringify(duplicateState));
assert(duplicates.every((token) => findToken(restoredDuplicates, token.id)?.text === original.text), 'duplicate IDs survive saving and reloading');

const legacyDuplicate = { ...original, id: undefined, name: '' };
const anotherLegacyDuplicate = { ...original, id: null, name: '' };
const legacyState = JSON.parse(JSON.stringify({
  ...duplicateState,
  lines: [makeLine([original, duplicates[0], legacyDuplicate, anotherLegacyDuplicate])],
}));
const preservedConnector = JSON.stringify(legacyState.connectors);
repairMissingTokenIds(legacyState);
const repairedTokens = legacyState.lines[0].tokens;
assert(repairedTokens[0].id === original.id && repairedTokens[1].id === duplicates[0].id && new Set(repairedTokens.map((token) => token.id)).size === 4, 'repair restores unique IDs to previously saved broken duplicates');
assert(repairedTokens.every((token) => findToken(legacyState, token.id) === token), 'repaired duplicates can be selected by ID');
assert(JSON.stringify(legacyState.connectors) === preservedConnector && repairedTokens[1].bold && repairedTokens[2].text === original.text, 'repair preserves existing IDs, arrow references, content, and formatting');
const repairedSnapshot = JSON.stringify(legacyState);
repairMissingTokenIds(legacyState);
assert(JSON.stringify(legacyState) === repairedSnapshot, 'repair is stable across repeated loads');

const boxedWord = makeToken('word', { name: 'word' });
const boxedFeature = makeToken('\\mf{case}', { name: 'feature', subscript: true });
const annotationState = {
  lines: [makeLine([boxedWord, boxedFeature])],
  connectors: [], annotations: [
    makeSpanAnnotation(boxedWord.id, boxedWord.id, { kind: 'box', boxStyle: 'solid' }),
    makeSpanAnnotation(boxedFeature.id, boxedFeature.id, { kind: 'box', roundedCorners: false }),
    makeSpanAnnotation(boxedWord.id, boxedFeature.id, { kind: 'underline' }),
  ], callouts: [],
};
const annotationLatex = generateArrowLatex(annotationState);
snippets.annotation_padding = annotationLatex;
assert(annotationLatex.includes('xshift={-0.5ex-2pt}') && annotationLatex.includes('xshift=2pt'), 'annotations extend beyond both visible word edges');
assert(annotationLatex.includes('rounded corners=2pt') && annotationLatex.includes('sharp corners'), 'highlight boxes export rounded and square corner choices');
assert(annotationLatex.includes('yshift=-3.4126pt') && annotationLatex.includes('yshift=-2.2321pt'), 'subscript highlight boxes use smaller vertical bounds');
const importedBoxes = parseLinedLatexToArrowState(annotationLatex).annotations.filter((annotation) => annotation.kind === 'box');
assert(importedBoxes.length === 2 && importedBoxes[0].roundedCorners && !importedBoxes[1].roundedCorners, 'highlight box corner choices survive LaTeX re-import');
assert((annotationLatex.match(/\\hspace\*\{4pt\}/g) || []).length === 2, 'subscript-only boxes reserve 4pt on both outside edges');
const importedAnnotationState = parseLinedLatexToArrowState(annotationLatex);
assert(importedAnnotationState.lines[0].tokens.length === 2 && (generateArrowLatex(importedAnnotationState).match(/\\hspace\*\{4pt\}/g) || []).length === 2, 'box clearance survives import without becoming text or accumulating');
const withoutBoxes = { ...annotationState, annotations: annotationState.annotations.filter((annotation) => annotation.kind !== 'box') };
assert(!generateArrowLatex(withoutBoxes).includes('\\hspace*'), 'unboxed subscripts retain their original spacing');
const mixedBox = { ...annotationState, annotations: [makeSpanAnnotation(boxedWord.id, boxedFeature.id, { kind: 'box' })] };
assert(!generateArrowLatex(mixedBox).includes('\\hspace*'), 'mixed normal and subscript boxes retain their original spacing');
const secondFeature = makeToken('\\hf{num}', { subscript: true });
const subscriptSpan = {
  ...annotationState, lines: [makeLine([boxedFeature, secondFeature])],
  annotations: [makeSpanAnnotation(boxedFeature.id, secondFeature.id, { kind: 'box' })],
};
assert((generateArrowLatex(subscriptSpan).match(/\\hspace\*\{4pt\}/g) || []).length === 2, 'multi-token subscript boxes reserve space only at their outer edges');
const overlappingBoxes = { ...annotationState, annotations: [annotationState.annotations[1], { ...annotationState.annotations[1], id: 'overlapping' }] };
assert((generateArrowLatex(overlappingBoxes).match(/\\hspace\*\{4pt\}/g) || []).length === 2, 'overlapping boxes do not multiply clearance');
const unlinkedNeighbors = { ...annotationState, lines: [makeLine([makeToken('plain'), boxedFeature, makeToken('tail')])], annotations: [annotationState.annotations[1]] };
const restoredNeighbors = parseLinedLatexToArrowState(generateArrowLatex(unlinkedNeighbors));
assert(restoredNeighbors.lines[0].tokens.length === 3 && restoredNeighbors.lines[0].tokens[0].text === 'plain', 'box spacing beside unlinked words survives import cleanly');
const manualSpacing = parseLinedLatexToArrowState('plain\\hspace*{4pt} tail');
assert(manualSpacing.lines[0].tokens[0].text.includes('\\hspace*{4pt}'), 'manual spacing in examples without boxes is preserved');

const stacked = makeToken('\\mf{case}\n\\hf{number}\n\\af{$\\varphi$}', { name: 'stack', subscript: true });
const stackedTarget = makeToken('agree', { name: 'target' });
const stackedState = {
  lines: [makeLine([makeToken('They'), stacked, stackedTarget]), makeLine([makeToken('Next line')])],
  connectors: [makeConnector(stacked.id, stackedTarget.id, { fromYShift: -3, toYShift: 2 })],
  annotations: [], callouts: [],
};
const stackedLatex = generateArrowLatex(stackedState);
snippets.stacked_features = stackedLatex;
assert(featureStack(stacked).rows.length === 3 && (stackedLatex.match(/\\tkn\{stack\}/g) || []).length === 1, 'stacked features keep all rows in one named node');
assert(stackedLatex.includes('\\shortstack[c]') && stackedLatex.includes('text depth=30.179pt'), 'stack export uses tall brackets and a full-height anchor box');
assert(stackedLatex.includes('yshift=-3pt') && stackedLatex.includes('yshift=2pt'), 'stacked feature arrow Y-shifts retain point units and signs');
const stackLayout = featureLineLayout(stackedState);
assert(stackLayout.lines[0].depth > stackLayout.stacks.get(stacked.id).nodeDepth + 4 && stackLayout.lines[1].baseline > stackLayout.lines[0].depth, 'stacked examples reserve clearance for arrows and the following line');
const restoredStack = parseLinedLatexToArrowState(stackedLatex);
const restoredStackToken = restoredStack.lines[0].tokens.find((token) => token.name === 'stack');
assert(restoredStack.lines.length === 2 && restoredStack.lines[0].tokens.length === 3 && restoredStackToken.text === stacked.text && restoredStackToken.subscript, 'stack rows, node identity, and subscript size survive LaTeX re-import');
const layoutRule = /\\rule\[-[\d.]+pt\]\{0pt\}\{[\d.]+pt\}/g;
assert(generateArrowLatex(restoredStack).match(layoutRule).length === stackedLatex.match(layoutRule).length, 'line clearance is regenerated without accumulating struts');
assert(featureStack(makeToken('\\mf{case}')) === null && featureStack(makeToken('plain\nwords')) === null, 'single features and ordinary tokens retain their existing layout');
assert(featureStack(makeToken('\\mf{case\\\\number}')).rows.length === 2, 'row breaks inside a feature macro also form one stack');
const styledStack = { ...stacked, bold: true, italic: true, color: 'red', index: 'i' };
const styledStackState = { ...stackedState, lines: [makeLine([styledStack, stackedTarget])] };
const styledImported = parseLinedLatexToArrowState(generateArrowLatex(styledStackState)).lines[0].tokens[0];
assert(styledImported.bold && styledImported.italic && styledImported.color === 'red' && styledImported.index === 'i', 'stack formatting and indices survive LaTeX re-import');


const singleStack = makeToken('\\mf{case}', { name: 'one', nodeType: 'feature-stack', subscript: true });
assert(featureStack(singleStack).rows.length === 1, 'dedicated feature stacks retain their type with one row');
const singleStackState = { lines: [makeLine([singleStack])], connectors: [], annotations: [], callouts: [] };
const singleStackImported = parseLinedLatexToArrowState(generateArrowLatex(singleStackState)).lines[0].tokens[0];
assert(singleStackImported.nodeType === 'feature-stack' && featureStack(singleStackImported).rows.length === 1, 'one-row stack type survives LaTeX round-trip');
assert(restoredStackToken.nodeType === 'feature-stack', 'imported multiline stacks open in the dedicated node editor');

// The native 11pt class reports these baseline offsets for \textsubscript boxes.
assert(subscriptLoweringPt(makeToken('\\mf{case}', {subscript: true})) === 1.8636, 'ordinary feature baseline matches the compiled textsubscript box');
assert(subscriptLoweringPt(makeToken('\\smf{case}', {subscript: true})) === 1.9176 && subscriptLoweringPt(makeToken('\\hf{number}\\ja', {subscript: true})) === 1.9176, 'satisfied features account for the taller checkmark');
assert(Math.abs(subscriptLoweringPt(stacked) * 15.5 / 10.95 - 4.5) < 0.000001, 'stack baseline retains its explicitly exported lowering');

const mixedStack = makeToken('\\mbox{Mixed Case [text]}\n\\mf{case}\n\\mbox{$\\phi$}', {
  name: 'mixedstack', nodeType: 'feature-stack', subscript: true, stackYShift: 2.5,
});
const mixedStackState = { ...stackedState, lines: [makeLine([makeToken('They'), mixedStack, stackedTarget]), makeLine([makeToken('Next line')])], connectors: [makeConnector(mixedStack.id, stackedTarget.id, {fromYShift: -3, toYShift: 2})] };
const mixedStackLatex = generateArrowLatex(mixedStackState);
snippets.mixed_shifted_stack = mixedStackLatex;
const mixedStackImported = parseLinedLatexToArrowState(mixedStackLatex).lines[0].tokens.find(token => token.name === 'mixedstack');
assert(mixedStackImported.text === mixedStack.text && mixedStackImported.stackYShift === 2.5 && mixedStackImported.subscript, 'mixed plain and feature rows preserve their text, size, and Y-shift on import');
assert(parseStackRow(featureStack(mixedStack).rows[0]).text === 'Mixed Case [text]' && parseStackRow(featureStack(mixedStack).rows[0]).macro === 'plain', 'plain rows preserve casing and literal brackets');
assert(!/\d+\.\d*0pt/.test(mixedStackLatex) && !/\d+\.\d{5,}pt/.test(mixedStackLatex), 'generated stack dimensions omit trailing zeroes and excessive precision');
for (const subscript of [false, true]) {
  for (const shift of [-25, -2.5, 0, 4.75, 40]) {
    const token = {...mixedStack, subscript, stackYShift: shift};
    const sample = {...mixedStackState, lines: [makeLine([token, stackedTarget])]};
    const reimported = parseLinedLatexToArrowState(generateArrowLatex(sample));
    const result = reimported.lines[0].tokens.find(t => t.name === 'mixedstack');
    assert((result.stackYShift || 0) === shift && !!result.subscript === subscript && result.text === token.text, `stack shift ${shift}pt round-trips at ${subscript ? 'script' : 'normal'} size`);
    assert(generateArrowLatex(reimported) === generateArrowLatex(sample), `stack shift ${shift}pt exports without accumulated shift or spacing`);
  }
}
const emptyTextStack = makeToken('\\mbox{}\n\\mf{case}\n\\mbox{}', {name: 'emptyrows', nodeType: 'feature-stack'});
const emptyTextState = {...singleStackState, lines: [makeLine([emptyTextStack])]};
assert(parseLinedLatexToArrowState(generateArrowLatex(emptyTextState)).lines[0].tokens[0].text === emptyTextStack.text, 'empty plain rows survive import and retain their vertical space');
assert(featureStack(makeToken('plain\nwords')) === null, 'plain multiline words become stacks only with an explicit stack node type');

const bracketOpen = makeLbOpen('CP', {name: 'cp'}), bracketClose = makeLbClose({name: 'endcp'});
const bracketWord = makeToken('word', {name: 'w'});
const bracketState = {lines: [makeLine([bracketOpen, makeLbOpen('DP'), bracketWord, makeLbClose(), bracketClose])], connectors: [makeConnector(bracketWord.id, bracketOpen.id), makeConnector(bracketOpen.id, bracketClose.id, {direction: 'above', raMode:'u-above'})], annotations: [], callouts: []};
const bracketLatex = generateArrowLatex(bracketState);
snippets.bracket_arrows = bracketLatex;
const bracketRestored = parseLinedLatexToArrowState(bracketLatex);
const restoredById = new Map(bracketRestored.lines[0].tokens.map(t=>[t.id,t]));
assert(bracketRestored.lines[0].tokens.map(t=>t.kind).join() === bracketState.lines[0].tokens.map(t=>t.kind).join(), 'named arrow brackets preserve nested bracket structure on import');
assert(bracketRestored.connectors.length===2 && restoredById.get(bracketRestored.connectors[0].toId).kind==='lb-open' && restoredById.get(bracketRestored.connectors[1].toId).kind==='lb-close', 'arrows restore references to both opening and closing brackets');
assert(generateArrowLatex(bracketRestored)===bracketLatex, 'bracket arrow import/export preserves node names and spacing');
const autoBracketState={...bracketState, lines:[makeLine([makeLbOpen('CP'), {...bracketOpen,name:''}, bracketWord, {...bracketClose,name:''}, makeLbClose()])]};
const autoBracketLatex=generateArrowLatex(autoBracketState);
const autoBracketRestored=parseLinedLatexToArrowState(autoBracketLatex);
assert(autoBracketRestored.lines[0].tokens.length===5 && autoBracketRestored.connectors.length===2 && !autoBracketLatex.includes('\\lb{CP}{'), 'automatic bracket node names keep enclosing unnamed brackets safe');
const closingOnly={...bracketState,lines:[makeLine([makeLbOpen('DP'),makeToken('plain'),bracketClose])],connectors:[makeConnector(bracketClose.id,bracketClose.id)]};
const closingRestored=parseLinedLatexToArrowState(generateArrowLatex(closingOnly));
assert(closingRestored.lines[0].tokens.map(t=>t.kind).join()==='lb-open,token,lb-close' && closingRestored.connectors.length===1, 'a closing bracket reference alone emits a balanced editable group');
removeTokensWithMatchingBrackets(bracketRestored,[bracketRestored.lines[0].tokens[0].id]);
assert(bracketRestored.connectors.length===0 && bracketRestored.lines[0].tokens.length===3, 'deleting a bracket removes its partner and cleans bracket arrow references');
// Regression: the class's position-1 marking drops the target dot on this
// dashed curve with shifted endpoints and a feature-stack token in between.
const dotFixture = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('fixtures/curved-dot-endpoints.tex');
const [, dotBytes] = dotFixture.load_contents(null);
const dotState = parseLinedLatexToArrowState(new TextDecoder().decode(dotBytes));
const dotConnector = dotState.connectors.find(c => c.arrowHead === 'o-o');
assert(dotConnector?.routing === 'curved' && dotConnector.linePattern === 'dashed' && dotConnector.looseness === 0.6, 'dashed-dot regression imports the original curved connector');
assert(dotConnector.fromYShift === -4 && dotConnector.toYShift === -4 && dotConnector.toXShift === 0.4, 'dashed-dot regression retains endpoint shifts');
const dotLatex = generateArrowLatex(dotState);
snippets.curved_dot_endpoints = dotLatex;
const restoredDot = parseLinedLatexToArrowState(dotLatex).connectors.find(c => c.arrowHead === 'o-o');
assert(restoredDot?.routing === 'curved' && restoredDot.linePattern === 'dashed' && restoredDot.looseness === 0.6 && restoredDot.toXShift === 0.4 && restoredDot.fromYShift === -4, 'native filled circles retain the curved connector and shifts after re-import');
for (const routing of ['right-angle', 'curved']) {
  for (const linePattern of ['solid', 'dashed', 'dotted']) {
    const sample = {...dotState, connectors: [{...dotConnector, routing, linePattern}]};
    const latex = generateArrowLatex(sample);
    const restored = parseLinedLatexToArrowState(latex).connectors[0];
    assert(restored.arrowHead === 'o-o' && restored.linePattern === linePattern && restored.routing === routing, `both dot endpoints survive ${routing} / ${linePattern} export and import`);
    snippets[`dot_endpoints_${routing}_${linePattern}`] = latex;
  }
}
print(JSON.stringify({ passed, failed, snippets }));

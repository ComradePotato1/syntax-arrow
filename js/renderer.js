import { colorToCss, collectTokens, findMatchingBracketId } from './state.js?v=20261201c';
import { TEXT_METRICS, MATH_METRICS } from './tex-metrics.js?v=20261130d';
import { ANNOTATION_PADDING_PT, BOX_VERTICAL_PADDING_PT, BOX_CORNER_RADIUS_PT, highlightBoxShifts, subscriptBoxSpacing } from './annotation-geometry.js?v=20261208a';
import { featureLineLayout, subscriptLoweringPt, parseStackRow } from './feature-stack.js?v=20261208a';

const SVG_NS = 'http://www.w3.org/2000/svg';
const EM_PX = 15.5; // matches SVG font-size 15.5px (ling-200b 11pt = 10.95pt)
const EX_PX = EM_PX * 0.429; // Linux Libertine x-height, as used by ling-200b.cls
const PT_PX = EM_PX / 10.95;
const WORD_SPACE_PX = EM_PX * 0.25;
const SCRIPT_PX = 8 * PT_PX;
const MATH_THIN_SPACE_PX = 1.62181 * PT_PX;

const LATEX_SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ',
  varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
  iota: 'ι', kappa: 'κ', varkappa: 'ϰ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ',
  sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Epsilon: 'Ε',
  Zeta: 'Ζ', Eta: 'Η', Theta: 'Θ', Iota: 'Ι', Kappa: 'Κ', Lambda: 'Λ',
  Mu: 'Μ', Nu: 'Ν', Xi: 'Ξ', Omicron: 'Ο', Pi: 'Π', Rho: 'Ρ',
  Sigma: 'Σ', Tau: 'Τ', Upsilon: 'Υ', Phi: 'Φ', Chi: 'Χ', Psi: 'Ψ', Omega: 'Ω',
  digamma: 'ϝ', Digamma: 'Ϝ', varTheta: 'ϴ',
  emptyset: '∅', varnothing: '∅', ldots: '…', cdots: '⋯',
  prime: '′', infty: '∞', times: '×', cdot: '⋅', pm: '±',
  neq: '≠', ne: '≠', leq: '≤', geq: '≥', in: '∈', notin: '∉',
  subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩',
  forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
  rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
};

function replaceLatexSymbols(text) {
  return text.replace(/\\([a-zA-Z]+)/g, (command, name) => LATEX_SYMBOLS[name] ?? command);
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null && v !== '') node.setAttribute(k, String(v));
  }
  for (const ch of children) {
    if (typeof ch === 'string') node.appendChild(document.createTextNode(ch));
    else if (ch) node.appendChild(ch);
  }
  return node;
}

function parseLenPx(val, unitHint = 'em', fallbackPx = 2.5 * EX_PX) {
  if (val === undefined || val === null || val === '') return fallbackPx;
  const s = String(val).trim();
  const num = parseFloat(s);
  if (Number.isNaN(num)) return fallbackPx;
  if (s.endsWith('pt')) return num * PT_PX;
  if (s.endsWith('ex') || (!s.endsWith('em') && unitHint === 'ex')) return num * EX_PX;
  return num * EM_PX;
}

function formatInlineLatex(rawText, opts = {}) {
  let raw = (rawText || '').trim();
  let strike = Boolean(opts.strike);
  let bold = Boolean(opts.bold);
  let italic = Boolean(opts.italic);
  let smallCaps = Boolean(opts.smallCaps);
  let color = opts.color || '';

  let changed = true;
  while (changed) {
    changed = false;
    const stM = raw.match(/^\\st\{([\s\S]*)\}$/);
    if (stM) { strike = true; raw = stM[1].replace(/^\\mbox\{([\s\S]*)\}$/, '$1'); changed = true; continue; }
    const priM = raw.match(/^\\(?:primary|textbf)\{([\s\S]*)\}$/);
    if (priM) { bold = true; raw = priM[1]; changed = true; continue; }
    const secM = raw.match(/^\\(?:secondary|textit)\{([\s\S]*)\}$/);
    if (secM) { italic = true; raw = secM[1]; changed = true; continue; }
    const scM = raw.match(/^\\textsc\{([\s\S]*)\}$/);
    if (scM) { smallCaps = true; raw = scM[1]; changed = true; continue; }
  }

  // Handle pure \gap token specially (\rule[-1.25pt]{1.5em}{0.75pt}\, in ling-200b.cls)
  if (raw === '\\gap' && !opts.index) {
    const ruleW = 1.5 * EM_PX;
    const thinSpace = EM_PX / 6;
    return {
      isGapOnly: true,
      segments: [],
      strike,
      bold,
      italic,
      smallCaps,
      color,
      ruleWidth: ruleW,
      approxWidth: ruleW + thinSpace,
    };
  }

  let s = replaceLatexSymbols(raw)
    .replace(/\\ja\b/g, '✓')
    .replace(/\\nej\b/g, '✗')
    .replace(/\\wh\b/g, 'wh')
    .replace(/\\Wh\b/g, 'Wh')
    .replace(/\\vP\b/g, 'vP')
    .replace(/\\littlev\b/g, 'v')
    .replace(/\\Merge\b/g, 'MERGE')
    .replace(/\\Agree\b/g, 'AGREE')
    .replace(/\\abar\b/g, '\\xbar{A}')
    .replace(/\\ol(?:\[[^\]]*\])?\{([^}]*)\}/g, '$1')
    .replace(/\\pbr\{([^}]*)\}/g, '[ $1 ]')
    .replace(/\\sbr\{([^}]*)\}/g, '[ $1 ]')
    .replace(/\\br\{([^}]*)\}/g, '[ $1 ]')
    .replace(/\\textit\{([^}]*)\}/g, '$1')
    .replace(/\\textbf\{([^}]*)\}/g, '$1');

  if (opts.index && opts.index.trim()) {
    s += `\\ind{${replaceLatexSymbols(opts.index.trim())}}`;
  }

  const isTokenSub = Boolean(opts.subscript);
  let subscript = isTokenSub;

  function pushFeatSegments(satPrefix, kind, val, inSub) {
    // Parse nested macros too, so \abar (expanded to \xbar{A}) carries
    // its overline into ordinary, subscript, and stacked feature rows.
    const body = formatInlineLatex(val || '', { subscript: inSub }).segments.map((seg) => ({
      ...seg,
      smallCaps: !seg.math && !seg.overbar && !seg.preserveCase,
    }));
    if (satPrefix === 's') segments.push({ text: '\u00a0', satisfied: true });
    segments.push({ text: '[', sub: inSub });
    if (kind === 'mf') {
      segments.push({ text: '•', featSym: true, sub: inSub });
      segments.push(...body);
      segments.push({ text: '•', featSym: true, sub: inSub });
    } else if (kind === 'hf') {
      segments.push({ text: '+', featSym: true, sub: inSub });
      segments.push(...body);
      segments.push({ text: '+', featSym: true, sub: inSub });
    } else if (kind === 'af') {
      segments.push({ text: '⋆', featSym: true, sub: inSub });
      segments.push(...body);
      segments.push({ text: '⋆', featSym: true, sub: inSub });
    } else if (kind === 'mvf') {
      segments.push({ text: '∧', featSym: true, sub: inSub });
      segments.push(...body);
      segments.push({ text: '∧', featSym: true, sub: inSub });
    } else {
      segments.push(...body);
    }
    segments.push({ text: ']', sub: inSub });
    if (satPrefix === 's') {
      segments.push({ text: '✓', satisfied: true });
    }
  }

  // Expand \textsubscript{...} containing linear features/text into sub segments
  function pushExpandedSub(subBody) {
    const featRe = /\\(s?)(mf|hf|af|mvf|feature)\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
    let subLast = 0;
    let fm;
    while ((fm = featRe.exec(subBody)) !== null) {
      if (fm.index > subLast) {
        segments.push({ text: subBody.slice(subLast, fm.index), sub: true });
      }
      pushFeatSegments(fm[1], fm[2], fm[3], true);
      subLast = featRe.lastIndex;
    }
    if (subLast < subBody.length) {
      segments.push({ text: subBody.slice(subLast), sub: true });
    }
  }

  let segments = [];
  const tokenRegex = /\\xbar\{([^}]*)\}|\\head\{([^}]*)\}|\\(past|pres)\b|\\tr\{([^}]*)\}|\\ind\{([^}]*)\}|\\textsubscript\{([^{}]*(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}[^{}]*)*)\}|\\spec\{([^}]*)\}|\\comp\{([^}]*)\}|\\textsc\{([^}]*)\}|\\lb\{([^}]*)\}\{([^}]*)\}|\\(s?)(mf|hf|af|mvf|feature)\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}|\$([^$]+)\$|(\\gap)\b/g;
  let last = 0;
  let m;
  while ((m = tokenRegex.exec(s)) !== null) {
    if (m.index > last) {
      segments.push({ text: s.slice(last, m.index), sub: isTokenSub });
    }
    if (m[1] !== undefined) {
      segments.push({ text: m[1], overbar: true, sub: isTokenSub });
    } else if (m[2] !== undefined) {
      segments.push({ text: m[2], sub: isTokenSub });
      segments.push({ text: '0', math: true, scriptSpace: true, sup: true, nestedSub: isTokenSub });
    } else if (m[3] === 'past') {
      segments.push({ text: 'Tns', sub: isTokenSub });
      segments.push({ text: 'PAST', sub: true, smallCaps: true, nestedSub: isTokenSub });
    } else if (m[3] === 'pres') {
      segments.push({ text: 'Tns', sub: isTokenSub });
      segments.push({ text: 'PRES', sub: true, smallCaps: true, nestedSub: isTokenSub });
    } else if (m[4] !== undefined) {
      segments.push({ text: 't', italic: true, sub: isTokenSub });
      segments.push({ text: m[4], sub: true, nestedSub: isTokenSub });
    } else if (m[5] !== undefined) {
      segments.push({ text: m[5].replace(/\$/g, ''), math: true, sub: true, scriptSpace: true, nestedSub: isTokenSub });
    } else if (m[6] !== undefined) {
      pushExpandedSub(m[6]);
    } else if (m[7] !== undefined) {
      segments.push({ text: `[Spec, ${m[7]}]`, sub: isTokenSub });
    } else if (m[8] !== undefined) {
      segments.push({ text: `[Comp, ${m[8]}]`, sub: isTokenSub });
    } else if (m[9] !== undefined) {
      segments.push({ text: m[9], smallCaps: true, sub: isTokenSub });
    } else if (m[10] !== undefined) {
      segments.push({ text: '[', sub: isTokenSub });
      segments.push({ text: m[10], sub: true, nestedSub: isTokenSub });
      segments.push({ text: ` ${m[11]} ]`, sub: isTokenSub });
    } else if (m[13] !== undefined) {
      pushFeatSegments(m[12], m[13], m[14], isTokenSub);
    } else if (m[15] !== undefined) {
      const math = m[15];
      const scriptRegex = /\\xbar\{([^{}]*)\}|([_^])(?:\{([^{}]*)\}|([^{}]))/gu;
      let mathLast = 0;
      for (const script of math.matchAll(scriptRegex)) {
        if (script.index > mathLast) {
          segments.push({ text: math.slice(mathLast, script.index), math: true, italic: true, sub: isTokenSub });
        }
        if (script[1] !== undefined) {
          segments.push({ text: script[1], overbar: true, sub: isTokenSub });
        } else segments.push({
          text: script[3] ?? script[4],
          math: true,
          scriptSpace: true,
          sub: script[2] === '_',
          sup: script[2] === '^',
          nestedSub: isTokenSub,
        });
        mathLast = script.index + script[0].length;
      }
      if (mathLast < math.length) segments.push({ text: math.slice(mathLast), math: true, italic: true, sub: isTokenSub });
    } else if (m[16] !== undefined) {
      segments.push({ text: '\u00a0', gap: true });
    }
    last = tokenRegex.lastIndex;
  }
  if (last < s.length) {
    segments.push({ text: s.slice(last), sub: isTokenSub });
  }
  if (segments.length === 0) segments.push({ text: '', sub: isTokenSub });

  // Small caps can substitute uppercase Greek glyphs even when the text is lowercase.
  // Keep Greek runs in normal case, including inside feature and small-caps tokens.
  segments = segments.flatMap((seg) => seg.text.split(/([\p{Script=Greek}]+)/u)
    .filter((text) => text.length > 0 || seg.text.length === 0)
    .map((text) => /\p{Script=Greek}/u.test(text)
      ? { ...seg, text, smallCaps: false, preserveCase: true }
      : { ...seg, text }));

  let approxWidth = 0;
  for (const seg of segments) {
    if (seg.featSym) {
      // Match LaTeX math symbol width ($\bullet$, $+$, $\star$, $\wedge$)
      approxWidth += (seg.sub ? 0.34 : 0.45) * EM_PX * seg.text.length;
    } else if (seg.nestedSub) {
      approxWidth += seg.text.length * 0.52 * EM_PX * 0.55;
    } else if (seg.sub || seg.sup) {
      const base = seg.smallCaps ? 0.68 : 0.62;
      approxWidth += seg.text.length * base * 11.3;
    } else {
      const base = seg.smallCaps ? 0.62 : 0.50;
      approxWidth += seg.text.length * base * EM_PX;
    }
  }

  return {
    isGapOnly: false,
    segments,
    subscript,
    strike,
    bold,
    italic,
    smallCaps,
    color,
    approxWidth: Math.max(8, approxWidth),
  };
}

function setTextMetrics(text, seg, rich, fontSize) {
  let width = 0;
  let correction = 0;
  if (seg.satisfied) {
    width = 7.37361 * PT_PX;
  } else if (seg.gap) {
    width = EM_PX * (1.5 + 1 / 6);
  } else if (seg.math || seg.featSym) {
    const sizeIndex = fontSize < 10 ? 2 : fontSize < 13 ? 1 : 0;
    for (const char of seg.text.replace(/\s/g, '')) {
      if (!MATH_METRICS[char]) return;
      width += MATH_METRICS[char][sizeIndex] * PT_PX;
    }
  } else {
    const italic = seg.italic || rich.italic;
    const bold = rich.bold;
    const style = bold ? (italic ? 'boldItalic' : 'bold') : (italic ? 'italic' : 'regular');
    const metrics = TEXT_METRICS[style + ((seg.smallCaps || rich.smallCaps) && !seg.preserveCase ? 'SmallCaps' : '')];
    const chars = Array.from(seg.text);
    for (let i = 0; i < chars.length - 1; i++) {
      const ligature = metrics.ligatures[chars[i] + chars[i + 1]];
      if (ligature) {
        chars.splice(i, 2, ligature);
        i = Math.max(-1, i - 2);
      }
    }
    for (let i = 0; i < chars.length; i++) {
      if (metrics.widths[chars[i]] === undefined) return;
      width += (metrics.widths[chars[i]] + (metrics.kerns[chars[i] + (chars[i + 1] || '')] || 0)) * fontSize;
    }
    if (italic) correction = (metrics.italicCorrections[chars.at(-1)] || 0) * fontSize;
  }
  // MnSymbol has the same outlines as TeX. Keep their natural proportions;
  // its rounded OpenType advances can differ slightly from the TFM advances.
  if (width > 0 && !seg.featSym) {
    text.setAttribute('textLength', width);
    text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  }
  const scriptSpace = seg.scriptSpace ? 0.5 * PT_PX : 0;
  text.texWidth = width + correction + scriptSpace;
}

function positionTextRuns(group, fallback) {
  let cursorX = 0;
  for (const text of group.children) {
    text.setAttribute('x', String(cursorX));
    cursorX += text.texWidth
      ?? (typeof text.getComputedTextLength === 'function' ? text.getComputedTextLength() : fallback);
  }
  return cursorX;
}

function createTextElement(tok, rich, effColor) {
  const txt = el('g', {
    class: 'svg-text-line',
    fill: effColor,
    'font-weight': rich.bold ? '700' : '400',
    'font-style': rich.italic ? 'italic' : 'normal',
    'font-variant': rich.smallCaps ? 'small-caps' : undefined,
  });

  const wholeTokenSub = Boolean(rich.subscript);
  for (const seg of rich.segments) {
    const isNested = Boolean(seg.nestedSub);
    const isSubOrSup = !wholeTokenSub && (seg.sub || seg.sup);
    let fontSize = '15.5';
    if (wholeTokenSub) {
      if (isNested) fontSize = String(6 * PT_PX);
      else fontSize = String(SCRIPT_PX);
    } else if (seg.sub || seg.sup) {
      fontSize = String(SCRIPT_PX);
    }
    if (seg.satisfied) fontSize = String(SCRIPT_PX);

    let shift = 0;
    if (wholeTokenSub) {
      // Whole token text node is shifted down at <text y=...>; only nested sub/sup shifts further.
      if (isNested && seg.sup) shift = 3.5;
      else if (isNested && seg.sub) shift = -2.5;
    } else if (isSubOrSup) {
      shift = seg.sup ? 5 : -4.2;
    }

    // Isolate each run so WebKit cannot apply a tspan's length adjustment
    // to neighboring brackets or differently sized subscript runs.
    const span = el('text', {
      x: 0,
      y: -shift,
      'font-size': fontSize,
      'font-variant': 'normal',
      style: `font-feature-settings:${(seg.smallCaps || rich.smallCaps) && !seg.preserveCase && !seg.math && !seg.featSym && !seg.satisfied ? '"smcp" 1' : 'normal'}`,
      'font-family': seg.featSym ? `"SyntaxArrow MnSymbol ${Number(fontSize) < 10 ? 6 : Number(fontSize) < 13 ? 8 : 10}"` : undefined,
      'font-style': seg.featSym ? 'normal' : seg.italic ? 'italic' : undefined,
      'font-weight': seg.featSym ? '400' : undefined,
      'text-decoration': seg.overbar ? 'overline' : undefined,
    }, [seg.text]);
    setTextMetrics(span, seg, rich, Number(fontSize));
    txt.appendChild(span);
  }
  return txt;
}

function createFeatureStack(tok, stack, color) {
  const group = el('g', { class: 'svg-text-line', fill: color });
  const rows = stack.rows.map((text) => {
    const row = parseStackRow(text);
    const rich = formatInlineLatex(row.macro === 'plain' ? row.text : text, { ...tok, index: '' });
    if (row.macro !== 'plain') {
      const open = rich.segments.findIndex((segment) => segment.text === '[');
      let close = rich.segments.length - 1;
      while (close >= 0 && rich.segments[close].text !== ']') close -= 1;
      rich.segments = rich.segments.filter((segment, index) => index !== open && index !== close);
    }
    const node = createTextElement(tok, rich, color);
    group.appendChild(node);
    return { node, width: positionTextRuns(node, rich.approxWidth) };
  });
  const rowWidth = Math.max(...rows.map((row) => row.width));
  rows.forEach((row, index) => row.node.setAttribute('transform', `translate(${3 * PT_PX + (rowWidth - row.width) / 2} ${index * stack.step * PT_PX})`));
  let width = rowWidth + 6 * PT_PX;
  const top = -stack.height * PT_PX;
  const bottom = stack.depth * PT_PX;
  group.appendChild(el('path', {
    d: `M ${2 * PT_PX} ${top} H 0 V ${bottom} H ${2 * PT_PX} M ${width - 2 * PT_PX} ${top} H ${width} V ${bottom} H ${width - 2 * PT_PX}`,
    fill: 'none', stroke: color, 'stroke-width': String(0.4 * PT_PX),
  }));
  if (tok.index) {
    const indexRich = formatInlineLatex('', { ...tok, text: '' });
    const index = createTextElement(tok, indexRich, color);
    group.appendChild(index);
    index.setAttribute('transform', `translate(${width} 0)`);
    width += positionTextRuns(index, indexRich.approxWidth);
  }
  group.texWidth = width;
  return group;
}

function inlineLabelSpans(text, fontSize) {
  return formatInlineLatex(text).segments.map((seg) => el('tspan', {
    'font-size': seg.sub || seg.sup ? fontSize * 0.73 : fontSize,
    'font-style': seg.italic ? 'italic' : undefined,
    'font-variant': seg.preserveCase ? 'normal' : undefined,
    'baseline-shift': seg.sup ? '5' : seg.sub ? '-4.2' : undefined,
    'text-decoration': seg.overbar ? 'overline' : undefined,
  }, [seg.text]));
}

function createLbOpenElement(tok, defaultColor) {
  const subRich = formatInlineLatex(tok.text || 'XP');
  const txt = el('g', {
    class: 'svg-text-line',
    fill: defaultColor,
  });
  const bracket = el('text', { x: 0, y: 0, 'font-size': String(EM_PX) }, ['[']);
  setTextMetrics(bracket, { text: '[', math: true }, {}, EM_PX);
  txt.appendChild(bracket);
  for (const seg of subRich.segments) {
    const span = el('text', {
      x: 0,
      y: 4,
      'font-size': String(SCRIPT_PX),
      'font-variant': seg.preserveCase ? 'normal' : undefined,
      'text-decoration': seg.overbar ? 'overline' : undefined,
    }, [seg.text]);
    setTextMetrics(span, seg, {}, SCRIPT_PX);
    txt.appendChild(span);
  }
  return txt;
}

function getAnchorPoint(box, anchor = 'south', xShift = 0, yShift = 0) {
  // Match ling-200b.cls \tkn node box: \hspace*{-0.5ex} shifts visual text left relative to node box
  const aLeft = box.tknLeft != null ? box.tknLeft : box.left;
  const aRight = box.tknRight != null ? box.tknRight : box.right;
  const aCx = (aLeft + aRight) / 2;
  let x = aCx;
  let y = box.bottom;
  switch (anchor) {
    case 'north': x = aCx; y = box.top; break;
    case 'south': x = aCx; y = box.bottom; break;
    case 'west': x = aLeft; y = box.cy; break;
    case 'east': x = aRight; y = box.cy; break;
    case 'north west': x = aLeft; y = box.top; break;
    case 'north east': x = aRight; y = box.top; break;
    case 'south west': x = aLeft; y = box.bottom; break;
    case 'south east': x = aRight; y = box.bottom; break;
    case 'center': x = aCx; y = box.cy; break;
  }
  return { x: x + xShift * EM_PX, y: y - yShift * PT_PX };
}

/**
 * Renders the lined example + manual arrows + span annotations + callouts into SVG.
 */
export function renderExampleSvg(svg, state, ui) {
  const lAnnotations = svg.querySelector('#layer-annotations');
  const lContent = svg.querySelector('#layer-content');
  const lConnectors = svg.querySelector('#layer-connectors');
  const lCallouts = svg.querySelector('#layer-callouts');
  const lOverlay = svg.querySelector('#layer-overlay');

  [lAnnotations, lContent, lConnectors, lCallouts, lOverlay].forEach((l) => {
    if (l) l.innerHTML = '';
  });

  const entries = collectTokens(state);
  const featureLayout = featureLineLayout(state);
  const boxSpacing = subscriptBoxSpacing(entries, state.annotations);
  const referencedIds = new Set();
  (state.connectors || []).forEach((c) => { referencedIds.add(c.fromId); referencedIds.add(c.toId); });
  (state.annotations || []).forEach((a) => { referencedIds.add(a.startId); referencedIds.add(a.endId); });
  (state.callouts || []).forEach((cal) => { referencedIds.add(cal.targetId); });

  const selectedSet = new Set(ui.selectedTokenIds || (ui.selectedTokenId ? [ui.selectedTokenId] : []));

  const boxes = new Map();
  const rowHeight = 25;
  let cursorY = 0;

  const lines = state.lines || [];
  lines.forEach((line, lIdx) => {
    if (featureLayout) cursorY = featureLayout.lines[lIdx].baseline * PT_PX;
    const toks = line.tokens || [];
    let xPos = 0;
    const jText = (line.judgment && line.judgment.trim()) || (lIdx === 0 && state.judgment ? state.judgment.trim() : '');
    if (jText) {
      lContent.appendChild(el('text', {
        x: -4,
        y: cursorY + rowHeight / 2,
        'font-family': 'var(--font-tree)',
        'font-size': '15.5',
        fill: '#0f172a',
        'text-anchor': 'end',
        'dominant-baseline': 'central',
      }, [jText]));
    }

    let prevKind = null;
    const matchingBracketId = ui.selectedTokenId ? findMatchingBracketId(toks, ui.selectedTokenId) : null;
    toks.forEach((tok) => {
      const isPrimarySel = ui.selectedTokenId === tok.id;
      const isMultiSel = selectedSet.has(tok.id);
      const isMatchBracket = tok.id === matchingBracketId;
      const isSource = ui.connectSourceId === tok.id;
      const stack = featureLayout?.stacks.get(tok.id);
      const isNode = Boolean(tok.name || referencedIds.has(tok.id) || stack);
      const isWordToken = tok.kind !== 'lb-open' && tok.kind !== 'lb-close';

      const cls = [
        'svg-token-group',
        isPrimarySel ? 'selected' : isMultiSel ? 'multi-selected' : '',
        isMatchBracket ? 'matching-bracket' : '',
        isSource ? 'connect-source' : '',
        isNode ? 'is-tkn' : '',
      ].filter(Boolean).join(' ');

      const g = el('g', { class: cls, 'data-token-id': tok.id });
      const bgRect = el('rect', { class: 'svg-token-bg' });
      g.appendChild(bgRect);
      lContent.appendChild(g);

      let measuredW = 11;
      let rich = null;
      let txtEl = null;

      if (tok.kind === 'lb-open') {
        txtEl = createLbOpenElement(tok, isMatchBracket ? '#0f766e' : '#0f172a');
        g.appendChild(txtEl);
        const subRich = formatInlineLatex(tok.text || 'XP');
        const fallbackW = Math.max(14, 6 + subRich.approxWidth * 0.72);
        measuredW = positionTextRuns(txtEl, fallbackW) + 0.5 * PT_PX;
      } else if (tok.kind === 'lb-close') {
        txtEl = el('text', {
          x: 0, y: 0, class: 'svg-text-line', fill: isMatchBracket ? '#0f766e' : '#0f172a', 'font-size': String(EM_PX),
        }, [']']);
        g.appendChild(txtEl);
        measuredW = MATH_METRICS[']'][0] * PT_PX;
        txtEl.setAttribute('textLength', measuredW);
        txtEl.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      } else if (stack) {
        rich = { ...tok, segments: [], isGapOnly: false };
        txtEl = createFeatureStack(tok, stack, tok.color ? colorToCss(tok.color) : tok.unpronounced ? '#94a3b8' : '#0f172a');
        g.appendChild(txtEl);
        measuredW = txtEl.texWidth + (tok.subscript ? 0.5 * PT_PX : 0);
      } else {
        rich = formatInlineLatex(tok.text, tok);
        const effColor = tok.color ? colorToCss(tok.color) : (tok.unpronounced ? '#94a3b8' : '#0f172a');
        if (rich.isGapOnly) {
          measuredW = rich.approxWidth;
        } else {
          txtEl = createTextElement(tok, rich, effColor);
          g.appendChild(txtEl);
          measuredW = positionTextRuns(txtEl, rich.approxWidth);
          if (rich.subscript) measuredW += 0.5 * PT_PX;
        }
      }

      let gap = 0;
      if (prevKind !== null) {
        if (prevKind === 'lb-open' || tok.kind === 'lb-close') {
          gap = MATH_THIN_SPACE_PX;
        } else if (tok.subscript) {
          // The generator concatenates standalone subscripts without a word space.
          gap = 0;
        } else {
          // Libertine's interword space is one quarter em.
          gap = WORD_SPACE_PX;
        }
      }
      // \tkn begins with a nonbreaking word space and a negative half-ex kern.
      // The source word space and this prefix are independent, including at line start.
      if (isNode && isWordToken) gap += WORD_SPACE_PX - 0.5 * EX_PX;
      const nodePadding = isNode && isWordToken
        ? Math.max(0, PT_PX - (measuredW - 0.5 * EX_PX)) / 2
        : 0;
      const boxSpace = boxSpacing.get(tok.id);
      xPos += gap + nodePadding + (boxSpace?.before || 0) * PT_PX;
      const left = xPos;
      const right = xPos + measuredW;
      const cx = (left + right) / 2;
      const isSubTok = Boolean(tok.subscript && isWordToken);
      const subOffsetY = stack ? stack.lowering * PT_PX : isSubTok ? subscriptLoweringPt(tok) * PT_PX : 0;
      const cy = cursorY + rowHeight / 2 + subOffsetY;
      const baselineY = cursorY + rowHeight / 2 + 0.325 * EM_PX;
      const boxTop = baselineY - (stack?.nodeHeight ?? 0.65 * 10.95) * PT_PX - 4.2 * PT_PX;
      const boxBottom = baselineY + (stack?.nodeDepth ?? 0) * PT_PX + 4.2 * PT_PX;
      const boxShifts = highlightBoxShifts(tok);
      const highlightTop = boxTop - boxShifts.top * PT_PX;
      const highlightBottom = boxBottom - boxShifts.bottom * PT_PX;
      const hitTop = isSubTok ? highlightTop + BOX_VERTICAL_PADDING_PT * PT_PX : boxTop - 1;
      const hitBottom = isSubTok ? highlightBottom - BOX_VERTICAL_PADDING_PT * PT_PX : boxBottom + 1;

      // Position background rect and visual glyph
      bgRect.setAttribute('x', String(left - 2));
      bgRect.setAttribute('y', String(hitTop));
      bgRect.setAttribute('width', String(measuredW + 4));
      bgRect.setAttribute('height', String(hitBottom - hitTop));

      if (txtEl) {
        txtEl.setAttribute('transform', `translate(${left} ${baselineY + subOffsetY})`);
      } else if (rich && rich.isGapOnly) {
        const effColor = tok.color ? colorToCss(tok.color) : (tok.unpronounced ? '#94a3b8' : '#0f172a');
        g.appendChild(el('line', {
          x1: left,
          y1: baselineY + 0.875 * PT_PX,
          x2: left + rich.ruleWidth,
          y2: baselineY + 0.875 * PT_PX,
          stroke: effColor,
          'stroke-width': String(0.75 * PT_PX),
        }));
      }

      if (txtEl && rich) {
        let segmentX = left;
        rich.segments.forEach((seg, index) => {
          if (seg.gap) {
            g.appendChild(el('line', {
              x1: segmentX, x2: segmentX + 1.5 * EM_PX,
              y1: baselineY + 0.875 * PT_PX, y2: baselineY + 0.875 * PT_PX,
              stroke: tok.color ? colorToCss(tok.color) : '#0f172a',
              'stroke-width': String(0.75 * PT_PX),
            }));
          }
          segmentX += txtEl.children[index].texWidth || 0;
        });
      }

      if (rich && rich.strike) {
        const effColor = tok.color ? colorToCss(tok.color) : (tok.unpronounced ? '#94a3b8' : '#0f172a');
        g.appendChild(el('line', {
          x1: left,
          y1: cy,
          x2: right,
          y2: cy,
          stroke: effColor,
          'stroke-width': '1.25',
        }));
      }

      if (ui.showNodeBadges && tok.name) {
        g.appendChild(el('text', {
          x: cx,
          y: boxTop - 5,
          'text-anchor': 'middle',
          'font-family': 'var(--font-mono)',
          'font-size': '9.5',
          fill: '#7c3aed',
        }, [tok.name]));
      }

      // Match ling-200b.cls \tkn: \node[inner xsep=0pt]{\hspace*{-0.5ex}#2}
      // so node.west is 0.5ex right of visual left edge and node.east is at right edge.
      const tknLeft = isNode && isWordToken ? left + 0.5 * EX_PX - nodePadding : left;
      const tknRight = isNode ? right + nodePadding : right;
      const glyphBounds = txtEl?.getBBox?.();
      const paintedLeft = glyphBounds ? Math.min(left, left + glyphBounds.x) : left;
      const paintedRight = glyphBounds ? Math.max(right, left + glyphBounds.x + glyphBounds.width) : right;
      const paintedTop = glyphBounds ? baselineY + subOffsetY + glyphBounds.y : highlightTop + BOX_VERTICAL_PADDING_PT * PT_PX;
      const paintedBottom = glyphBounds ? paintedTop + glyphBounds.height : highlightBottom - BOX_VERTICAL_PADDING_PT * PT_PX;

      boxes.set(tok.id, {
        left,
        right,
        paintedLeft,
        paintedRight,
        tknLeft,
        tknRight,
        top: boxTop,
        bottom: boxBottom,
        highlightTop: Math.min(highlightTop, paintedTop - BOX_VERTICAL_PADDING_PT * PT_PX),
        highlightBottom: Math.max(highlightBottom, paintedBottom + BOX_VERTICAL_PADDING_PT * PT_PX),
        cx,
        cy: (boxTop + boxBottom) / 2,
        token: tok,
      });
      xPos = right + nodePadding + (boxSpace?.after || 0) * PT_PX;
      prevKind = tok.kind || 'token';
    });

    const extraPx = line.spaceAfter ? parseLenPx(line.spaceAfter, 'em', 0) : 0;
    const hasNode = toks.some((tok) => tok.name || referencedIds.has(tok.id));
    const nextHasNode = (lines[lIdx + 1]?.tokens || []).some((tok) => tok.name || referencedIds.has(tok.id));
    // TeX uses \lineskip=1pt when two 0.65em-high, 4pt-padded nodes
    // would overlap at memoir's 13.6pt * 1.03 baseline spacing.
    const baselineSkip = hasNode && nextHasNode ? 0.65 * EM_PX + 9 * PT_PX : 14.008 * PT_PX;
    cursorY = featureLayout
      ? (featureLayout.lines[lIdx].baseline + featureLayout.lines[lIdx].depth + featureLayout.lines[lIdx].height) * PT_PX
      : cursorY + baselineSkip + extraPx;
  });

  // Span Annotations (with automatic overlap stacking so multiple underlines/braces never collide)
  const tokOrder = new Map();
  entries.forEach((e, idx) => tokOrder.set(e.token.id, idx));
  const placedSpans = { below: [], above: [] };

  (state.annotations || []).forEach((ann) => {
    const b1 = boxes.get(ann.startId);
    const b2 = boxes.get(ann.endId) || b1;
    if (!b1 || !b2) return;
    const lo = Math.min(tokOrder.get(ann.startId) ?? 0, tokOrder.get(ann.endId) ?? tokOrder.get(ann.startId) ?? 0);
    const hi = Math.max(tokOrder.get(ann.startId) ?? 0, tokOrder.get(ann.endId) ?? tokOrder.get(ann.startId) ?? 0);
    const spanBoxes = entries.slice(lo, hi + 1).map(({ token }) => boxes.get(token.id));
    const xL = Math.min(...spanBoxes.map((box) => box.paintedLeft)) - ANNOTATION_PADDING_PT * PT_PX;
    const xR = Math.max(...spanBoxes.map((box) => box.paintedRight)) + ANNOTATION_PADDING_PT * PT_PX;
    const topY = Math.min(b1.top, b2.top);
    const botY = Math.max(b1.bottom, b2.bottom);
    const isBelow = (ann.kind === 'focus' || ann.kind === 'underline') ? true : (ann.position || 'below') === 'below';
    const color = colorToCss(ann.color) || '#1e293b';
    const midX = (xL + xR) / 2;
    const isSel = ui.selectedAnnotationId === ann.id;

    let track = 0;
    if (ann.kind !== 'box') {
      const side = isBelow ? 'below' : 'above';
      while (placedSpans[side].some((p) => p.track === track && !(hi < p.lo || lo > p.hi))) {
        track += 1;
      }
      placedSpans[side].push({ lo, hi, track });
    }
    const extraPx = track * (1.35 * EX_PX) + Number(ann.yOffset || 0) * EX_PX;

    const ag = el('g', { 'data-annotation-id': ann.id, style: 'cursor:pointer' });

    if (ann.kind === 'focus') {
      const yBase = botY + 2 + extraPx;
      const segLen = 9;
      const amp = 2.6;
      let d = `M ${xL} ${yBase}`;
      let x = xL;
      let up = true;
      while (x < xR) {
        const nextX = Math.min(xR, x + segLen / 2);
        const mid = (x + nextX) / 2;
        const cy = yBase + (up ? -amp : amp);
        d += ` Q ${mid} ${cy}, ${nextX} ${yBase}`;
        x = nextX;
        up = !up;
      }
      if (isSel) ag.appendChild(el('path', { d, fill: 'none', stroke: 'rgba(37,99,235,0.28)', 'stroke-width': '6' }));
      ag.appendChild(el('path', { d, fill: 'none', stroke: color, 'stroke-width': '1.35', 'stroke-linecap': 'round' }));
      ag.appendChild(el('rect', { x: xL, y: yBase - 6, width: Math.max(10, xR - xL), height: 12, fill: 'transparent' }));
    } else if (ann.kind === 'underline') {
      const yBase = botY + 2 + extraPx;
      const d = `M ${xL} ${yBase} L ${xR} ${yBase}`;
      if (isSel) ag.appendChild(el('path', { d, fill: 'none', stroke: 'rgba(37,99,235,0.28)', 'stroke-width': '6' }));
      ag.appendChild(el('path', { d, fill: 'none', stroke: color, 'stroke-width': '1.45', 'stroke-linecap': 'round' }));
      ag.appendChild(el('rect', { x: xL, y: yBase - 6, width: Math.max(10, xR - xL), height: 12, fill: 'transparent' }));
    } else if (ann.kind === 'brace') {
      const baseY = isBelow ? botY + 2 + extraPx : topY - 2 - extraPx;
      const amp = 5.5;
      const dir = isBelow ? 1 : -1;
      const d = [
        `M ${xL} ${baseY}`,
        `Q ${xL} ${baseY + dir * amp}, ${Math.min(midX, xL + 8)} ${baseY + dir * amp}`,
        `L ${Math.max(midX - 5, xL + 8)} ${baseY + dir * amp}`,
        `Q ${midX} ${baseY + dir * amp}, ${midX} ${baseY + dir * amp * 1.8}`,
        `Q ${midX} ${baseY + dir * amp}, ${Math.min(xR - 8, midX + 5)} ${baseY + dir * amp}`,
        `L ${Math.max(midX, xR - 8)} ${baseY + dir * amp}`,
        `Q ${xR} ${baseY + dir * amp}, ${xR} ${baseY}`,
      ].join(' ');
      if (isSel) ag.appendChild(el('path', { d, fill: 'none', stroke: 'rgba(37,99,235,0.28)', 'stroke-width': '6' }));
      ag.appendChild(el('path', { d, fill: 'none', stroke: color, 'stroke-width': '1.4', 'stroke-linecap': 'round' }));
    } else if (ann.kind === 'square') {
      const baseY = isBelow ? botY + 2 + extraPx : topY - 2 - extraPx;
      const dir = isBelow ? -1 : 1;
      const d = `M ${xL} ${baseY + dir * 4} L ${xL} ${baseY} L ${xR} ${baseY} L ${xR} ${baseY + dir * 4}`;
      if (isSel) ag.appendChild(el('path', { d, fill: 'none', stroke: 'rgba(37,99,235,0.28)', 'stroke-width': '6' }));
      ag.appendChild(el('path', { d, fill: 'none', stroke: color, 'stroke-width': '1.4' }));
    } else if (ann.kind === 'box') {
      const boxTop = Math.min(...spanBoxes.map((box) => box.highlightTop));
      const boxBottom = Math.max(...spanBoxes.map((box) => box.highlightBottom));
      const radius = ann.roundedCorners === false ? 0 : BOX_CORNER_RADIUS_PT * PT_PX;
      const bs = ann.boxStyle || 'dashed';
      const dash = bs === 'solid' ? null : bs === 'dotted' ? '2 3' : '5 3';
      if (isSel) {
        ag.appendChild(el('rect', {
          x: xL, y: boxTop, width: xR - xL, height: boxBottom - boxTop, rx: radius,
          fill: 'none', stroke: 'rgba(37,99,235,0.25)', 'stroke-width': '5',
        }));
      }
      ag.appendChild(el('rect', {
        x: xL, y: boxTop, width: xR - xL, height: boxBottom - boxTop, rx: radius,
        fill: 'none', stroke: color, 'stroke-width': '1.35', 'stroke-dasharray': dash,
      }));
    }

    if (ann.label && ann.label.trim()) {
      const ly = isBelow ? botY + 20 + extraPx : topY - 14 - extraPx;
      ag.appendChild(el('text', {
        x: midX,
        y: ly,
        'text-anchor': 'middle',
        'font-family': 'var(--font-tree)',
        'font-style': 'italic',
        'font-size': '12.5',
        fill: color,
      }, inlineLabelSpans(ann.label.trim(), 12.5)));
    }
    lAnnotations.appendChild(ag);
  });

  // Connectors
  const defs = svg.querySelector('defs');
  Array.from(defs.querySelectorAll('.dyn-marker')).forEach((d) => d.remove());

  function ensureMarker(kind, color, idSuffix) {
    if (kind === 'none') return null;
    const mid = `mk_${kind}_${idSuffix}`;
    if (kind === 'arrow-end' || kind === 'arrow-start') {
      const mk = el('marker', {
        id: mid,
        class: 'dyn-marker',
        markerWidth: '8',
        markerHeight: '8',
        refX: '6.5',
        refY: '4',
        orient: kind === 'arrow-start' ? 'auto-start-reverse' : 'auto',
      }, [
        el('path', { d: 'M 1 1.2 L 7 4 L 1 6.8 L 2.5 4 Z', fill: color }),
      ]);
      defs.appendChild(mk);
      return `url(#${mid})`;
    }
    if (kind === 'dot') {
      const mk = el('marker', {
        id: mid,
        class: 'dyn-marker',
        markerWidth: '7',
        markerHeight: '7',
        refX: '3.5',
        refY: '3.5',
      }, [
        el('circle', { cx: '3.5', cy: '3.5', r: '2.4', fill: color }),
      ]);
      defs.appendChild(mk);
      return `url(#${mid})`;
    }
    return null;
  }

  (state.connectors || []).forEach((c, idx) => {
    const fb = boxes.get(c.fromId);
    const tb = boxes.get(c.toId);
    if (!fb || !tb) return;

    const p1 = getAnchorPoint(fb, c.fromAnchor || 'south', c.fromXShift || 0, c.fromYShift || 0);
    const p2 = getAnchorPoint(tb, c.toAnchor || 'south', c.toXShift || 0, c.toYShift || 0);

    const color = colorToCss(c.color) || '#0f172a';
    let sw = '1.45';
    if (c.thickness === 'thin') sw = '1';
    else if (c.thickness === 'thick') sw = '2.2';
    else if (c.thickness === 'very thick') sw = '2.8';

    let dash = null;
    if (c.linePattern === 'dashed') dash = '6 4';
    else if (c.linePattern === 'densely dashed') dash = '4 2.5';
    else if (c.linePattern === 'dotted') dash = '2 3.2';

    let d = '';
    let labelPt = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const routing = c.routing === 'curved' ? 'curved' : 'right-angle';

    if (routing === 'right-angle') {
      const dropVal = c.useArrowHeight ? 2.5 : Number(Number(c.dropDepth ?? 2.5).toFixed(2));
      const dropPx = parseLenPx(dropVal, c.dropUnit || 'ex', 18.75);
      const raMode = c.raMode === 'u-above' || c.direction === 'above' ? 'u-above' : 'u-below';

      const midY = raMode === 'u-above' ? p1.y - dropPx : p1.y + dropPx;
      const pts = [p1, { x: p1.x, y: midY }, { x: p2.x, y: midY }, p2];
      labelPt = { x: (p1.x + p2.x) / 2, y: midY };

      if (c.roundedCorners !== false) {
        const segs = [`M ${pts[0].x} ${pts[0].y}`];
        for (let i = 1; i < pts.length - 1; i++) {
          const prev = pts[i - 1];
          const curr = pts[i];
          const next = pts[i + 1];
          const len1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
          const len2 = Math.hypot(next.x - curr.x, next.y - curr.y);
          const r = Math.min(3.5, len1 * 0.4, len2 * 0.4);
          if (r > 0.5 && len1 > 0 && len2 > 0) {
            const pA = { x: curr.x - ((curr.x - prev.x) / len1) * r, y: curr.y - ((curr.y - prev.y) / len1) * r };
            const pB = { x: curr.x + ((next.x - curr.x) / len2) * r, y: curr.y + ((next.y - curr.y) / len2) * r };
            segs.push(`L ${pA.x} ${pA.y} Q ${curr.x} ${curr.y}, ${pB.x} ${pB.y}`);
          } else {
            segs.push(`L ${curr.x} ${curr.y}`);
          }
        }
        segs.push(`L ${pts[pts.length - 1].x} ${pts[pts.length - 1].y}`);
        d = segs.join(' ');
      } else {
        d = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
      }
    } else {
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 40;
      const loose = (c.looseness != null ? c.looseness : 1.0) * dist * 0.3915;
      const radOut = ((c.outAngle ?? -90) * Math.PI) / 180;
      const radIn = ((c.inAngle ?? -90) * Math.PI) / 180;
      const c1x = p1.x + Math.cos(radOut) * loose;
      const c1y = p1.y - Math.sin(radOut) * loose;
      const c2x = p2.x + Math.cos(radIn) * loose;
      const c2y = p2.y - Math.sin(radIn) * loose;
      d = `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
      labelPt = {
        x: 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x,
        y: 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y,
      };
    }

    let mStart = null;
    let mEnd = null;
    if (c.arrowHead === '->') mEnd = ensureMarker('arrow-end', color, idx);
    else if (c.arrowHead === '<-') mStart = ensureMarker('arrow-start', color, idx);
    else if (c.arrowHead === '<->') {
      mStart = ensureMarker('arrow-start', color, idx);
      mEnd = ensureMarker('arrow-end', color, idx);
    } else if (c.arrowHead === 'o->') {
      mStart = ensureMarker('dot', color, idx);
      mEnd = ensureMarker('arrow-end', color, idx);
    } else if (c.arrowHead === 'o-o') {
      mStart = ensureMarker('dot', color, idx);
      mEnd = ensureMarker('dot', color, idx);
    }

    const cg = el('g', { 'data-connector-id': c.id });
    if (ui.selectedConnectorId === c.id) {
      cg.appendChild(el('path', { d, class: 'svg-connector-sel' }));
    }
    cg.appendChild(el('path', {
      d,
      fill: 'none',
      stroke: color,
      'stroke-width': sw,
      'stroke-dasharray': dash,
      'marker-start': mStart,
      'marker-end': mEnd,
    }));
    cg.appendChild(el('path', { d, class: 'svg-connector-hit' }));

    if (c.blocked) {
      cg.appendChild(el('circle', {
        cx: labelPt.x,
        cy: labelPt.y,
        r: '6.5',
        fill: '#fcfdff',
      }));
      cg.appendChild(el('path', {
        d: `M ${labelPt.x - 4} ${labelPt.y - 4} L ${labelPt.x + 4} ${labelPt.y + 4} M ${labelPt.x + 4} ${labelPt.y - 4} L ${labelPt.x - 4} ${labelPt.y + 4}`,
        fill: 'none',
        stroke: color,
        'stroke-width': '1.9',
        'stroke-linecap': 'round',
      }));
    }

    if (c.label && c.label.trim()) {
      let lx = labelPt.x;
      let ly = labelPt.y;
      let anchor = 'middle';
      const extra = c.blocked ? 5 : 0;
      if (c.labelPos === 'below') ly += 13 + extra;
      else if (c.labelPos === 'above') ly -= 6 + extra;
      else if (c.labelPos === 'left') { lx -= 8 + extra; anchor = 'end'; }
      else if (c.labelPos === 'right') { lx += 8 + extra; anchor = 'start'; }

      cg.appendChild(el('text', {
        x: lx,
        y: ly,
        'text-anchor': anchor,
        'font-family': 'var(--font-tree)',
        'font-style': c.labelItalic !== false ? 'italic' : 'normal',
        'font-size': '13',
        fill: color,
      }, inlineLabelSpans(c.label.trim(), 13)));
    }

    lConnectors.appendChild(cg);
  });

  // Callouts
  (state.callouts || []).forEach((cal, idx) => {
    const tb = boxes.get(cal.targetId);
    if (!tb) return;
    const ox = (cal.offsetX || 0) * EM_PX;
    const oy = -(cal.offsetY || 0) * EM_PX;
    let cx = tb.cx + ox;
    let cy = tb.cy + oy;
    let textAnchor = 'middle';
    if (cal.relPos === 'left') { cx = tb.left - Math.abs(ox) - 18; textAnchor = 'end'; }
    else if (cal.relPos === 'right') { cx = tb.right + Math.abs(ox) + 18; textAnchor = 'start'; }
    else if (cal.relPos === 'above') { cy = tb.top - Math.abs(oy) - 12; }
    else if (cal.relPos === 'below') { cy = tb.bottom + Math.abs(oy) + 12; }

    const color = colorToCss(cal.color) || '#0f172a';
    const rich = formatInlineLatex(cal.text || 'note');
    const cg = el('g', { 'data-callout-id': cal.id, style: 'cursor:pointer' });

    const txt = el('text', {
      x: cx,
      y: cy,
      class: 'svg-text-line',
      'text-anchor': textAnchor,
      fill: color,
      'font-style': rich.italic ? 'italic' : 'normal',
      'font-weight': rich.bold ? '700' : '400',
    });
    for (const span of inlineLabelSpans(cal.text || 'note', 13.5)) txt.appendChild(span);
    cg.appendChild(txt);

    if (cal.hasArrow !== false) {
      const startPt = {
        x: cal.relPos === 'left' ? cx + 6 : cal.relPos === 'right' ? cx - 6 : cx,
        y: cal.relPos === 'above' ? cy + 8 : cal.relPos === 'below' ? cy - 8 : cy,
      };
      const endPt = getAnchorPoint(tb, cal.targetAnchor || 'south', cal.targetXShift || 0, cal.targetYShift || 0);
      const mk = ensureMarker('arrow-end', color, `cal_${idx}`);
      let pathD = `M ${startPt.x} ${startPt.y} L ${endPt.x} ${endPt.y}`;
      if (cal.routing === 'curved') {
        const dist = Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) * 0.45;
        const r1 = ((cal.outAngle ?? 90) * Math.PI) / 180;
        const r2 = ((cal.inAngle ?? -90) * Math.PI) / 180;
        const c1x = startPt.x + Math.cos(r1) * dist;
        const c1y = startPt.y - Math.sin(r1) * dist;
        const c2x = endPt.x + Math.cos(r2) * dist;
        const c2y = endPt.y - Math.sin(r2) * dist;
        pathD = `M ${startPt.x} ${startPt.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${endPt.x} ${endPt.y}`;
      }
      cg.appendChild(el('path', {
        d: pathD,
        fill: 'none',
        stroke: color,
        'stroke-width': '1.45',
        'marker-end': mk,
      }));
    }
    lCallouts.appendChild(cg);
  });

  if (ui.mode === 'connect' && ui.connectSourceId && ui.mouseWorldPt) {
    const sb = boxes.get(ui.connectSourceId);
    if (sb) {
      lOverlay.appendChild(el('line', {
        x1: sb.cx,
        y1: sb.bottom,
        x2: ui.mouseWorldPt.x,
        y2: ui.mouseWorldPt.y,
        stroke: '#7c3aed',
        'stroke-width': '2',
        'stroke-dasharray': '5 4',
      }));
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes.values()) {
    minX = Math.min(minX, b.left - 35);
    maxX = Math.max(maxX, b.right + 35);
    minY = Math.min(minY, b.top - 55);
    maxY = Math.max(maxY, b.bottom + 65);
  }
  for (const layer of [lAnnotations, lConnectors, lCallouts]) {
    const bounds = layer?.getBBox?.();
    if (!bounds || (!bounds.width && !bounds.height)) continue;
    minX = Math.min(minX, bounds.x - 15);
    maxX = Math.max(maxX, bounds.x + bounds.width + 15);
    minY = Math.min(minY, bounds.y - 15);
    maxY = Math.max(maxY, bounds.y + bounds.height + 15);
  }
  if (!Number.isFinite(minX)) {
    minX = -50; maxX = 250; minY = -40; maxY = 100;
  }
  maxY = Math.max(maxY, cursorY + 45);

  return {
    boxes,
    bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
  };
}

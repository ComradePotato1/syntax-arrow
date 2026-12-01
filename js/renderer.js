import { colorToCss, collectTokens, findMatchingBracketId } from './state.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const EM_PX = 15.5; // matches SVG font-size 15.5px (ling-200b 11pt = 10.95pt)
const EX_PX = EM_PX * 0.432; // matches Libertine/CM ex/em ratio (~4.73pt / 10.95pt)
const PT_PX = EM_PX / 10.95;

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
    const priM = raw.match(/^\\primary\{([\s\S]*)\}$/);
    if (priM) { bold = true; raw = priM[1]; changed = true; continue; }
    const secM = raw.match(/^\\secondary\{([\s\S]*)\}$/);
    if (secM) { italic = true; raw = secM[1]; changed = true; continue; }
    const scM = raw.match(/^\\textsc\{([\s\S]*)\}$/);
    if (scM) { smallCaps = true; raw = scM[1]; changed = true; continue; }
  }

  // Handle pure \gap token specially (\rule[-1.25pt]{1.5em}{0.75pt}\, in ling-200b.cls)
  if (raw === '\\gap' && !opts.index) {
    const ruleW = 1.5 * EM_PX;
    const thinSpace = 0.167 * EM_PX;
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
    .replace(/\\gap/g, '____')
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
    const up = (val || '').replace(/\$/g, '').replace(/[a-z]/g, (letter) => letter.toUpperCase());
    segments.push({ text: '[', sub: inSub });
    if (kind === 'mf') {
      segments.push({ text: '•', featSym: true, sub: inSub });
      segments.push({ text: up, smallCaps: true, sub: inSub });
      segments.push({ text: '•', featSym: true, sub: inSub });
    } else if (kind === 'hf') {
      segments.push({ text: '+', featSym: true, sub: inSub });
      segments.push({ text: up, smallCaps: true, sub: inSub });
      segments.push({ text: '+', featSym: true, sub: inSub });
    } else if (kind === 'af') {
      segments.push({ text: '⋆', featSym: true, sub: inSub });
      segments.push({ text: up, smallCaps: true, sub: inSub });
      segments.push({ text: '⋆', featSym: true, sub: inSub });
    } else if (kind === 'mvf') {
      segments.push({ text: '∧', featSym: true, sub: inSub });
      segments.push({ text: up, smallCaps: true, sub: inSub });
      segments.push({ text: '∧', featSym: true, sub: inSub });
    } else {
      segments.push({ text: up, smallCaps: true, sub: inSub });
    }
    segments.push({ text: ']', sub: inSub });
    if (satPrefix === 's') {
      segments.push({ text: '✓', sub: inSub });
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
  const tokenRegex = /\\xbar\{([^}]*)\}|\\head\{([^}]*)\}|\\(past|pres)\b|\\tr\{([^}]*)\}|\\ind\{([^}]*)\}|\\textsubscript\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}|\\spec\{([^}]*)\}|\\comp\{([^}]*)\}|\\textsc\{([^}]*)\}|\\lb\{([^}]*)\}\{([^}]*)\}|\\(s?)(mf|hf|af|mvf|feature)\{([^}]*)\}|\$([^$]+)\$/g;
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
      segments.push({ text: '0', sup: true, nestedSub: isTokenSub });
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
      segments.push({ text: m[5], sub: true, nestedSub: isTokenSub });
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
      const scriptRegex = /([_^])(?:\{([^{}]*)\}|([^{}]))/gu;
      let mathLast = 0;
      for (const script of math.matchAll(scriptRegex)) {
        if (script.index > mathLast) {
          segments.push({ text: math.slice(mathLast, script.index), italic: true, sub: isTokenSub });
        }
        segments.push({
          text: script[2] ?? script[3],
          sub: script[1] === '_',
          sup: script[1] === '^',
          nestedSub: isTokenSub,
        });
        mathLast = script.index + script[0].length;
      }
      if (mathLast < math.length) segments.push({ text: math.slice(mathLast), italic: true, sub: isTokenSub });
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

function createTextElement(tok, rich, effColor) {
  const txt = el('text', {
    x: 0,
    y: 0,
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
      if (isNested) fontSize = '8.8';
      else if (seg.featSym) fontSize = '12.2';
      else if (seg.smallCaps) fontSize = '10.2';
      else fontSize = '11.3';
    } else if (seg.sub || seg.sup) {
      if (seg.featSym) fontSize = '12.2';
      else if (seg.smallCaps) fontSize = '10.2';
      else fontSize = '11.3';
    } else if (seg.featSym) {
      fontSize = '16.5';
    } else if (seg.smallCaps) {
      fontSize = '13';
    }

    let shift;
    if (wholeTokenSub) {
      // Whole token text node is shifted down at <text y=...>; only nested sub/sup shifts further.
      if (isNested && seg.sup) shift = '3.5';
      else if (isNested && seg.sub) shift = '-2.5';
    } else if (isSubOrSup) {
      shift = seg.sup ? '5' : '-4.2';
    }

    txt.appendChild(el('tspan', {
      'font-size': fontSize,
      'font-style': seg.italic ? 'italic' : undefined,
      'font-variant': seg.preserveCase ? 'normal' : seg.smallCaps ? 'small-caps' : undefined,
      'letter-spacing': seg.featSym ? (wholeTokenSub || seg.sub ? '0.9' : '1.1') : undefined,
      'baseline-shift': shift,
      'text-decoration': seg.overbar ? 'overline' : undefined,
    }, [seg.text]));
  }
  return txt;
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
  const txt = el('text', {
    x: 0,
    y: 0,
    class: 'svg-text-line',
    fill: defaultColor,
  });
  txt.appendChild(el('tspan', { 'font-size': '16' }, ['[']));
  for (const seg of subRich.segments) {
    txt.appendChild(el('tspan', {
      'font-size': '10.5',
      'font-variant': seg.preserveCase ? 'normal' : undefined,
      'baseline-shift': '-4',
      'text-decoration': seg.overbar ? 'overline' : undefined,
    }, [seg.text]));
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
      const isNode = Boolean(tok.name || referencedIds.has(tok.id));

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
        measuredW = (typeof txtEl.getComputedTextLength === 'function' && txtEl.getComputedTextLength() > 0)
          ? txtEl.getComputedTextLength()
          : fallbackW;
      } else if (tok.kind === 'lb-close') {
        txtEl = el('text', {
          x: 0, y: 0, class: 'svg-text-line', fill: isMatchBracket ? '#0f766e' : '#0f172a', 'font-size': '16',
        }, [']']);
        g.appendChild(txtEl);
        measuredW = (typeof txtEl.getComputedTextLength === 'function' && txtEl.getComputedTextLength() > 0)
          ? txtEl.getComputedTextLength()
          : 7;
      } else {
        rich = formatInlineLatex(tok.text, tok);
        const effColor = tok.color ? colorToCss(tok.color) : (tok.unpronounced ? '#94a3b8' : '#0f172a');
        if (rich.isGapOnly) {
          measuredW = rich.approxWidth;
        } else {
          txtEl = createTextElement(tok, rich, effColor);
          g.appendChild(txtEl);
          measuredW = (typeof txtEl.getComputedTextLength === 'function' && txtEl.getComputedTextLength() > 0)
            ? txtEl.getComputedTextLength()
            : rich.approxWidth;
        }
      }

      let gap = 0;
      if (prevKind !== null) {
        if (prevKind === 'lb-open' || tok.kind === 'lb-close') {
          // \, = 0.167em; if followed by \tkn, \tkn adds ~ - 0.5ex = +0.114em
          gap = (0.167 + (isNode ? 0.114 : 0)) * EM_PX;
        } else if (tok.subscript) {
          // No inter-word space before subscript tokens; only \tkn's (~ - 0.5ex)
          gap = isNode ? 0.114 * EM_PX : 0;
        } else {
          // Normal LaTeX inter-word space (0.33em) + \tkn offset (0.114em) if linked
          gap = (0.33 + (isNode ? 0.114 : 0)) * EM_PX;
        }
      }
      xPos += gap;
      const left = xPos;
      const right = xPos + measuredW;
      const cx = (left + right) / 2;
      const isSubTok = Boolean(tok.subscript && tok.kind !== 'lb-open' && tok.kind !== 'lb-close');
      const subOffsetY = isSubTok ? 4.5 : 0;
      const cy = cursorY + rowHeight / 2 + subOffsetY;
      const boxTop = isSubTok ? cursorY + 5 : cursorY;
      const boxBottom = isSubTok ? cursorY + rowHeight + 3 : cursorY + rowHeight;

      // Position background rect and visual glyph
      bgRect.setAttribute('x', String(left - 2));
      bgRect.setAttribute('y', String(boxTop - 1));
      bgRect.setAttribute('width', String(measuredW + 4));
      bgRect.setAttribute('height', String((boxBottom - boxTop) + 2));

      if (txtEl) {
        txtEl.setAttribute('x', String(cx));
        txtEl.setAttribute('y', String(cy));
      } else if (rich && rich.isGapOnly) {
        const effColor = tok.color ? colorToCss(tok.color) : (tok.unpronounced ? '#94a3b8' : '#0f172a');
        g.appendChild(el('line', {
          x1: left,
          y1: cy + 5,
          x2: left + rich.ruleWidth,
          y2: cy + 5,
          stroke: effColor,
          'stroke-width': '1.4',
        }));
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
      const tknLeft = isNode ? Math.min(right - 2, left + 0.5 * EX_PX) : left;
      const tknRight = right;

      boxes.set(tok.id, {
        left,
        right,
        tknLeft,
        tknRight,
        top: boxTop,
        bottom: boxBottom,
        cx,
        cy: (boxTop + boxBottom) / 2,
        token: tok,
      });
      xPos = right;
      prevKind = tok.kind || 'token';
    });

    const extraPx = line.spaceAfter ? parseLenPx(line.spaceAfter, 'em', 0) : 0;
    cursorY += rowHeight + 12 + extraPx;
  });

  // Span Annotations (with automatic overlap stacking so multiple underlines/braces never collide)
  const tokOrder = new Map();
  entries.forEach((e, idx) => tokOrder.set(e.token.id, idx));
  const placedSpans = { below: [], above: [] };

  (state.annotations || []).forEach((ann) => {
    const b1 = boxes.get(ann.startId);
    const b2 = boxes.get(ann.endId) || b1;
    if (!b1 || !b2) return;
    const xL = Math.min(b1.tknLeft ?? b1.left, b2.tknLeft ?? b2.left);
    const xR = Math.max(b1.tknRight ?? b1.right, b2.tknRight ?? b2.right);
    const topY = Math.min(b1.top, b2.top);
    const botY = Math.max(b1.bottom, b2.bottom);
    const isBelow = (ann.kind === 'focus' || ann.kind === 'underline') ? true : (ann.position || 'below') === 'below';
    const color = colorToCss(ann.color) || '#1e293b';
    const midX = (xL + xR) / 2;
    const isSel = ui.selectedAnnotationId === ann.id;

    let track = 0;
    if (ann.kind !== 'box') {
      const side = isBelow ? 'below' : 'above';
      const lo = Math.min(tokOrder.get(ann.startId) ?? 0, tokOrder.get(ann.endId) ?? 0);
      const hi = Math.max(tokOrder.get(ann.startId) ?? 0, tokOrder.get(ann.endId) ?? 0);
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
      const bs = ann.boxStyle || 'dashed';
      const dash = bs === 'solid' ? null : bs === 'dotted' ? '2 3' : '5 3';
      if (isSel) {
        ag.appendChild(el('rect', {
          x: xL, y: topY - 2, width: xR - xL, height: botY - topY + 4, rx: 3,
          fill: 'none', stroke: 'rgba(37,99,235,0.25)', 'stroke-width': '5',
        }));
      }
      ag.appendChild(el('rect', {
        x: xL, y: topY - 2, width: xR - xL, height: botY - topY + 4, rx: 3,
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
      const dropVal = c.useArrowHeight ? 2.5 : (c.dropDepth ?? 2.5);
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
  if (!Number.isFinite(minX)) {
    minX = -50; maxX = 250; minY = -40; maxY = 100;
  }
  maxY = Math.max(maxY, cursorY + 45);

  return {
    boxes,
    bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
  };
}

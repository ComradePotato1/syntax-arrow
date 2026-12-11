import {
  genId,
  makeToken,
  makeLbOpen,
  makeLbClose,
  makeLine,
  makeConnector,
  makeSpanAnnotation,
  makeCallout,
} from './state.js?v=20261201c';

function findRootBracketIndex(src) {
  let braceDepth = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{' && src[i - 1] !== '\\') braceDepth += 1;
    else if (ch === '}' && src[i - 1] !== '\\') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '[' && braceDepth === 0) return i;
  }
  return -1;
}

/**
 * Parses a \begin{forest}...\end{forest} tree into a lightweight AST plus
 * extracted connectors, brackets, projected features, and callouts.
 */
export function parseForestAst(rawInput) {
  let src = (rawInput || '').trim();
  const m = src.match(/\\begin\{forest\}([\s\S]*?)\\end\{forest\}/);
  if (m) src = m[1].trim();

  src = src.replace(/(^|[^\\])%[^\n]*/g, '$1');

  const firstBracket = findRootBracketIndex(src);
  if (firstBracket === -1) {
    throw new Error('Could not find a root "[" bracket inside the forest block.');
  }

  let pos = firstBracket;
  const namedNodeMap = new Map();
  const fitNodeMap = new Map();
  const embeddedTikzBlocks = [];

  function skipWs() {
    while (pos < src.length && /\s/.test(src[pos])) pos += 1;
  }

  function readBalancedBraces() {
    let depth = 0;
    let out = '';
    while (pos < src.length) {
      const ch = src[pos];
      out += ch;
      if (ch === '{' && src[pos - 1] !== '\\') depth += 1;
      else if (ch === '}' && src[pos - 1] !== '\\') {
        depth -= 1;
        if (depth === 0) {
          pos += 1;
          return out;
        }
      }
      pos += 1;
    }
    return out;
  }

  function splitCommaOptions(rawHeader) {
    const parts = [];
    let cur = '';
    let braceDepth = 0;
    for (let i = 0; i < rawHeader.length; i++) {
      const ch = rawHeader[i];
      if (ch === '{' && rawHeader[i - 1] !== '\\') braceDepth += 1;
      else if (ch === '}' && rawHeader[i - 1] !== '\\') braceDepth = Math.max(0, braceDepth - 1);
      if (ch === ',' && braceDepth === 0) {
        parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }

  function parseSubtree() {
    skipWs();
    if (src[pos] !== '[') {
      throw new Error(`Expected "[" at index ${pos}`);
    }
    pos += 1;

    let header = '';
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '{' && src[pos - 1] !== '\\') {
        header += readBalancedBraces();
        continue;
      }
      if (ch === '[' || ch === ']') break;
      header += ch;
      pos += 1;
    }

    const parts = splitCommaOptions(header);
    const labelPart = (parts.shift() || '').trim();
    const rawLines = labelPart === '' ? [] : labelPart.split(/\\\\/).map((x) => x.trim()).filter((x) => x !== '');

    const node = {
      id: genId('fn'),
      name: '',
      rawLines,
      unpronounced: false,
      nodeColor: '',
      bracket: null,
      projFeatures: [],
      children: [],
    };

    for (const opt of parts) {
      if (!opt) continue;
      if (opt.startsWith('name=')) {
        node.name = opt.slice(5).trim();
        namedNodeMap.set(node.name, node.id);
      } else if (opt === 'unpronounced') {
        node.unpronounced = true;
      } else if (opt.startsWith('text=')) {
        node.nodeColor = opt.slice(5).trim();
      } else if (opt.startsWith('tikz=')) {
        const tikzBody = opt.slice(5).trim().replace(/^\{|\}$/g, '');
        embeddedTikzBlocks.push(tikzBody);
        const fitM = tikzBody.match(/fit to=tree\]\s*\(([^)]+)\)/);
        if (fitM) {
          const fitName = fitM[1].trim();
          fitNodeMap.set(fitName, node.id);
          if (!node.name) node.name = fitName;
        }
        if (tikzBody.includes('brace') || tikzBody.includes('rectangle') || tikzBody.includes('south west) --')) {
          const isAbove = tikzBody.includes('north west') && !tikzBody.includes('mirror');
          const kind = tikzBody.includes('rectangle') ? 'box' : (tikzBody.includes('brace') ? 'brace' : 'square');
          node.bracket = {
            kind,
            position: isAbove ? 'above' : 'below',
            boxStyle: tikzBody.includes('dotted') ? 'dotted' : tikzBody.includes('dashed') ? 'dashed' : 'solid',
          };
        }
      }
    }

    while (pos < src.length) {
      skipWs();
      if (src[pos] === '[') {
        node.children.push(parseSubtree());
      } else if (src[pos] === ']') {
        pos += 1;
        break;
      } else {
        pos += 1;
      }
    }

    return node;
  }

  const root = parseSubtree();
  const rest = src.slice(pos).trim();
  const allTikz = [rest, ...embeddedTikzBlocks].join('\n');

  function findForestNodeById(n, id) {
    if (n.id === id) return n;
    for (const ch of n.children || []) {
      const f = findForestNodeById(ch, id);
      if (f) return f;
    }
    return null;
  }

  // Extract \pic {proj-feature={target}{\smf{d}}};
  const projRegex = /\\pic\s*\{proj-feature=\{([^}]+)\}\{(\\[^}]+(?:\{[^}]*\})?)\}\}\s*;/g;
  let prm;
  while ((prm = projRegex.exec(allTikz)) !== null) {
    const tid = namedNodeMap.get(prm[1].trim()) || fitNodeMap.get(prm[1].trim());
    if (!tid) continue;
    const fNode = findForestNodeById(root, tid);
    if (fNode) fNode.projFeatures.push(prm[2].trim());
  }

  const rawConnectors = [];
  const rawCallouts = [];
  const calloutNodeMap = new Map();

  const calNodeRegex = /\\node\s*\[([^\]]*)\]\s*\(([^)]+)\)\s*\{([\s\S]*?)\}\s*;/g;
  let cnm;
  while ((cnm = calNodeRegex.exec(allTikz)) !== null) {
    const nOpts = cnm[1];
    const calName = cnm[2].trim();
    const calText = cnm[3].trim();
    const ofM = nOpts.match(/(left|right|above|below)=([0-9.]+)em\s+of\s+([a-zA-Z0-9_]+)/);
    if (!ofM) continue;
    const tid = namedNodeMap.get(ofM[3]) || fitNodeMap.get(ofM[3]);
    if (!tid) continue;
    const cal = {
      targetForestId: tid,
      text: calText,
      relPos: ofM[1],
      hasArrow: false,
      routing: 'curved',
      outAngle: 0,
      inAngle: 225,
    };
    rawCallouts.push(cal);
    calloutNodeMap.set(calName, cal);
  }

  const drawRegex = /\\draw\s*\[([^\]]*)\]\s*([\s\S]*?);/g;
  let dm;
  while ((dm = drawRegex.exec(allTikz)) !== null) {
    const opts = dm[1];
    const body = dm[2].trim();
    if (
      opts.includes('brace') ||
      opts.includes('decorate') ||
      body.includes('.south west) --') ||
      body.includes('.south east) --') ||
      body.includes('.north west) --') ||
      body.includes('.north east) --') ||
      body.includes('rectangle')
    ) continue;

    let blocked = false;
    let label = '';
    let labelPos = 'below';
    let labelItalic = true;
    let bodyNoNode = body;
    const nodeRegex = /node\s*\[([^\]]*)\]\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
    let nm;
    while ((nm = nodeRegex.exec(body)) !== null) {
      const nOpts = nm[1];
      const nContent = nm[2].trim();
      bodyNoNode = bodyNoNode.replace(nm[0], '');
      if (nContent === '\\nej' || nContent === '\\ding{55}') blocked = true;
      else if (nContent) {
        label = nContent;
        if (nOpts.includes('above')) labelPos = 'above';
        else if (nOpts.includes('left')) labelPos = 'left';
        else if (nOpts.includes('right')) labelPos = 'right';
        if (nOpts.includes('font=') && !nOpts.includes('\\itshape')) labelItalic = false;
      }
    }

    const coordPattern = /\((?:\[([^\]]*)\])?([a-zA-Z0-9_]+)(?:\.([a-z ]+))?\)/g;
    const coords = [];
    let cm;
    while ((cm = coordPattern.exec(bodyNoNode)) !== null) {
      coords.push({ shift: cm[1] || '', name: cm[2], anchor: (cm[3] || 'south').trim() });
    }
    if (coords.length < 2) continue;
    const c1 = coords[0];
    const c2 = coords[coords.length - 1];

    if (calloutNodeMap.has(c1.name)) {
      const cal = calloutNodeMap.get(c1.name);
      cal.hasArrow = true;
      if (body.includes('to[')) {
        cal.routing = 'curved';
        const outM = body.match(/out=(-?[0-9.]+)/);
        const inM = body.match(/in=(-?[0-9.]+)/);
        if (outM) cal.outAngle = parseFloat(outM[1]);
        if (inM) cal.inAngle = parseFloat(inM[1]);
      } else {
        cal.routing = 'straight';
      }
      continue;
    }

    const fromForestId = namedNodeMap.get(c1.name) || fitNodeMap.get(c1.name);
    const toForestId = namedNodeMap.get(c2.name) || fitNodeMap.get(c2.name);
    if (!fromForestId || !toForestId) continue;

    let routing = 'right-angle';
    let raMode = 'u-below';
    let direction = 'below';
    let dropDepth = 2.5;
    let dropUnit = 'ex';
    let useArrowHeight = false;
    let outAngle = -90;
    let inAngle = -90;
    let looseness = 1.0;

    if (body.includes('to[')) {
      routing = 'curved';
      const outM = body.match(/out=(-?[0-9.]+)/);
      const inM = body.match(/in=(-?[0-9.]+)/);
      const looseM = body.match(/looseness=([0-9.]+)/);
      if (outM) outAngle = parseFloat(outM[1]);
      if (inM) inAngle = parseFloat(inM[1]);
      if (looseM) looseness = parseFloat(looseM[1]);
      direction = outAngle > 0 ? 'above' : 'below';
      raMode = direction === 'above' ? 'u-above' : 'u-below';
    } else {
      routing = 'right-angle';
      const stepM = body.match(/\+\+\(\s*(-?[0-9.]+)(em|ex)?\s*,\s*(-?[0-9.]+)(em|ex)?\s*\)/);
      if (stepM) {
        const dy = parseFloat(stepM[3]);
        dropUnit = stepM[4] || stepM[2] || 'em';
        dropDepth = +(Math.abs(dy)).toFixed(2);
        direction = dy > 0 ? 'above' : 'below';
        raMode = dy > 0 ? 'u-above' : 'u-below';
      } else {
        const isUp = c1.anchor.includes('north');
        direction = isUp ? 'above' : 'below';
        raMode = isUp ? 'u-above' : 'u-below';
      }
    }

    let arrowHead = 'none';
    if (opts.includes('<->')) arrowHead = '<->';
    else if (opts.includes('*->')) arrowHead = 'o->';
    else if (opts.includes('->') || opts.includes('mvt')) arrowHead = '->';
    else if (opts.includes('<-')) arrowHead = '<-';
    else if (opts.includes('*-*') || opts.includes('binding') || opts.includes('agree') || /\bo\b/.test(opts)) arrowHead = 'o-o';

    let linePattern = 'solid';
    if (opts.includes('densely dashed') || opts.includes('reconstruct')) linePattern = 'densely dashed';
    else if (opts.includes('dashed')) linePattern = 'dashed';
    else if (opts.includes('dotted') || opts.includes('agree')) linePattern = 'dotted';

    let thickness = 'semithick';
    if (opts.includes('very thick') || opts.includes('agree')) thickness = 'very thick';
    else if (opts.includes('thick')) thickness = 'thick';
    else if (opts.includes('thin')) thickness = 'thin';

    const colM = opts.match(/\b(red|blue|teal|orange|purple|violet|gray|brown|cyan|magenta|green!60!black)\b/);

    rawConnectors.push({
      fromForestId,
      toForestId,
      routing,
      raMode,
      direction,
      useArrowHeight,
      dropDepth,
      dropUnit,
      outAngle,
      inAngle,
      looseness,
      fromAnchor: direction === 'above' ? 'north' : 'south',
      toAnchor: direction === 'above' ? 'north' : 'south',
      arrowHead,
      linePattern,
      thickness,
      color: colM ? colM[1] : '',
      blocked,
      label,
      labelPos,
      labelItalic,
    });
  }

  return { root, rawConnectors, rawCallouts };
}

function isFeatureLine(line) {
  return /^\\(s?)(mf|hf|af|mvf|feature)\{/.test(line.trim());
}

/**
 * Normalizes tree-only satisfied macros (\smf{d}) into linear equivalents (\mf{d}\ja)
 * so linear subscript features lay cleanly side-by-side without \hphantom padding.
 */
function normalizeLinearFeature(rawFeat) {
  const s = rawFeat.trim();
  const satM = s.match(/^\\s(mf|hf|af|mvf)\{([\s\S]*)\}$/);
  if (satM) {
    return `\\${satM[1]}{${satM[2]}}\\ja`;
  }
  return s;
}

function isNullSymbol(line) {
  const s = line.trim();
  return s === '$\\emptyset$' || s === '\\emptyset';
}

function splitLeafParts(node) {
  const lines = node.rawLines || [];
  if (lines.length === 0) return { category: '', word: '', features: [] };
  if (lines.length === 1) return { category: '', word: lines[0], features: [] };
  const category = lines[0];
  const rest = lines.slice(1);
  const features = [];
  const words = [];
  for (const r of rest) {
    if (isFeatureLine(r)) features.push(normalizeLinearFeature(r));
    else words.push(r);
  }
  const word = words.length > 0 ? words.join(' ') : '';
  return { category, word, features };
}

function parseLeafWordToken(rawWord, opts, node) {
  let s = (rawWord || '').trim();
  let strike = false;
  let unpronounced = Boolean(opts.inheritedGray || node.unpronounced);
  let bold = false;
  let italic = false;
  let smallCaps = false;
  let color = node.nodeColor || '';

  const stM = s.match(/^\\st\{([\s\S]*)\}$/);
  if (stM) {
    strike = true;
    s = stM[1].replace(/^\\mbox\{([\s\S]*)\}$/, '$1');
  }
  const priM = s.match(/^\\primary\{([\s\S]*)\}$/);
  if (priM) { bold = true; s = priM[1]; }
  const secM = s.match(/^\\secondary\{([\s\S]*)\}$/);
  if (secM) { italic = true; s = secM[1]; }
  const scM = s.match(/^\\textsc\{([\s\S]*)\}$/);
  if (scM) { smallCaps = true; s = scM[1]; }

  if (opts.nullHandling === 'gap' && (strike || unpronounced || isNullSymbol(s))) {
    s = '\\gap';
    strike = false;
    unpronounced = false;
  }

  return makeToken(s, {
    name: node.name || '',
    strike,
    unpronounced,
    bold,
    italic,
    smallCaps,
    color,
  });
}

/**
 * Flattens a parsed forest AST into a lined SyntaxArrow state.
 * Preserves parent hierarchy via \lb{Parent}{...} and emits features as separate subscript nodes.
 */
export function flattenForestToArrowState(ast, options = {}) {
  const opts = {
    outputFormat: 'lb', // 'lb' | 'words'
    bracketTerminals: true,
    includeFeatures: true,
    nullHandling: 'keep', // 'keep' | 'gap' | 'omit-null'
    preserveArrows: true,
    ...options,
  };

  const forestSpanMap = new Map();
  const tokens = [];
  const annotations = [];

  function pushFeatureTokens(feats, isGray, color) {
    if (!opts.includeFeatures || !feats || feats.length === 0) return [];
    const created = [];
    for (const f of feats) {
      const fTok = makeToken(f, {
        subscript: true,
        unpronounced: isGray,
        color,
      });
      tokens.push(fTok);
      created.push(fTok);
    }
    return created;
  }

  function walk(node, inheritedGray = false) {
    const isGray = inheritedGray || Boolean(node.unpronounced);
    const hasChildren = node.children && node.children.length > 0;

    if (!hasChildren) {
      const { category, word, features } = splitLeafParts(node);
      if (opts.nullHandling === 'omit-null' && isNullSymbol(word)) {
        return null;
      }

      const allFeats = [
        ...features,
        ...(node.projFeatures || []).map(normalizeLinearFeature),
      ];
      const displayWord = word || (category && opts.outputFormat === 'words' ? category : '$\\emptyset$');
      const tok = parseLeafWordToken(displayWord, { ...opts, inheritedGray: isGray }, node);

      let lastTokId = tok.id;
      if (opts.outputFormat === 'lb' && opts.bracketTerminals && category) {
        tokens.push(makeLbOpen(category), tok);
        const fToks = pushFeatureTokens(allFeats, isGray, node.nodeColor || '');
        const closeTok = makeLbClose();
        tokens.push(closeTok);
        if (fToks.length) lastTokId = fToks[fToks.length - 1].id;
      } else {
        tokens.push(tok);
        const fToks = pushFeatureTokens(allFeats, isGray, node.nodeColor || '');
        if (fToks.length) lastTokId = fToks[fToks.length - 1].id;
      }

      const span = { firstTokenId: tok.id, lastTokenId: lastTokId, repTokenId: tok.id };
      forestSpanMap.set(node.id, span);
      return span;
    }

    const rawLines = node.rawLines || [];
    const parentLabel = rawLines[0] || '';
    const parentFeats = [
      ...rawLines.slice(1).filter(isFeatureLine).map(normalizeLinearFeature),
      ...(node.projFeatures || []).map(normalizeLinearFeature),
    ];

    let openTok = null;
    if (opts.outputFormat === 'lb' && parentLabel) {
      openTok = makeLbOpen(parentLabel);
      tokens.push(openTok);
    }

    const childSpans = [];
    for (const ch of node.children) {
      const cs = walk(ch, isGray);
      if (cs) childSpans.push(cs);
    }

    if (opts.outputFormat === 'lb' && parentLabel) {
      if (childSpans.length === 0) {
        const idx = tokens.indexOf(openTok);
        if (idx !== -1) tokens.splice(idx, 1);
        return null;
      }
      tokens.push(makeLbClose());
    }

    if (childSpans.length === 0) return null;
    const fToks = pushFeatureTokens(parentFeats, isGray, node.nodeColor || '');
    const firstId = childSpans[0].firstTokenId;
    const lastId = fToks.length ? fToks[fToks.length - 1].id : childSpans[childSpans.length - 1].lastTokenId;
    const repId = childSpans[0].repTokenId;
    const span = { firstTokenId: firstId, lastTokenId: lastId, repTokenId: repId };
    forestSpanMap.set(node.id, span);

    if (opts.preserveArrows && node.bracket) {
      annotations.push(makeSpanAnnotation(firstId, lastId, {
        kind: node.bracket.kind || 'brace',
        position: node.bracket.position || 'below',
        boxStyle: node.bracket.boxStyle || 'dashed',
      }));
    }

    return span;
  }

  walk(ast.root, false);

  const connectors = [];
  const callouts = [];

  if (opts.preserveArrows) {
    for (const rc of ast.rawConnectors || []) {
      const fSpan = forestSpanMap.get(rc.fromForestId);
      const tSpan = forestSpanMap.get(rc.toForestId);
      if (!fSpan || !tSpan) continue;
      connectors.push(makeConnector(fSpan.repTokenId, tSpan.repTokenId, {
        routing: rc.routing,
        raMode: rc.raMode,
        direction: rc.direction,
        useArrowHeight: rc.useArrowHeight,
        dropDepth: rc.dropDepth,
        dropUnit: rc.dropUnit,
        outAngle: rc.outAngle,
        inAngle: rc.inAngle,
        looseness: rc.looseness,
        fromAnchor: rc.fromAnchor,
        toAnchor: rc.toAnchor,
        arrowHead: rc.arrowHead,
        linePattern: rc.linePattern,
        thickness: rc.thickness,
        color: rc.color,
        blocked: rc.blocked,
        label: rc.label,
        labelPos: rc.labelPos,
        labelItalic: rc.labelItalic,
      }));
    }

    for (const cal of ast.rawCallouts || []) {
      const tSpan = forestSpanMap.get(cal.targetForestId);
      if (!tSpan) continue;
      callouts.push(makeCallout(tSpan.repTokenId, cal.text, {
        relPos: cal.relPos === 'left' || cal.relPos === 'right' ? 'above' : cal.relPos,
        offsetX: 0,
        offsetY: cal.relPos === 'above' ? 2 : -2,
        hasArrow: cal.hasArrow,
        routing: cal.routing,
        outAngle: cal.outAngle,
        inAngle: cal.inAngle,
      }));
    }
  }

  return {
    judgment: '',
    belowSkipMode: 'auto',
    belowSkipCustom: '2.75ex',
    lines: [makeLine(tokens.length ? tokens : [makeToken('XP')])],
    connectors,
    annotations,
    callouts,
  };
}

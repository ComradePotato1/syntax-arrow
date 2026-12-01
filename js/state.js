// Example state, undo/redo, color helpers, and token mutation utilities

let uidCounter = 1;
export function genId(prefix = 'id') {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidCounter}`;
}

export const LATEX_COLORS = [
  { label: 'Default', value: '', css: '#0f172a' },
  { label: 'Red', value: 'red', css: '#dc2626' },
  { label: 'Blue', value: 'blue', css: '#2563eb' },
  { label: 'Teal', value: 'teal', css: '#0d9488' },
  { label: 'Green', value: 'green!60!black', css: '#15803d' },
  { label: 'Orange', value: 'orange', css: '#ea580c' },
  { label: 'Purple', value: 'purple', css: '#9333ea' },
  { label: 'Violet', value: 'violet', css: '#7c3aed' },
  { label: 'Magenta', value: 'magenta', css: '#db2777' },
  { label: 'Brown', value: 'brown', css: '#92400e' },
  { label: 'Gray', value: 'gray', css: '#64748b' },
];

export function colorToCss(val) {
  if (!val) return '#0f172a';
  const found = LATEX_COLORS.find((c) => c.value === val);
  if (found) return found.css;
  if (val.startsWith('#')) return val;
  return val;
}

/**
 * Converts a #RRGGBB hex string into an exact comma-free xcolor expression
 * using {red, yellow, green, cyan, blue, magenta} + white + black.
 */
export function hexToTikzRgb(hex) {
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return 'black';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const M = Math.max(r, g, b);
  const m = Math.min(r, g, b);
  if (M <= 0.01) return 'black';
  if (M - m <= 0.01) {
    const p = Math.round(M * 100);
    return p >= 99 ? 'white' : `white!${p}!black`;
  }
  const rn = (r - m) / (M - m);
  const gn = (g - m) / (M - m);
  const bn = (b - m) / (M - m);

  let hue;
  if (rn >= gn && gn >= bn) {
    const p = Math.round((1 - gn) * 100);
    hue = p >= 99 ? 'red' : p <= 1 ? 'yellow' : `red!${p}!yellow`;
  } else if (gn >= rn && rn >= bn) {
    const p = Math.round((1 - rn) * 100);
    hue = p >= 99 ? 'green' : p <= 1 ? 'yellow' : `green!${p}!yellow`;
  } else if (gn >= bn && bn >= rn) {
    const p = Math.round((1 - bn) * 100);
    hue = p >= 99 ? 'green' : p <= 1 ? 'cyan' : `green!${p}!cyan`;
  } else if (bn >= gn && gn >= rn) {
    const p = Math.round((1 - gn) * 100);
    hue = p >= 99 ? 'blue' : p <= 1 ? 'cyan' : `blue!${p}!cyan`;
  } else if (bn >= rn && rn >= gn) {
    const p = Math.round((1 - rn) * 100);
    hue = p >= 99 ? 'blue' : p <= 1 ? 'magenta' : `blue!${p}!magenta`;
  } else {
    const p = Math.round((1 - bn) * 100);
    hue = p >= 99 ? 'red' : p <= 1 ? 'magenta' : `red!${p}!magenta`;
  }

  let expr = hue;
  const pw = Math.round((1 - m / M) * 100);
  if (pw < 99) expr = `${expr}!${pw}!white`;
  const pb = Math.round(M * 100);
  if (pb < 99) expr = `${expr}!${pb}!black`;
  return expr;
}

export function makeToken(text = 'word', opts = {}) {
  return {
    kind: 'token', // 'token' | 'lb-open' | 'lb-close'
    name: '', // optional TikZ \tkn{name}{...}; auto-assigned when targeted
    text,
    bold: false,
    italic: false,
    smallCaps: false,
    subscript: false,
    strike: false,
    unpronounced: false,
    color: '',
    index: '', // optional \ind{...}
    ...opts,
    id: opts.id || genId('tok'),
  };
}

export function makeLbOpen(label = 'XP', opts = {}) {
  return makeToken(label, { kind: 'lb-open', ...opts });
}

export function makeLbClose(opts = {}) {
  return makeToken('}', { kind: 'lb-close', ...opts });
}

export function makeLine(tokens = [], opts = {}) {
  return {
    id: genId('line'),
    judgment: '', // e.g. '*', '?', '??', '#'
    spaceAfter: '', // optional extra vertical space e.g. '1.5em'
    tokens: tokens.map((t) => (typeof t === 'string' ? makeToken(t) : t)),
    ...opts,
  };
}

export function makeConnector(fromId, toId, opts = {}) {
  const dir = opts.direction === 'above' ? 'above' : 'below';
  const defRaMode = dir === 'above' ? 'u-above' : 'u-below';
  return {
    id: genId('c'),
    fromId,
    toId,
    stylePreset: 'mvt',
    routing: 'right-angle', // 'right-angle' | 'curved'
    raMode: defRaMode, // 'u-below' | 'u-above'
    direction: dir, // 'below' | 'above'
    useArrowHeight: true, // when true, emits \ArrowHeight (2.5ex)
    dropDepth: 2.5,
    dropUnit: 'ex',
    roundedCorners: true,
    outAngle: dir === 'above' ? 90 : -90,
    inAngle: dir === 'above' ? 90 : -90,
    looseness: 1.0,
    fromAnchor: dir === 'above' ? 'north' : 'south',
    toAnchor: dir === 'above' ? 'north' : 'south',
    fromYShift: 0,
    toYShift: 0,
    fromXShift: 0,
    toXShift: 0,
    arrowHead: '->', // '->' | '<-' | '<->' | 'o->' | 'o-o' | 'none'
    linePattern: 'solid', // 'solid' | 'dashed' | 'densely dashed' | 'dotted'
    thickness: 'semithick',
    color: '',
    blocked: false,
    label: '',
    labelPos: dir === 'above' ? 'below' : 'above',
    labelItalic: true,
    labelFraction: 0.25,
    ...opts,
  };
}

export function makeSpanAnnotation(startId, endId, opts = {}) {
  return {
    id: genId('ann'),
    startId,
    endId: endId || startId,
    kind: 'brace', // 'brace' | 'square' | 'box' | 'focus' | 'underline'
    boxStyle: 'dashed', // 'dashed' | 'solid' | 'dotted'
    roundedCorners: true,
    position: 'below', // 'below' | 'above'
    yOffset: 0, // optional manual extra shift in ex
    color: '',
    label: '',
    ...opts,
  };
}

export function makeCallout(targetId, text = '\\textit{do}-support', opts = {}) {
  return {
    id: genId('cal'),
    targetId,
    text,
    relPos: 'below', // 'left' | 'right' | 'above' | 'below'
    offsetX: 0,
    offsetY: -2,
    hasArrow: true,
    routing: 'curved',
    outAngle: 90,
    inAngle: -90,
    targetAnchor: 'south',
    targetXShift: 0,
    targetYShift: 0,
    color: '',
    ...opts,
  };
}

export function cloneData(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function collectTokens(state) {
  const list = [];
  if (!state) return list;
  (state.lines || []).forEach((line, lineIdx) => {
    (line.tokens || []).forEach((tok, colIdx) => {
      list.push({
        token: tok,
        lineIdx,
        colIdx,
        isFirstInLine: colIdx === 0 && !(line.judgment && line.judgment.trim()),
      });
    });
  });
  return list;
}

export function findTokenEntry(state, tokenId) {
  return collectTokens(state).find((e) => e.token.id === tokenId) || null;
}

export function findToken(state, tokenId) {
  return findTokenEntry(state, tokenId)?.token || null;
}

export function repairMissingTokenIds(state) {
  // Older duplicated tokens were saved without an ID and could not be selected.
  const entries = collectTokens(state);
  const usedIds = new Set(entries.map(({ token }) => token.id));
  for (const { token } of entries) {
    if (token.id) continue;
    do {
      token.id = genId('tok');
    } while (usedIds.has(token.id));
    usedIds.add(token.id);
  }
}

export function tokenSummaryLabel(token) {
  if (!token) return '(missing)';
  if (token.kind === 'lb-open') {
    const lbl = (token.text || 'XP').replace(/\\xbar\{([^}]*)\}/g, "$1'");
    return token.name ? `[${lbl} (${token.name})` : `[${lbl}`;
  }
  if (token.kind === 'lb-close') return ']';
  let txt = (token.text || '').trim() || '(empty)';
  txt = txt
    .replace(/\$\\ldots\$|\\ldots/g, '…')
    .replace(/\$\\emptyset\$|\\emptyset/g, '∅')
    .replace(/\\gap/g, '____')
    .replace(/\\xbar\{([^}]*)\}/g, "$1'")
    .replace(/\\head\{([^}]*)\}/g, '$1⁰')
    .replace(/\\lb\{([^}]*)\}\{([^}]*)\}/g, '[$1 $2]')
    .replace(/\\br\{([^}]*)\}/g, '[$1]')
    .replace(/\\past/g, 'TnsPAST')
    .replace(/\\pres/g, 'TnsPRES')
    .replace(/\\vP/g, 'vP')
    .replace(/\\littlev/g, 'v')
    .replace(/\\ja/g, '✓')
    .replace(/\\mf\{([^}]*)\}/g, '[•$1•]')
    .replace(/\\hf\{([^}]*)\}/g, '[+$1+]')
    .replace(/\\af\{([^}]*)\}/g, '[⋆$1⋆]')
    .replace(/\\mvf\{([^}]*)\}/g, '[∧$1∧]')
    .replace(/\\feature\{([^}]*)\}/g, '[$1]')
    .replace(/\\textsc\{([^}]*)\}/g, (_, g) => g.toUpperCase());
  if (txt.length > 22) txt = `${txt.slice(0, 20)}…`;
  return token.name ? `${txt} (${token.name})` : txt;
}

export function cleanupOrphanRefs(state) {
  const validIds = new Set(collectTokens(state).map((e) => e.token.id));
  state.connectors = (state.connectors || []).filter((c) => validIds.has(c.fromId) && validIds.has(c.toId));
  state.annotations = (state.annotations || []).filter((a) => validIds.has(a.startId) && validIds.has(a.endId));
  state.callouts = (state.callouts || []).filter((cal) => validIds.has(cal.targetId));
}

/**
 * Finds the matching lb-open or lb-close token ID on the same line, respecting nesting.
 */
export function findMatchingBracketId(tokens, tokenId) {
  if (!tokens || !tokenId) return null;
  const idx = tokens.findIndex((t) => t.id === tokenId);
  if (idx === -1) return null;
  const tok = tokens[idx];

  if (tok.kind === 'lb-open') {
    let depth = 1;
    for (let i = idx + 1; i < tokens.length; i++) {
      if (tokens[i].kind === 'lb-open') depth += 1;
      else if (tokens[i].kind === 'lb-close') {
        depth -= 1;
        if (depth === 0) return tokens[i].id;
      }
    }
  } else if (tok.kind === 'lb-close') {
    let depth = 1;
    for (let i = idx - 1; i >= 0; i--) {
      if (tokens[i].kind === 'lb-close') depth += 1;
      else if (tokens[i].kind === 'lb-open') {
        depth -= 1;
        if (depth === 0) return tokens[i].id;
      }
    }
  }
  return null;
}

/**
 * Deletes the specified tokens and automatically deletes any paired lb-open / lb-close
 * brackets so no trailing unpaired bracket remains. Returns the next token ID to select.
 */
export function removeTokensWithMatchingBrackets(state, tokenIds) {
  const deleteSet = new Set((tokenIds || []).filter(Boolean));
  if (deleteSet.size === 0) return null;

  let preferredLineIdx = 0;
  let preferredColIdx = 0;
  let foundPreferred = false;

  for (let lIdx = 0; lIdx < state.lines.length; lIdx++) {
    const toks = state.lines[lIdx].tokens;
    const toCheck = [...deleteSet];
    for (const id of toCheck) {
      const idx = toks.findIndex((t) => t.id === id);
      if (idx === -1) continue;
      if (!foundPreferred) {
        preferredLineIdx = lIdx;
        preferredColIdx = idx;
        foundPreferred = true;
      }
      const pairId = findMatchingBracketId(toks, id);
      if (pairId) deleteSet.add(pairId);
    }
  }

  for (let lIdx = state.lines.length - 1; lIdx >= 0; lIdx--) {
    const toks = state.lines[lIdx].tokens;
    const filtered = toks.filter((t) => !deleteSet.has(t.id));
    if (filtered.length === 0 && state.lines.length > 1) {
      state.lines.splice(lIdx, 1);
      if (lIdx < preferredLineIdx) preferredLineIdx -= 1;
    } else {
      state.lines[lIdx].tokens = filtered;
    }
  }

  if (state.lines.length === 0) {
    state.lines.push(makeLine([makeToken('word')]));
  } else if (state.lines.every((l) => l.tokens.length === 0)) {
    state.lines[0].tokens.push(makeToken('word'));
  }

  cleanupOrphanRefs(state);

  const prefLine = state.lines[Math.min(preferredLineIdx, state.lines.length - 1)];
  if (prefLine && prefLine.tokens.length > 0) {
    return prefLine.tokens[Math.min(preferredColIdx, prefLine.tokens.length - 1)].id;
  }
  const entries = collectTokens(state);
  return entries[0]?.token.id || null;
}

export class HistoryManager {
  constructor(limit = 60) {
    this.stack = [];
    this.index = -1;
    this.limit = limit;
  }
  push(state) {
    const snap = JSON.stringify(state);
    if (this.index >= 0 && this.stack[this.index] === snap) return;
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(snap);
    if (this.stack.length > this.limit) {
      this.stack.shift();
    } else {
      this.index += 1;
    }
    this.index = this.stack.length - 1;
  }
  canUndo() { return this.index > 0; }
  canRedo() { return this.index < this.stack.length - 1; }
  undo() {
    if (!this.canUndo()) return null;
    this.index -= 1;
    return JSON.parse(this.stack[this.index]);
  }
  redo() {
    if (!this.canRedo()) return null;
    this.index += 1;
    return JSON.parse(this.stack[this.index]);
  }
}

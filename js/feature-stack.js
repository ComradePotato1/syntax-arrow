const FEATURE_ROW = /^\\(s?)(mf|hf|af|mvf|feature)\{([\s\S]*)\}(\s*\\ja)?$/;
const PT_PER_EM = 10.95;
export const STACK_SUBSCRIPT_LOWERING_PT = 4.5 * PT_PER_EM / 15.5;

export function formatTexNumber(value) {
  return String(Number(Number(value).toFixed(4)));
}

export function parseStackRow(text) {
  const feature = text.match(FEATURE_ROW);
  if (feature && isFeatureRow(text)) {
    return { macro: feature[1] + feature[2], text: feature[3], suffix: feature[4] || '' };
  }
  const plain = text.match(/^\\mbox\{([\s\S]*)\}$/);
  return { macro: 'plain', text: plain ? plain[1] : text, suffix: '' };
}

// TeX lowers ordinary \textsubscript feature boxes by height - 0.8 * math
// x-height. A checkmark is slightly taller than a regular feature bracket.
// These values are measured with ling-200b.cls at its default 11pt size.
export function subscriptLoweringPt(token) {
  if (!token.subscript) return 0;
  const text = (token.text || '').trim();
  if (!featureStack(token) && isFeatureRow(text)) {
    return /^\\s(?:mf|hf|af|mvf)\{/.test(text) || /\\ja\s*$/.test(text) ? 1.9176 : 1.8636;
  }
  return STACK_SUBSCRIPT_LOWERING_PT;
}

function isFeatureRow(text) {
  if (!FEATURE_ROW.test(text)) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && /[{}]/.test(text[i + 1] || '')) { i += 1; continue; }
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') {
      depth -= 1;
      if (depth < 0 || (depth === 0 && text.slice(i + 1).trim() && text.slice(i + 1).trim() !== '\\ja')) return false;
    }
  }
  return depth === 0;
}

export function featureStack(token) {
  if (token.kind && token.kind !== 'token') return null;
  const text = (token.text || '').trim();
  let rows = text.split(/\r?\n|\\\\/).map((row) => row.trim());
  const single = text.match(FEATURE_ROW);
  if (single && isFeatureRow(text) && rows.length > 1) {
    const bodies = single[3].split(/\r?\n|\\\\/).map((row) => row.trim()).filter(Boolean);
    if (bodies.length < 2) return null;
    rows = bodies.map((body) => `\\${single[1]}${single[2]}{${body}}`);
    if (!rows.every(isFeatureRow)) return null;
  }
  if (token.nodeType !== 'feature-stack' && !(rows.length > 1 && rows.every(isFeatureRow))) return null;
  const subscript = Boolean(token.subscript);
  const rowHeight = subscript ? 7 : 9;
  const rowDepth = subscript ? 2 : 3;
  const step = rowHeight + rowDepth + 3;
  const height = rowHeight + 1;
  const depth = (rows.length - 1) * step + rowDepth + 1;
  const shift = Number(token.stackYShift || 0);
  const yShift = Number.isFinite(shift) ? Number(formatTexNumber(shift)) : 0;
  const lowering = (subscript ? STACK_SUBSCRIPT_LOWERING_PT : 0) - yShift;
  return { rows, rowHeight, rowDepth, step, height, depth, lowering, yShift,
    nodeHeight: Math.max(0, height - lowering), nodeDepth: Math.max(0, depth + lowering),
    baseline: depth, totalHeight: height + depth };
}

export function featureStackLatex(stack) {
  const rows = stack.rows.map((row) => `\\rule[-${stack.rowDepth}pt]{0pt}{${stack.rowHeight + stack.rowDepth}pt}${row}`).join(' \\\\ ');
  return `\\tikz[x=1pt,y=1pt,baseline=${stack.baseline}pt]{%
\\node[anchor=south west,inner sep=0pt,outer sep=0pt,minimum width=0pt,minimum height=0pt,text height={},text depth={}] at (3,1) {\\renewcommand{\\feature}[1]{{\\scshape #1}}\\shortstack[c]{${rows}}};
\\path (current bounding box.north east);\\pgfgetlastxy{\\syntaxarrowstackright}{\\syntaxarrowstacktop}
\\draw[line width=0.4pt] (2,${stack.totalHeight}) -- (0,${stack.totalHeight}) -- (0,0) -- (2,0);
\\draw[line width=0.4pt] ({\\syntaxarrowstackright+1pt},${stack.totalHeight}) -- ({\\syntaxarrowstackright+3pt},${stack.totalHeight}) -- ({\\syntaxarrowstackright+3pt},0) -- ({\\syntaxarrowstackright+1pt},0);
\\pgfresetboundingbox\\path[use as bounding box] (0,0) rectangle ({\\syntaxarrowstackright+3pt},${stack.totalHeight});}`;
}

function lengthPt(value, fallback = 0) {
  const match = String(value ?? '').trim().match(/^([+-]?[\d.]+)(em|ex|pt)?$/);
  if (!match) return fallback;
  return Number(match[1]) * (match[2] === 'em' ? PT_PER_EM : match[2] === 'ex' ? 0.429 * PT_PER_EM : 1);
}

// These struts give TeX and SVG the same baselines and reserve room for overlays.
export function featureLineLayout(state) {
  const stacks = new Map();
  const positions = new Map();
  (state.lines || []).forEach((line, index) => (line.tokens || []).forEach((token) => {
    positions.set(token.id, index);
    const stack = featureStack(token);
    if (stack) stacks.set(token.id, stack);
  }));
  if (!stacks.size) return null;
  const lines = state.lines.map((line) => {
    const tokens = line.tokens || [];
    return {
      height: Math.max(0.65 * PT_PER_EM + 4, ...tokens.map((token) => (stacks.get(token.id)?.nodeHeight ?? 0) + 4)),
      depth: Math.max(4, ...tokens.map((token) => (stacks.get(token.id)?.nodeDepth ?? 0) + 4)),
      baseline: 0,
    };
  });
  const anchorY = (id, anchor = 'south') => {
    const stack = stacks.get(id);
    const height = stack?.nodeHeight ?? 0.65 * PT_PER_EM;
    const depth = stack?.nodeDepth ?? 0;
    const offset = anchor.includes('north') ? -height - 4.2 : anchor.includes('south') ? depth + 4.2 : (depth - height) / 2;
    return lines[positions.get(id)].baseline + offset;
  };
  lines.forEach((line, index) => {
    if (index > 0) {
      const previous = lines[index - 1];
      const minimum = previous.depth + line.height;
      line.baseline = previous.baseline + (minimum > 14.008 ? minimum + 1 : 14.008) + lengthPt(state.lines[index - 1].spaceAfter);
    }
    for (const connector of state.connectors || []) {
      const fromLine = positions.get(connector.fromId), toLine = positions.get(connector.toId);
      if (fromLine === undefined || toLine === undefined || Math.max(fromLine, toLine) !== index) continue;
      const from = anchorY(connector.fromId, connector.fromAnchor) - Number(connector.fromYShift || 0);
      const to = anchorY(connector.toId, connector.toAnchor) - Number(connector.toYShift || 0);
      const above = connector.raMode === 'u-above' || connector.direction === 'above';
      const dropValue = Number(Number(connector.dropDepth ?? 2.5).toFixed(2));
      const drop = connector.useArrowHeight ? 2.5 * 0.429 * PT_PER_EM : lengthPt(`${dropValue}${connector.dropUnit || 'ex'}`);
      // Control points also conservatively bound curved paths.
      const curveMargin = connector.routing === 'curved' ? Math.abs(to - from) + 2.5 * PT_PER_EM : 0;
      const bottom = Math.max(from, to, from + (above ? -drop : drop)) + curveMargin;
      line.depth = Math.max(line.depth, bottom - line.baseline + (connector.label ? 12 : 2));
    }
    for (const annotation of state.annotations || []) {
      const fromLine = positions.get(annotation.startId), toLine = positions.get(annotation.endId || annotation.startId);
      if (fromLine === undefined || toLine === undefined || Math.max(fromLine, toLine) !== index) continue;
      if (annotation.kind === 'box' || (annotation.position === 'above' && !['focus', 'underline'].includes(annotation.kind))) continue;
      const base = Math.max(anchorY(annotation.startId), anchorY(annotation.endId || annotation.startId));
      const extension = annotation.kind === 'brace' ? 5 : annotation.kind === 'focus' ? 1.4 * 0.429 * PT_PER_EM : 0.8 * 0.429 * PT_PER_EM;
      line.depth = Math.max(line.depth, base - line.baseline + extension + lengthPt(`${annotation.yOffset || 0}ex`) + (annotation.label ? 12 : 2));
    }
    for (const callout of state.callouts || []) {
      if (positions.get(callout.targetId) !== index || callout.relPos === 'above') continue;
      const offset = callout.relPos === 'below' ? Math.abs(Number(callout.offsetY || 0)) : -Number(callout.offsetY || 0);
      line.depth = Math.max(line.depth, anchorY(callout.targetId) - line.baseline + offset * PT_PER_EM + 16);
    }
    // Keep the next line clear of brackets, overlay strokes, and editor node labels.
    line.depth += 8;
  });
  return { stacks, lines };
}

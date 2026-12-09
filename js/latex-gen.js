import { collectTokens, hexToTikzRgb } from './state.js?v=20261201c';
import { ANNOTATION_PADDING_PT, BOX_CORNER_RADIUS_PT, highlightBoxShifts, subscriptBoxSpacing } from './annotation-geometry.js?v=20261208a';
import { featureStack, featureStackLatex, featureLineLayout, formatTexNumber } from './feature-stack.js?v=20261208a';

function formatColorOpt(color) {
  if (!color) return '';
  if (color.startsWith('#')) return hexToTikzRgb(color);
  return color;
}

export function formatTokenContent(tok) {
  const stack = featureStack(tok);
  let content = stack ? featureStackLatex(stack) : (tok.text || '').trim();
  if (tok.index && tok.index.trim()) {
    content = `${content}\\ind{${tok.index.trim()}}`;
  }
  if (tok.bold) content = `\\primary{${content}}`;
  if (tok.italic) content = `\\secondary{${content}}`;
  if (tok.smallCaps) content = `\\textsc{${content}}`;
  if (tok.strike) {
    if (content.includes('\\') || content.includes('$')) {
      content = `\\st{\\mbox{${content}}}`;
    } else {
      content = `\\st{${content}}`;
    }
  }
  const effColor = tok.color || (tok.unpronounced ? 'gray' : '');
  if (effColor) {
    if (effColor.startsWith('#')) {
      content = `\\textcolor[HTML]{${effColor.slice(1).toUpperCase()}}{${content}}`;
    } else {
      content = `\\textcolor{${effColor}}{${content}}`;
    }
  }
  if (tok.subscript) {
    content = stack
      ? `\\raisebox{${formatTexNumber(-stack.lowering)}pt}{\\fontsize{8pt}{9pt}\\selectfont ${content}}\\kern0.5pt`
      : `\\textsubscript{${content}}`;
  } else if (stack?.yShift) {
    content = `\\raisebox{${formatTexNumber(stack.yShift)}pt}{${content}}`;
  }
  return content;
}

function sanitizeNodeName(raw, fallback) {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_]/g, '');
  return cleaned || fallback;
}

function nextAutoName(usedNames) {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i < letters.length; i++) {
    if (!usedNames.has(letters[i])) return letters[i];
  }
  let k = 1;
  while (usedNames.has(`n${k}`)) k += 1;
  return `n${k}`;
}

export function analyzeArrowPlacement(state) {
  let hasAbove = false;
  let hasBelow = false;

  for (const c of state.connectors || []) {
    const dir = c.direction || 'below';
    if (c.routing === 'curved') {
      if (dir === 'above' || (c.outAngle > 0 || c.fromAnchor?.includes('north'))) hasAbove = true;
      if (dir === 'below' || (c.outAngle < 0 || c.fromAnchor?.includes('south'))) hasBelow = true;
    } else {
      if (c.raMode === 'u-above' || dir === 'above') hasAbove = true;
      else hasBelow = true;
    }
  }
  for (const a of state.annotations || []) {
    if (a.position === 'above') hasAbove = true;
    else hasBelow = true;
  }
  for (const cal of state.callouts || []) {
    if (cal.relPos === 'above') hasAbove = true;
    else hasBelow = true;
  }

  return { hasAbove, hasBelow };
}

/**
 * Generates strictly what belongs INSIDE \ex ... \xe (never \ex/\xe itself,
 * never \documentclass, and NEVER \pic {mvt=...} macros — always manual \draw).
 */
export function generateArrowLatex(state) {
  const entries = collectTokens(state);
  const featureLayout = featureLineLayout(state);
  const boxSpacing = subscriptBoxSpacing(entries, state.annotations);
  const referencedIds = new Set();

  for (const c of state.connectors || []) {
    referencedIds.add(c.fromId);
    referencedIds.add(c.toId);
  }
  for (const a of state.annotations || []) {
    referencedIds.add(a.startId);
    referencedIds.add(a.endId);
  }
  for (const cal of state.callouts || []) {
    referencedIds.add(cal.targetId);
  }

  const usedNames = new Set();
  const tokenNameMap = new Map();

  for (const { token } of entries) {
    if (token.name && token.name.trim()) {
      let base = sanitizeNodeName(token.name.trim(), 'a');
      while (usedNames.has(base)) {
        base = `${base}_${usedNames.size + 1}`;
      }
      usedNames.add(base);
      tokenNameMap.set(token.id, base);
    }
  }
  for (const { token } of entries) {
    if ((referencedIds.has(token.id) || featureLayout?.stacks.has(token.id)) && !tokenNameMap.has(token.id)) {
      const nm = nextAutoName(usedNames);
      usedNames.add(nm);
      tokenNameMap.set(token.id, nm);
    }
  }

  function computeBracketHasTkn(toks) {
    const stack = [];
    const openHasTkn = new Set();
    for (const tok of toks) {
      if (tok.kind === 'lb-open') {
        stack.push({ id: tok.id, hasTkn: tokenNameMap.has(tok.id) });
      } else if (tok.kind === 'lb-close') {
        const top = stack.pop();
        if (top && tokenNameMap.has(tok.id)) top.hasTkn = true;
        if (top && top.hasTkn) {
          openHasTkn.add(top.id);
          if (stack.length > 0) stack[stack.length - 1].hasTkn = true;
        }
      } else if (tokenNameMap.has(tok.id)) {
        if (stack.length > 0) stack[stack.length - 1].hasTkn = true;
      }
    }
    return openHasTkn;
  }

  function renderTokenLatex(tok, isLineStart = false, openHasTkn = null) {
    if (tok.kind === 'lb-open') {
      const lbl = (tok.text || 'XP').trim();
      if (tokenNameMap.has(tok.id)) {
        return `\\tikz[na]{\\node[yshift=-0.2ex](${tokenNameMap.get(tok.id)}){$[_\\text{${lbl}}$};}\\kern1.62181pt`;
      }
      if (openHasTkn && openHasTkn.has(tok.id)) {
        return `$[_\\text{${lbl}}\\,$`;
      }
      return `\\lb{${lbl}}{`;
    }
    if (tok.kind === 'lb-close') {
      return '}';
    }
    const content = formatTokenContent(tok);
    const tName = tokenNameMap.get(tok.id);
    if (!tName) return content || '{}';
    const prefix = isLineStart ? '\\mbox{}' : '';
    const node = `${prefix}\\tkn{${tName}}{${content}}`;
    const stack = featureLayout?.stacks.get(tok.id);
    return stack ? `{\\tikzset{every node/.append style={text height=${formatTexNumber(stack.nodeHeight)}pt,text depth=${formatTexNumber(stack.nodeDepth)}pt}}${node}}` : node;
  }

  const outLines = [];
  const lines = state.lines || [];
  lines.forEach((line, lineIdx) => {
    const toks = line.tokens || [];
    const openHasTkn = computeBracketHasTkn(toks);
    const openStack = [];
    let str = '';
    const hasJudge = Boolean(line.judgment && line.judgment.trim());
    if (hasJudge) {
      str += `\\ljudge{${line.judgment.trim()}}`;
    } else if (lineIdx === 0 && state.judgment && state.judgment.trim()) {
      str += `\\ljudge{${state.judgment.trim()}}`;
    }

    let prevKind = null;
    let prevSafeOpen = false;
    let atVisualStart = !hasJudge && !(lineIdx === 0 && state.judgment && state.judgment.trim());
    toks.forEach((tok) => {
      let isSafe = false;
      if (tok.kind === 'lb-open') {
        isSafe = openHasTkn.has(tok.id);
        openStack.push(isSafe);
      } else if (tok.kind === 'lb-close') {
        isSafe = Boolean(openStack.pop());
      }
      const piece = tok.kind === 'lb-close'
        ? (tokenNameMap.has(tok.id) ? `\\kern1.62181pt\\tikz[na]{\\node[yshift=-0.2ex](${tokenNameMap.get(tok.id)}){$]$};}` : isSafe ? '$\\,]$' : '}')
        : renderTokenLatex(tok, atVisualStart, openHasTkn);
      if (
        str &&
        prevKind !== 'lb-open' &&
        tok.kind !== 'lb-close' &&
        !tok.subscript &&
        !(str.endsWith('}') && prevKind === null)
      ) {
        str += ' ';
      }
      const boxSpace = boxSpacing.get(tok.id);
      if (boxSpace?.before) str += `\\hspace*{${boxSpace.before}pt}`;
      str += piece;
      if (boxSpace?.after) str += `\\hspace*{${boxSpace.after}pt}`;
      prevKind = tok.kind || 'token';
      prevSafeOpen = isSafe;
      atVisualStart = false;
    });

    if (featureLayout) {
      const profile = featureLayout.lines[lineIdx];
      str += `\\rule[-${formatTexNumber(profile.depth)}pt]{0pt}{${formatTexNumber(profile.height + profile.depth)}pt}`;
    }
    if (lineIdx < lines.length - 1) {
      const extra = line.spaceAfter && line.spaceAfter.trim() ? `[${line.spaceAfter.trim()}]` : '';
      str += ` \\\\${extra}`;
    }
    outLines.push(str);
  });

  const tikzLines = [];

  // Compute token reading-order positions to stagger overlapping span annotations
  const tokOrder = new Map();
  entries.forEach((e, idx) => tokOrder.set(e.token.id, { idx, lineIdx: e.lineIdx }));

  const spanTracks = new Map(); // ann.id -> track index (0, 1, 2...)
  const placedBySide = { below: [], above: [] };
  for (const a of state.annotations || []) {
    if (a.kind === 'box') {
      spanTracks.set(a.id, 0);
      continue;
    }
    const side = (a.kind === 'focus' || a.kind === 'underline') ? 'below' : ((a.position || 'below') === 'above' ? 'above' : 'below');
    const sInfo = tokOrder.get(a.startId);
    const eInfo = tokOrder.get(a.endId) || sInfo;
    if (!sInfo || !eInfo) {
      spanTracks.set(a.id, 0);
      continue;
    }
    const lo = Math.min(sInfo.idx, eInfo.idx);
    const hi = Math.max(sInfo.idx, eInfo.idx);
    let track = 0;
    while (placedBySide[side].some((p) => p.track === track && !(hi < p.lo || lo > p.hi))) {
      track += 1;
    }
    placedBySide[side].push({ lo, hi, track });
    spanTracks.set(a.id, track);
  }

  for (const a of state.annotations || []) {
    const start = tokOrder.get(a.startId)?.idx;
    if (start === undefined) continue;
    const end = tokOrder.get(a.endId)?.idx ?? start;
    const spanEntries = entries.slice(Math.min(start, end), Math.max(start, end) + 1);
    const sName = tokenNameMap.get(spanEntries[0].token.id);
    const eName = tokenNameMap.get(spanEntries.at(-1).token.id) || sName;
    if (!sName || !eName) continue;
    const cOpt = a.color ? `, ${formatColorOpt(a.color)}` : '';
    const isBelow = (a.kind === 'focus' || a.kind === 'underline') ? true : (a.position || 'below') === 'below';
    const track = spanTracks.get(a.id) || 0;
    const extraEx = Number(a.yOffset || 0);
    const leftX = `xshift={-0.5ex-${ANNOTATION_PADDING_PT}pt}`;
    const rightX = `xshift=${ANNOTATION_PADDING_PT}pt`;

    if (a.kind === 'focus') {
      const totalShift = +(1 + track * 1.35 + extraEx).toFixed(2);
      const yShiftOpt = (track === 0 && extraEx === 0) ? '' : `, transform canvas={yshift=-${totalShift}ex}`;
      tikzLines.push(`    \\draw [focus${yShiftOpt}${cOpt}] ([${leftX}]${sName}.south west) -- ([${rightX}]${eName}.south east);`);
    } else if (a.kind === 'underline') {
      const totalShift = +(0.8 + track * 1.35 + extraEx).toFixed(2);
      tikzLines.push(`    \\draw [semithick${cOpt}] ([${leftX}, yshift=-${totalShift}ex]${sName}.south west) -- ([${rightX}, yshift=-${totalShift}ex]${eName}.south east);`);
    } else if (a.kind === 'brace') {
      const shiftAmt = +(track * 1.6 + extraEx).toFixed(2);
      if (isBelow) {
        const yS = shiftAmt ? `, yshift=-${shiftAmt}ex` : '';
        tikzLines.push(`    \\draw [decoration={brace, amplitude=5pt, mirror}, decorate, semithick${cOpt}] ([${leftX}${yS}]${sName}.south west) -- ([${rightX}${yS}]${eName}.south east);`);
      } else {
        const yS = shiftAmt ? `, yshift=${shiftAmt}ex` : '';
        tikzLines.push(`    \\draw [decoration={brace, amplitude=5pt}, decorate, semithick${cOpt}] ([${leftX}${yS}]${sName}.north west) -- ([${rightX}${yS}]${eName}.north east);`);
      }
    } else if (a.kind === 'square') {
      const shiftAmt = +(track * 1.6 + extraEx).toFixed(2);
      if (isBelow) {
        const baseY = shiftAmt ? `yshift=-${shiftAmt}ex` : '';
        const tipY = `yshift=${+(0.4 - shiftAmt).toFixed(2)}ex`;
        const sBase = `[${leftX}${baseY ? `, ${baseY}` : ''}]${sName}.south west`;
        const eBase = `[${rightX}${baseY ? `, ${baseY}` : ''}]${eName}.south east`;
        tikzLines.push(`    \\draw [semithick${cOpt}] ([${leftX}, ${tipY}]${sName}.south west) -- (${sBase}) -- (${eBase}) -- ([${rightX}, ${tipY}]${eName}.south east);`);
      } else {
        const baseY = shiftAmt ? `yshift=${shiftAmt}ex` : '';
        const tipY = `yshift=${+(-0.4 + shiftAmt).toFixed(2)}ex`;
        const sBase = `[${leftX}${baseY ? `, ${baseY}` : ''}]${sName}.north west`;
        const eBase = `[${rightX}${baseY ? `, ${baseY}` : ''}]${eName}.north east`;
        tikzLines.push(`    \\draw [semithick${cOpt}] ([${leftX}, ${tipY}]${sName}.north west) -- (${sBase}) -- (${eBase}) -- ([${rightX}, ${tipY}]${eName}.north east);`);
      }
    } else if (a.kind === 'box') {
      const bs = a.boxStyle || 'dashed';
      const pat = bs === 'solid' ? 'semithick' : bs === 'dotted' ? 'dotted, thick' : 'dashed, semithick';
      const shifts = spanEntries.map(({ token }) => highlightBoxShifts(token));
      const topShift = +Math.max(...shifts.map((shift) => shift.top)).toFixed(4);
      const bottomShift = +Math.min(...shifts.map((shift) => shift.bottom)).toFixed(4);
      const corners = a.roundedCorners === false ? 'sharp corners' : `rounded corners=${BOX_CORNER_RADIUS_PT}pt`;
      tikzLines.push(`    \\draw [${pat}, ${corners}${cOpt}] ([${leftX}, yshift=${topShift}pt]${sName}.north west) rectangle ([${rightX}, yshift=${bottomShift}pt]${eName}.south east);`);
    }

    if (a.label && a.label.trim()) {
      const labelDist = +(6 + track * 10 + extraEx * 7.5).toFixed(1);
      const posOpt = isBelow ? `below=${labelDist}pt` : `above=${labelDist}pt`;
      const txtCol = a.color ? `, text=${formatColorOpt(a.color)}` : '';
      if (sName === eName) {
        tikzLines.push(`    \\node [${posOpt}, font=\\itshape\\small${txtCol}] at (${sName}.${isBelow ? 'south' : 'north'}) {${a.label.trim()}};`);
      } else {
        tikzLines.push(`    \\path (${sName}.${isBelow ? 'south west' : 'north west'}) -- (${eName}.${isBelow ? 'south east' : 'north east'}) node [midway, ${posOpt}, font=\\itshape\\small${txtCol}] {${a.label.trim()}};`);
      }
    }
  }

  for (const c of state.connectors || []) {
    const fName = tokenNameMap.get(c.fromId);
    const tName = tokenNameMap.get(c.toId);
    if (!fName || !tName) continue;

    const drawOpts = [];
    const rounded = c.roundedCorners !== false;
    const pat = c.linePattern || 'solid';
    const thick = c.thickness || 'semithick';
    const head = c.arrowHead || '->';
    const routing = c.routing === 'curved' ? 'curved' : 'right-angle';

    if (head === '->' && thick === 'semithick' && rounded && (routing === 'right-angle' || pat === 'solid')) {
      drawOpts.push('mvt');
      if (pat === 'densely dashed') drawOpts.push('reconstruct');
      else if (pat !== 'solid') drawOpts.push(pat);
    } else if (head === 'o-o' && thick === 'semithick' && pat === 'solid' && rounded) {
      drawOpts.push('binding');
    } else if (head === 'o-o' && thick === 'very thick' && pat === 'dotted' && rounded) {
      drawOpts.push('agree');
    } else {
      if (head === 'o-o') {
        drawOpts.push('o');
        if (rounded) drawOpts.push('rounded corners=1pt');
      } else if (head === 'o->') {
        drawOpts.push('*->');
        if (routing === 'right-angle' && rounded) drawOpts.push('rounded corners=1pt');
      } else {
        if (head && head !== 'none') drawOpts.push(head);
        if (routing === 'right-angle' && rounded) drawOpts.push('rounded corners=1pt');
      }
      if (thick) drawOpts.push(thick);
      if (pat && pat !== 'solid') drawOpts.push(pat);
    }
    if (c.color) drawOpts.push(formatColorOpt(c.color));

    function coordExpr(ref, anchor, xShift, yShift) {
      const shifts = [];
      if (xShift) shifts.push(`xshift=${xShift}em`);
      if (yShift) shifts.push(`yshift=${yShift}pt`);
      const base = `${ref}.${anchor || 'south'}`;
      return shifts.length > 0 ? `([${shifts.join(', ')}]${base})` : `(${base})`;
    }

    const startCoord = coordExpr(fName, c.fromAnchor, c.fromXShift, c.fromYShift);
    const endCoord = coordExpr(tName, c.toAnchor, c.toXShift, c.toYShift);

    const raMode = c.raMode === 'u-above' || c.direction === 'above' ? 'u-above' : 'u-below';
    const posFrac = routing === 'right-angle' ? (c.labelFraction ?? 0.25) : 0.5;

    const pathNodes = [];
    if (c.blocked) {
      const bOpts = [`pos=${posFrac}`, 'fill=white', 'inner sep=0.5pt', 'font=\\small'];
      if (c.color) bOpts.push(`text=${formatColorOpt(c.color)}`);
      pathNodes.push(`node [${bOpts.join(', ')}] {\\nej}`);
    }
    if (c.label && c.label.trim()) {
      const useClsAboveLabel =
        routing === 'right-angle' &&
        raMode === 'u-below' &&
        c.labelPos === 'above' &&
        c.labelItalic !== false &&
        Number(posFrac) === 0.25 &&
        !c.blocked &&
        !c.color;
      const useClsBelowLabel =
        routing === 'right-angle' &&
        raMode === 'u-above' &&
        c.labelPos === 'below' &&
        c.labelItalic !== false &&
        Number(posFrac) === 0.25 &&
        !c.blocked &&
        !c.color;

      if (useClsAboveLabel) {
        pathNodes.push(`node [arrow-label] {${c.label.trim()}}`);
      } else if (useClsBelowLabel) {
        pathNodes.push(`node [arrow-label-below] {${c.label.trim()}}`);
      } else {
        const lOpts = [`pos=${posFrac}`];
        if (c.labelItalic !== false) lOpts.push('font=\\itshape\\small');
        else lOpts.push('font=\\small');
        if (c.labelPos) lOpts.push(c.blocked ? `${c.labelPos}=4pt` : c.labelPos);
        if (c.color) lOpts.push(`text=${formatColorOpt(c.color)}`);
        pathNodes.push(`node [${lOpts.join(', ')}] {${c.label.trim()}}`);
      }
    }
    const labelPart = pathNodes.length ? `\n        ${pathNodes.join('\n        ')}` : '';

    if (routing === 'curved') {
      const outA = c.outAngle != null ? c.outAngle : -90;
      const inA = c.inAngle != null ? c.inAngle : -90;
      const loose = c.looseness != null && Number(c.looseness) !== 1 ? `, looseness=${c.looseness}` : '';
      tikzLines.push(`    \\draw [${drawOpts.join(', ')}] ${startCoord} to[out=${outA}, in=${inA}${loose}]${labelPart} ${endCoord};`);
    } else {
      const unit = c.dropUnit || 'ex';
      const dropVal = Number(c.dropDepth ?? 2.5);
      const dropLen = c.useArrowHeight ? '\\ArrowHeight' : `${+dropVal.toFixed(2)}${unit}`;
      const pathStr = raMode === 'u-above'
        ? `${startCoord} -- ++(0, ${dropLen}) -| ${endCoord}`
        : `${startCoord} -- ++(0, -${dropLen}) -| ${endCoord}`;
      tikzLines.push(`    \\draw [${drawOpts.join(', ')}] ${pathStr}${labelPart};`);
    }
  }

  (state.callouts || []).forEach((cal, idx) => {
    const tName = tokenNameMap.get(cal.targetId);
    if (!tName) return;
    const calName = `cal${idx + 1}`;
    const cOpt = cal.color ? `, text=${formatColorOpt(cal.color)}` : '';
    const drawColor = cal.color ? `, ${formatColorOpt(cal.color)}` : '';
    const ox = Number(cal.offsetX || 0);
    const oy = Number(cal.offsetY || 0);
    let posSpec = '';
    if (cal.relPos === 'left') {
      posSpec = `left=${Math.abs(ox)}em of ${tName}, yshift=${oy}em, anchor=east`;
    } else if (cal.relPos === 'right') {
      posSpec = `right=${Math.abs(ox)}em of ${tName}, yshift=${oy}em, anchor=west`;
    } else if (cal.relPos === 'above') {
      posSpec = `above=${Math.abs(oy)}em of ${tName}, xshift=${ox}em, anchor=south`;
    } else {
      posSpec = `below=${Math.abs(oy)}em of ${tName}, xshift=${ox}em, anchor=north`;
    }
    tikzLines.push(`    \\node [${posSpec}, font=\\small${cOpt}] (${calName}) {${cal.text || 'note'}};`);
    if (cal.hasArrow !== false) {
      const startAnchor = cal.relPos === 'left' ? `${calName}.east`
        : cal.relPos === 'right' ? `${calName}.west`
        : cal.relPos === 'above' ? `${calName}.south`
        : `${calName}.north`;
      const endAnchor = cal.targetAnchor || 'south';
      const shifts = [];
      if (cal.targetXShift) shifts.push(`xshift=${cal.targetXShift}em`);
      if (cal.targetYShift) shifts.push(`yshift=${cal.targetYShift}pt`);
      const endCoord = shifts.length ? `([${shifts.join(', ')}]${tName}.${endAnchor})` : `(${tName}.${endAnchor})`;
      const conn = cal.routing === 'curved' ? `to[out=${cal.outAngle ?? 90}, in=${cal.inAngle ?? -90}]` : '--';
      tikzLines.push(`    \\draw [mvt${drawColor}] (${startAnchor}) ${conn} ${endCoord};`);
    }
  });

  if (tikzLines.length > 0) {
    outLines.push('%');
    outLines.push('\\begin{tikzbracket}');
    outLines.push(...tikzLines);
    outLines.push('\\end{tikzbracket}');
  }

  const { hasBelow } = analyzeArrowPlacement(state);
  const skipMode = state.belowSkipMode || 'auto';
  if (skipMode === 'always' || (skipMode === 'auto' && hasBelow)) {
    outLines.push('\\vspace{\\BelowArrowSkip}');
  } else if (skipMode === 'custom' && state.belowSkipCustom && state.belowSkipCustom.trim()) {
    outLines.push(`\\vspace{${state.belowSkipCustom.trim()}}`);
  }

  return outLines.join('\n');
}

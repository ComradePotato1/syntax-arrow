import {
  makeToken,
  makeLbOpen,
  makeLbClose,
  makeLine,
  makeConnector,
  makeSpanAnnotation,
  makeCallout,
  LATEX_COLORS,
} from './state.js?v=20261201c';
import { SUBSCRIPT_BOX_CLEARANCE_PT } from './annotation-geometry.js?v=20261208a';
import { featureStack, formatTexNumber, STACK_SUBSCRIPT_LOWERING_PT } from './feature-stack.js?v=20261208a';

const BOX_CLEARANCE_LATEX = `\\hspace*{${SUBSCRIPT_BOX_CLEARANCE_PT}pt}`;
const FEATURE_LINE_STRUT = /^\\rule\[-[\d.]+pt\]\{0pt\}\{[\d.]+pt\}/;

const COLOR_SET = new Set([
  ...LATEX_COLORS.map((c) => c.value).filter(Boolean),
  'black',
  'green',
  'cyan',
  'yellow',
]);

function readBalanced(str, startIdx, openCh = '{', closeCh = '}') {
  if (str[startIdx] !== openCh) return null;
  let depth = 0;
  let i = startIdx;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) {
        return { content: str.slice(startIdx + 1, i), endIdx: i + 1 };
      }
    }
    i += 1;
  }
  return null;
}

function skipWs(str, i) {
  while (i < str.length && /\s/.test(str[i])) i += 1;
  return i;
}

function splitTopLevelCommas(str) {
  const parts = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\') { i += 1; continue; }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === ',' && braceDepth === 0 && parenDepth === 0) {
      const piece = str.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseColorExpr(expr) {
  const s = (expr || '').trim();
  if (!s) return '';
  if (COLOR_SET.has(s)) return s;
  const htmlM = s.match(/^#?([0-9a-fA-F]{6})$/);
  if (htmlM) return `#${htmlM[1].toLowerCase()}`;
  const rgbM = s.match(/^\{rgb,255:red,(\d+);green,(\d+);blue,(\d+)\}$/);
  if (rgbM) {
    const toHex = (n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0');
    return `#${toHex(rgbM[1])}${toHex(rgbM[2])}${toHex(rgbM[3])}`;
  }
  return '';
}

function stripLatexComments(src) {
  return src
    .split(/\r?\n/)
    .map((line) => {
      let out = '';
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '\\' && i + 1 < line.length) {
          out += line[i] + line[i + 1];
          i += 1;
          continue;
        }
        if (line[i] === '%') break;
        out += line[i];
      }
      return out;
    })
    .join('\n');
}

function extractExBody(raw) {
  let s = raw.trim();
  // Remove leading \vspace{\AboveArrowSkip}
  s = s.replace(/^\s*\\vspace\{\\AboveArrowSkip\}\s*/i, '');
  const exMatch = s.match(/\\(?:p?ex)\b([\s\S]*?)\\xe\b/);
  if (exMatch) {
    s = exMatch[1].trim();
  }
  return s;
}

function unwrapSingleMacro(str, macroName) {
  const prefix = `\\${macroName}`;
  if (!str.startsWith(prefix)) return null;
  let i = prefix.length;
  // Disallow partial command match like \st vs \stackrel
  if (i < str.length && /[a-zA-Z]/.test(str[i])) return null;
  i = skipWs(str, i);
  const br = readBalanced(str, i, '{', '}');
  if (!br || skipWs(str, br.endIdx) !== str.length) return null;
  return br.content;
}

function buildTokenFromLatexContent(rawContent, extraOpts = {}) {
  let text = (rawContent || '').trim();
  const opts = { ...extraOpts };

  let changed = true;
  while (changed) {
    changed = false;

    if (text.startsWith('\\raisebox') && text.includes('\\syntaxarrowstackright')) {
      const shift = readBalanced(text, '\\raisebox'.length, '{', '}');
      const body = shift && readBalanced(text, skipWs(text, shift.endIdx), '{', '}');
      const prefix = '\\fontsize{8pt}{9pt}\\selectfont';
      const amount = shift && shift.content.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))pt$/);
      if (amount && body && body.content.startsWith(prefix) && text.slice(body.endIdx).trim() === '\\kern0.5pt') {
        opts.subscript = true;
        opts.stackYShift = Number(formatTexNumber(Number(amount[1]) + STACK_SUBSCRIPT_LOWERING_PT));
        text = body.content.slice(prefix.length).trim();
        changed = true;
        continue;
      }
      if (amount && body && !text.slice(body.endIdx).trim()) {
        opts.stackYShift = Number(amount[1]);
        text = body.content.trim();
        changed = true;
        continue;
      }
    }

    if (text.startsWith('\\textcolor')) {
      let i = '\\textcolor'.length;
      i = skipWs(text, i);
      let model = '';
      if (text[i] === '[') {
        const opt = readBalanced(text, i, '[', ']');
        if (opt) {
          model = opt.content.trim().toUpperCase();
          i = skipWs(text, opt.endIdx);
        }
      }
      const colBr = readBalanced(text, i, '{', '}');
      if (colBr) {
        const bodyBr = readBalanced(text, skipWs(text, colBr.endIdx), '{', '}');
        if (bodyBr && skipWs(text, bodyBr.endIdx) === text.length) {
          const colVal = colBr.content.trim();
          if (model === 'HTML') opts.color = `#${colVal.toLowerCase()}`;
          else if (colVal === 'gray') opts.unpronounced = true;
          else opts.color = colVal;
          text = bodyBr.content.trim();
          changed = true;
          continue;
        }
      }
    }

    const subInner = unwrapSingleMacro(text, 'textsubscript');
    if (subInner !== null) {
      opts.subscript = true;
      text = subInner.trim();
      changed = true;
      continue;
    }

    const stInner = unwrapSingleMacro(text, 'st');
    if (stInner !== null) {
      opts.strike = true;
      const mboxInner = unwrapSingleMacro(stInner.trim(), 'mbox');
      text = (mboxInner !== null ? mboxInner : stInner).trim();
      changed = true;
      continue;
    }

    const scInner = unwrapSingleMacro(text, 'textsc');
    if (scInner !== null) {
      opts.smallCaps = true;
      text = scInner.trim();
      changed = true;
      continue;
    }

    const secInner = unwrapSingleMacro(text, 'secondary');
    if (secInner !== null) {
      opts.italic = true;
      text = secInner.trim();
      changed = true;
      continue;
    }

    const priInner = unwrapSingleMacro(text, 'primary');
    if (priInner !== null) {
      opts.bold = true;
      text = priInner.trim();
      changed = true;
      continue;
    }
  }

  // Extract trailing \ind{...} cleanly
  if (text.endsWith('}')) {
    const indPos = text.lastIndexOf('\\ind{');
    if (indPos !== -1) {
      const br = readBalanced(text, indPos + 4, '{', '}');
      if (br && br.endIdx === text.length) {
        opts.index = br.content.trim();
        text = text.slice(0, indPos).trim();
      }
    }
  }

  const stackStart = text.indexOf('\\shortstack[c]');
  if (stackStart !== -1 && text.includes('\\syntaxarrowstackright')) {
    const body = readBalanced(text, stackStart + '\\shortstack[c]'.length, '{', '}');
    if (body) {
      const rows = body.content.split(/\\\\/).map((row) => row.trim().replace(/^\\rule\[-[\d.]+pt\]\{0pt\}\{[\d.]+pt\}/, ''));
      const parsed = featureStack({ text: rows.join('\n'), subscript: opts.subscript, nodeType: 'feature-stack' });
      if (parsed) { text = parsed.rows.join('\n'); opts.nodeType = 'feature-stack'; }
    }
  }
  return makeToken(text, opts);
}

function splitLatexLines(textBlock) {
  const lines = [];
  let braceDepth = 0;
  let inMath = false;
  let start = 0;
  let i = 0;

  while (i < textBlock.length) {
    const ch = textBlock[i];
    if (ch === '\\' && textBlock[i + 1] === '\\' && braceDepth === 0 && !inMath) {
      const chunk = textBlock.slice(start, i).trim();
      let spaceAfter = '';
      i += 2;
      i = skipWs(textBlock, i);
      if (textBlock[i] === '[') {
        const sp = readBalanced(textBlock, i, '[', ']');
        if (sp) {
          spaceAfter = sp.content.trim();
          i = sp.endIdx;
        }
      }
      lines.push({ text: chunk, spaceAfter });
      start = i;
      continue;
    }
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '$') inMath = !inMath;
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    i += 1;
  }
  const tail = textBlock.slice(start).trim();
  if (tail || lines.length === 0) {
    lines.push({ text: tail, spaceAfter: '' });
  }
  return lines;
}

function matchSafeLbOpen(lineStr, idx) {
  if (!lineStr.startsWith('$[_\\text', idx)) return null;
  let j = skipWs(lineStr, idx + '$[_\\text'.length);
  const br = readBalanced(lineStr, j, '{', '}');
  if (!br) return null;
  j = br.endIdx;
  while (j < lineStr.length && (lineStr[j] === '\\' || lineStr[j] === ',' || /\s/.test(lineStr[j]))) {
    if (lineStr.startsWith('\\,', j)) j += 2;
    else if (/\s/.test(lineStr[j])) j += 1;
    else break;
  }
  if (lineStr[j] === '$') {
    return { label: br.content.trim(), endIdx: j + 1 };
  }
  return null;
}

function matchSafeLbClose(lineStr, idx) {
  if (lineStr[idx] !== '$') return null;
  const sub = lineStr.slice(idx, idx + 16);
  const m = sub.match(/^\$(?:\\,|\s)*\]\$/);
  if (!m) return null;
  return { endIdx: idx + m[0].length };
}

// Named bracket nodes use the same inline TikZ style as \tkn, without its
// word-space prefix or negative text kern, so bracket spacing stays unchanged.
function matchNamedBracket(text, index) {
  const kern = '\\kern1.62181pt';
  let start = index;
  if (text.startsWith(kern, start)) start += kern.length;
  const prefix = '\\tikz[na]';
  if (!text.startsWith(prefix, start)) return null;
  const picture = readBalanced(text, start + prefix.length, '{', '}');
  if (!picture) return null;
  const head = picture.content.match(/^\\node\[yshift=-0\.2ex\]\(([a-zA-Z0-9_]+)\)/);
  if (!head) return null;
  const body = readBalanced(picture.content, head[0].length, '{', '}');
  if (!body || picture.content.slice(body.endIdx).trim() !== ';') return null;
  const open = matchSafeLbOpen(body.content, 0);
  const opts = { name: head[1] };
  const token = open?.endIdx === body.content.length ? makeLbOpen(open.label, opts)
    : body.content === '$]$' ? makeLbClose(opts) : null;
  if (!token) return null;
  let endIdx = picture.endIdx;
  if (token.kind === 'lb-open' && text.startsWith(kern, endIdx)) endIdx += kern.length;
  return { token, endIdx };
}

function parseTokensFromSegment(segStr, nameToToken, hasBoxes = false) {
  const tokens = [];
  let i = 0;

  while (i < segStr.length) {
    i = skipWs(segStr, i);
    if (i >= segStr.length) break;

    // 1. \mbox{} spacer emitted at start of line before \tkn
    if (segStr.startsWith('\\mbox{}', i)) {
      i += '\\mbox{}'.length;
      continue;
    }

    // Box clearance is reconstructed from the imported box annotations.
    if (hasBoxes && segStr.startsWith(BOX_CLEARANCE_LATEX, i)) {
      i += BOX_CLEARANCE_LATEX.length;
      continue;
    }
    const strut = segStr.slice(i).match(FEATURE_LINE_STRUT);
    if (strut) { i += strut[0].length; continue; }
    if (segStr[i] === '{') {
      const group = readBalanced(segStr, i, '{', '}');
      const content = group?.content.trim();
      if (content?.startsWith('\\tikzset{every node/.append style={text height=')) {
        const settings = readBalanced(content, '\\tikzset'.length, '{', '}');
        if (settings) {
          tokens.push(...parseTokensFromSegment(content.slice(settings.endIdx), nameToToken, hasBoxes));
          i = group.endIdx;
          continue;
        }
      }
    }

    const namedBracket = matchNamedBracket(segStr, i);
    if (namedBracket) {
      tokens.push(namedBracket.token);
      nameToToken.set(namedBracket.token.name, namedBracket.token);
      i = namedBracket.endIdx;
      continue;
    }

    // 2. Safe math bracket $[_\text{XP}\,$ ... $\,]$
    const safeOpen = matchSafeLbOpen(segStr, i);
    if (safeOpen) {
      tokens.push(makeLbOpen(safeOpen.label));
      i = safeOpen.endIdx;
      continue;
    }
    const safeClose = matchSafeLbClose(segStr, i);
    if (safeClose) {
      tokens.push(makeLbClose());
      i = safeClose.endIdx;
      continue;
    }

    // 3. \lb{Parent}{Children...}
    if (segStr.startsWith('\\lb', i) && (i + 3 >= segStr.length || !/[a-zA-Z]/.test(segStr[i + 3]))) {
      const p1Idx = skipWs(segStr, i + 3);
      const lblBr = readBalanced(segStr, p1Idx, '{', '}');
      if (lblBr) {
        const p2Idx = skipWs(segStr, lblBr.endIdx);
        const bodyBr = readBalanced(segStr, p2Idx, '{', '}');
        if (bodyBr) {
          tokens.push(makeLbOpen(lblBr.content.trim()));
          tokens.push(...parseTokensFromSegment(bodyBr.content, nameToToken, hasBoxes));
          tokens.push(makeLbClose());
          i = bodyBr.endIdx;
          continue;
        }
      }
    }

    // 4. \tkn{name}{content}
    if (segStr.startsWith('\\tkn', i) && (i + 4 >= segStr.length || !/[a-zA-Z]/.test(segStr[i + 4]))) {
      const nIdx = skipWs(segStr, i + 4);
      const nameBr = readBalanced(segStr, nIdx, '{', '}');
      if (nameBr) {
        const cIdx = skipWs(segStr, nameBr.endIdx);
        const bodyBr = readBalanced(segStr, cIdx, '{', '}');
        if (bodyBr) {
          const tName = nameBr.content.trim();
          const tok = buildTokenFromLatexContent(bodyBr.content, { name: tName });
          tokens.push(tok);
          if (tName) nameToToken.set(tName, tok);
          i = bodyBr.endIdx;
          continue;
        }
      }
    }

    // 5. Standalone \textsubscript{...} emitted as a separate subscript node
    if (segStr.startsWith('\\textsubscript', i) && (i + 14 >= segStr.length || !/[a-zA-Z]/.test(segStr[i + 14]))) {
      const bIdx = skipWs(segStr, i + 14);
      const bodyBr = readBalanced(segStr, bIdx, '{', '}');
      if (bodyBr) {
        const tok = buildTokenFromLatexContent(bodyBr.content, { subscript: true });
        tokens.push(tok);
        i = bodyBr.endIdx;
        continue;
      }
    }

    // 6. Regular unlinked token unit (stop at whitespace or next structural/subscript macro)
    const start = i;
    let braceDepth = 0;
    let inMath = false;
    while (i < segStr.length) {
      if (braceDepth === 0 && !inMath && /\s/.test(segStr[i])) break;
      if (i > start && braceDepth === 0 && !inMath) {
        if (
          segStr.startsWith('\\tkn{', i) ||
          matchNamedBracket(segStr, i) ||
          segStr.startsWith('\\lb{', i) ||
          segStr.startsWith('\\textsubscript{', i) ||
          (hasBoxes && segStr.startsWith(BOX_CLEARANCE_LATEX, i)) ||
          FEATURE_LINE_STRUT.test(segStr.slice(i)) ||
          segStr.startsWith('{\\tikzset{every node/.append style={text height=', i) ||
          matchSafeLbOpen(segStr, i) ||
          matchSafeLbClose(segStr, i)
        ) {
          break;
        }
      }
      const ch = segStr[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '$') inMath = !inMath;
      else if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
    }
    const rawWord = segStr.slice(start, i).trim();
    if (rawWord) {
      tokens.push(buildTokenFromLatexContent(rawWord));
    }
  }

  return tokens;
}

function splitTikzStatements(tikzBody) {
  const stmts = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  for (let i = 0; i < tikzBody.length; i++) {
    const ch = tikzBody[i];
    if (ch === '\\') { i += 1; continue; }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ';' && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      const s = tikzBody.slice(start, i).trim();
      if (s) stmts.push(s);
      start = i + 1;
    }
  }
  const tail = tikzBody.slice(start).trim();
  if (tail) stmts.push(tail);
  return stmts;
}

function parseLengthWithUnit(lenStr) {
  const m = (lenStr || '').trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(ex|em|pt)$/);
  if (!m) return null;
  return { val: parseFloat(m[1]), unit: m[2] };
}

function parseCoordExpr(rawCoord) {
  let inner = rawCoord.trim();
  let xShift = 0;
  let yShift = 0;
  if (inner.startsWith('[')) {
    const br = readBalanced(inner, 0, '[', ']');
    if (br) {
      for (const opt of splitTopLevelCommas(br.content)) {
        const xm = opt.match(/^xshift\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*em$/i);
        if (xm) xShift = parseFloat(xm[1]);
        const ym = opt.match(/^yshift\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*pt$/i);
        if (ym) yShift = parseFloat(ym[1]);
      }
      inner = inner.slice(br.endIdx).trim();
    }
  }
  const dotIdx = inner.lastIndexOf('.');
  if (dotIdx !== -1) {
    return {
      name: inner.slice(0, dotIdx).trim(),
      anchor: inner.slice(dotIdx + 1).trim(),
      xShift,
      yShift,
    };
  }
  return { name: inner.trim(), anchor: '', xShift, yShift };
}

function extractParenCoords(str) {
  const coords = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\') { i += 1; continue; }
    if (str[i] === '(') {
      const br = readBalanced(str, i, '(', ')');
      if (br) {
        coords.push({ raw: br.content, start: i, end: br.endIdx });
        i = br.endIdx - 1;
      }
    }
  }
  return coords;
}

function parseDrawStyleOpts(optParts) {
  let stylePreset = 'mvt';
  let arrowHead = '->';
  let linePattern = 'solid';
  let thickness = 'semithick';
  let roundedCorners = true;
  let color = '';
  let yShiftEx = 0;
  let hasFocus = false;
  let hasBrace = false;
  let braceMirror = false;

  for (const rawOpt of optParts) {
    const opt = rawOpt.trim();
    if (!opt) continue;
    if (opt === 'mvt') {
      stylePreset = 'mvt'; arrowHead = '->'; thickness = 'semithick'; roundedCorners = true;
    } else if (opt === 'reconstruct') {
      linePattern = 'densely dashed';
    } else if (opt === 'binding') {
      stylePreset = 'binding'; arrowHead = 'o-o'; thickness = 'semithick'; linePattern = 'solid'; roundedCorners = true;
    } else if (opt === 'agree') {
      stylePreset = 'agree'; arrowHead = 'o-o'; thickness = 'very thick'; linePattern = 'dotted'; roundedCorners = true;
    } else if (opt === 'focus') {
      hasFocus = true;
    } else if (opt === 'dashed' || opt === 'densely dashed' || opt === 'dotted' || opt === 'solid') {
      linePattern = opt;
    } else if (opt === 'thin' || opt === 'semithick' || opt === 'thick' || opt === 'very thick') {
      thickness = opt;
    } else if (opt === '->' || opt === '<-' || opt === '<->' || opt === 'o-o') {
      arrowHead = opt;
    } else if (opt === '*->' || opt === 'o->') {
      arrowHead = 'o->';
    } else if (opt === 'o' || opt === '*-*') {
      arrowHead = 'o-o';
    } else if (opt.startsWith('rounded corners')) {
      roundedCorners = true;
    } else if (opt === 'sharp corners') {
      roundedCorners = false;
    } else if (opt.startsWith('decoration=') || opt.startsWith('decoration =')) {
      if (opt.includes('brace')) hasBrace = true;
      if (opt.includes('mirror')) braceMirror = true;
    } else if (opt.startsWith('transform canvas')) {
      const ym = opt.match(/yshift\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*ex/i);
      if (ym) yShiftEx = parseFloat(ym[1]);
    } else {
      const col = parseColorExpr(opt);
      if (col) color = col;
    }
  }

  return { stylePreset, arrowHead, linePattern, thickness, roundedCorners, color, yShiftEx, hasFocus, hasBrace, braceMirror };
}

function parsePathNodes(stmt) {
  const nodes = [];
  const nodeRe = /\bnode\b/g;
  let m;
  while ((m = nodeRe.exec(stmt)) !== null) {
    let i = skipWs(stmt, nodeRe.lastIndex);
    let opts = [];
    if (stmt[i] === '[') {
      const br = readBalanced(stmt, i, '[', ']');
      if (br) {
        opts = splitTopLevelCommas(br.content);
        i = skipWs(stmt, br.endIdx);
      }
    }
    let text = '';
    if (stmt[i] === '{') {
      const tx = readBalanced(stmt, i, '{', '}');
      if (tx) {
        text = tx.content.trim();
        nodeRe.lastIndex = tx.endIdx;
      }
    }
    nodes.push({ opts, text });
  }
  return nodes;
}

/**
 * Parses an already-written lined LaTeX example (the content inside \ex...\xe,
 * or wrapped in \ex...\xe) into a complete SyntaxArrow state.
 */
export function parseLinedLatexToArrowState(rawInput) {
  const clean = stripLatexComments(rawInput || '');
  if (!clean.trim()) {
    throw new Error('Paste a lined LaTeX example (inside \\ex ... \\xe).');
  }

  let body = extractExBody(clean);

  // Extract trailing \vspace{...}
  let belowSkipMode = 'auto';
  let belowSkipCustom = '2.75ex';
  const vspaceMatch = body.match(/\\vspace\{([^{}]+)\}\s*$/);
  if (vspaceMatch) {
    const arg = vspaceMatch[1].trim();
    if (arg === '\\BelowArrowSkip') {
      belowSkipMode = 'auto';
    } else {
      belowSkipMode = 'custom';
      belowSkipCustom = arg;
    }
    body = body.slice(0, vspaceMatch.index).trim();
  }

  // Extract \begin{tikzbracket}...\end{tikzbracket}
  const tikzBlocks = [];
  const tbRe = /\\begin\{tikzbracket\}([\s\S]*?)\\end\{tikzbracket\}/g;
  const textOnlyBody = body.replace(tbRe, (_, inner) => {
    tikzBlocks.push(inner);
    return '';
  }).trim();

  if (!textOnlyBody && tikzBlocks.length === 0) {
    throw new Error('Could not find any example lines or tikzbracket commands.');
  }

  const nameToToken = new Map();
  const hasBoxes = tikzBlocks.some((block) => /\brectangle\b/.test(block));
  const rawLines = splitLatexLines(textOnlyBody);
  let globalJudgment = '';
  const lines = rawLines.map((rl, idx) => {
    let seg = rl.text;
    let lineJudgment = '';
    if (seg.startsWith('\\ljudge')) {
      const jIdx = skipWs(seg, '\\ljudge'.length);
      const jBr = readBalanced(seg, jIdx, '{', '}');
      if (jBr) {
        const jVal = jBr.content.trim();
        if (idx === 0 && rawLines.length === 1) {
          lineJudgment = jVal;
        } else {
          lineJudgment = jVal;
        }
        seg = seg.slice(jBr.endIdx).trim();
      }
    }
    const toks = parseTokensFromSegment(seg, nameToToken, hasBoxes);
    return makeLine(toks, { judgment: lineJudgment, spaceAfter: rl.spaceAfter });
  });

  if (lines.length === 0) {
    lines.push(makeLine([]));
  }

  const connectors = [];
  const annotations = [];
  const callouts = [];
  const calloutByName = new Map();
  const pendingSpanLabels = [];

  for (const block of tikzBlocks) {
    const stmts = splitTikzStatements(block);
    for (const stmt of stmts) {
      // 1. \pic {mvt={a}{b}} compatibility
      if (stmt.startsWith('\\pic')) {
        const pIdx = skipWs(stmt, 4);
        const picBr = readBalanced(stmt, pIdx, '{', '}');
        if (picBr) {
          const picInner = picBr.content.trim();
          const eqIdx = picInner.indexOf('=');
          if (eqIdx !== -1) {
            const key = picInner.slice(0, eqIdx).trim();
            let rest = picInner.slice(eqIdx + 1).trim();
            if (rest.startsWith('{') && rest.endsWith('}')) {
              const un = readBalanced(rest, 0, '{', '}');
              if (un && un.endIdx === rest.length) rest = un.content;
            }
            const args = [];
            let ai = 0;
            while (ai < rest.length) {
              ai = skipWs(rest, ai);
              if (rest[ai] === '{') {
                const ab = readBalanced(rest, ai, '{', '}');
                if (ab) { args.push(ab.content.trim()); ai = ab.endIdx; continue; }
              }
              break;
            }
            const fromTok = nameToToken.get(args[0]);
            const toTok = nameToToken.get(args[1]);
            if (fromTok && toTok) {
              const isAbove = key.includes('above');
              connectors.push(makeConnector(fromTok.id, toTok.id, {
                direction: isAbove ? 'above' : 'below',
                raMode: isAbove ? 'u-above' : 'u-below',
                fromAnchor: isAbove ? 'north' : 'south',
                toAnchor: isAbove ? 'north' : 'south',
                label: args[2] || '',
                labelPos: isAbove ? 'below' : 'above',
              }));
            }
          }
        }
        continue;
      }

      // 2. \node (callout or single-token span label)
      if (stmt.startsWith('\\node')) {
        let ni = skipWs(stmt, 5);
        let optStr = '';
        if (stmt[ni] === '[') {
          const nb = readBalanced(stmt, ni, '[', ']');
          if (nb) { optStr = nb.content; ni = skipWs(stmt, nb.endIdx); }
        }
        const optParts = splitTopLevelCommas(optStr);

        // Single-token span label: \node [below=6pt, ...] at (w1.south) {lbl};
        if (stmt.startsWith('at', ni)) {
          const coords = extractParenCoords(stmt.slice(ni));
          const txtBrace = stmt.lastIndexOf('{');
          let labelTxt = '';
          if (txtBrace !== -1) {
            const tb = readBalanced(stmt, txtBrace, '{', '}');
            if (tb) labelTxt = tb.content.trim();
          }
          if (coords.length > 0 && labelTxt) {
            const c = parseCoordExpr(coords[0].raw);
            const tok = nameToToken.get(c.name);
            if (tok) {
              pendingSpanLabels.push({
                startId: tok.id,
                endId: tok.id,
                position: optParts.some((o) => o.startsWith('above')) ? 'above' : 'below',
                label: labelTxt,
              });
            }
          }
          continue;
        }

        let nodeName = '';
        if (stmt[ni] === '(') {
          const nb = readBalanced(stmt, ni, '(', ')');
          if (nb) { nodeName = nb.content.trim(); ni = skipWs(stmt, nb.endIdx); }
        }
        let text = '';
        if (stmt[ni] === '{') {
          const tb = readBalanced(stmt, ni, '{', '}');
          if (tb) text = tb.content.trim();
        }

        let relPos = 'above';
        let targetName = '';
        let offX = 0;
        let offY = 0;
        let color = '';
        for (const o of optParts) {
          const relM = o.match(/^(left|right|above|below)\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*em\s+of\s+(.+)$/);
          if (relM) {
            relPos = relM[1];
            const dist = parseFloat(relM[2]);
            targetName = relM[3].trim();
            if (relPos === 'left') offX = -Math.abs(dist);
            else if (relPos === 'right') offX = Math.abs(dist);
            else if (relPos === 'above') offY = Math.abs(dist);
            else offY = -Math.abs(dist);
            continue;
          }
          const xsM = o.match(/^xshift\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*em$/);
          if (xsM) { offX = parseFloat(xsM[1]); continue; }
          const ysM = o.match(/^yshift\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*em$/);
          if (ysM) { offY = parseFloat(ysM[1]); continue; }
          if (o.startsWith('text=')) {
            color = parseColorExpr(o.slice(5));
          }
        }
        const targetTok = nameToToken.get(targetName);
        if (targetTok) {
          const cal = makeCallout(targetTok.id, text || 'note', {
            relPos,
            offsetX: offX,
            offsetY: offY,
            color,
            hasArrow: false,
          });
          callouts.push(cal);
          if (nodeName) calloutByName.set(nodeName, cal);
        }
        continue;
      }

      // 3. \path (...) -- (...) node [...] {lbl} (multi-token span label)
      if (stmt.startsWith('\\path')) {
        const coords = extractParenCoords(stmt);
        const nodes = parsePathNodes(stmt);
        if (coords.length >= 2 && nodes.length > 0 && nodes[0].text) {
          const c1 = parseCoordExpr(coords[0].raw);
          const c2 = parseCoordExpr(coords[1].raw);
          const t1 = nameToToken.get(c1.name);
          const t2 = nameToToken.get(c2.name);
          if (t1 && t2) {
            const isAbove = nodes[0].opts.some((o) => o.startsWith('above'));
            pendingSpanLabels.push({
              startId: t1.id,
              endId: t2.id,
              position: isAbove ? 'above' : 'below',
              label: nodes[0].text,
            });
          }
        }
        continue;
      }

      // 4. \draw [...] ...;
      if (stmt.startsWith('\\draw')) {
        let di = skipWs(stmt, 5);
        let optParts = [];
        if (stmt[di] === '[') {
          const db = readBalanced(stmt, di, '[', ']');
          if (db) {
            optParts = splitTopLevelCommas(db.content);
            di = skipWs(stmt, db.endIdx);
          }
        }
        const style = parseDrawStyleOpts(optParts);
        const pathRest = stmt.slice(di);
        const coords = extractParenCoords(pathRest);
        if (coords.length < 2) continue;

        const c1 = parseCoordExpr(coords[0].raw);
        const cLast = parseCoordExpr(coords[coords.length - 1].raw);

        // Callout connector arrow from callout node -> token
        const srcCal = calloutByName.get(c1.name);
        if (srcCal) {
          srcCal.hasArrow = true;
          if (cLast.anchor) srcCal.targetAnchor = cLast.anchor;
          if (cLast.xShift) srcCal.targetXShift = cLast.xShift;
          if (cLast.yShift) srcCal.targetYShift = cLast.yShift;
          const curveM = pathRest.match(/to\s*\[out\s*=\s*([+-]?\d+)\s*,\s*in\s*=\s*([+-]?\d+)/);
          if (curveM) {
            srcCal.routing = 'curved';
            srcCal.outAngle = parseInt(curveM[1], 10);
            srcCal.inAngle = parseInt(curveM[2], 10);
          }
          continue;
        }

        const t1 = nameToToken.get(c1.name);
        const t2 = nameToToken.get(cLast.name);
        if (!t1 || !t2) continue;

        // Span annotations: box, focus, brace, square bracket, flat underline
        if (pathRest.includes('rectangle') && coords.length === 2) {
          const boxStyle = style.linePattern === 'dotted' ? 'dotted'
            : style.linePattern === 'solid' ? 'solid' : 'dashed';
          annotations.push(makeSpanAnnotation(t1.id, t2.id, {
            kind: 'box',
            boxStyle,
            roundedCorners: style.roundedCorners,
            color: style.color,
          }));
          continue;
        }

        if (style.hasFocus) {
          annotations.push(makeSpanAnnotation(t1.id, t2.id, {
            kind: 'focus',
            position: 'below',
            color: style.color,
            yOffsetEx: 0,
          }));
          continue;
        }

        if (style.hasBrace) {
          const pos = (style.braceMirror || c1.anchor.startsWith('south')) ? 'below' : 'above';
          annotations.push(makeSpanAnnotation(t1.id, t2.id, {
            kind: 'brace',
            position: pos,
            color: style.color,
            yOffsetEx: 0,
          }));
          continue;
        }

        if (coords.length === 4 && !pathRest.includes('++') && !pathRest.includes('to[')) {
          const pos = c1.anchor.startsWith('north') ? 'above' : 'below';
          annotations.push(makeSpanAnnotation(t1.id, t2.id, {
            kind: 'square',
            position: pos,
            color: style.color,
            yOffsetEx: 0,
          }));
          continue;
        }

        if (
          coords.length === 2 &&
          !pathRest.includes('-|') &&
          !pathRest.includes('|-') &&
          !pathRest.includes('to[') &&
          c1.anchor.endsWith('west') &&
          cLast.anchor.endsWith('east')
        ) {
          annotations.push(makeSpanAnnotation(t1.id, t2.id, {
            kind: 'underline',
            position: c1.anchor.startsWith('north') ? 'above' : 'below',
            color: style.color,
            yOffsetEx: 0,
          }));
          continue;
        }

        // Connector arrow
        const curveM = pathRest.match(/to\s*\[([^\]]+)\]/);
        const dropM = pathRest.match(/\+\+\(\s*0\s*,\s*([+-]?(?:\\ArrowHeight|[\d.]+(?:ex|em|pt)))\s*\)/);
        const nodes = parsePathNodes(pathRest);

        let blocked = false;
        let label = '';
        let labelPos = '';
        let labelItalic = true;
        let labelFraction = 0.25;

        for (const n of nodes) {
          if (n.text === '\\nej') {
            blocked = true;
            continue;
          }
          if (!n.text) continue;
          label = n.text;
          if (n.opts.includes('arrow-label')) {
            labelPos = 'above'; labelItalic = true; labelFraction = 0.25;
          } else if (n.opts.includes('arrow-label-below')) {
            labelPos = 'below'; labelItalic = true; labelFraction = 0.25;
          } else {
            labelItalic = n.opts.some((o) => o.includes('\\itshape')) || !n.opts.some((o) => o.startsWith('font='));
            for (const o of n.opts) {
              const pm = o.match(/^pos\s*=\s*([0-9.]+)$/);
              if (pm) labelFraction = parseFloat(pm[1]);
              if (o.startsWith('above')) labelPos = 'above';
              else if (o.startsWith('below')) labelPos = 'below';
            }
          }
        }

        if (curveM) {
          let outAngle = -90;
          let inAngle = -90;
          let looseness = 1.0;
          for (const kv of splitTopLevelCommas(curveM[1])) {
            const om = kv.match(/^out\s*=\s*([+-]?\d+)$/);
            if (om) outAngle = parseInt(om[1], 10);
            const im = kv.match(/^in\s*=\s*([+-]?\d+)$/);
            if (im) inAngle = parseInt(im[1], 10);
            const lm = kv.match(/^looseness\s*=\s*([0-9.]+)$/);
            if (lm) looseness = parseFloat(lm[1]);
          }
          const isAbove = outAngle > 0 || inAngle > 0 || c1.anchor.startsWith('north');
          connectors.push(makeConnector(t1.id, t2.id, {
            stylePreset: style.stylePreset,
            routing: 'curved',
            direction: isAbove ? 'above' : 'below',
            raMode: isAbove ? 'u-above' : 'u-below',
            outAngle,
            inAngle,
            looseness,
            fromAnchor: c1.anchor || (isAbove ? 'north' : 'south'),
            toAnchor: cLast.anchor || (isAbove ? 'north' : 'south'),
            fromXShift: c1.xShift,
            toXShift: cLast.xShift,
            fromYShift: c1.yShift,
            toYShift: cLast.yShift,
            arrowHead: style.arrowHead,
            linePattern: style.linePattern,
            thickness: style.thickness,
            roundedCorners: style.roundedCorners,
            color: style.color,
            blocked,
            label,
            labelPos: labelPos || (isAbove ? 'below' : 'above'),
            labelItalic,
            labelFraction: labelFraction || 0.5,
          }));
        } else {
          let useArrowHeight = true;
          let dropDepth = 2.5;
          let dropUnit = 'ex';
          let isAbove = c1.anchor.startsWith('north');
          if (dropM) {
            const dArg = dropM[1].trim();
            isAbove = !dArg.startsWith('-');
            if (dArg === '\\ArrowHeight' || dArg === '-\\ArrowHeight') {
              useArrowHeight = true;
            } else {
              const parsedLen = parseLengthWithUnit(dArg);
              if (parsedLen) {
                useArrowHeight = false;
                dropDepth = Math.abs(parsedLen.val);
                dropUnit = parsedLen.unit;
              }
            }
          }
          connectors.push(makeConnector(t1.id, t2.id, {
            stylePreset: style.stylePreset,
            routing: 'right-angle',
            direction: isAbove ? 'above' : 'below',
            raMode: isAbove ? 'u-above' : 'u-below',
            useArrowHeight,
            dropDepth,
            dropUnit,
            fromAnchor: c1.anchor || (isAbove ? 'north' : 'south'),
            toAnchor: cLast.anchor || (isAbove ? 'north' : 'south'),
            fromXShift: c1.xShift,
            toXShift: cLast.xShift,
            fromYShift: c1.yShift,
            toYShift: cLast.yShift,
            arrowHead: style.arrowHead,
            linePattern: style.linePattern,
            thickness: style.thickness,
            roundedCorners: style.roundedCorners,
            color: style.color,
            blocked,
            label,
            labelPos: labelPos || (isAbove ? 'below' : 'above'),
            labelItalic,
            labelFraction,
          }));
        }
      }
    }
  }

  // Attach any parsed span labels to matching span annotations
  for (const pl of pendingSpanLabels) {
    const match = annotations.find((a) => !a.label && a.startId === pl.startId && a.endId === pl.endId && a.position === pl.position)
      || annotations.find((a) => !a.label && a.startId === pl.startId && a.endId === pl.endId);
    if (match) match.label = pl.label;
  }

  return {
    judgment: globalJudgment,
    belowSkipMode,
    belowSkipCustom,
    lines,
    connectors,
    annotations,
    callouts,
  };
}

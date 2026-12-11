import {
  LATEX_COLORS,
  makeToken,
  makeLbOpen,
  makeLbClose,
  makeLine,
  makeConnector,
  makeSpanAnnotation,
  makeCallout,
  collectTokens,
  findTokenEntry,
  findToken,
  repairMissingTokenIds,
  tokenSummaryLabel,
  cleanupOrphanRefs,
  removeTokensWithMatchingBrackets,
  HistoryManager,
} from './state.js?v=20261201c';
import { buildPreset } from './presets.js?v=20261201c';
import { generateArrowLatex, analyzeArrowPlacement } from './latex-gen.js?v=20261210a';
import { parseForestAst, flattenForestToArrowState } from './forest-flatten.js?v=20261210a';
import { parseLinedLatexToArrowState } from './latex-import.js?v=20261210a';
import { renderExampleSvg } from './renderer.js?v=20261208b';
import { featureStack, parseStackRow } from './feature-stack.js?v=20261208a';

const STORAGE_KEY = 'syntaxarrow_autosave_v2';
const SAVED_EX_KEY = 'syntaxarrow_saved_examples_v1';

let state = null;
const history = new HistoryManager(60);

const ui = {
  mode: 'select', // 'select' | 'connect'
  selectedTokenId: null,
  selectedTokenIds: [],
  selectedConnectorId: null,
  selectedAnnotationId: null,
  selectedCalloutId: null,
  connectSourceId: null,
  mouseWorldPt: null,
  zoom: 1.0,
  panX: 80,
  panY: 80,
  showGrid: true,
  showNodeBadges: true,
  lastLayout: null,
  lastFocusedTextInput: null,
};

const svg = document.getElementById('example-svg');
const viewportGroup = document.getElementById('viewport-group');
const canvasWrap = document.getElementById('canvas-wrap');
const tokenFloatBar = document.getElementById('token-float-bar');
const inlinePop = document.getElementById('inline-edit-pop');
const inlineInput = document.getElementById('inline-edit-input');
const latexOutput = document.getElementById('latex-output');

function populateColorSelect(sel) {
  sel.innerHTML = '';
  for (const c of LATEX_COLORS) {
    const opt = document.createElement('option');
    opt.value = c.value;
    opt.textContent = c.label;
    sel.appendChild(opt);
  }
  const cust = document.createElement('option');
  cust.value = '__custom__';
  cust.textContent = 'Custom…';
  sel.appendChild(cust);
}

function syncColorControl(selectEl, customEl, value, onChange) {
  const isNamed = LATEX_COLORS.some((c) => c.value === (value || ''));
  if (isNamed) {
    selectEl.value = value || '';
    const found = LATEX_COLORS.find((c) => c.value === (value || ''));
    if (found) customEl.value = found.css;
  } else if (value) {
    selectEl.value = '__custom__';
    if (value.startsWith('#')) customEl.value = value;
  } else {
    selectEl.value = '';
  }
  selectEl.onchange = () => {
    if (selectEl.value === '__custom__') onChange(customEl.value);
    else onChange(selectEl.value);
  };
  customEl.oninput = () => {
    selectEl.value = '__custom__';
    onChange(customEl.value);
  };
}

// ---------- PALETTES ----------
const SYMBOLS = [
  { label: '…', latex: '$\\ldots$' },
  { label: '____', latex: '\\gap' },
  { label: 't₁', latex: '\\tr{1}' },
  { label: '∅', latex: '$\\emptyset$' },
  { label: 'ᵢ', latex: '\\ind{i}' },
  { label: '₁', latex: '\\ind{1}' },
  { label: '[ ]', latex: '\\br{...}' },
  { label: '[XP …]', latex: '\\lb{XP}{...}' },
  { label: 'X̄', latex: '\\xbar{X}' },
  { label: 'X⁰', latex: '\\head{X}' },
  { label: 'TnsPAST', latex: '\\past' },
  { label: 'TnsPRES', latex: '\\pres' },
  { label: 'vP', latex: '\\vP' },
  { label: 'v', latex: '\\littlev' },
  { label: 'wh', latex: '\\wh' },
  { label: 'Ā', latex: '\\abar' },
  { label: '[Spec, XP]', latex: '\\spec{XP}' },
  { label: '[Comp, XP]', latex: '\\comp{XP}' },
  { label: 'ol{word}', latex: '\\ol{word}' },
];

const QUICK_FEATURES = [
  { label: '[•D•]', latex: '\\mf{d}' },
  { label: '[•D•]✓', latex: '\\mf{d}\\ja' },
  { label: '[+T+]', latex: '\\hf{t}' },
  { label: '[+T+]✓', latex: '\\hf{t}\\ja' },
  { label: '[⋆φ⋆]', latex: '\\af{$\\varphi$}' },
  { label: '[⋆φ⋆]✓', latex: '\\af{$\\varphi$}\\ja' },
  { label: '[∧wh∧]', latex: '\\mvf{wh}' },
  { label: '[F]', latex: '\\feature{F}' },
];

const LB_QUICK_LABELS = [
  { label: 'CP', latex: 'CP' },
  { label: 'C̄', latex: '\\xbar{C}' },
  { label: 'TP', latex: 'TP' },
  { label: 'T̄', latex: '\\xbar{T}' },
  { label: 'DP', latex: 'DP' },
  { label: 'VP', latex: 'VP' },
  { label: 'V̄', latex: '\\xbar{V}' },
  { label: 'vP', latex: '\\vP' },
  { label: 'NP', latex: 'NP' },
  { label: 'PP', latex: 'PP' },
  { label: 'C', latex: 'C' },
  { label: 'T', latex: 'T' },
  { label: 'D', latex: 'D' },
  { label: 'V', latex: 'V' },
  { label: 'N', latex: 'N' },
  { label: 'XP', latex: 'XP' },
];

function insertIntoActiveInput(textToInsert) {
  const inp = ui.lastFocusedTextInput;
  if (inp && document.body.contains(inp) && document.activeElement === inp) {
    const start = inp.selectionStart ?? inp.value.length;
    const end = inp.selectionEnd ?? inp.value.length;
    inp.value = inp.value.slice(0, start) + textToInsert + inp.value.slice(end);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
    inp.setSelectionRange(start + textToInsert.length, start + textToInsert.length);
    return true;
  }
  return false;
}

function buildPalettes() {
  const symGrid = document.getElementById('symbol-chips');
  for (const item of SYMBOLS) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    btn.textContent = item.label;
    btn.title = item.latex;
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = () => {
      if (insertIntoActiveInput(item.latex)) return;
      const mode = document.getElementById('sym-insert-mode').value;
      const entry = ui.selectedTokenId ? findTokenEntry(state, ui.selectedTokenId) : null;
      if (mode === 'replace' && entry && entry.token.kind !== 'lb-close') {
        entry.token.text = item.latex;
        commitState();
      } else {
        insertTokenRelative(ui.selectedTokenId, 'right', item.latex);
      }
    };
    symGrid.appendChild(btn);
  }

  const featGrid = document.getElementById('feature-chips');
  for (const f of QUICK_FEATURES) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    btn.textContent = f.label;
    btn.title = f.latex;
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = () => {
      const token = findToken(state, ui.selectedTokenId);
      if (token && featureStack(token)) {
        token.nodeType = 'feature-stack';
        token.text = [...featureStack(token).rows, f.latex].join('\n');
        commitState();
        focusFeatureRow(featureStack(token).rows.length - 1);
        return;
      }
      if (insertIntoActiveInput(f.latex)) return;
      insertTokenRelative(ui.selectedTokenId, 'right', f.latex, { subscript: true });
    };
    featGrid.appendChild(btn);
  }
  document.getElementById('add-feature-stack').onclick = () => {
    insertTokenRelative(ui.selectedTokenId, 'right', '\\mf{case}\n\\hf{number}', {
      nodeType: 'feature-stack', subscript: true,
    });
    switchTab('token');
    focusFeatureRow(0);
  };
}

// ---------- SELECTION HELPERS ----------
function setSelection(primaryId, ids = null) {
  ui.selectedTokenId = primaryId;
  ui.selectedTokenIds = ids ? [...ids] : (primaryId ? [primaryId] : []);
}

function clearSelection() {
  ui.selectedTokenId = null;
  ui.selectedTokenIds = [];
  ui.selectedConnectorId = null;
  ui.selectedAnnotationId = null;
  ui.selectedCalloutId = null;
  renderAll();
}

function getSelectedRangeOnSameLine() {
  const ids = ui.selectedTokenIds.length ? ui.selectedTokenIds : (ui.selectedTokenId ? [ui.selectedTokenId] : []);
  if (ids.length === 0) return null;
  const entries = ids.map((id) => findTokenEntry(state, id)).filter(Boolean);
  if (entries.length === 0) return null;
  const lineIdx = entries[0].lineIdx;
  if (entries.some((e) => e.lineIdx !== lineIdx)) return null;
  const cols = entries.map((e) => e.colIdx);
  const startCol = Math.min(...cols);
  const endCol = Math.max(...cols);
  return { lineIdx, startCol, endCol, line: state.lines[lineIdx] };
}

// ---------- STATE & HISTORY ----------
function renderCanvasAndCode() {
  ui.lastLayout = renderExampleSvg(svg, state, ui);
  applyTransform();
  latexOutput.textContent = generateArrowLatex(state);
  const { hasAbove } = analyzeArrowPlacement(state);
  document.getElementById('above-skip-tip').classList.toggle('hidden', !hasAbove);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

function commitState(skipHistory = false) {
  if (!skipHistory) history.push(state);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
  updateUndoRedoButtons();
  renderAll();
}

function updateUndoRedoButtons() {
  document.getElementById('undo-btn').disabled = !history.canUndo();
  document.getElementById('redo-btn').disabled = !history.canRedo();
}

function applyTransform() {
  viewportGroup.setAttribute('transform', `translate(${ui.panX}, ${ui.panY}) scale(${ui.zoom})`);
  document.getElementById('zoom-label').textContent = `${Math.round(ui.zoom * 100)}%`;
  positionFloatingBar();
}

function fitToView() {
  if (!ui.lastLayout) return;
  const { bounds } = ui.lastLayout;
  const rect = canvasWrap.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10 || !Number.isFinite(bounds.width)) return;
  const scaleX = (rect.width - 48) / Math.max(120, bounds.width);
  const scaleY = (rect.height - 48) / Math.max(100, bounds.height);
  ui.zoom = Math.max(0.4, Math.min(1.5, Math.min(scaleX, scaleY)));
  ui.panX = rect.width / 2 - (bounds.minX + bounds.width / 2) * ui.zoom;
  ui.panY = (rect.height - bounds.height * ui.zoom) / 2 - bounds.minY * ui.zoom;
  applyTransform();
}

function positionFloatingBar() {
  const wasVisible = tokenFloatBar.classList.contains('visible');
  if (ui.mode !== 'select' || !ui.selectedTokenId || !ui.lastLayout) {
    tokenFloatBar.classList.remove('visible');
    return;
  }

  const selIds = ui.selectedTokenIds.length ? ui.selectedTokenIds : [ui.selectedTokenId];
  let minLeft = Infinity;
  let maxRight = -Infinity;
  let minTop = Infinity;
  let maxBottom = -Infinity;
  for (const id of selIds) {
    const b = ui.lastLayout.boxes.get(id);
    if (!b) continue;
    minLeft = Math.min(minLeft, b.left);
    maxRight = Math.max(maxRight, b.right);
    minTop = Math.min(minTop, b.top);
    maxBottom = Math.max(maxBottom, b.bottom);
  }
  if (!Number.isFinite(minLeft)) {
    tokenFloatBar.classList.remove('visible');
    return;
  }

  const cx = (minLeft + maxRight) / 2;
  const sx = cx * ui.zoom + ui.panX;
  const sy = minTop * ui.zoom + ui.panY - 46;
  const rect = canvasWrap.getBoundingClientRect();
  const barLeft = `${Math.max(200, Math.min(rect.width - 200, sx))}px`;
  const barTop = `${Math.max(8, sy < 10 ? maxBottom * ui.zoom + ui.panY + 10 : sy)}px`;

  if (!wasVisible) {
    tokenFloatBar.classList.add('no-pos-anim');
    tokenFloatBar.style.left = barLeft;
    tokenFloatBar.style.top = barTop;
    void tokenFloatBar.offsetWidth;
    tokenFloatBar.classList.remove('no-pos-anim');
  } else {
    tokenFloatBar.style.left = barLeft;
    tokenFloatBar.style.top = barTop;
  }

  const tok = ui.lastLayout.boxes.get(ui.selectedTokenId)?.token;
  tokenFloatBar.querySelector('[data-q="strike"]')?.classList.toggle('active', Boolean(tok?.strike));
  tokenFloatBar.querySelector('[data-q="gray"]')?.classList.toggle('active', Boolean(tok?.unpronounced));
  tokenFloatBar.classList.add('visible');
}

// ---------- TOKEN MUTATIONS ----------
function insertTokenRelative(refTokenId, side = 'right', text = 'word', opts = {}) {
  const entry = refTokenId ? findTokenEntry(state, refTokenId) : null;
  const lines = state.lines;
  if (lines.length === 0) lines.push(makeLine([]));
  const lIdx = entry ? entry.lineIdx : 0;
  const line = lines[lIdx];
  const tIdx = entry ? entry.colIdx : Math.max(0, line.tokens.length - 1);
  const newTok = makeToken(text, opts);
  const insertIdx = line.tokens.length === 0 ? 0 : (side === 'left' ? tIdx : tIdx + 1);
  line.tokens.splice(insertIdx, 0, newTok);
  setSelection(newTok.id);
  commitState();
}

function moveTokenRelative(refTokenId, delta) {
  const entry = findTokenEntry(state, refTokenId);
  if (!entry) return;
  const toks = state.lines[entry.lineIdx]?.tokens;
  if (!toks) return;
  const target = entry.colIdx + delta;
  if (target < 0 || target >= toks.length) return;
  const [item] = toks.splice(entry.colIdx, 1);
  toks.splice(target, 0, item);
  commitState();
}

function duplicateTokenRelative(refTokenId) {
  const entry = findTokenEntry(state, refTokenId);
  if (!entry) return;
  const toks = state.lines[entry.lineIdx].tokens;
  const copy = makeToken(entry.token.text, { ...entry.token, id: undefined, name: '' });
  toks.splice(entry.colIdx + 1, 0, copy);
  setSelection(copy.id);
  switchTab('token');
  commitState();
}

function deleteSelectedToken() {
  const ids = ui.selectedTokenIds.length ? ui.selectedTokenIds : (ui.selectedTokenId ? [ui.selectedTokenId] : []);
  if (ids.length === 0) return;
  const nextId = removeTokensWithMatchingBrackets(state, ids);
  setSelection(nextId);
  commitState();
}

// ---------- CUSTOM [XP] MODAL ----------
const lbModal = document.getElementById('lb-modal');
const lbLabelInput = document.getElementById('lb-label-input');

function buildLbQuickChips() {
  const wrap = document.getElementById('lb-quick-chips');
  wrap.innerHTML = '';
  for (const item of LB_QUICK_LABELS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill-btn';
    btn.textContent = item.label;
    btn.onclick = () => {
      lbLabelInput.value = item.latex;
      lbLabelInput.focus();
    };
    wrap.appendChild(btn);
  }
}

function openLbModal() {
  const range = getSelectedRangeOnSameLine();
  if (!range) return;
  const previewToks = range.line.tokens.slice(range.startCol, range.endCol + 1);
  const previewText = previewToks.map((t) => tokenSummaryLabel(t)).join(' ');
  document.getElementById('lb-selection-preview').textContent = previewText || '(selection)';
  document.getElementById('lb-error').classList.add('hidden');
  lbLabelInput.value = lbLabelInput.value || 'XP';
  lbModal.classList.remove('hidden');
  lbLabelInput.focus();
  lbLabelInput.select();
}

function applyLbWrap() {
  const range = getSelectedRangeOnSameLine();
  const errBox = document.getElementById('lb-error');
  const lbl = lbLabelInput.value.trim();
  if (!range) {
    errBox.textContent = 'Please select one or more tokens on the same line.';
    errBox.classList.remove('hidden');
    return;
  }
  if (!lbl) {
    errBox.textContent = 'Please enter a bracket label (e.g. XP, DP, TP).';
    errBox.classList.remove('hidden');
    return;
  }
  const toks = range.line.tokens;
  const open = makeLbOpen(lbl);
  const close = makeLbClose();
  toks.splice(range.endCol + 1, 0, close);
  toks.splice(range.startCol, 0, open);
  lbModal.classList.add('hidden');
  setSelection(open.id);
  commitState();
}

function autoStackArrowHeights() {
  const belowConns = [];
  const aboveConns = [];
  for (const c of state.connectors || []) {
    if (c.routing === 'curved') continue;
    if (c.raMode === 'u-above' || c.direction === 'above') aboveConns.push(c);
    else belowConns.push(c);
  }

  const orderMap = new Map();
  collectTokens(state).forEach((e, idx) => orderMap.set(e.token.id, idx));

  function spanLen(c) {
    const a = orderMap.get(c.fromId) ?? 0;
    const b = orderMap.get(c.toId) ?? 0;
    return Math.abs(a - b);
  }

  [belowConns, aboveConns].forEach((group) => {
    group.sort((a, b) => spanLen(a) - spanLen(b));
    group.forEach((c, idx) => {
      if (idx === 0) {
        c.useArrowHeight = true;
        c.dropDepth = 2.5;
        c.dropUnit = 'ex';
      } else {
        c.useArrowHeight = false;
        c.dropDepth = +(2.5 + idx * 2.0).toFixed(2);
        c.dropUnit = 'ex';
      }
    });
  });
  commitState();
}

// ---------- MODE & TABS ----------
function setMode(mode) {
  ui.mode = mode;
  ui.connectSourceId = null;
  ui.mouseWorldPt = null;
  document.getElementById('mode-select-btn').classList.toggle('active', mode === 'select');
  document.getElementById('mode-connect-btn').classList.toggle('active', mode === 'connect');
  svg.classList.toggle('connect-mode', mode === 'connect');
  const banner = document.getElementById('connect-banner');
  if (mode === 'connect') {
    banner.classList.remove('hidden');
    document.getElementById('connect-banner-text').innerHTML = 'Click the <strong>source token</strong> where the arrow starts…';
  } else {
    banner.classList.add('hidden');
  }
  renderAll();
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
}

// ---------- INSPECTOR RENDERING ----------
function focusFeatureRow(index) {
  const input = document.querySelectorAll('.feature-stack-row input')[index];
  input?.focus();
  input?.select();
}

function renderFeatureRows(token, stack) {
  const container = document.getElementById('feature-stack-rows');
  container.replaceChildren();
  const rows = stack.rows.map(parseStackRow);
  const sync = () => {
    token.nodeType = 'feature-stack';
    token.text = rows.map((row) => row.macro === 'plain' ? `\\mbox{${row.text}}` : `\\${row.macro}{${row.text}}${row.suffix}`).join('\n');
  };
  const addRow = (index = rows.length - 1) => {
    rows.splice(index + 1, 0, { macro: rows[index]?.macro || 'mf', text: '', suffix: '' });
    sync();
    commitState();
    focusFeatureRow(index + 1);
  };
  rows.forEach((row, index) => {
    const group = document.createElement('div');
    group.className = 'feature-stack-row';
    const type = document.createElement('select');
    type.setAttribute('aria-label', `Feature type for row ${index + 1}`);
    for (const [value, label] of [['plain', 'Text'], ['mf', '• F'], ['hf', '+ F'], ['af', '⋆ F'], ['mvf', '∧ F'], ['feature', '[F]'], ['smf', '• F ✓'], ['shf', '+ F ✓'], ['saf', '⋆ F ✓'], ['smvf', '∧ F ✓']]) {
      type.add(new Option(label, value));
    }
    type.value = row.macro;
    type.onchange = () => { row.macro = type.value; sync(); commitState(); };
    const input = document.createElement('input');
    input.type = 'text';
    input.value = row.text;
    input.placeholder = row.macro === 'plain' ? 'Text or LaTeX' : 'Feature, e.g. case';
    input.setAttribute('aria-label', `Stack row ${index + 1}`);
    input.onfocus = () => { ui.lastFocusedTextInput = input; };
    input.oninput = () => { row.text = input.value; sync(); renderCanvasAndCode(); };
    input.onchange = () => {
      sync();
      history.push(state);
      updateUndoRedoButtons();
      renderCanvasAndCode();
    };
    input.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        addRow(index);
      }
    };
    const remove = document.createElement('button');
    remove.className = 'btn-mini';
    remove.textContent = '×';
    remove.title = `Remove row ${index + 1}`;
    remove.setAttribute('aria-label', remove.title);
    remove.disabled = rows.length === 1;
    remove.onclick = () => {
      rows.splice(index, 1);
      sync();
      commitState();
      focusFeatureRow(Math.min(index, rows.length - 1));
    };
    group.append(type, input, remove);
    container.append(group);
  });
  document.getElementById('feature-stack-add-row').onclick = () => addRow();
  const yShift = document.getElementById('feature-stack-yshift');
  yShift.value = stack.yShift;
  yShift.oninput = () => {
    token.stackYShift = Number(yShift.value) || 0;
    renderCanvasAndCode();
  };
  yShift.onchange = () => { history.push(state); updateUndoRedoButtons(); };
}

function renderTokenInspector() {
  const entry = ui.selectedTokenId ? findTokenEntry(state, ui.selectedTokenId) : null;
  const emptyMsg = document.getElementById('no-token-msg');
  const body = document.getElementById('token-inspector-body');

  if (!entry) {
    emptyMsg.classList.remove('hidden');
    body.classList.add('hidden');
    return;
  }
  emptyMsg.classList.add('hidden');
  body.classList.remove('hidden');

  const tok = entry.token;
  const isBracket = tok.kind === 'lb-open' || tok.kind === 'lb-close';
  const stack = featureStack(tok);

  const headerTitle = document.getElementById('tok-header-title');
  const multiBadge = document.getElementById('multi-sel-badge');
  const textLabel = document.getElementById('tok-text-label');
  const nameWrap = document.getElementById('tok-name-wrap');
  const styleControls = document.getElementById('tok-style-controls');

  if (tok.kind === 'lb-open') {
    headerTitle.textContent = 'Bracket label';
    textLabel.textContent = 'Category Label';
  } else if (tok.kind === 'lb-close') {
    headerTitle.textContent = 'Closing Bracket (})';
    textLabel.textContent = 'Closing';
  } else {
    headerTitle.textContent = stack ? 'Stacked Features' : 'Selected Token';
    textLabel.textContent = 'Text / LaTeX';
  }

  if (ui.selectedTokenIds.length > 1) {
    multiBadge.textContent = `${ui.selectedTokenIds.length} selected`;
    multiBadge.classList.remove('hidden');
  } else {
    multiBadge.classList.add('hidden');
  }

  nameWrap.classList.toggle('hidden', isBracket);
  styleControls.classList.toggle('hidden', isBracket);

  const txtInp = document.getElementById('tok-text-input');
  txtInp.disabled = tok.kind === 'lb-close';
  document.getElementById('tok-text-wrap').classList.toggle('hidden', Boolean(stack));
  document.getElementById('feature-stack-editor').classList.toggle('hidden', !stack);
  if (stack) renderFeatureRows(tok, stack);
  txtInp.value = tok.text || '';
  txtInp.onfocus = () => { ui.lastFocusedTextInput = txtInp; };
  txtInp.oninput = () => { tok.text = txtInp.value; renderCanvasAndCode(); };
  txtInp.onchange = () => commitState();

  const nameInp = document.getElementById('tok-name-input');
  nameInp.value = tok.name || '';
  nameInp.onchange = () => { tok.name = nameInp.value.trim(); commitState(); };

  document.getElementById('tok-bold-btn').classList.toggle('active', Boolean(tok.bold));
  document.getElementById('tok-italic-btn').classList.toggle('active', Boolean(tok.italic));
  document.getElementById('tok-sc-btn').classList.toggle('active', Boolean(tok.smallCaps));
  document.getElementById('tok-strike-btn').classList.toggle('active', Boolean(tok.strike));
  document.getElementById('tok-sub-btn').classList.toggle('active', Boolean(tok.subscript));
  document.getElementById('tok-gray-btn').classList.toggle('active', Boolean(tok.unpronounced));

  document.getElementById('tok-bold-btn').onclick = () => { tok.bold = !tok.bold; commitState(); };
  document.getElementById('tok-italic-btn').onclick = () => { tok.italic = !tok.italic; commitState(); };
  document.getElementById('tok-sc-btn').onclick = () => { tok.smallCaps = !tok.smallCaps; commitState(); };
  document.getElementById('tok-strike-btn').onclick = () => { tok.strike = !tok.strike; commitState(); };
  document.getElementById('tok-sub-btn').onclick = () => { tok.subscript = !tok.subscript; commitState(); };
  document.getElementById('tok-gray-btn').onclick = () => { tok.unpronounced = !tok.unpronounced; commitState(); };

  const idxInp = document.getElementById('tok-index-input');
  idxInp.value = tok.index || '';
  idxInp.oninput = () => { tok.index = idxInp.value; renderCanvasAndCode(); };
  idxInp.onchange = () => commitState();

  syncColorControl(
    document.getElementById('tok-color-select'),
    document.getElementById('tok-color-custom'),
    tok.color,
    (val) => { tok.color = val; commitState(); }
  );

  const line = state.lines[entry.lineIdx];
  const jSel = document.getElementById('line-judge-select');
  const spInp = document.getElementById('line-space-input');
  const delLineBtn = document.getElementById('del-line-btn');
  jSel.value = line.judgment || '';
  spInp.value = line.spaceAfter || '';
  delLineBtn.disabled = state.lines.length <= 1;
  jSel.onchange = () => { line.judgment = jSel.value; commitState(); };
  spInp.onchange = () => { line.spaceAfter = spInp.value.trim(); commitState(); };
  delLineBtn.onclick = () => {
    if (state.lines.length <= 1) return;
    state.lines.splice(entry.lineIdx, 1);
    cleanupOrphanRefs(state);
    const first = collectTokens(state)[0]?.token.id || null;
    setSelection(first);
    commitState();
  };
}

function renderConnectorsInspector() {
  document.getElementById('conn-count-badge').textContent = String(state.connectors.length);
  const list = document.getElementById('connectors-list');
  list.innerHTML = '';

  const entries = collectTokens(state);
  const entryMap = new Map(entries.map((e) => [e.token.id, e]));

  if (!state.connectors.length) {
    list.innerHTML = '<div class="hint-text">No arrows yet. Click <strong>+ Draw</strong> (or press <strong>C</strong>) then click two tokens.</div>';
  }

  state.connectors.forEach((c) => {
    const row = document.createElement('div');
    row.className = `item-row ${ui.selectedConnectorId === c.id ? 'active' : ''}`;
    const fe = entryMap.get(c.fromId);
    const te = entryMap.get(c.toId);
    const shapeTag = c.routing === 'curved' ? '◠' : '└┘';
    row.innerHTML = `<span>${shapeTag} ${tokenSummaryLabel(fe?.token)} → ${tokenSummaryLabel(te?.token)}${c.label ? ` <em>(${c.label})</em>` : ''}</span>`;
    row.onclick = () => { ui.selectedConnectorId = c.id; renderAll(); };
    list.appendChild(row);
  });

  const editor = document.getElementById('conn-editor');
  if (!ui.selectedConnectorId && state.connectors.length > 0) {
    ui.selectedConnectorId = state.connectors[0].id;
  }
  const conn = state.connectors.find((c) => c.id === ui.selectedConnectorId);
  if (!conn) {
    editor.classList.add('hidden');
    return;
  }
  editor.classList.remove('hidden');

  const fromSel = document.getElementById('conn-from-select');
  const toSel = document.getElementById('conn-to-select');
  [fromSel, toSel].forEach((sel) => {
    sel.innerHTML = '';
    for (const e of entries) {
      const o = document.createElement('option');
      o.value = e.token.id;
      o.textContent = e.token.kind === 'token' ? tokenSummaryLabel(e.token)
        : `${tokenSummaryLabel(e.token)} · line ${e.lineIdx + 1}, item ${e.colIdx + 1}`;
      sel.appendChild(o);
    }
  });
  fromSel.value = conn.fromId;
  toSel.value = conn.toId;
  fromSel.onchange = () => { conn.fromId = fromSel.value; commitState(); };
  toSel.onchange = () => { conn.toId = toSel.value; commitState(); };

  document.getElementById('conn-swap-btn').onclick = () => {
    [conn.fromId, conn.toId] = [conn.toId, conn.fromId];
    [conn.fromAnchor, conn.toAnchor] = [conn.toAnchor, conn.fromAnchor];
    [conn.fromXShift, conn.toXShift] = [conn.toXShift, conn.fromXShift];
    [conn.fromYShift, conn.toYShift] = [conn.toYShift, conn.fromYShift];
    commitState();
  };
  document.getElementById('conn-delete-btn').onclick = () => {
    state.connectors = state.connectors.filter((x) => x.id !== conn.id);
    ui.selectedConnectorId = state.connectors[0]?.id || null;
    commitState();
  };

  document.querySelectorAll('#conn-style-pills .pill-btn').forEach((btn) => {
    btn.onclick = () => {
      const p = btn.dataset.cpreset;
      if (p === 'mvt') { conn.arrowHead = '->'; conn.linePattern = 'solid'; conn.thickness = 'semithick'; }
      else if (p === 'mvt-dashed') { conn.arrowHead = '->'; conn.linePattern = 'dashed'; conn.thickness = 'semithick'; }
      else if (p === 'binding') { conn.arrowHead = 'o-o'; conn.linePattern = 'solid'; conn.thickness = 'semithick'; }
      else if (p === 'agree') { conn.arrowHead = 'o-o'; conn.linePattern = 'dotted'; conn.thickness = 'very thick'; }
      else if (p === 'dot-arrow') { conn.arrowHead = 'o->'; conn.linePattern = 'solid'; conn.thickness = 'semithick'; }
      else if (p === 'dotted') { conn.arrowHead = '->'; conn.linePattern = 'dotted'; conn.thickness = 'thick'; }
      commitState();
    };
  });

  const activeRouting = conn.routing === 'curved' ? 'curved' : 'right-angle';
  document.querySelectorAll('#conn-routing-seg .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.routing === activeRouting);
    btn.onclick = () => { conn.routing = btn.dataset.routing; commitState(); };
  });

  document.getElementById('conn-right-angle-opts').classList.toggle('hidden', activeRouting !== 'right-angle');
  document.getElementById('conn-curved-opts').classList.toggle('hidden', activeRouting !== 'curved');

  const curRaMode = conn.raMode === 'u-above' || conn.direction === 'above' ? 'u-above' : 'u-below';
  document.querySelectorAll('#conn-ra-modes .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ramode === curRaMode);
    btn.onclick = () => {
      const m = btn.dataset.ramode;
      conn.raMode = m;
      if (m === 'u-below') {
        conn.direction = 'below';
        conn.fromAnchor = 'south';
        conn.toAnchor = 'south';
        if (!conn.label) conn.labelPos = 'above';
      } else {
        conn.direction = 'above';
        conn.fromAnchor = 'north';
        conn.toAnchor = 'north';
        if (!conn.label) conn.labelPos = 'below';
      }
      commitState();
    };
  });

  const useAhChk = document.getElementById('conn-use-ah-chk');
  const customDropRow = document.getElementById('conn-custom-drop-row');
  useAhChk.checked = Boolean(conn.useArrowHeight);
  customDropRow.classList.toggle('hidden', Boolean(conn.useArrowHeight));
  useAhChk.onchange = () => {
    conn.useArrowHeight = useAhChk.checked;
    if (conn.useArrowHeight) { conn.dropDepth = 2.5; conn.dropUnit = 'ex'; }
    commitState();
  };

  const dropRange = document.getElementById('conn-drop-range');
  const dropNum = document.getElementById('conn-drop-num');
  const dropVal = document.getElementById('conn-drop-val');
  const dropUnit = document.getElementById('conn-drop-unit');
  const dropUnitLbl = document.getElementById('conn-drop-unit-lbl');
  const curDrop = conn.dropDepth ?? 2.5;
  dropRange.value = Math.max(0.5, Math.min(12, curDrop));
  dropNum.value = curDrop;
  dropVal.textContent = String(curDrop);
  dropUnit.value = conn.dropUnit || 'ex';
  dropUnitLbl.textContent = conn.dropUnit || 'ex';

  const applyDrop = (val, fromRange) => {
    const n = parseFloat(val);
    if (Number.isNaN(n)) return;
    conn.useArrowHeight = false;
    conn.dropDepth = n;
    dropRange.value = Math.max(0.5, Math.min(12, n));
    if (fromRange) dropNum.value = n;
    dropVal.textContent = String(n);
    renderCanvasAndCode();
  };
  dropRange.oninput = () => applyDrop(dropRange.value, true);
  dropRange.onchange = () => commitState();
  dropNum.oninput = () => applyDrop(dropNum.value, false);
  dropNum.onchange = () => commitState();
  dropUnit.onchange = () => { conn.useArrowHeight = false; conn.dropUnit = dropUnit.value; commitState(); };

  const roundChk = document.getElementById('conn-rounded-chk');
  roundChk.checked = conn.roundedCorners !== false;
  roundChk.onchange = () => { conn.roundedCorners = roundChk.checked; commitState(); };

  document.querySelectorAll('#conn-curve-presets .pill-btn').forEach((btn) => {
    btn.onclick = () => {
      const a = btn.dataset.carc;
      if (a === 'below') {
        conn.direction = 'below'; conn.fromAnchor = 'south'; conn.toAnchor = 'south';
        conn.outAngle = -100; conn.inAngle = -80; conn.looseness = 1.0;
      } else if (a === 'above') {
        conn.direction = 'above'; conn.fromAnchor = 'north'; conn.toAnchor = 'north';
        conn.outAngle = 100; conn.inAngle = 80; conn.looseness = 1.0;
      } else if (a === 'scurve') {
        conn.direction = 'below'; conn.fromAnchor = 'east'; conn.toAnchor = 'west';
        conn.outAngle = 0; conn.inAngle = 180; conn.looseness = 1.0;
      } else if (a === 'left') {
        conn.direction = 'below'; conn.fromAnchor = 'west'; conn.toAnchor = 'west';
        conn.outAngle = 180; conn.inAngle = 180; conn.looseness = 1.2;
      } else if (a === 'right') {
        conn.direction = 'below'; conn.fromAnchor = 'east'; conn.toAnchor = 'east';
        conn.outAngle = 0; conn.inAngle = 0; conn.looseness = 1.2;
      }
      commitState();
    };
  });

  const outR = document.getElementById('conn-out-range');
  const inR = document.getElementById('conn-in-range');
  const looseR = document.getElementById('conn-loose-range');
  outR.value = conn.outAngle ?? -90;
  inR.value = conn.inAngle ?? -90;
  looseR.value = conn.looseness ?? 1.0;
  document.getElementById('conn-out-val').textContent = String(outR.value);
  document.getElementById('conn-in-val').textContent = String(inR.value);
  document.getElementById('conn-loose-val').textContent = String(looseR.value);
  outR.oninput = () => { conn.outAngle = parseFloat(outR.value); document.getElementById('conn-out-val').textContent = outR.value; renderCanvasAndCode(); };
  outR.onchange = () => commitState();
  inR.oninput = () => { conn.inAngle = parseFloat(inR.value); document.getElementById('conn-in-val').textContent = inR.value; renderCanvasAndCode(); };
  inR.onchange = () => commitState();
  looseR.oninput = () => { conn.looseness = parseFloat(looseR.value); document.getElementById('conn-loose-val').textContent = looseR.value; renderCanvasAndCode(); };
  looseR.onchange = () => commitState();

  const ahSel = document.getElementById('conn-arrowhead');
  const patSel = document.getElementById('conn-pattern');
  const thSel = document.getElementById('conn-thickness');
  const faSel = document.getElementById('conn-from-anchor');
  const taSel = document.getElementById('conn-to-anchor');
  ahSel.value = conn.arrowHead || '->';
  patSel.value = conn.linePattern || 'solid';
  thSel.value = conn.thickness || 'semithick';
  faSel.value = conn.fromAnchor || 'south';
  taSel.value = conn.toAnchor || 'south';
  ahSel.onchange = () => { conn.arrowHead = ahSel.value; commitState(); };
  patSel.onchange = () => { conn.linePattern = patSel.value; commitState(); };
  thSel.onchange = () => { conn.thickness = thSel.value; commitState(); };
  faSel.onchange = () => { conn.fromAnchor = faSel.value; commitState(); };
  taSel.onchange = () => { conn.toAnchor = taSel.value; commitState(); };

  syncColorControl(
    document.getElementById('conn-color-select'),
    document.getElementById('conn-color-custom'),
    conn.color,
    (val) => { conn.color = val; commitState(); }
  );

  // Left/right (X) and up/down (Y) fine-tune shifts
  const fxs = document.getElementById('conn-from-xshift');
  const txs = document.getElementById('conn-to-xshift');
  const fys = document.getElementById('conn-from-yshift');
  const tys = document.getElementById('conn-to-yshift');
  fxs.value = conn.fromXShift ?? 0;
  txs.value = conn.toXShift ?? 0;
  fys.value = conn.fromYShift ?? 0;
  tys.value = conn.toYShift ?? 0;

  fxs.oninput = () => { conn.fromXShift = parseFloat(fxs.value) || 0; renderCanvasAndCode(); };
  fxs.onchange = () => commitState();
  txs.oninput = () => { conn.toXShift = parseFloat(txs.value) || 0; renderCanvasAndCode(); };
  txs.onchange = () => commitState();
  fys.oninput = () => { conn.fromYShift = parseFloat(fys.value) || 0; renderCanvasAndCode(); };
  fys.onchange = () => commitState();
  tys.oninput = () => { conn.toYShift = parseFloat(tys.value) || 0; renderCanvasAndCode(); };
  tys.onchange = () => commitState();

  const lblInp = document.getElementById('conn-label-input');
  const lblPos = document.getElementById('conn-label-pos');
  const lblIt = document.getElementById('conn-label-italic');
  const blockedChk = document.getElementById('conn-blocked-chk');
  lblInp.value = conn.label || '';
  lblPos.value = conn.labelPos || 'above';
  lblIt.checked = conn.labelItalic !== false;
  blockedChk.checked = Boolean(conn.blocked);
  lblInp.oninput = () => { conn.label = lblInp.value; renderCanvasAndCode(); };
  lblInp.onchange = () => commitState();
  lblPos.onchange = () => { conn.labelPos = lblPos.value; commitState(); };
  lblIt.onchange = () => { conn.labelItalic = lblIt.checked; commitState(); };
  blockedChk.onchange = () => { conn.blocked = blockedChk.checked; commitState(); };
}

function renderSpansAndCalloutsInspector() {
  const entries = collectTokens(state).filter((e) => e.token.kind === 'token');
  const entryMap = new Map(entries.map((e) => [e.token.id, e]));

  const annList = document.getElementById('annotations-list');
  annList.innerHTML = '';
  if (!state.annotations.length) {
    annList.innerHTML = '<div class="hint-text">No braces, focus underlines, or boxes yet.</div>';
  }
  state.annotations.forEach((ann) => {
    const row = document.createElement('div');
    row.className = `item-row ${ui.selectedAnnotationId === ann.id ? 'active' : ''}`;
    const se = entryMap.get(ann.startId);
    const ee = entryMap.get(ann.endId);
    const spanTxt = ann.startId === ann.endId
      ? tokenSummaryLabel(se?.token)
      : `${tokenSummaryLabel(se?.token)} .. ${tokenSummaryLabel(ee?.token)}`;
    row.textContent = `[${ann.kind}] ${spanTxt}`;
    row.onclick = () => { ui.selectedAnnotationId = ann.id; renderAll(); };
    annList.appendChild(row);
  });

  const annEd = document.getElementById('ann-editor');
  if (!ui.selectedAnnotationId && state.annotations.length > 0) ui.selectedAnnotationId = state.annotations[0].id;
  const ann = state.annotations.find((a) => a.id === ui.selectedAnnotationId);
  if (!ann) {
    annEd.classList.add('hidden');
  } else {
    annEd.classList.remove('hidden');
    const sSel = document.getElementById('ann-start-select');
    const eSel = document.getElementById('ann-end-select');
    [sSel, eSel].forEach((sel) => {
      sel.innerHTML = '';
      for (const e of entries) {
        const o = document.createElement('option');
        o.value = e.token.id;
        o.textContent = tokenSummaryLabel(e.token);
        sel.appendChild(o);
      }
    });
    sSel.value = ann.startId;
    eSel.value = ann.endId;
    sSel.onchange = () => { ann.startId = sSel.value; commitState(); };
    eSel.onchange = () => { ann.endId = eSel.value; commitState(); };

    const kEl = document.getElementById('ann-kind');
    const pEl = document.getElementById('ann-pos');
    const posWrap = document.getElementById('ann-pos-wrap');
    const boxWrap = document.getElementById('ann-box-style-wrap');
    const boxEl = document.getElementById('ann-box-style');
    const roundedWrap = document.getElementById('ann-box-rounded-wrap');
    const roundedEl = document.getElementById('ann-box-rounded-chk');
    const lblEl = document.getElementById('ann-label-input');
    const yOffEl = document.getElementById('ann-yoffset-input');

    kEl.value = ann.kind || 'brace';
    pEl.value = ann.position || 'below';
    posWrap.classList.toggle('hidden', ann.kind === 'box' || ann.kind === 'focus' || ann.kind === 'underline');
    boxWrap.classList.toggle('hidden', ann.kind !== 'box');
    roundedWrap.classList.toggle('hidden', ann.kind !== 'box');
    boxEl.value = ann.boxStyle || 'dashed';
    roundedEl.checked = ann.roundedCorners !== false;
    lblEl.value = ann.label || '';
    yOffEl.value = ann.yOffset ?? 0;

    kEl.onchange = () => { ann.kind = kEl.value; commitState(); };
    pEl.onchange = () => { ann.position = pEl.value; commitState(); };
    boxEl.onchange = () => { ann.boxStyle = boxEl.value; commitState(); };
    roundedEl.onchange = () => { ann.roundedCorners = roundedEl.checked; commitState(); };
    lblEl.oninput = () => { ann.label = lblEl.value; renderCanvasAndCode(); };
    lblEl.onchange = () => commitState();
    yOffEl.oninput = () => { ann.yOffset = parseFloat(yOffEl.value) || 0; renderCanvasAndCode(); };
    yOffEl.onchange = () => commitState();

    syncColorControl(
      document.getElementById('ann-color-select'),
      document.getElementById('ann-color-custom'),
      ann.color,
      (val) => { ann.color = val; commitState(); }
    );

    document.getElementById('ann-delete-btn').onclick = () => {
      state.annotations = state.annotations.filter((x) => x.id !== ann.id);
      ui.selectedAnnotationId = state.annotations[0]?.id || null;
      commitState();
    };
  }

  const calList = document.getElementById('callouts-list');
  calList.innerHTML = '';
  if (!state.callouts.length) {
    calList.innerHTML = '<div class="hint-text">No floating callout notes yet.</div>';
  }
  state.callouts.forEach((cal) => {
    const row = document.createElement('div');
    row.className = `item-row ${ui.selectedCalloutId === cal.id ? 'active' : ''}`;
    const te = entryMap.get(cal.targetId);
    row.textContent = `${cal.text} → ${tokenSummaryLabel(te?.token)}`;
    row.onclick = () => { ui.selectedCalloutId = cal.id; renderAll(); };
    calList.appendChild(row);
  });

  const calEd = document.getElementById('callout-editor');
  if (!ui.selectedCalloutId && state.callouts.length > 0) ui.selectedCalloutId = state.callouts[0].id;
  const cal = state.callouts.find((c) => c.id === ui.selectedCalloutId);
  if (!cal) {
    calEd.classList.add('hidden');
    return;
  }
  calEd.classList.remove('hidden');

  const txtEl = document.getElementById('callout-text-input');
  const tgtEl = document.getElementById('callout-target-select');
  const sideEl = document.getElementById('callout-side');
  const oxEl = document.getElementById('callout-ox');
  const oyEl = document.getElementById('callout-oy');
  const arrEl = document.getElementById('callout-arrow-chk');
  const rtEl = document.getElementById('callout-routing');

  tgtEl.innerHTML = '';
  for (const e of entries) {
    const o = document.createElement('option');
    o.value = e.token.id;
    o.textContent = tokenSummaryLabel(e.token);
    tgtEl.appendChild(o);
  }
  txtEl.value = cal.text || '';
  tgtEl.value = cal.targetId;
  sideEl.value = cal.relPos || 'below';
  oxEl.value = cal.offsetX ?? 0;
  oyEl.value = cal.offsetY ?? -2;
  arrEl.checked = cal.hasArrow !== false;
  rtEl.value = cal.routing === 'straight' ? 'straight' : 'curved';

  txtEl.oninput = () => { cal.text = txtEl.value; renderCanvasAndCode(); };
  txtEl.onchange = () => commitState();
  tgtEl.onchange = () => { cal.targetId = tgtEl.value; commitState(); };
  sideEl.onchange = () => { cal.relPos = sideEl.value; commitState(); };
  oxEl.onchange = () => { cal.offsetX = parseFloat(oxEl.value) || 0; commitState(); };
  oyEl.onchange = () => { cal.offsetY = parseFloat(oyEl.value) || 0; commitState(); };
  arrEl.onchange = () => { cal.hasArrow = arrEl.checked; commitState(); };
  rtEl.onchange = () => { cal.routing = rtEl.value; commitState(); };

  syncColorControl(
    document.getElementById('callout-color-select'),
    document.getElementById('callout-color-custom'),
    cal.color,
    (val) => { cal.color = val; commitState(); }
  );

  document.getElementById('callout-delete-btn').onclick = () => {
    state.callouts = state.callouts.filter((x) => x.id !== cal.id);
    ui.selectedCalloutId = state.callouts[0]?.id || null;
    commitState();
  };
}

function renderExampleSettingsInspector() {
  const jSel = document.getElementById('ex-judge-select');
  const skipSel = document.getElementById('ex-skip-select');
  const skipWrap = document.getElementById('ex-skip-custom-wrap');
  const skipInp = document.getElementById('ex-skip-custom-input');

  jSel.value = state.judgment || '';
  skipSel.value = state.belowSkipMode || 'auto';
  skipWrap.classList.toggle('hidden', state.belowSkipMode !== 'custom');
  skipInp.value = state.belowSkipCustom || '2.75ex';

  jSel.onchange = () => { state.judgment = jSel.value; commitState(); };
  skipSel.onchange = () => { state.belowSkipMode = skipSel.value; commitState(); };
  skipInp.onchange = () => { state.belowSkipCustom = skipInp.value.trim(); commitState(); };

  renderSavedExamplesList();
}

function renderSavedExamplesList() {
  const wrap = document.getElementById('saved-ex-list');
  wrap.innerHTML = '';
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(SAVED_EX_KEY) || '[]'); } catch {}
  if (!saved.length) {
    wrap.innerHTML = '<div class="hint-text">No saved examples yet.</div>';
    return;
  }
  saved.forEach((entry, idx) => {
    const row = document.createElement('div');
    row.className = 'item-row';
    const title = document.createElement('span');
    title.textContent = entry.title;
    const btns = document.createElement('div');
    btns.className = 'fmt-bar';
    const loadB = document.createElement('button');
    loadB.className = 'btn-mini';
    loadB.textContent = 'Load';
    loadB.onclick = () => {
      state = entry.data;
      repairMissingTokenIds(state);
      setSelection(collectTokens(state)[0]?.token.id || null);
      ui.selectedConnectorId = state.connectors[0]?.id || null;
      ui.selectedAnnotationId = state.annotations[0]?.id || null;
      ui.selectedCalloutId = state.callouts[0]?.id || null;
      commitState();
      setTimeout(fitToView, 20);
    };
    const delB = document.createElement('button');
    delB.className = 'btn-mini btn-mini-danger';
    delB.textContent = '✕';
    delB.onclick = () => {
      saved.splice(idx, 1);
      localStorage.setItem(SAVED_EX_KEY, JSON.stringify(saved));
      renderSavedExamplesList();
    };
    btns.append(loadB, delB);
    row.append(title, btns);
    wrap.appendChild(row);
  });
}

function renderAll() {
  renderCanvasAndCode();
  renderTokenInspector();
  renderConnectorsInspector();
  renderSpansAndCalloutsInspector();
  renderExampleSettingsInspector();
}

// ---------- CANVAS INTERACTIONS ----------
function screenToWorld(clientX, clientY) {
  const rect = svg.getBoundingClientRect();
  return {
    x: (clientX - rect.left - ui.panX) / ui.zoom,
    y: (clientY - rect.top - ui.panY) / ui.zoom,
  };
}

function setupCanvasInteractions() {
  let panning = false;
  let panMoved = false;
  let panStart = { x: 0, y: 0, ox: 0, oy: 0 };

  svg.addEventListener('mousedown', (e) => {
    const tokGrp = e.target.closest('.svg-token-group');
    const connGrp = e.target.closest('[data-connector-id]');
    const annGrp = e.target.closest('[data-annotation-id]');
    const calGrp = e.target.closest('[data-callout-id]');

    if (tokGrp) {
      const tid = tokGrp.getAttribute('data-token-id');
      if (ui.mode === 'connect') {
        e.stopPropagation();
        const entry = findTokenEntry(state, tid);
        if (!entry) return;
        if (!ui.connectSourceId) {
          ui.connectSourceId = tid;
          document.getElementById('connect-banner-text').innerHTML = 'Now click the <strong>target token</strong> where the arrow ends…';
          renderAll();
        } else {
          const conn = makeConnector(ui.connectSourceId, tid, {
            direction: 'below',
            raMode: 'u-below',
            fromAnchor: 'south',
            toAnchor: 'south',
            labelPos: 'above',
          });
          state.connectors.push(conn);
          ui.selectedConnectorId = conn.id;
          setMode('select');
          switchTab('connectors');
          commitState();
        }
        return;
      }

      if (e.shiftKey && ui.selectedTokenId) {
        const aEntry = findTokenEntry(state, ui.selectedTokenId);
        const bEntry = findTokenEntry(state, tid);
        if (aEntry && bEntry && aEntry.lineIdx === bEntry.lineIdx) {
          const lo = Math.min(aEntry.colIdx, bEntry.colIdx);
          const hi = Math.max(aEntry.colIdx, bEntry.colIdx);
          const rangeIds = state.lines[aEntry.lineIdx].tokens.slice(lo, hi + 1).map((t) => t.id);
          setSelection(tid, rangeIds);
          switchTab('token');
          renderAll();
          return;
        }
      }

      if (e.metaKey || e.ctrlKey) {
        const cur = new Set(ui.selectedTokenIds);
        if (cur.has(tid) && cur.size > 1) {
          cur.delete(tid);
          const arr = [...cur];
          setSelection(arr[arr.length - 1], arr);
        } else {
          cur.add(tid);
          setSelection(tid, [...cur]);
        }
        switchTab('token');
        renderAll();
        return;
      }

      setSelection(tid);
      switchTab('token');
      renderAll();
      return;
    }

    if (connGrp && ui.mode === 'select') {
      ui.selectedConnectorId = connGrp.getAttribute('data-connector-id');
      switchTab('connectors');
      renderAll();
      return;
    }

    if (annGrp && ui.mode === 'select') {
      ui.selectedAnnotationId = annGrp.getAttribute('data-annotation-id');
      switchTab('spans');
      renderAll();
      return;
    }

    if (calGrp && ui.mode === 'select') {
      ui.selectedCalloutId = calGrp.getAttribute('data-callout-id');
      switchTab('spans');
      renderAll();
      return;
    }

    if (e.button === 0) {
      panning = true;
      panMoved = false;
      panStart = { x: e.clientX, y: e.clientY, ox: ui.panX, oy: ui.panY };
      svg.classList.add('panning');
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (panning) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      if (Math.hypot(dx, dy) > 4) panMoved = true;
      ui.panX = panStart.ox + dx;
      ui.panY = panStart.oy + dy;
      applyTransform();
    } else if (ui.mode === 'connect' && ui.connectSourceId) {
      ui.mouseWorldPt = screenToWorld(e.clientX, e.clientY);
      ui.lastLayout = renderExampleSvg(svg, state, ui);
    }
  });

  window.addEventListener('mouseup', () => {
    if (panning) {
      panning = false;
      svg.classList.remove('panning');
      // Crisp click on empty background deselects active token/selection
      if (!panMoved && ui.mode === 'select' && (ui.selectedTokenId || ui.selectedTokenIds.length)) {
        clearSelection();
      }
    }
  });

  svg.addEventListener('dblclick', (e) => {
    const tokGrp = e.target.closest('.svg-token-group');
    if (!tokGrp || ui.mode !== 'select') return;
    const tid = tokGrp.getAttribute('data-token-id');
    const tok = findToken(state, tid);
    const box = ui.lastLayout?.boxes.get(tid);
    if (!tok || !box || tok.kind === 'lb-close') return;
    if (featureStack(tok)) {
      setSelection(tid);
      switchTab('token');
      renderAll();
      focusFeatureRow(0);
      return;
    }

    inlinePop.style.left = `${box.cx * ui.zoom + ui.panX}px`;
    inlinePop.style.top = `${box.cy * ui.zoom + ui.panY}px`;
    inlineInput.value = tok.text || '';
    inlinePop.classList.remove('hidden');
    inlineInput.focus();
    inlineInput.select();

    const finish = (save) => {
      inlinePop.classList.add('hidden');
      if (save) {
        tok.text = inlineInput.value;
        commitState();
      }
      inlineInput.onkeydown = null;
      document.getElementById('inline-edit-ok').onclick = null;
    };

    inlineInput.onkeydown = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); finish(true); }
      if (ev.key === 'Escape') { ev.stopPropagation(); finish(false); }
    };
    document.getElementById('inline-edit-ok').onclick = () => finish(true);
  });

  canvasWrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.09 : 0.91;
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const nextZoom = Math.max(0.3, Math.min(2.6, ui.zoom * factor));
    ui.panX = mx - ((mx - ui.panX) / ui.zoom) * nextZoom;
    ui.panY = my - ((my - ui.panY) / ui.zoom) * nextZoom;
    ui.zoom = nextZoom;
    applyTransform();
  }, { passive: false });
}

// ---------- IMPORT LATEX / FLATTEN FOREST MODAL ----------
const FOREST_SAMPLE =
  `\\begin{forest}\n  [TP\n    [D\\\\I]\n    [\\xbar{T}\n      [T\\\\have\\\\\\smf{v}\\\\\\mf{d}]\n      [VP [V\\\\drawn\\\\\\smf{d}] [DP [D\\\\a\\\\\\smf{n}] [N\\\\tree]]]\n    ]\n  ]\n\\end{forest}`;

const LINED_SAMPLE =
  `\\tkn{a}{What} did you buy \\tkn{b}{\\gap}\\textsubscript{\\mf{d}\\ja}\n%\n\\begin{tikzbracket}\n    \\draw [mvt] (b.south) -- ++(0, -\\ArrowHeight) -| (a.south);\n\\end{tikzbracket}\n\\vspace{\\BelowArrowSkip}`;

let activeImportMode = 'forest'; // 'forest' | 'lined'

function getFlattenOptions() {
  return {
    outputFormat: document.getElementById('flat-format-select').value,
    nullHandling: document.getElementById('flat-null-select').value,
    bracketTerminals: document.getElementById('flat-bracket-term-chk').checked,
    preserveArrows: document.getElementById('flat-preserve-arrows-chk').checked,
    includeFeatures: document.getElementById('flat-features-chk').checked,
  };
}

function updateImportPreview() {
  const errBox = document.getElementById('import-error');
  const raw = document.getElementById('import-textarea').value.trim();
  const flatPre = document.getElementById('flat-preview-pre');
  const linedPre = document.getElementById('lined-preview-pre');

  if (!raw) {
    flatPre.textContent = '';
    linedPre.textContent = '';
    errBox.classList.add('hidden');
    return;
  }

  try {
    if (activeImportMode === 'lined') {
      const parsed = parseLinedLatexToArrowState(raw);
      linedPre.textContent = generateArrowLatex(parsed);
    } else {
      const ast = parseForestAst(raw);
      const flat = flattenForestToArrowState(ast, getFlattenOptions());
      flatPre.textContent = generateArrowLatex(flat);
    }
    errBox.classList.add('hidden');
  } catch (err) {
    if (activeImportMode === 'lined') linedPre.textContent = '';
    else flatPre.textContent = '';
    errBox.textContent = err.message || String(err);
    errBox.classList.remove('hidden');
  }
}

function setImportMode(mode) {
  activeImportMode = mode === 'lined' ? 'lined' : 'forest';
  const isLined = activeImportMode === 'lined';

  document.getElementById('import-mode-forest-btn').classList.toggle('active', !isLined);
  document.getElementById('import-mode-lined-btn').classList.toggle('active', isLined);
  document.getElementById('forest-flatten-opts').classList.toggle('hidden', isLined);
  document.getElementById('lined-import-opts').classList.toggle('hidden', !isLined);

  const hint = document.getElementById('import-hint');
  const ta = document.getElementById('import-textarea');
  const confirmBtn = document.getElementById('import-confirm-btn');

  if (isLined) {
    hint.innerHTML = 'Paste already-written lined LaTeX (contents enclosed in <code>\\ex ... \\xe</code>, including <code>\\tkn</code>, <code>\\lb</code>, <code>\\textsubscript</code>, and <code>tikzbracket</code> arrows) to load it into the editor.';
    ta.placeholder = LINED_SAMPLE;
    confirmBtn.textContent = 'Import into Editor';
    if (!ta.value.trim() || ta.value.trim() === FOREST_SAMPLE.trim()) {
      ta.value = LINED_SAMPLE;
    }
  } else {
    hint.innerHTML = 'Paste any <code>\\begin{forest} ... \\end{forest}</code> tree (from <strong>SyntaxForest</strong> or <code>instructions.tex</code>) to flatten it into <code>\\lb{ParentP}{Child1 Child2}</code> while preserving hierarchy, linear subscript features, and movement arrows!';
    ta.placeholder = FOREST_SAMPLE;
    confirmBtn.textContent = 'Flatten into Editor';
    if (!ta.value.trim() || ta.value.trim() === LINED_SAMPLE.trim()) {
      ta.value = FOREST_SAMPLE;
    }
  }
  updateImportPreview();
}

// ---------- WIRE EVENTS ----------
function wireEvents() {
  const forestButton = document.getElementById('open-syntax-forest');
  forestButton.onclick = () => window.location.assign('https://comradepotato1.github.io/syntax-forest/');
  forestButton.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  };
  const glossButton = document.getElementById('open-syntax-gloss');
  glossButton.onclick = () => window.location.assign('https://comradepotato1.github.io/syntax-gloss/');
  glossButton.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  };
  document.getElementById('mode-select-btn').onclick = () => setMode('select');
  document.getElementById('mode-connect-btn').onclick = () => setMode('connect');
  document.getElementById('connect-cancel-btn').onclick = () => setMode('select');
  document.getElementById('conn-draw-mode-btn').onclick = () => setMode('connect');

  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.onclick = () => switchTab(b.dataset.tab);
  });

  document.getElementById('act-add-left').onclick = () => insertTokenRelative(ui.selectedTokenId, 'left', 'word');
  document.getElementById('act-add-right').onclick = () => insertTokenRelative(ui.selectedTokenId, 'right', 'word');
  document.getElementById('act-move-left').onclick = () => ui.selectedTokenId && moveTokenRelative(ui.selectedTokenId, -1);
  document.getElementById('act-move-right').onclick = () => ui.selectedTokenId && moveTokenRelative(ui.selectedTokenId, 1);
  document.getElementById('act-dup-tok').onclick = () => ui.selectedTokenId && duplicateTokenRelative(ui.selectedTokenId);
  document.getElementById('act-del-tok').onclick = deleteSelectedToken;
  document.getElementById('act-add-line').onclick = () => {
    const tok = makeToken('word');
    state.lines.push(makeLine([tok]));
    setSelection(tok.id);
    commitState();
  };
  document.getElementById('act-auto-stack').onclick = autoStackArrowHeights;
  document.getElementById('act-wrap-lb').onclick = openLbModal;

  // Custom [XP] modal wiring
  document.getElementById('lb-close-btn').onclick = () => lbModal.classList.add('hidden');
  document.getElementById('lb-cancel-btn').onclick = () => lbModal.classList.add('hidden');
  document.getElementById('lb-confirm-btn').onclick = applyLbWrap;
  lbLabelInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyLbWrap(); }
    if (e.key === 'Escape') { e.preventDefault(); lbModal.classList.add('hidden'); }
  });

  // Floating bar actions
  tokenFloatBar.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const act = btn.dataset.q;
    if (act === 'deselect') {
      clearSelection();
      return;
    }
    if (!ui.selectedTokenId) return;
    const tok = findToken(state, ui.selectedTokenId);
    if (!tok) return;

    if (act === 'add-right') insertTokenRelative(tok.id, 'right', 'word');
    else if (act === 'arrow') {
      setMode('connect');
      ui.connectSourceId = tok.id;
      document.getElementById('connect-banner-text').innerHTML = 'Now click the <strong>target token</strong> where the arrow ends…';
      renderAll();
    } else if (act === 'wrap-lb') {
      openLbModal();
    } else if (act === 'brace' || act === 'focus' || act === 'underline') {
      const range = getSelectedRangeOnSameLine();
      const firstTok = range ? range.line.tokens.slice(range.startCol, range.endCol + 1).find((t) => t.kind === 'token') : tok;
      const lastTok = range ? [...range.line.tokens.slice(range.startCol, range.endCol + 1)].reverse().find((t) => t.kind === 'token') : tok;
      if (!firstTok || !lastTok || firstTok.kind !== 'token') return;
      const ann = makeSpanAnnotation(firstTok.id, lastTok.id, { kind: act, position: 'below' });
      state.annotations.push(ann);
      ui.selectedAnnotationId = ann.id;
      switchTab('spans');
      commitState();
    } else if (act === 'strike') {
      tok.strike = !tok.strike;
      commitState();
    } else if (act === 'gray') {
      tok.unpronounced = !tok.unpronounced;
      commitState();
    } else if (act === 'delete') {
      deleteSelectedToken();
    }
  });

  document.getElementById('conn-add-manual-btn').onclick = () => {
    const entries = collectTokens(state);
    if (entries.length < 2) return;
    const fromId = ui.selectedTokenId && findToken(state, ui.selectedTokenId)
      ? ui.selectedTokenId : entries[0].token.id;
    const toId = entries.find((e) => e.token.id !== fromId)?.token.id || entries[0].token.id;
    const conn = makeConnector(fromId, toId);
    state.connectors.push(conn);
    ui.selectedConnectorId = conn.id;
    commitState();
  };

  document.getElementById('ann-add-btn').onclick = () => {
    const entries = collectTokens(state).filter((e) => e.token.kind === 'token');
    if (!entries.length) return;
    const range = getSelectedRangeOnSameLine();
    const firstTok = range ? range.line.tokens.slice(range.startCol, range.endCol + 1).find((t) => t.kind === 'token') : null;
    const lastTok = range ? [...range.line.tokens.slice(range.startCol, range.endCol + 1)].reverse().find((t) => t.kind === 'token') : null;
    const sId = firstTok?.id || entries[0].token.id;
    const eId = lastTok?.id || sId;
    const ann = makeSpanAnnotation(sId, eId, { kind: 'brace', position: 'below' });
    state.annotations.push(ann);
    ui.selectedAnnotationId = ann.id;
    switchTab('spans');
    commitState();
  };

  document.getElementById('callout-add-btn').onclick = () => {
    const entries = collectTokens(state).filter((e) => e.token.kind === 'token');
    if (!entries.length) return;
    const tid = (ui.selectedTokenId && findToken(state, ui.selectedTokenId)?.kind === 'token')
      ? ui.selectedTokenId : entries[0].token.id;
    const cal = makeCallout(tid, '\\textit{do}-support');
    state.callouts.push(cal);
    ui.selectedCalloutId = cal.id;
    switchTab('spans');
    commitState();
  };

  document.getElementById('undo-btn').onclick = () => {
    const prev = history.undo();
    if (prev) {
      state = prev;
      setSelection(collectTokens(state)[0]?.token.id || null);
      commitState(true);
    }
  };
  document.getElementById('redo-btn').onclick = () => {
    const next = history.redo();
    if (next) {
      state = next;
      setSelection(collectTokens(state)[0]?.token.id || null);
      commitState(true);
    }
  };

  const presetSel = document.getElementById('preset-select');
  presetSel.onchange = () => {
    if (!presetSel.value) return;
    state = buildPreset(presetSel.value);
    setSelection(null);
    ui.selectedConnectorId = state.connectors[0]?.id || null;
    ui.selectedAnnotationId = state.annotations[0]?.id || null;
    ui.selectedCalloutId = state.callouts[0]?.id || null;
    commitState();
    setTimeout(fitToView, 20);
    presetSel.value = '';
  };

  document.getElementById('zoom-in-btn').onclick = () => { ui.zoom = Math.min(2.6, ui.zoom * 1.15); applyTransform(); };
  document.getElementById('zoom-out-btn').onclick = () => { ui.zoom = Math.max(0.3, ui.zoom * 0.87); applyTransform(); };
  document.getElementById('zoom-fit-btn').onclick = fitToView;
  document.getElementById('toggle-grid-btn').onclick = (e) => {
    ui.showGrid = !ui.showGrid;
    e.currentTarget.classList.toggle('active', ui.showGrid);
    document.getElementById('svg-bg').setAttribute('fill', ui.showGrid ? 'url(#draft-grid)' : '#fcfdff');
  };
  document.getElementById('toggle-badges-btn').onclick = (e) => {
    ui.showNodeBadges = !ui.showNodeBadges;
    e.currentTarget.classList.toggle('active', ui.showNodeBadges);
    renderCanvasAndCode();
  };

  async function copyLatex() {
    const txt = generateArrowLatex(state);
    try {
      await navigator.clipboard.writeText(txt);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    const toast = document.getElementById('copy-toast');
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 1800);
  }
  document.getElementById('copy-latex-top-btn').onclick = copyLatex;
  document.getElementById('drawer-copy-btn').onclick = copyLatex;

  document.getElementById('drawer-download-btn').onclick = () => {
    const blob = new Blob([generateArrowLatex(state) + '\n'], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'syntax-arrow-example.tex';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  document.getElementById('drawer-toggle-btn').onclick = (e) => {
    const drawer = document.getElementById('latex-drawer');
    const collapsed = drawer.classList.toggle('collapsed');
    e.currentTarget.textContent = collapsed ? '▴' : '▾';
  };

  document.getElementById('export-svg-btn').onclick = async () => {
    const clone = svg.cloneNode(true);
    clone.querySelector('#svg-bg')?.remove();
    clone.querySelector('#layer-overlay')?.remove();
    const { bounds } = ui.lastLayout;
    clone.setAttribute('viewBox', `${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`);
    clone.querySelector('#viewport-group').removeAttribute('transform');
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    try {
      const fontRules = await Promise.all([
        ['R', 'normal', 400], ['RI', 'italic', 400],
        ['RB', 'normal', 700], ['RBI', 'italic', 700],
      ].map(async ([suffix, fontStyle, weight]) => {
        const url = new URL(`../fonts/LinLibertine_${suffix}.otf`, import.meta.url);
        const response = await fetch(url);
        if (!response.ok) throw new Error('Could not load the SVG font.');
        const bytes = new Uint8Array(await response.arrayBuffer());
        const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
        return `@font-face{font-family:"SyntaxArrow Libertine";font-style:${fontStyle};font-weight:${weight};src:url(data:font/otf;base64,${btoa(binary)})}`;
      }));
      const symbolFontRules = await Promise.all([6, 8, 10].map(async (size) => {
        const response = await fetch(new URL(`../fonts/MnSymbol${size}-features.woff2`, import.meta.url));
        if (!response.ok) throw new Error('Could not load the feature symbol font.');
        const binary = Array.from(new Uint8Array(await response.arrayBuffer()), (byte) => String.fromCharCode(byte)).join('');
        return `@font-face{font-family:"SyntaxArrow MnSymbol ${size}";font-style:normal;font-weight:400;src:url(data:font/woff2;base64,${btoa(binary)})}`;
      }));
      style.textContent = [...fontRules, ...symbolFontRules].join('\n') + `
        text:not([font-family]){font-family:"SyntaxArrow Libertine",serif}
        .svg-text-line{font-family:"SyntaxArrow Libertine",serif;font-size:15.5px;text-anchor:middle;dominant-baseline:central;font-synthesis:none}
        .svg-text-line > tspan{dominant-baseline:central}
        .svg-token-group .svg-text-line,.svg-token-group .svg-text-line > text{dominant-baseline:alphabetic;text-anchor:start}
        .svg-token-bg{fill:none;stroke:none}
        .svg-connector-sel,.svg-connector-hit{display:none}`;
    } catch (error) {
      alert(`SVG export failed. ${error.message}`);
      return;
    }
    clone.prepend(style);
    const data = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([data], { type: 'image/svg+xml;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'syntax-arrow.svg';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // Import LaTeX / Flatten Forest modal
  const importModal = document.getElementById('import-modal');
  const openImportModal = () => {
    setImportMode(activeImportMode);
    importModal.classList.remove('hidden');
  };
  document.getElementById('import-forest-btn').onclick = openImportModal;
  document.getElementById('drawer-import-btn').onclick = openImportModal;
  document.getElementById('import-mode-forest-btn').onclick = () => setImportMode('forest');
  document.getElementById('import-mode-lined-btn').onclick = () => setImportMode('lined');
  document.getElementById('import-close-btn').onclick = () => importModal.classList.add('hidden');
  document.getElementById('import-cancel-btn').onclick = () => importModal.classList.add('hidden');

  ['import-textarea', 'flat-format-select', 'flat-null-select', 'flat-bracket-term-chk', 'flat-preserve-arrows-chk', 'flat-features-chk']
    .forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener('input', updateImportPreview);
      el.addEventListener('change', updateImportPreview);
    });

  document.getElementById('import-confirm-btn').onclick = () => {
    const raw = document.getElementById('import-textarea').value;
    const errBox = document.getElementById('import-error');
    try {
      const nextState = activeImportMode === 'lined'
        ? parseLinedLatexToArrowState(raw)
        : flattenForestToArrowState(parseForestAst(raw), getFlattenOptions());
      state = nextState;
      setSelection(null);
      ui.selectedConnectorId = state.connectors[0]?.id || null;
      ui.selectedAnnotationId = state.annotations[0]?.id || null;
      ui.selectedCalloutId = state.callouts[0]?.id || null;
      importModal.classList.add('hidden');
      commitState();
      setTimeout(fitToView, 20);
    } catch (err) {
      errBox.textContent = err.message || String(err);
      errBox.classList.remove('hidden');
    }
  };

  // Help modal
  const helpModal = document.getElementById('help-modal');
  document.getElementById('help-btn').onclick = () => helpModal.classList.remove('hidden');
  document.getElementById('help-close-btn').onclick = () => helpModal.classList.add('hidden');

  // Save example modal
  const saveModal = document.getElementById('save-modal');
  const saveNameInp = document.getElementById('save-name-input');
  const doSave = () => {
    const title = saveNameInp.value.trim();
    if (!title) return;
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(SAVED_EX_KEY) || '[]'); } catch {}
    saved.unshift({ title, data: JSON.parse(JSON.stringify(state)) });
    localStorage.setItem(SAVED_EX_KEY, JSON.stringify(saved.slice(0, 25)));
    saveModal.classList.add('hidden');
    renderSavedExamplesList();
  };
  document.getElementById('save-ex-btn').onclick = () => {
    const firstTok = collectTokens(state).find((e) => e.token.kind === 'token')?.token;
    saveNameInp.value = tokenSummaryLabel(firstTok);
    saveModal.classList.remove('hidden');
    saveNameInp.focus();
    saveNameInp.select();
  };
  document.getElementById('save-close-btn').onclick = () => saveModal.classList.add('hidden');
  document.getElementById('save-cancel-btn').onclick = () => saveModal.classList.add('hidden');
  document.getElementById('save-confirm-btn').onclick = doSave;
  saveNameInp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); doSave(); }
    if (e.key === 'Escape') { e.preventDefault(); saveModal.classList.add('hidden'); }
  });

  // Optional local pdflatex compile preview
  const compileBtn = document.getElementById('compile-pdf-btn');
  const pdfModal = document.getElementById('pdf-modal');
  document.getElementById('pdf-close-btn').onclick = () => pdfModal.classList.add('hidden');

  fetch('/api/health').then((r) => (r.ok ? r.json() : null)).then((info) => {
    if (info && info.pdflatex) {
      compileBtn.classList.remove('hidden');
      compileBtn.onclick = async () => {
        pdfModal.classList.remove('hidden');
        const status = document.getElementById('pdf-status');
        const wrap = document.getElementById('pdf-preview-wrap');
        const logBox = document.getElementById('pdf-log-box');
        status.textContent = 'Compiling LaTeX with pdflatex…';
        wrap.innerHTML = '';
        logBox.classList.add('hidden');
        try {
          const resp = await fetch('/api/compile', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ latex: generateArrowLatex(state) }),
          });
          const res = await resp.json();
          if (res.ok && res.imageBase64) {
            status.textContent = 'Compiled successfully with pdflatex.';
            const img = document.createElement('img');
            img.src = `data:image/png;base64,${res.imageBase64}`;
            wrap.appendChild(img);
          } else {
            status.textContent = 'LaTeX compilation failed.';
            logBox.textContent = res.log || res.error || 'Unknown error';
            logBox.classList.remove('hidden');
          }
        } catch (err) {
          status.textContent = 'Could not reach local compile endpoint.';
          logBox.textContent = String(err);
          logBox.classList.remove('hidden');
        }
      };
    }
  }).catch(() => {});

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      if (isTyping) return;
      e.preventDefault();
      if (e.shiftKey) document.getElementById('redo-btn').click();
      else document.getElementById('undo-btn').click();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
      if (isTyping) return;
      e.preventDefault();
      document.getElementById('redo-btn').click();
      return;
    }

    if (e.key === 'Escape') {
      const anyModalOpen = !importModal.classList.contains('hidden') ||
        !helpModal.classList.contains('hidden') ||
        !pdfModal.classList.contains('hidden') ||
        !lbModal.classList.contains('hidden') ||
        !saveModal.classList.contains('hidden') ||
        !inlinePop.classList.contains('hidden');
      importModal.classList.add('hidden');
      helpModal.classList.add('hidden');
      pdfModal.classList.add('hidden');
      lbModal.classList.add('hidden');
      saveModal.classList.add('hidden');
      inlinePop.classList.add('hidden');
      if (ui.mode === 'connect') {
        setMode('select');
      } else if (!anyModalOpen && (ui.selectedTokenId || ui.selectedTokenIds.length)) {
        clearSelection();
      }
      return;
    }

    if (isTyping) return;

    if (e.key === 'Enter' && ui.selectedTokenId) {
      e.preventDefault();
      insertTokenRelative(ui.selectedTokenId, 'right', 'word');
    } else if (e.key.toLowerCase() === 'c') {
      e.preventDefault();
      setMode(ui.mode === 'connect' ? 'select' : 'connect');
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && ui.selectedTokenId) {
      e.preventDefault();
      deleteSelectedToken();
    }
  });
}

// ---------- INIT ----------
async function init() {
  await Promise.allSettled([
    document.fonts.load('15.5px "SyntaxArrow Libertine"'),
    document.fonts.load('italic 15.5px "SyntaxArrow Libertine"'),
    document.fonts.load('700 15.5px "SyntaxArrow Libertine"'),
    document.fonts.load('italic 700 15.5px "SyntaxArrow Libertine"'),
    ...[6, 8, 10].map((size) => document.fonts.load(`15.5px "SyntaxArrow MnSymbol ${size}"`)),
  ]);
  populateColorSelect(document.getElementById('tok-color-select'));
  populateColorSelect(document.getElementById('conn-color-select'));
  populateColorSelect(document.getElementById('ann-color-select'));
  populateColorSelect(document.getElementById('callout-color-select'));

  buildPalettes();
  buildLbQuickChips();
  setupCanvasInteractions();
  wireEvents();

  let loaded = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.lines)) loaded = parsed;
    }
  } catch {}

  state = loaded || buildPreset('ex9');
  repairMissingTokenIds(state);
  setSelection(null);
  ui.selectedConnectorId = state.connectors[0]?.id || null;
  ui.selectedAnnotationId = state.annotations[0]?.id || null;
  ui.selectedCalloutId = state.callouts[0]?.id || null;

  commitState();
  requestAnimationFrame(() => fitToView());
}

init();

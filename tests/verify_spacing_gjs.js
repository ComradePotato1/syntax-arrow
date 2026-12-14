import Gio from 'gi://Gio';
import { renderExampleSvg } from '../js/renderer.js';
import { makeToken, makeLine } from '../js/state.js?v=20261201c';

// Reference coordinates were extracted from two-pass pdflatex runs of each
// fixture's LaTeX using ling-200b.cls, Libertine, newtxmath, and MnSymbol.
const referenceFile = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('spacing-reference.json');
const [, contents] = referenceFile.load_contents(null);
const fixtures = JSON.parse(new TextDecoder().decode(contents));
const pixelsPerPoint = 15.5 / 10.95;
const anchors = ['south', 'north', 'west', 'east', 'center', 'north west', 'north east', 'south west', 'south east'];
let checks = 0;
let maximumError = 0;

class SvgNode {
  constructor(tag) {
    this.tag = tag;
    this.attrs = {};
    this.children = [];
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  appendChild(child) {
    this.children.push(child);
  }
  querySelectorAll() {
    return [];
  }
  set innerHTML(value) {
    this.children = [];
  }
}

globalThis.document = {
  createElementNS: (namespace, tag) => new SvgNode(tag),
  createTextNode: (text) => ({ text }),
};

function close(actual, expected, message) {
  const error = Math.abs(actual - expected);
  maximumError = Math.max(maximumError, error);
  checks += 1;
  if (!Number.isFinite(actual) || error > 0.002) {
    throw new Error(`${message}: ${actual} vs ${expected}, error ${error}px`);
  }
}

function render(state) {
  const layers = Object.fromEntries([
    '#layer-annotations', '#layer-content', '#layer-connectors',
    '#layer-callouts', '#layer-overlay', 'defs',
  ].map((name) => [name, new SvgNode('g')]));
  const layout = renderExampleSvg({ querySelector: (name) => layers[name] }, state, {});
  const connectorGroup = layers['#layer-connectors'].children[0];
  const path = connectorGroup.children.find((node) => node.attrs.class === 'svg-connector-hit').attrs.d;
  return { layout, path };
}

for (const [fixtureIndex, fixture] of fixtures.entries()) {
  const state = fixture.state;
  const { layout } = render(state);
  const firstBox = [...layout.boxes.values()].find((box) => box.token.name);
  const firstNative = fixture.native[firstBox.token.name];
  const originX = firstNative.west[0];
  const originY = firstNative.south[1];

  for (const box of layout.boxes.values()) {
    const native = fixture.native[box.token.name];
    if (!native) continue;
    const label = `fixture ${fixtureIndex}, ${box.token.text}`;
    close(box.tknLeft - firstBox.tknLeft, (native.west[0] - originX) * pixelsPerPoint, `${label} x`);
    close(box.tknRight - box.tknLeft, (native.east[0] - native.west[0]) * pixelsPerPoint, `${label} width`);
    close(box.top - firstBox.bottom, (native.north[1] - originY) * pixelsPerPoint, `${label} top`);
    close(box.bottom - firstBox.bottom, (native.south[1] - originY) * pixelsPerPoint, `${label} bottom`);
  }

  const original = state.connectors[0];
  const from = layout.boxes.get(original.fromId).token.name;
  const to = layout.boxes.get(original.toId).token.name;
  for (const [index, anchor] of anchors.entries()) {
    const toAnchor = anchors[(index + 3) % anchors.length];
    for (const shift of [0, 0.75, -1.25]) {
      for (const routing of ['right-angle', 'curved']) {
        const connector = {
          ...original, routing, fromAnchor: anchor, toAnchor,
          fromXShift: shift, toXShift: -shift / 2,
          fromYShift: 2, toYShift: -1,
        };
        const { path } = render({ ...state, connectors: [connector] });
        const numbers = path.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi).map(Number);
        const start = numbers.slice(0, 2);
        const end = numbers.slice(-2);
        const fromNative = fixture.native[from][anchor];
        const toNative = fixture.native[to][toAnchor];
        const label = `fixture ${fixtureIndex}, ${anchor}, ${shift}em, ${routing}`;
        close(start[0] - firstBox.tknLeft, (fromNative[0] - originX + shift * 10.95) * pixelsPerPoint, `${label} from x`);
        close(end[0] - firstBox.tknLeft, (toNative[0] - originX - shift * 10.95 / 2) * pixelsPerPoint, `${label} to x`);
        close(start[1] - firstBox.bottom, (fromNative[1] - originY - 2) * pixelsPerPoint, `${label} from y`);
        close(end[1] - firstBox.bottom, (toNative[1] - originY + 1) * pixelsPerPoint, `${label} to y`);
      }
    }
  }
}
for (const text of ['\\feature{\\abar}', '\\mf{$\\abar$}', '\\textsubscript{\\feature{\\abar}}', '\\feature{\\abar}\n\\mf{$\\phi$}', '\\feature{\\xbar{A}}', '\\mf{$\\xbar{A}$}', '\\textsubscript{\\feature{\\xbar{A}}}', '\\feature{\\xbar{A}}\n\\mf{$\\phi$}']) {
  for (const subscript of [false, true]) {
    const token = makeToken(text, {subscript});
    const layers = Object.fromEntries([
      '#layer-annotations', '#layer-content', '#layer-connectors',
      '#layer-callouts', '#layer-overlay', 'defs',
    ].map(name => [name, new SvgNode('g')]));
    renderExampleSvg({querySelector: name => layers[name]}, {lines:[makeLine([token])], connectors:[], annotations:[], callouts:[]}, {});
    const all = [];
    function visit(node) { all.push(node); for (const child of node.children || []) visit(child); }
    visit(layers['#layer-content']);
    const rendered = all.filter(node => node.text !== undefined).map(node => node.text).join('');
    if (/[\\{}$]/.test(rendered) || !all.some(node => node.attrs?.['text-decoration'] === 'overline' && node.children.some(child => child.text === 'A'))) {
      throw new Error(`Feature should display an overlined A, with no raw macro: ${text}, subscript=${subscript}: ${rendered}`);
    }
    checks++;
  }
}
print(`${checks} TeX spacing, shifted-arrow, and feature rendering checks passed. Maximum error ${maximumError.toFixed(6)}px.`);

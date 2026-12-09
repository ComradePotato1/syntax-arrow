import { featureStack, subscriptLoweringPt } from './feature-stack.js?v=20261208a';

export const ANNOTATION_PADDING_PT = 2;
export const BOX_VERTICAL_PADDING_PT = 1.5;
export const BOX_CORNER_RADIUS_PT = 2;
export const SUBSCRIPT_BOX_CLEARANCE_PT = ANNOTATION_PADDING_PT + 2;

// Reserve outside space at the edges of boxes containing only subscript tokens.
export function subscriptBoxSpacing(entries, annotations = []) {
  const positions = new Map(entries.map(({ token }, index) => [token.id, index]));
  const spacing = new Map();
  for (const annotation of annotations || []) {
    if (annotation.kind !== 'box') continue;
    const start = positions.get(annotation.startId);
    const end = positions.get(annotation.endId || annotation.startId);
    if (start === undefined || end === undefined) continue;
    const tokens = entries.slice(Math.min(start, end), Math.max(start, end) + 1).map(({ token }) => token);
    if (!tokens.every((token) => token.subscript && (!token.kind || token.kind === 'token'))) continue;
    const first = tokens[0];
    const last = tokens.at(-1);
    spacing.set(first.id, { ...spacing.get(first.id), before: SUBSCRIPT_BOX_CLEARANCE_PT });
    spacing.set(last.id, { ...spacing.get(last.id), after: SUBSCRIPT_BOX_CLEARANCE_PT });
  }
  return spacing;
}

// Offsets from the fixed-height TikZ node anchors, in TeX points.
// Whole-token subscripts use an 8pt font and their content-dependent lowering.
export function highlightBoxShifts(token) {
  if (featureStack(token)) return { top: BOX_VERTICAL_PADDING_PT - 4.2, bottom: 4.2 - BOX_VERTICAL_PADDING_PT };
  const scale = token.subscript ? 8 / 10.95 : 1;
  const lowering = subscriptLoweringPt(token);
  return {
    top: (scale - 1) * (0.65 * 10.95 + 4.2) - lowering + BOX_VERTICAL_PADDING_PT,
    bottom: 4.2 * (1 - scale) - lowering - BOX_VERTICAL_PADDING_PT,
  };
}

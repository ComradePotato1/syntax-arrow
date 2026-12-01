import {
  makeToken,
  makeLbOpen,
  makeLbClose,
  makeLine,
  makeConnector,
} from './state.js?v=20261201c';

export function buildPreset(key) {
  switch (key) {
    case 'blank_lined': {
      return {
        judgment: '',
        belowSkipMode: 'auto',
        belowSkipCustom: '2.75ex',
        lines: [
          makeLine([
            makeToken('What', { name: 'wh' }),
            makeToken('did'),
            makeToken('you'),
            makeToken('buy'),
            makeToken('\\gap\\ind{1}', { name: 't' }),
          ]),
        ],
        connectors: [],
        annotations: [],
        callouts: [],
      };
    }

    case 'ex7': {
      // instructions.tex Ex (7) — manual draw equivalent of mvt below
      const a = makeToken('Y', { name: 'a' });
      const b = makeToken('\\gap', { name: 'b' });
      return {
        judgment: '',
        belowSkipMode: 'auto',
        belowSkipCustom: '2.75ex',
        lines: [
          makeLine([
            makeToken('X'),
            makeToken('$\\ldots$'),
            a,
            makeToken('$\\ldots$'),
            makeToken('Z'),
            makeToken('$\\ldots$'),
            b,
          ]),
        ],
        connectors: [
          makeConnector(b.id, a.id, {
            stylePreset: 'mvt',
            routing: 'right-angle',
            raMode: 'u-below',
            direction: 'below',
            useArrowHeight: true,
            dropDepth: 2.5,
            dropUnit: 'ex',
            fromAnchor: 'south',
            toAnchor: 'south',
            arrowHead: '->',
            linePattern: 'solid',
            thickness: 'semithick',
          }),
        ],
        annotations: [],
        callouts: [],
      };
    }

    case 'ex8': {
      // instructions.tex Ex (8) — manual draw equivalent of mvt-above
      const a = makeToken('Y', { name: 'a' });
      const b = makeToken('\\gap', { name: 'b' });
      return {
        judgment: '',
        belowSkipMode: 'auto',
        belowSkipCustom: '2.75ex',
        lines: [
          makeLine([
            makeToken('X'),
            makeToken('$\\ldots$'),
            a,
            makeToken('$\\ldots$'),
            makeToken('Z'),
            makeToken('$\\ldots$'),
            b,
          ]),
        ],
        connectors: [
          makeConnector(b.id, a.id, {
            stylePreset: 'mvt',
            routing: 'right-angle',
            raMode: 'u-above',
            direction: 'above',
            useArrowHeight: true,
            dropDepth: 2.5,
            dropUnit: 'ex',
            fromAnchor: 'north',
            toAnchor: 'north',
            arrowHead: '->',
            linePattern: 'solid',
            thickness: 'semithick',
          }),
        ],
        annotations: [],
        callouts: [],
      };
    }

    case 'ex9': {
      // instructions.tex Ex (9) — manual draw equivalent of mvt-label
      const a = makeToken('Y', { name: 'a' });
      const b = makeToken('\\gap', { name: 'b' });
      return {
        judgment: '',
        belowSkipMode: 'auto',
        belowSkipCustom: '2.75ex',
        lines: [
          makeLine([
            makeToken('X'),
            makeToken('$\\ldots$'),
            a,
            makeToken('$\\ldots$'),
            makeToken('Z'),
            makeToken('$\\ldots$'),
            b,
          ]),
        ],
        connectors: [
          makeConnector(b.id, a.id, {
            stylePreset: 'mvt',
            routing: 'right-angle',
            raMode: 'u-below',
            direction: 'below',
            useArrowHeight: true,
            dropDepth: 2.5,
            dropUnit: 'ex',
            fromAnchor: 'south',
            toAnchor: 'south',
            arrowHead: '->',
            linePattern: 'solid',
            thickness: 'semithick',
            label: 'foo',
            labelPos: 'above',
            labelItalic: true,
            labelFraction: 0.25,
          }),
        ],
        annotations: [],
        callouts: [],
      };
    }

    case 'ex10': {
      // instructions.tex Ex (10) — Manual binding arrow
      const a = makeToken('Y', { name: 'a' });
      const b = makeToken('W', { name: 'b' });
      return {
        judgment: '',
        belowSkipMode: 'auto',
        belowSkipCustom: '2.75ex',
        lines: [
          makeLine([
            makeToken('X'),
            makeToken('$\\ldots$'),
            a,
            makeToken('$\\ldots$'),
            makeToken('Z'),
            makeToken('$\\ldots$'),
            b,
          ]),
        ],
        connectors: [
          makeConnector(b.id, a.id, {
            stylePreset: 'binding',
            routing: 'right-angle',
            raMode: 'u-below',
            direction: 'below',
            useArrowHeight: true,
            dropDepth: 2.5,
            dropUnit: 'ex',
            fromAnchor: 'south',
            toAnchor: 'south',
            arrowHead: 'o-o',
            linePattern: 'solid',
            thickness: 'semithick',
          }),
        ],
        annotations: [],
        callouts: [],
      };
    }

    case 'agree_stacked': {
      const a1 = makeToken('who', { name: 'wh', bold: true });
      const tHead = makeToken('did', { name: 'T' });
      const subj = makeToken('Maria', { name: 'subj', color: 'teal' });
      const refl = makeToken('herself', { name: 'ana', color: 'purple' });
      const gap = makeToken('\\gap\\ind{1}', { name: 't1' });
      return {
        judgment: '',
        belowSkipMode: 'auto',
        belowSkipCustom: '2.75ex',
        lines: [
          makeLine([
            makeLbOpen('CP'),
            a1,
            tHead,
            makeLbOpen('TP'),
            subj,
            makeToken('ask'),
            refl,
            makeToken('about'),
            gap,
            makeLbClose(),
            makeLbClose(),
          ]),
        ],
        connectors: [
          makeConnector(gap.id, a1.id, {
            stylePreset: 'mvt',
            routing: 'right-angle',
            raMode: 'u-below',
            direction: 'below',
            useArrowHeight: false,
            dropDepth: 4.5,
            dropUnit: 'ex',
            fromAnchor: 'south',
            toAnchor: 'south',
            arrowHead: '->',
            label: 'wh-mvt',
            labelPos: 'above',
          }),
          makeConnector(subj.id, refl.id, {
            stylePreset: 'binding',
            routing: 'right-angle',
            raMode: 'u-below',
            direction: 'below',
            useArrowHeight: true,
            dropDepth: 2.5,
            dropUnit: 'ex',
            fromAnchor: 'south',
            toAnchor: 'south',
            arrowHead: 'o-o',
            color: 'purple',
            label: 'Binding',
            labelPos: 'above',
          }),
          makeConnector(tHead.id, subj.id, {
            stylePreset: 'agree',
            routing: 'right-angle',
            raMode: 'u-above',
            direction: 'above',
            useArrowHeight: true,
            dropDepth: 2.5,
            dropUnit: 'ex',
            fromAnchor: 'north',
            toAnchor: 'north',
            arrowHead: 'o-o',
            linePattern: 'dotted',
            thickness: 'very thick',
            color: 'teal',
            label: 'Agree',
            labelPos: 'below',
          }),
        ],
        annotations: [],
        callouts: [],
      };
    }

    default:
      return buildPreset('ex9');
  }
}

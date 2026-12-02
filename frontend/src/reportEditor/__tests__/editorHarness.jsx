/**
 * Pembantu tes tab editor: reducer asli (tanpa API) + MemoryRouter, sehingga tes
 * tab bisa memeriksa draft/patch yang dihasilkan interaksi pengguna.
 */
import React, { useMemo, useReducer } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { editorReducer, initialState } from '../state/editorReducer';
import bundleFixture from '../__fixtures__/bundle.json';

export const clone = (x) => JSON.parse(JSON.stringify(x));

/** Bundel fixture (salinan) dengan perubahan opsional. */
export function makeBundle(mutate) {
  const b = clone(bundleFixture);
  if (mutate) mutate(b);
  return b;
}

function Probe() {
  const loc = useLocation();
  return <output data-testid="loc">{loc.search}</output>;
}

function Inner({ bundle, render, probe }) {
  const [state, dispatch] = useReducer(editorReducer, undefined, () => editorReducer(initialState, { type: 'LOAD_OK', bundle }));
  const actions = useMemo(() => ({
    setKey: (key, value) => dispatch({ type: 'SET_KEY', key, value }),
    setEntry: (group, id, entry) => dispatch({ type: 'SET_ENTRY', group, id, entry }),
    setCoverMap: (map) => dispatch({ type: 'SET_COVER_MAP', map }),
    setQuestion: (qid, patch) => dispatch({ type: 'SET_QUESTION', qid, patch }),
    setNarrative: (key, text, basisHash) => dispatch({ type: 'SET_NARRATIVE', key, text, basisHash }),
    setOutline: (outline) => dispatch({ type: 'SET_OUTLINE', ...outline }),
    setAutoTexts: (map) => dispatch({ type: 'AUTO_TEXTS', map }),
  }), []);
  if (probe) probe.current = state;
  return render({ state, actions });
}

/**
 * @param {{ bundle: object, render: ({ state, actions }) => React.ReactNode,
 *           probe?: { current: object }, search?: string }} props
 */
export function EditorHarness({ bundle, render, probe, search = '' }) {
  return (
    <MemoryRouter initialEntries={[`/reports/sv/editor${search}`]}>
      <Routes>
        <Route
          path="/reports/:surveyId/editor"
          element={(
            <>
              <Inner bundle={bundle} render={render} probe={probe} />
              <Probe />
            </>
          )}
        />
      </Routes>
    </MemoryRouter>
  );
}

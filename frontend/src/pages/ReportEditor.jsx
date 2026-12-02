import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout';
import { useToast } from '../components/Toast';
import Banner from '../reportEditor/components/Banner';
import ConflictDialog, { ChoiceDialog } from '../reportEditor/components/ConflictDialog';
import EditorHeader from '../reportEditor/components/EditorHeader';
import EditorTabs, { TabLink } from '../reportEditor/components/EditorTabs';
import SaveBar from '../reportEditor/components/SaveBar';
import UnsavedDialog from '../reportEditor/components/UnsavedDialog';
import ContentTab from '../reportEditor/tabs/ContentTab';
import CoverTab from '../reportEditor/tabs/CoverTab';
import MethodologyTab from '../reportEditor/tabs/MethodologyTab';
import useReportEditor, { narrativeHashAsync } from '../reportEditor/hooks/useReportEditor';
import useResolve from '../reportEditor/hooks/useResolve';
import { exportPptx, reportWarningsCount } from '../reportEditor/api';
import { TAB_IDS, TAB_LABELS, paramsToTarget, targetToParams } from '../reportEditor/contracts';
import { COPY } from '../reportEditor/copy';
import { fmtCount, fmtDateTimeId } from '../reportEditor/format';
import { deepEqual, stripMeta } from '../reportEditor/state/configPatch';
import {
  countByTab,
  fieldIdForPath,
  issuesToFieldMap,
  reviewWarnings,
  tabForField,
  targetForPath,
  validateDraft,
} from '../reportEditor/state/validate';
import { BTN_SECONDARY, BTN_SECONDARY_SM } from '../reportEditor/styles';
import { readBlobError, saveBlobResponse } from '../utils/download';

// Tab Gelombang, Tabel Silang, dan Pratinjau dimuat saat dibuka (chunk terpisah).
// import.meta.glob hanya memuat berkas yang ada, jadi halaman tetap jalan bila
// salah satu tab belum terpasang di versi ini.
const LAZY_TAB_MODULES = import.meta.glob('../reportEditor/tabs/{WavesTab,CrosstabTab,PreviewTab}.jsx');
function lazyTab(name) {
  const load = LAZY_TAB_MODULES[`../reportEditor/tabs/${name}.jsx`];
  return load ? lazy(load) : null;
}
const WavesTab = lazyTab('WavesTab');
const CrosstabTab = lazyTab('CrosstabTab');
const PreviewTab = lazyTab('PreviewTab');

export const SLOW_DOWNLOAD_MS = 10000;

/**
 * Batas galat per tab: tab yang gagal tidak menjatuhkan seluruh editor (draf tetap aman).
 * Tiap tab malas dipasang dengan `key={tab}` → batasnya sendiri, jadi banner galat satu
 * tab tidak terbawa ke tab lain.
 */
class TabBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('[ReportEditor] tab gagal', error);
  }

  render() {
    if (this.state.failed) {
      return (
        <Banner
          tone="error"
          action={(
            <button type="button" className={BTN_SECONDARY_SM} onClick={() => this.setState({ failed: false })}>
              {COPY.retry}
            </button>
          )}
        >
          Bagian ini gagal ditampilkan. Perubahan Anda yang lain tetap aman.
        </Banner>
      );
    }
    return this.props.children;
  }
}

function LazyTab({ component: Component, ...props }) {
  if (!Component) return <Banner tone="info">{COPY.missingTab}</Banner>;
  return (
    <TabBoundary>
      <Suspense fallback={<p role="status" className="text-sm text-gray-600">Memuat…</p>}>
        <Component {...props} />
      </Suspense>
    </TabBoundary>
  );
}

export const REVIEW_LIMIT = 8;

/**
 * Ringkasan "{k} hal perlu diperiksa sebelum mengunduh" (methodology §8.1): peringatan
 * data dan pengaturan yang tidak menghalangi Simpan maupun Unduh. Daftar dilipat;
 * tiap butir bertaut ke tab (dan pertanyaan / pasangan tabel silang) terkait.
 */
function ReviewBanner({ items }) {
  if (!items.length) return null;
  const shown = items.slice(0, REVIEW_LIMIT);
  return (
    <Banner tone="warning" title={COPY.review.title(items.length)}>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs font-medium">{COPY.review.show}</summary>
        <ul className="flex flex-col gap-1.5 pt-2">
          {shown.map((w) => {
            const target = targetForPath(w.path);
            return (
              <li key={`${w.code}|${w.path || ''}|${w.message}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 break-words">
                <span className="min-w-0">{w.message}</span>
                {target && <TabLink target={target}>{COPY.review.open(TAB_LABELS[target.tab])}</TabLink>}
              </li>
            );
          })}
        </ul>
        {items.length > shown.length && <p className="pt-1 text-xs">{COPY.review.more(items.length - shown.length)}</p>}
      </details>
    </Banner>
  );
}

/** Jumlah peringatan (level 'warning') per tab dari Issue[] resolver. */
function warningsByTab(issues) {
  const out = {};
  for (const it of Array.isArray(issues) ? issues : []) {
    if (!it || it.level !== 'warning' || !it.path) continue;
    const tab = tabForField(fieldIdForPath(it.path));
    if (tab) out[tab] = (out[tab] || 0) + 1;
  }
  return out;
}

/**
 * Editor Laporan — /reports/:surveyId/editor (PLAN §5 WP5).
 *
 * Simpan eksplisit (satu tombol utama "Simpan" di bilah bawah), 409 → dialog
 * konflik, 422 → isian ditandai. Bila pemuatan gagal, formulir dan Simpan TIDAK
 * dirender (regresi hapus-konfigurasi modal lama). Peran lihat saja (viewer,
 * partner lokal) melihat semua tab tanpa bisa mengubah, dan tetap bisa Unduh PPTX.
 */
export default function ReportEditor() {
  const { surveyId } = useParams();
  const [params, setParams] = useSearchParams();
  const target = paramsToTarget(params);
  const tab = target.tab;
  const navigate = useNavigate();
  const toast = useToast();

  const editor = useReportEditor(surveyId, {
    onSaved: () => toast.success(COPY.saved),
    onInvalid: () => toast.error(COPY.invalid),
    onSaveError: (e) => toast.error(`${COPY.saveFail}: ${e.message}`),
  });
  const { state, actions, dirty, dirtyCount } = editor;
  const ready = state.phase === 'ready';
  const bundle = state.bundle;
  const canEdit = ready && state.canEdit;

  const baseline = useMemo(() => (bundle ? stripMeta(bundle.config) : null), [bundle]);
  const resolve = useResolve(surveyId, ready ? state.draft : null, {
    enabled: canEdit,
    initial: bundle ? bundle.resolved || null : null,
    baseline,
  });
  const resolved = resolve.resolved || (bundle && bundle.resolved) || null;

  const clientCheck = useMemo(
    () => (ready
      ? validateDraft(state.draft, { fieldSpecs: bundle.field_specs, questions: bundle.questions })
      : { errors: {}, warnings: {} }),
    [ready, state.draft, bundle],
  );
  const errors = useMemo(() => {
    if (!canEdit) return {};
    const fromResolve = resolve.pending ? {} : issuesToFieldMap(resolve.errors, state.draft);
    return { ...fromResolve, ...clientCheck.errors, ...state.serverErrors };
  }, [canEdit, resolve.pending, resolve.errors, state.draft, clientCheck.errors, state.serverErrors]);
  const errorCount = Object.keys(errors).length;

  const [downloading, setDownloading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [unsavedOpen, setUnsavedOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const backTo = `/reports?survey=${encodeURIComponent(surveyId || '')}`;
  const guardLeave = canEdit && dirty;

  // Peringatan bawaan peramban saat menutup/memuat ulang tab dengan perubahan belum disimpan.
  useEffect(() => {
    if (!guardLeave) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [guardLeave]);

  const goTo = useCallback((t) => setParams(targetToParams(t), { replace: true }), [setParams]);
  const setAutoTexts = actions.setAutoTexts;

  // Teks otomatis terbaru dari pratinjau datang tanpa hash → hitung (sha1, 12 heks) agar
  // deteksi "data berubah" memakai teks yang sama dengan yang ada di slide.
  const onAutoTexts = useCallback(async (map) => {
    const out = {};
    await Promise.all(Object.entries(map || {}).map(async ([k, v]) => {
      if (!v || typeof v.text !== 'string') return;
      const hash = v.hash || (await narrativeHashAsync(v.text));
      out[k] = hash ? { text: v.text, hash } : { text: v.text };
    }));
    if (Object.keys(out).length) setAutoTexts(out);
  }, [setAutoTexts]);

  async function doDownload() {
    setDownloading(true);
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_DOWNLOAD_MS);
    try {
      const res = await exportPptx(surveyId);
      saveBlobResponse(res, `laporan_${surveyId}.pptx`);
      const k = reportWarningsCount(res);
      if (k > 0) toast.info(COPY.pptxWarnings(k), 8000);
      else toast.success(COPY.pptxOk);
    } catch (err) {
      toast.error(await readBlobError(err, COPY.pptxFail));
    } finally {
      clearTimeout(timer);
      setDownloading(false);
      setSlow(false);
    }
  }

  function handleDownload() {
    if (downloading) return;
    if (guardLeave) {
      setUnsavedOpen(true);
      return;
    }
    doDownload();
  }

  async function saveThenDownload() {
    setUnsavedOpen(false);
    const ok = await editor.save();
    if (ok) doDownload();
  }

  // ── Fase muat ──────────────────────────────────────────────────────────────
  if (state.phase === 'loading') {
    return (
      <Layout>
        <div className="flex flex-col gap-4">
          <h1 className="text-2xl font-bold text-gray-800">{COPY.pageTitle}</h1>
          <p role="status" className="text-sm text-gray-600">{COPY.loading}</p>
          <div className="h-24 animate-pulse rounded-xl bg-gray-100" aria-hidden="true" />
          <div className="h-48 animate-pulse rounded-xl bg-gray-100" aria-hidden="true" />
        </div>
      </Layout>
    );
  }

  if (state.phase === 'notfound' || state.phase === 'error') {
    return (
      <Layout>
        <div className="flex max-w-3xl flex-col gap-4">
          <Link to={backTo} className="w-fit rounded text-sm text-gray-600 hover:text-gray-900">← {COPY.back}</Link>
          <h1 className="text-2xl font-bold text-gray-800">{COPY.pageTitle}</h1>
          {state.phase === 'notfound' ? (
            <Banner tone="error">{COPY.notFound}</Banner>
          ) : (
            <Banner
              tone="error"
              action={<button type="button" className={BTN_SECONDARY} onClick={() => editor.load()}>{COPY.retry}</button>}
            >
              {COPY.loadFail}: {state.loadError || 'terjadi kesalahan'}.
            </Banner>
          )}
        </div>
      </Layout>
    );
  }

  // ── Siap ───────────────────────────────────────────────────────────────────
  const survey = bundle.survey || {};
  const stats = bundle.stats || {};
  const cfgSaved = state.saved || {};
  const updatedBy = cfgSaved.updated_by && (cfgSaved.updated_by.email || cfgSaved.updated_by.name);
  const metaLine = [
    Number.isFinite(stats.n_valid) ? `n = ${fmtCount(stats.n_valid)} respons sah` : null,
    updatedBy ? `Diubah terakhir oleh ${updatedBy}${cfgSaved.updated_at ? ` (${fmtDateTimeId(cfgSaved.updated_at)})` : ''}` : null,
  ].filter(Boolean).join(' · ');

  const errTabs = countByTab(errors);
  const liveWarnings = canEdit ? resolve.warnings : resolved && resolved.warnings;
  const warnTabs = warningsByTab(liveWarnings);
  const coverOf = (cfg) => (cfg && cfg.cover && typeof cfg.cover === 'object' ? cfg.cover.map : undefined);
  const review = reviewWarnings(bundle, liveWarnings, { mapChanged: !deepEqual(coverOf(state.draft), coverOf(state.saved)) });
  const tabs = TAB_IDS.map((id) => ({ id, label: TAB_LABELS[id], errors: errTabs[id] || 0, warnings: warnTabs[id] || 0 }));

  const common = { surveyId, canEdit, bundle, draft: state.draft, onNavigate: goTo };
  let panel = null;
  if (tab === 'sampul') {
    panel = (
      <fieldset disabled={!canEdit} className="contents">
        <CoverTab
          surveyId={surveyId}
          canEdit={canEdit}
          bundle={bundle}
          draft={state.draft}
          saved={state.saved}
          resolved={resolved}
          errors={errors}
          actions={actions}
        />
      </fieldset>
    );
  } else if (tab === 'metodologi') {
    panel = (
      <fieldset disabled={!canEdit} className="contents">
        <MethodologyTab
          canEdit={canEdit}
          bundle={bundle}
          draft={state.draft}
          resolved={resolved}
          meta={state.meta}
          errors={errors}
          actions={actions}
        />
      </fieldset>
    );
  } else if (tab === 'isi') {
    panel = (
      <ContentTab
        surveyId={surveyId}
        canEdit={canEdit}
        bundle={bundle}
        draft={state.draft}
        resolved={resolved}
        autoTexts={state.autoTexts}
        errors={errors}
        focusQuestion={target.q || null}
        actions={actions}
      />
    );
  } else if (tab === 'gelombang') {
    panel = <LazyTab key={tab} component={WavesTab} {...common} errors={errors} setKey={actions.setKey} />;
  } else if (tab === 'silang') {
    panel = (
      <LazyTab
        key={tab}
        component={CrosstabTab}
        {...common}
        errors={errors}
        setKey={actions.setKey}
        setNarrative={actions.setNarrative}
      />
    );
  } else if (tab === 'pratinjau') {
    panel = (
      <LazyTab
        key={tab}
        component={PreviewTab}
        surveyId={surveyId}
        canEdit={canEdit}
        draft={state.draft}
        dirty={dirty}
        onNavigate={goTo}
        onAutoTexts={onAutoTexts}
      />
    );
  }

  return (
    <Layout>
      <div className="flex min-w-0 flex-col gap-4">
        <EditorHeader
          backTo={backTo}
          onBack={(e) => {
            if (!guardLeave) return;
            e.preventDefault();
            setLeaveOpen(true);
          }}
          surveyTitle={survey.title || ''}
          meta={metaLine}
          canEdit={canEdit}
          downloading={downloading}
          slow={slow}
          onDownload={handleDownload}
        />

        {!state.canEdit && <Banner tone="readonly">{state.readOnlyReason || COPY.readOnly}</Banner>}
        {state.restore && (
          <Banner
            tone="info"
            action={(
              <>
                <button type="button" className={BTN_SECONDARY_SM} onClick={actions.restoreDraft}>{COPY.draft.restore}</button>
                <button type="button" className={BTN_SECONDARY_SM} onClick={actions.dismissRestore}>{COPY.draft.discard}</button>
              </>
            )}
          >
            {COPY.draft.found(fmtDateTimeId(state.restore.saved_at))}
          </Banner>
        )}
        {state.meta && state.meta.upgraded && canEdit && <Banner tone="info">{COPY.upgraded}</Banner>}
        {stats.n_valid === 0 && <Banner tone="warning">{COPY.noResponses}</Banner>}
        {state.saveError && !state.conflict && (
          <Banner tone="error" title={COPY.saveFail}>
            {state.saveError}
            {state.saveDetails && state.saveDetails.length > 0 && (
              <ul className="list-disc pl-5 pt-1" aria-label="Rincian galat">
                {state.saveDetails.map((m) => <li key={m} className="break-words">{m}</li>)}
              </ul>
            )}
          </Banner>
        )}
        <ReviewBanner items={review} />

        <EditorTabs tabs={tabs} active={tab} onSelect={(id) => goTo({ tab: id })} />
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="min-w-0 overflow-x-clip">
          {panel}
        </div>

        {canEdit && (
          <SaveBar
            count={dirtyCount}
            errorCount={errorCount}
            saving={state.saving}
            onSave={() => editor.save()}
            onDiscard={actions.discard}
          />
        )}
      </div>

      <ConflictDialog
        open={!!state.conflict}
        current={state.conflict && state.conflict.current}
        busy={state.saving}
        onApply={() => editor.applyConflict()}
        onDiscard={() => editor.discardConflict()}
        onClose={actions.dismissConflict}
      />
      <UnsavedDialog
        open={unsavedOpen}
        canSave={errorCount === 0}
        onSaveThenDownload={saveThenDownload}
        onDownloadSaved={() => {
          setUnsavedOpen(false);
          doDownload();
        }}
        onClose={() => setUnsavedOpen(false)}
      />
      <ChoiceDialog
        open={leaveOpen}
        title={COPY.leave.title}
        onClose={() => setLeaveOpen(false)}
        actions={[
          { label: COPY.leave.cancel, onClick: () => setLeaveOpen(false) },
          {
            label: COPY.leave.confirm,
            onClick: () => {
              setLeaveOpen(false);
              navigate(backTo);
            },
          },
        ]}
      >
        <p>{COPY.leave.body}</p>
      </ChoiceDialog>
    </Layout>
  );
}

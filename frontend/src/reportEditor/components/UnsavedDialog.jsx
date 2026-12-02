import { ChoiceDialog } from './ConflictDialog';
import { COPY } from '../copy';

/**
 * UnsavedDialog — "Unduh PPTX" ditekan saat ada perubahan belum disimpan.
 * Unduhan selalu memakai versi TERSIMPAN; pilihannya simpan dulu atau unduh
 * versi tersimpan.
 *
 * @param {{ open: boolean, canSave: boolean, onSaveThenDownload: () => void,
 *           onDownloadSaved: () => void, onClose: () => void }} props
 */
export default function UnsavedDialog({ open, canSave, onSaveThenDownload, onDownloadSaved, onClose }) {
  return (
    <ChoiceDialog
      open={open}
      title={COPY.unsaved.title}
      onClose={onClose}
      actions={[
        { label: COPY.unsaved.cancel, onClick: onClose },
        { label: COPY.unsaved.downloadSaved, onClick: onDownloadSaved },
        { label: COPY.unsaved.saveThen, onClick: onSaveThenDownload, primary: true, disabled: !canSave },
      ]}
    >
      <p>{COPY.unsaved.body}</p>
      {!canSave && <p className="text-xs font-medium text-red-700">{COPY.unsaved.blocked}</p>}
    </ChoiceDialog>
  );
}

import React, { useCallback, useState } from 'react';

/** Tombol salin kecil; bila clipboard diblokir, teks ditampilkan untuk disalin manual. */
function CopyButton({ text, label = 'Salin' }) {
  const [copied, setCopied] = useState(false);
  const onCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Salin teks ini:', text);
    }
  }, [text]);
  return (
    <button
      type="button"
      onClick={onCopy}
      className="shrink-0 px-2.5 py-1.5 text-xs font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-md"
    >
      {copied ? 'Tersalin' : label}
    </button>
  );
}

export default CopyButton;

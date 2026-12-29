import { Share, PlusSquare, X } from 'lucide-react';

interface InstallGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function InstallGuideModal({ open, onClose }: InstallGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Auf dem iPhone installieren"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-white/[0.09] bg-[#0B0C10] p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="font-display text-[19px] font-semibold text-[#F2EFEA]">
            Leonie auf dem iPhone speichern
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="min-h-[40px] min-w-[40px] rounded-lg inline-flex items-center justify-center text-[#989DA8] hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="space-y-3 text-[14px] leading-[1.55] text-[#C8CCD4]">
          <li className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#A8202B]/18 text-[#F2AEB5]">
              <Share className="h-4 w-4" />
            </span>
            <span>
              Tippe unten in Safari auf das <strong className="text-[#F2EFEA]">Teilen</strong>-Symbol.
            </span>
          </li>
          <li className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#A8202B]/18 text-[#F2AEB5]">
              <PlusSquare className="h-4 w-4" />
            </span>
            <span>
              Scrolle etwas runter und wähle{' '}
              <strong className="text-[#F2EFEA]">Zum Home-Bildschirm</strong>.
            </span>
          </li>
        </ol>

        <p className="text-[12.5px] text-[#8E95A2] leading-[1.5]">
          Danach öffnet sich Leonie ohne störende Safari-Leisten als eigene App
          und bleibt auch offline startbar.
        </p>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] text-[14px] font-medium text-[#FAF6F6] transition-colors cursor-pointer"
        >
          Alles klar
        </button>
      </div>
    </div>
  );
}

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Löschen',
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-white/[0.09] bg-[#0B0C10] p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-display text-[18px] font-semibold text-[#F2EFEA]">{title}</h3>
        <p className="text-[14px] leading-[1.55] text-[#A6ABB5]">{description}</p>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] rounded-xl bg-white/[0.06] hover:bg-white/[0.1] px-4 text-[14px] text-[#E6E2DC] cursor-pointer"
          >
            Abbrechen
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-[44px] rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] px-4 text-[14px] font-medium text-[#FAF6F6] cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

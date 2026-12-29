import { Share, PlusSquare, X } from 'lucide-react';

interface InstallGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function InstallGuideModal({ open, onClose }: InstallGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Auf dem iPhone installieren"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#14171D] p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="font-display text-[19px] font-semibold text-[#F0ECE6]">
            Leonie auf dem iPhone speichern
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center text-[#9A9FA9] hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="space-y-3 text-[14px] leading-[1.55] text-[#C8CCD4]">
          <li className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#D48A6A]/15 text-[#EBB096]">
              <Share className="h-4 w-4" />
            </span>
            <span>
              Tippe unten in Safari auf das <strong className="text-[#F0ECE6]">Teilen</strong>-Symbol.
            </span>
          </li>
          <li className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#D48A6A]/15 text-[#EBB096]">
              <PlusSquare className="h-4 w-4" />
            </span>
            <span>
              Scrolle etwas runter und wähle{' '}
              <strong className="text-[#F0ECE6]">Zum Home-Bildschirm</strong>.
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
          className="w-full min-h-[44px] rounded-xl bg-[#D48A6A] hover:bg-[#DE997B] text-[14px] font-medium text-[#0A0B0D] transition-colors cursor-pointer"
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
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#14171D] p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-display text-[18px] font-semibold text-[#F0ECE6]">{title}</h3>
        <p className="text-[14px] leading-[1.55] text-[#A6ABB5]">{description}</p>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[42px] rounded-xl bg-white/[0.06] hover:bg-white/[0.1] px-4 text-[14px] text-[#E6E2DC] cursor-pointer"
          >
            Abbrechen
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-[42px] rounded-xl bg-[#D96B6B] hover:bg-[#E17D7D] px-4 text-[14px] font-medium text-[#0A0B0D] cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

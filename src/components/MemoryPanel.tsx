import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { MemoryCategory, MemoryItem } from '../types/leonie';
import { MEMORY_CATEGORIES, formatDateDe } from '../utils/storage';

interface MemoryPanelProps {
  memories: MemoryItem[];
  onAddMemory: (content: string, category: MemoryCategory) => void;
  onUpdateMemory: (id: string, content: string, category: MemoryCategory) => void;
  onDeleteMemory: (id: string) => void;
  onClearAll: () => void;
  onExportBackup: () => void;
  onImportBackup: (rawJson: string) => boolean;
}

export function MemoryPanel({
  memories,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onClearAll,
  onExportBackup,
  onImportBackup,
}: MemoryPanelProps) {
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'Alle' | MemoryCategory>('Alle');
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('Persönlich');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('Persönlich');
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return memories.filter((m) => {
      if (categoryFilter !== 'Alle' && m.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        m.content.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
      );
    });
  }, [memories, query, categoryFilter]);

  const handleAdd = () => {
    const text = newContent.trim();
    if (!text) return;
    onAddMemory(text, newCategory);
    setNewContent('');
  };

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditContent(item.content);
    setEditCategory(item.category);
  };

  const saveEdit = () => {
    if (!editingId || !editContent.trim()) return;
    onUpdateMemory(editingId, editContent.trim(), editCategory);
    setEditingId(null);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const ok = onImportBackup(text);
      setImportNotice(
        ok
          ? 'Sicherung wurde erfolgreich importiert.'
          : 'Die Datei konnte nicht gelesen werden. Prüfe, ob es eine gültige LEONIE-JSON-Datei ist.'
      );
    } catch {
      setImportNotice('Fehler beim Einlesen der Datei.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="chat-scroll flex-1 min-h-0 px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6 pb-8">
        <div>
          <h1 className="font-display text-[26px] font-semibold tracking-tight text-[#F2EFEA]">
            Erinnerungen
          </h1>
          <p className="mt-1.5 text-[14.5px] leading-[1.6] text-[#989DA8]">
            Alles hier wird lokal auf deinem Gerät gespeichert und fließt in künftige
            Gespräche mit ein. Leonie darf nichts dazu erfinden.
          </p>
        </div>

        {/* Add new memory */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 space-y-3">
          <div className="text-[13px] font-medium text-[#D8D3CC]">
            Neue Erinnerung speichern
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd();
              }}
              placeholder="z. B. Fährt am liebsten nachts Auto oder hört gern Deutschrap"
              className="flex-1 min-h-[44px] rounded-xl border border-white/[0.09] bg-[#07080B] px-3.5 text-[15px] text-[#F2EFEA] placeholder:text-[#686E7A] focus:outline-none focus:border-[#B92531]/60"
            />
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
              className="min-h-[44px] rounded-xl border border-white/[0.09] bg-[#07080B] px-3 text-[14px] text-[#E6E2DC] focus:outline-none focus:border-[#B92531]/60"
            >
              {MEMORY_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!newContent.trim()}
              className="min-h-[44px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-40 disabled:cursor-not-allowed px-4 inline-flex items-center justify-center gap-1.5 text-[14px] font-medium text-[#FAF6F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Speichern
            </button>
          </div>
        </section>

        {/* Search & category tabs */}
        <div className="space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-[#686E7A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Erinnerungen durchsuchen …"
              className="w-full min-h-[44px] rounded-xl border border-white/[0.08] bg-[#0B0D12] pl-10 pr-4 text-[15px] text-[#F2EFEA] placeholder:text-[#686E7A] focus:outline-none focus:border-[#B92531]/60"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['Alle', ...MEMORY_CATEGORIES] as const).map((cat) => {
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`min-h-[36px] rounded-lg px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#A8202B]/20 border border-[#B92531]/30 text-[#F5C2C7]'
                      : 'bg-white/[0.04] border border-transparent text-[#989DA8] hover:bg-white/[0.08] hover:text-[#EAE6E0]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Memory list */}
        <section className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[14.5px] text-[#7E8592]">
              {memories.length === 0
                ? 'Noch keine Erinnerungen gespeichert. Schreib einfach mit Leonie oder leg oben manuell einen Eintrag an.'
                : 'Nichts Passendes gefunden.'}
            </div>
          ) : (
            filtered.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <div key={item.id} className="py-3.5 flex items-start justify-between gap-3">
                  {isEditing ? (
                    <div className="flex-1 space-y-2.5">
                      <input
                        type="text"
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit();
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        autoFocus
                        className="w-full min-h-[42px] rounded-lg border border-[#B92531]/50 bg-[#07080B] px-3 text-[15px] text-[#F2EFEA] focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                          className="min-h-[38px] rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 text-[13px] text-[#E6E2DC]"
                        >
                          {MEMORY_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={saveEdit}
                          className="min-h-[38px] rounded-lg bg-[#A8202B] hover:bg-[#C02835] px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#FAF6F6] cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Übernehmen
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-h-[38px] rounded-lg bg-white/[0.06] px-3 inline-flex items-center gap-1.5 text-[13px] text-[#C8CCD4] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                          Abbrechen
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] leading-[1.55] text-[#EDE9E2] break-words">
                          {item.content}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#7E8592]">
                          <span>{item.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.source === 'auto' ? 'Automatisch gemerkt' : 'Manuell'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatDateDe(item.updatedAt)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          aria-label="Erinnerung bearbeiten"
                          className="min-h-[38px] min-w-[38px] rounded-lg inline-flex items-center justify-center text-[#8E95A2] hover:bg-white/[0.06] hover:text-[#F0ECE6] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMemory(item.id)}
                          aria-label="Erinnerung löschen"
                          className="min-h-[38px] min-w-[38px] rounded-lg inline-flex items-center justify-center text-[#8E95A2] hover:bg-[#D96B6B]/12 hover:text-[#F29B9B] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </section>

        {/* Backup & reset */}
        <section className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className="min-h-[42px] rounded-xl border border-white/[0.09] bg-[#101218] hover:bg-[#171B24] px-3.5 inline-flex items-center gap-2 text-[13.5px] text-[#E6E2DC] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="h-4 w-4 text-[#D93848]" />
              Backup exportieren
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[42px] rounded-xl border border-white/[0.09] bg-[#101218] hover:bg-[#171B24] px-3.5 inline-flex items-center gap-2 text-[13.5px] text-[#E6E2DC] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="h-4 w-4 text-[#989DA8]" />
              Backup importieren
            </button>
          </div>

          {memories.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="min-h-[42px] rounded-xl px-3.5 inline-flex items-center gap-1.5 text-[13.5px] text-[#E69898] hover:bg-[#D96B6B]/12 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
              Alle löschen
            </button>
          )}
        </section>

        {importNotice && (
          <p className="text-[13px] text-[#F2AEB5]">{importNotice}</p>
        )}
      </div>
    </div>
  );
}

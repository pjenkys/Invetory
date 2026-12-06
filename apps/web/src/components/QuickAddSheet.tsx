import {
  ATTACHMENT_TYPES,
  type AttachmentType,
  type CategoryWithCount,
  type CreateItemInput,
  type ItemDetail,
  type PersonWithCounts,
  type PlaceSummary,
} from "@inventar/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, FileText, MapPin, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Perspective } from "../lib/api.js";
import {
  ATTACHMENT_TYPE_LABELS,
  addMonthsToIsoDate,
  formatFileSize,
  formatWarrantyDurationCz,
  getTodayIso,
} from "../lib/format.js";
import { useCreateItemMutation } from "../lib/queries.js";
import {
  type UploadProgress,
  uploadAttachment,
} from "../lib/upload-attachment.js";
import { CategoryIcon } from "./CategoryIcon.js";

export interface QuickAddParentItem {
  id: string;
  name: string;
  place_id: string | null;
  category_id: string | null;
  owner_person_ids: string[];
}

interface QuickAddSheetProps {
  open: boolean;
  perspective: Perspective;
  people: PersonWithCounts[];
  places: PlaceSummary[];
  categories: CategoryWithCount[];
  defaultPlaceId?: string;
  defaultCategoryId?: string;
  parentItem?: QuickAddParentItem | null;
  sharedDraft?: { title?: string; text?: string } | null;
  onClose: () => void;
  onCreatedAndOpenDetail: (item: ItemDetail) => void;
}

export function QuickAddSheet({
  open,
  perspective,
  people,
  places,
  categories,
  defaultPlaceId,
  defaultCategoryId,
  parentItem,
  sharedDraft,
  onClose,
  onCreatedAndOpenDetail,
}: QuickAddSheetProps) {
  const qc = useQueryClient();
  const createMutation = useCreateItemMutation(perspective);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [selectedPlaceId, setSelectedPlaceId] = useState<string>("");
  const [selectedPersonId, setSelectedPersonId] = useState<string>("");
  const [addWarranty, setAddWarranty] = useState(true);
  const [warrantyMonths, setWarrantyMonths] = useState(24);
  const [purchasedAt, setPurchasedAt] = useState<string>(getTodayIso());
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [attachmentType, setAttachmentType] = useState<AttachmentType>("photo");
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStagedFile(null);
    setUploadProgress(null);
    setAttachmentType("photo");
    const initCatId = parentItem
      ? (parentItem.category_id ?? "")
      : (defaultCategoryId ?? "");
    const initCat = initCatId
      ? categories.find((c) => c.id === initCatId)
      : undefined;
    setSelectedCategoryId(initCat?.id ?? "");
    const initMonths = initCat ? initCat.default_warranty_months : 24;
    setWarrantyMonths(initMonths > 0 ? initMonths : 24);
    setAddWarranty(initMonths > 0);
    setPurchasedAt(getTodayIso());
    setName(sharedDraft?.title || sharedDraft?.text || "");
    setSelectedPlaceId(
      parentItem ? (parentItem.place_id ?? "") : (defaultPlaceId ?? ""),
    );
    setSelectedPersonId(
      parentItem
        ? (parentItem.owner_person_ids[0] ??
            (perspective !== "family" ? perspective : ""))
        : (perspective !== "family" ? perspective : ""),
    );
    setTimeout(() => nameInputRef.current?.focus(), 40);
  }, [open, parentItem, defaultPlaceId, defaultCategoryId, perspective, sharedDraft]);

  if (!open) return null;

  function handleSelectCategory(catId: string) {
    setSelectedCategoryId(catId);
    const cat = catId ? categories.find((c) => c.id === catId) : undefined;
    const months = cat ? cat.default_warranty_months : 24;
    setWarrantyMonths(months > 0 ? months : 24);
    setAddWarranty(months > 0);
  }

  const selectedCategoryObj = selectedCategoryId
    ? categories.find((c) => c.id === selectedCategoryId) ?? null
    : null;

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    setStagedFile(file);
    setAttachmentType(file.type === "application/pdf" ? "manual" : "photo");
    if (!name.trim()) {
      const base = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
      setName(base);
    }
  }

  const isBusy = createMutation.isPending || uploadProgress !== null;

  async function submit(openDetailAfter: boolean) {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Zadejte název položky.");
      nameInputRef.current?.focus();
      return;
    }
    setError(null);

    const effectiveMonths = warrantyMonths > 0 ? warrantyMonths : 24;
    const warrantyUntil = addMonthsToIsoDate(
      purchasedAt || getTodayIso(),
      effectiveMonths,
    );
    const warrantyTitle =
      effectiveMonths === 24
        ? "Zákonná záruka (2 roky)"
        : `Záruka (${formatWarrantyDurationCz(effectiveMonths)})`;

    const resolvedOwnerPersonIds =
      parentItem &&
      parentItem.owner_person_ids.length > 1 &&
      selectedPersonId === parentItem.owner_person_ids[0]
        ? parentItem.owner_person_ids
        : selectedPersonId
          ? [selectedPersonId]
          : perspective !== "family"
            ? [perspective]
            : undefined;

    const input: CreateItemInput = {
      name: trimmed,
      category_id: selectedCategoryId || null,
      place_id: selectedPlaceId || null,
      parent_item_id: parentItem?.id ?? null,
      purchased_at: addWarranty ? purchasedAt || getTodayIso() : null,
      currency: "CZK",
      status: "active",
      is_private: false,
      needs_review: true,
      custom_fields: {},
      note: null,
      owner_person_ids: resolvedOwnerPersonIds,
      initial_event: addWarranty
        ? {
            type: "warranty",
            title: warrantyTitle,
            starts_at: purchasedAt || getTodayIso(),
            valid_until: warrantyUntil,
            notify_days_before: 30,
            is_resolved: false,
            currency: "CZK",
          }
        : undefined,
    };

    try {
      const created = await createMutation.mutateAsync(input);

      if (stagedFile) {
        await uploadAttachment({
          itemId: created.id,
          perspective,
          file: stagedFile,
          type: attachmentType,
          onProgress: (p) => setUploadProgress(p),
        });
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["items"] }),
          qc.invalidateQueries({ queryKey: ["item", created.id] }),
        ]);
      }

      setUploadProgress(null);
      onClose();
      if (openDetailAfter) {
        onCreatedAndOpenDetail(created);
      }
    } catch (err) {
      setUploadProgress(null);
      setError(
        err instanceof Error ? err.message : "Položku se nepodařilo uložit.",
      );
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(false);
  }

  const chipCls = (active: boolean) =>
    `shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition whitespace-nowrap ${
      active
        ? "border-zinc-900 bg-zinc-900 text-white"
        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/30 sm:items-center sm:p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          parentItem
            ? `Přidat součást k ${parentItem.name}`
            : "Rychlé přidání položky"
        }
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-xl border border-zinc-200 bg-white sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3">
          <h2 className="text-sm font-semibold text-zinc-900">
            {parentItem ? `Přidat součást k: ${parentItem.name}` : "Nová položka"}
          </h2>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Zavřít"
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="space-y-3.5 p-4">
          {error && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700">
              {error}
            </p>
          )}

          {/* Attachment capture zone */}
          <div className="space-y-2 rounded-lg border border-dashed border-zinc-300 bg-[#FAFAFA] px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Foťák
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  Soubor PDF / obr.
                </button>
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => handleFilePicked(e.target.files?.[0])}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => handleFilePicked(e.target.files?.[0])}
                />
              </div>

              {stagedFile ? (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Typ přílohy"
                    value={attachmentType}
                    onChange={(e) =>
                      setAttachmentType(e.target.value as AttachmentType)
                    }
                    className="h-7 rounded border border-zinc-200 bg-white px-1.5 text-[11px] font-medium text-zinc-700 outline-none focus:border-blue-600"
                  >
                    {ATTACHMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {ATTACHMENT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setStagedFile(null)}
                    aria-label="Odebrat vybraný soubor"
                    className="rounded p-1 text-zinc-400 hover:text-zinc-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-zinc-400">Volitelné</span>
              )}
            </div>

            {stagedFile && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-600">
                <span className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-zinc-800">
                  <FileText className="h-3 w-3 shrink-0 text-zinc-500" />
                  <span className="truncate">{stagedFile.name}</span>
                </span>
                <span className="shrink-0 text-zinc-500">
                  {formatFileSize(stagedFile.size)}
                </span>
              </div>
            )}
          </div>

          {uploadProgress && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-600">
                <span>{uploadProgress.label}</span>
                <span>{uploadProgress.percent} %</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Name */}
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-600">
              Název *
            </label>
            <input
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="např. Kávovar DeLonghi, Zimní bunda..."
              className="h-9 w-full rounded-lg border border-zinc-200 px-3 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
            />
          </div>

          {/* Category & Place dropdowns (mobile-friendly scrollable native pickers) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="quick-add-category"
                className="mb-1 block text-xs font-medium text-zinc-600"
              >
                Kategorie (volitelné)
              </label>
              <div className="flex h-9 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600">
                <CategoryIcon
                  name={selectedCategoryObj?.icon}
                  className="h-4 w-4 shrink-0 text-zinc-500"
                />
                <select
                  id="quick-add-category"
                  aria-label="Kategorie"
                  value={selectedCategoryId}
                  onChange={(e) => handleSelectCategory(e.target.value)}
                  className="h-full min-w-0 flex-1 bg-transparent text-sm text-zinc-900 outline-none sm:text-xs sm:font-medium"
                >
                  <option value="">Bez kategorie</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="quick-add-place"
                className="mb-1 block text-xs font-medium text-zinc-600"
              >
                Místo
              </label>
              <div className="flex h-9 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600">
                <MapPin className="h-4 w-4 shrink-0 text-zinc-400" />
                <select
                  id="quick-add-place"
                  aria-label="Místo"
                  value={selectedPlaceId}
                  onChange={(e) => setSelectedPlaceId(e.target.value)}
                  className="h-full min-w-0 flex-1 bg-transparent text-sm text-zinc-900 outline-none sm:text-xs sm:font-medium"
                >
                  <option value="">Bez místa</option>
                  {places.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.place_path}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 1-tap Direct Person chips */}
          <div>
            <p className="mb-1.5 text-xs font-medium text-zinc-600">
              Přiřazená osoba (vlastník)
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedPersonId("")}
                className={chipCls(selectedPersonId === "")}
              >
                Výchozí
              </button>
              {people.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => setSelectedPersonId(person.id)}
                  className={chipCls(selectedPersonId === person.id)}
                >
                  {person.name}
                </button>
              ))}
            </div>
          </div>

          {/* 2-year warranty toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-[#FAFAFA] px-3 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-800">
              <input
                type="checkbox"
                checked={addWarranty}
                onChange={(e) => setAddWarranty(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
              />
              <span>
                {warrantyMonths === 24
                  ? "Přidat zákonnou záruku 2 roky"
                  : `Přidat záruku ${formatWarrantyDurationCz(warrantyMonths)}`}
              </span>
            </label>

            {addWarranty && (
              <input
                type="date"
                value={purchasedAt}
                onChange={(e) => setPurchasedAt(e.target.value)}
                aria-label="Datum nákupu"
                className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-700 outline-none focus:border-blue-600"
              />
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-zinc-200 pt-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void submit(true)}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
            >
              Uložit a otevřít detail
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {isBusy ? "Ukládám..." : "Uložit"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

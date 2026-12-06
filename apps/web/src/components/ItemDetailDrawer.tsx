import {
  ATTACHMENT_TYPES,
  AiExtractionResultSchema,
  ITEM_EVENT_TYPES,
  ITEM_STATUSES,
  PERSON_ITEM_ROLES,
  type AiExtractionResult,
  type Attachment,
  type AttachmentType,
  type CategoryFieldTemplate,
  type CategoryWithCount,
  type ItemDetail,
  type ItemEventType,
  type ItemStatus,
  type PersonItemRole,
  type PersonWithCounts,
  type PlaceSummary,
} from "@inventar/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileText,
  FolderTree,
  Image as ImageIcon,
  Lock,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { Perspective } from "../lib/api.js";
import {
  ATTACHMENT_TYPE_LABELS,
  EVENT_TYPE_LABELS,
  ITEM_ROLE_LABELS,
  ITEM_STATUS_LABELS,
  formatCountdownCz,
  formatDateCz,
  formatFileSize,
  formatPriceCz,
  getTodayIso,
} from "../lib/format.js";
import {
  useApplyExtractionMutation,
  useCreateEventMutation,
  useDeleteItemMutation,
  useItemDetailQuery,
  useUpdateEventMutation,
  useUpdateItemMutation,
  useUpdateItemPeopleMutation,
} from "../lib/queries.js";
import {
  type UploadProgress,
  uploadAttachment,
} from "../lib/upload-attachment.js";
import type { QuickAddParentItem } from "./QuickAddSheet.js";

interface ItemDetailDrawerProps {
  itemId: string | null;
  perspective: Perspective;
  places: PlaceSummary[];
  people: PersonWithCounts[];
  categories: CategoryWithCount[];
  onClose: () => void;
  onSelectItem: (id: string) => void;
  onClickPlace: (placeId: string | null) => void;
  onOpenAddChild: (parent: QuickAddParentItem) => void;
  onOpenAttachment: (attachmentId: string) => void;
}

function getDaysRemaining(validUntil: string | null): number | null {
  if (!validUntil) return null;
  const target = new Date(`${validUntil}T12:00:00Z`).getTime();
  const now = new Date();
  const todayMid = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    12,
    0,
    0,
  );
  return Math.round((target - todayMid) / 86_400_000);
}

export function ItemDetailDrawer({
  itemId,
  perspective,
  places,
  people,
  categories,
  onClose,
  onSelectItem,
  onClickPlace,
  onOpenAddChild,
  onOpenAttachment,
}: ItemDetailDrawerProps) {
  const qc = useQueryClient();
  const { data: item, isLoading, error } = useItemDetailQuery(itemId, perspective);
  const updateItem = useUpdateItemMutation(perspective);
  const updateItemPeople = useUpdateItemPeopleMutation(perspective);
  const deleteItem = useDeleteItemMutation(perspective);
  const createEvent = useCreateEventMutation(perspective);
  const updateEvent = useUpdateEventMutation(perspective);
  const applyExtraction = useApplyExtractionMutation(perspective);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Owners / direct people editing
  const [editingPeople, setEditingPeople] = useState(false);
  const [draftPeople, setDraftPeople] = useState<Map<string, PersonItemRole>>(
    new Map(),
  );
  const [peopleError, setPeopleError] = useState<string | null>(null);

  // Attachment upload state
  const [uploadType, setUploadType] = useState<AttachmentType>("receipt");
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(
    null,
  );
  const [uploadNotice, setUploadNotice] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  // Add event form
  const [showEventForm, setShowEventForm] = useState(false);
  const [evType, setEvType] = useState<ItemEventType>("warranty");
  const [evTitle, setEvTitle] = useState("");
  const [evValidUntil, setEvValidUntil] = useState(getTodayIso());

  // Custom fields editing
  const [newParamKey, setNewParamKey] = useState("");
  const [newParamVal, setNewParamVal] = useState("");
  const [activeTemplateDraft, setActiveTemplateDraft] =
    useState<CategoryFieldTemplate | null>(null);
  const [templateDraftVal, setTemplateDraftVal] = useState("");
  const templateInputRef = useRef<HTMLInputElement | null>(null);
  const [editingNote, setEditingNote] = useState("");
  const [noteDirty, setNoteDirty] = useState(false);

  const ocrStatusesKey =
    item?.attachments.map((a) => `${a.id}:${a.ocr_status}`).join(",") ?? "";

  useEffect(() => {
    if (!item) return;
    if (item.attachments.some((a) => a.ocr_status === "done")) {
      void qc.invalidateQueries({ queryKey: ["items"] });
    }
  }, [ocrStatusesKey, item?.id, qc]);

  useEffect(() => {
    setConfirmDelete(false);
    setShowEventForm(false);
    setNoteDirty(false);
    setUploadNotice(null);
    setEditingPeople(false);
    setPeopleError(null);
    setActiveTemplateDraft(null);
    setTemplateDraftVal("");
    if (item) {
      setEditingNote(item.note ?? "");
    }
  }, [item?.id, item?.note]);

  if (!itemId) return null;

  function openPeopleEditor() {
    if (!item) return;
    const map = new Map<string, PersonItemRole>();
    for (const p of item.people) {
      map.set(p.person_id, p.role);
    }
    setDraftPeople(map);
    setPeopleError(null);
    setEditingPeople(true);
  }

  async function handleSavePeople() {
    if (!item) return;
    setPeopleError(null);
    try {
      const list = Array.from(draftPeople.entries()).map(([person_id, role]) => ({
        person_id,
        role,
      }));
      await updateItemPeople.mutateAsync({ itemId: item.id, people: list });
      setEditingPeople(false);
    } catch (err) {
      setPeopleError(
        err instanceof Error ? err.message : "Vlastníky se nepodařilo uložit.",
      );
    }
  }

  async function copyValue(key: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  async function handleAddEvent(e: FormEvent) {
    e.preventDefault();
    if (!item || !evTitle.trim()) return;
    await createEvent.mutateAsync({
      itemId: item.id,
      input: {
        type: evType,
        title: evTitle.trim(),
        valid_until: evValidUntil || null,
        notify_days_before: 30,
        is_resolved: false,
        currency: "CZK",
      },
    });
    setEvTitle("");
    setShowEventForm(false);
  }

  async function handleAddCustomField(e: FormEvent) {
    e.preventDefault();
    if (!item || !newParamKey.trim()) return;
    await updateItem.mutateAsync({
      id: item.id,
      input: {
        custom_fields: {
          [newParamKey.trim()]: newParamVal.trim(),
        },
      },
    });
    setNewParamKey("");
    setNewParamVal("");
  }

  async function handleSaveTemplateDraft(e: FormEvent) {
    e.preventDefault();
    if (!item || !activeTemplateDraft || !templateDraftVal.trim()) return;
    await updateItem.mutateAsync({
      id: item.id,
      input: {
        custom_fields: {
          [activeTemplateDraft.key]: templateDraftVal.trim(),
        },
      },
    });
    setActiveTemplateDraft(null);
    setTemplateDraftVal("");
  }

  async function handleRemoveCustomField(key: string) {
    if (!item) return;
    await updateItem.mutateAsync({
      id: item.id,
      input: {
        custom_fields: {
          [key]: null,
        },
      },
    });
  }

  async function handleSaveNote() {
    if (!item) return;
    await updateItem.mutateAsync({
      id: item.id,
      input: { note: editingNote.trim() || null },
    });
    setNoteDirty(false);
  }

  async function handleDelete(target: ItemDetail) {
    await deleteItem.mutateAsync(target.id);
    onClose();
  }

  async function handleUploadFiles(files: FileList | null) {
    if (!item || !files || files.length === 0) return;
    setUploadNotice(null);

    for (const file of Array.from(files)) {
      const effectiveType: AttachmentType =
        file.type === "application/pdf" && uploadType === "photo"
          ? "manual"
          : uploadType;
      try {
        const res = await uploadAttachment({
          itemId: item.id,
          perspective,
          file,
          type: effectiveType,
          onProgress: (p) => setUploadProgress(p),
        });
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["item", item.id] }),
          qc.invalidateQueries({ queryKey: ["items"] }),
          qc.invalidateQueries({ queryKey: ["events"] }),
        ]);

        if (res.duplicate) {
          setUploadNotice({
            kind: "info",
            text: `Soubor „${file.name}“ už u položky existuje (duplicita přeskočena).`,
          });
        } else if (res.processed.kind === "image") {
          setUploadNotice({
            kind: "info",
            text: `Nahráno jako WebP (${formatFileSize(res.processed.originalSizeBytes)} → ${formatFileSize(res.processed.sizeBytes)}).`,
          });
        } else {
          setUploadNotice({
            kind: "info",
            text: `PDF „${res.attachment.filename}“ nahráno (${formatFileSize(res.attachment.size_bytes)}).`,
          });
        }
      } catch (err) {
        setUploadNotice({
          kind: "error",
          text:
            err instanceof Error
              ? err.message
              : "Nepodařilo se nahrát přílohu.",
        });
      } finally {
        setUploadProgress(null);
      }
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    void handleUploadFiles(e.dataTransfer.files);
  }

  const customFieldEntries = item
    ? Object.entries(item.custom_fields).filter(([, v]) => v !== null && v !== undefined)
    : [];

  const selectedCategory = item?.category_id
    ? categories.find((c) => c.id === item.category_id) ?? null
    : null;
  const fieldTemplates = selectedCategory?.field_templates ?? [];
  const templateMap = new Map(fieldTemplates.map((t) => [t.key, t]));
  const unfilledTemplates = item
    ? fieldTemplates.filter((t) => {
        const val = item.custom_fields?.[t.key];
        return val === undefined || val === null || val === "";
      })
    : [];

  const pendingSuggestion: {
    attachment: Attachment;
    extraction: AiExtractionResult;
  } | null = (() => {
    if (!item) return null;
    for (const att of item.attachments) {
      if (
        att.ocr_status === "done" &&
        att.extraction_state !== "applied" &&
        att.extraction_state !== "dismissed" &&
        att.ai_extraction
      ) {
        const parsed = AiExtractionResultSchema.safeParse(att.ai_extraction);
        if (parsed.success) {
          const ex = parsed.data;
          if (
            ex.purchase_date !== null ||
            ex.total_price !== null ||
            ex.warranty_valid_until !== null ||
            ex.suggested_category_slug !== null ||
            ex.is_b2b_ico_purchase ||
            ex.detected_items.length > 0
          ) {
            return { attachment: att, extraction: ex };
          }
        }
      }
    }
    return null;
  })();

  const suggestedCategory = pendingSuggestion?.extraction.suggested_category_slug
    ? categories.find(
        (c) => c.slug === pendingSuggestion.extraction.suggested_category_slug,
      ) ?? null
    : null;

  async function handleApplySuggestion(
    att: Attachment,
    extraction: AiExtractionResult,
  ) {
    if (!item) return;
    const first = extraction.detected_items[0];
    await applyExtraction.mutateAsync({
      attachmentId: att.id,
      input: {
        fields: {
          ...(item.purchased_at === null && extraction.purchase_date
            ? { purchased_at: extraction.purchase_date }
            : {}),
          ...(item.purchase_price === null && extraction.total_price !== null
            ? {
                purchase_price: extraction.total_price,
                currency: (extraction.currency ?? "CZK").slice(0, 3).toUpperCase(),
              }
            : {}),
          ...(item.manufacturer === null && first?.manufacturer
            ? { manufacturer: first.manufacturer }
            : {}),
          ...(item.model === null && first?.model ? { model: first.model } : {}),
          ...(item.serial_number === null && first?.serial_number
            ? { serial_number: first.serial_number }
            : {}),
        },
        create_warranty_event: Boolean(
          extraction.warranty_valid_until && !extraction.is_b2b_ico_purchase,
        ),
        warranty_valid_until: extraction.warranty_valid_until,
        warranty_starts_at: extraction.purchase_date,
        create_extended_warranty_event: Boolean(
          extraction.extended_warranty_months && extraction.purchase_date,
        ),
        clear_needs_review: true,
      },
    });
  }

  async function handleDismissSuggestion(attId: string) {
    await applyExtraction.mutateAsync({
      attachmentId: attId,
      input: { dismiss: true },
    });
  }

  return (
    <aside
      aria-label="Detail položky"
      className="fixed inset-0 z-40 flex flex-col bg-white lg:static lg:z-auto lg:h-full lg:w-[480px] xl:w-[540px] lg:shrink-0 lg:border-l lg:border-zinc-200"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" />
          Zpět na seznam
        </button>
        <span className="hidden text-xs font-medium text-zinc-500 lg:inline">
          Detail položky
        </span>

        <div className="flex items-center gap-1.5">
          {item && (
            <>
              {confirmDelete ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleDelete(item)}
                    className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700"
                  >
                    Opravdu smazat
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50"
                  >
                    Ne
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Smazat položku"
                  className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít detail"
            className="hidden rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 lg:inline-flex"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-zinc-200">
        {isLoading && (
          <div className="p-6 text-xs text-zinc-500">Načítám detail položky...</div>
        )}

        {error && (
          <div className="p-6 text-xs text-red-700">
            {error instanceof Error ? error.message : "Položku se nepodařilo načíst."}
          </div>
        )}

        {item && (
          <>
            {/* 1. Header */}
            <section className="space-y-3 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold tracking-tight text-zinc-900">
                      {item.name}
                    </h2>
                    {item.needs_review && (
                      <button
                        type="button"
                        onClick={() =>
                          updateItem.mutate({
                            id: item.id,
                            input: { needs_review: false },
                          })
                        }
                        title="Kliknutím označíte jako zkontrolované"
                        className="rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200"
                      >
                        Doplnit · Hotovo?
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {[
                      item.category?.name,
                      item.manufacturer,
                      item.model,
                      item.purchase_price !== null
                        ? formatPriceCz(item.purchase_price, item.currency)
                        : null,
                      item.purchased_at ? `pořízeno ${formatDateCz(item.purchased_at)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Bez dalších údajů"}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  <select
                    aria-label="Kategorie položky"
                    value={item.category_id ?? ""}
                    onChange={(e) =>
                      updateItem.mutate({
                        id: item.id,
                        input: { category_id: e.target.value || null },
                      })
                    }
                    className="h-8 max-w-[165px] rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-700 outline-none focus:border-blue-600"
                  >
                    <option value="">Bez kategorie</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Stav položky"
                    value={item.status}
                    onChange={(e) =>
                      updateItem.mutate({
                        id: item.id,
                        input: { status: e.target.value as ItemStatus },
                      })
                    }
                    className="h-8 rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-700 outline-none focus:border-blue-600"
                  >
                    {ITEM_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {ITEM_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-[#FAFAFA] px-2 py-1 text-zinc-700">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <select
                    aria-label="Místo položky"
                    value={item.place_id ?? ""}
                    onChange={(e) =>
                      updateItem.mutate({
                        id: item.id,
                        input: { place_id: e.target.value || null },
                      })
                    }
                    className="max-w-[200px] cursor-pointer bg-transparent text-xs font-medium text-zinc-700 outline-none"
                  >
                    <option value="">Bez místa</option>
                    {places.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.place_path}
                      </option>
                    ))}
                  </select>
                  {item.place_id && (
                    <button
                      type="button"
                      onClick={() => onClickPlace(item.place_id)}
                      title="Filtrovat v inventáři podle tohoto místa"
                      aria-label="Přejít na místo v inventáři"
                      className="ml-0.5 rounded p-0.5 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700"
                    >
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {item.parent_item_id && item.parent_item_name && (
                  <button
                    type="button"
                    onClick={() => onSelectItem(item.parent_item_id!)}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-[#FAFAFA] px-2 py-1 font-medium text-zinc-700 hover:bg-zinc-100"
                  >
                    <FolderTree className="h-3.5 w-3.5 text-zinc-400" />
                    Součást: {item.parent_item_name}
                  </button>
                )}

                {item.people.map((person) => (
                  <button
                    key={person.person_id}
                    type="button"
                    onClick={() => openPeopleEditor()}
                    className="rounded-md border border-zinc-200 px-2 py-1 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50"
                  >
                    {person.name} ({ITEM_ROLE_LABELS[person.role]})
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    editingPeople ? setEditingPeople(false) : openPeopleEditor()
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-[#FAFAFA] px-2 py-1 font-medium text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100"
                >
                  <Users className="h-3.5 w-3.5 text-zinc-400" />
                  {item.people.length > 0 ? "Upravit vlastníky" : "+ Přiřadit vlastníka"}
                </button>
              </div>

              {editingPeople && (
                <div className="space-y-2 rounded-lg border border-zinc-200 bg-white p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-zinc-700">
                      Vlastníci a role položky
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingPeople(false)}
                      aria-label="Zavřít úpravu vlastníků"
                      className="rounded p-0.5 text-zinc-400 hover:text-zinc-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {peopleError && (
                    <p className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                      {peopleError}
                    </p>
                  )}

                  <div className="divide-y divide-zinc-200 rounded-md border border-zinc-200 px-2.5">
                    {people.map((person) => {
                      const role = draftPeople.get(person.id);
                      const checked = role !== undefined;
                      return (
                        <div
                          key={person.id}
                          className="flex items-center justify-between gap-2 py-2"
                        >
                          <label className="flex cursor-pointer items-center gap-2 font-medium text-zinc-800">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = new Map(draftPeople);
                                if (e.target.checked) {
                                  next.set(person.id, "owner");
                                } else {
                                  next.delete(person.id);
                                }
                                setDraftPeople(next);
                              }}
                              className="h-3.5 w-3.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                            />
                            <span>{person.name}</span>
                          </label>

                          {checked && (
                            <select
                              aria-label={`Role pro ${person.name}`}
                              value={role}
                              onChange={(e) => {
                                const next = new Map(draftPeople);
                                next.set(person.id, e.target.value as PersonItemRole);
                                setDraftPeople(next);
                              }}
                              className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-blue-600"
                            >
                              {PERSON_ITEM_ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {ITEM_ROLE_LABELS[r]}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingPeople(false)}
                      className="rounded border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      Zrušit
                    </button>
                    <button
                      type="button"
                      disabled={updateItemPeople.isPending}
                      onClick={() => void handleSavePeople()}
                      className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {updateItemPeople.isPending ? "Ukládám..." : "Uložit vlastníky"}
                    </button>
                  </div>
                </div>
              )}

              {/* Privacy switch */}
              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-200 bg-[#FAFAFA] px-3 py-2 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-zinc-800">
                  <Lock className="h-3.5 w-3.5 text-zinc-500" />
                  Soukromá položka (jen pro vlastníky)
                </span>
                <input
                  type="checkbox"
                  checked={item.is_private}
                  onChange={(e) =>
                    updateItem.mutate({
                      id: item.id,
                      input: { is_private: e.target.checked },
                    })
                  }
                  className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                />
              </label>

              {pendingSuggestion && (
                <div className="space-y-2 rounded-lg border border-zinc-200 bg-[#FAFAFA] px-3 py-2.5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 font-medium text-zinc-900">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                        <span>
                          Z dokladu rozpoznáno:{" "}
                          {[
                            pendingSuggestion.extraction.purchase_date
                              ? formatDateCz(
                                  pendingSuggestion.extraction.purchase_date,
                                )
                              : null,
                            pendingSuggestion.extraction.total_price !== null
                              ? formatPriceCz(
                                  pendingSuggestion.extraction.total_price,
                                  pendingSuggestion.extraction.currency ?? "CZK",
                                )
                              : null,
                            pendingSuggestion.extraction.warranty_valid_until
                              ? `Záruka do ${formatDateCz(
                                  pendingSuggestion.extraction.warranty_valid_until,
                                )}`
                              : null,
                            pendingSuggestion.extraction.detected_items[0]?.model ??
                              null,
                            !item.category_id && suggestedCategory
                              ? `Kategorie: ${suggestedCategory.name}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || pendingSuggestion.attachment.filename}
                        </span>
                      </div>

                      {pendingSuggestion.extraction.is_b2b_ico_purchase && (
                        <div className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          Nákup na IČO – ověř délku záruky
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={applyExtraction.isPending}
                        onClick={() =>
                          void handleDismissSuggestion(
                            pendingSuggestion.attachment.id,
                          )
                        }
                        className="rounded border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
                      >
                        Skrýt
                      </button>
                      <button
                        type="button"
                        disabled={applyExtraction.isPending}
                        onClick={() =>
                          void handleApplySuggestion(
                            pendingSuggestion.attachment,
                            pendingSuggestion.extraction,
                          )
                        }
                        className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        Použít
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* 2. Termíny a záruky */}
            <section className="space-y-2.5 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase">
                  <CalendarClock className="h-3.5 w-3.5" />
                  Termíny a záruky ({item.events.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setShowEventForm((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Přidat termín
                </button>
              </div>

              {showEventForm && (
                <form
                  onSubmit={handleAddEvent}
                  className="space-y-2 rounded-lg border border-zinc-200 bg-[#FAFAFA] p-3"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={evType}
                      onChange={(e) => setEvType(e.target.value as ItemEventType)}
                      className="h-8 rounded border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-blue-600"
                    >
                      {ITEM_EVENT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {EVENT_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={evValidUntil}
                      onChange={(e) => setEvValidUntil(e.target.value)}
                      required
                      className="h-8 rounded border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={evTitle}
                      onChange={(e) => setEvTitle(e.target.value)}
                      placeholder="Název termínu (např. Servisní prohlídka)"
                      required
                      className="h-8 flex-1 rounded border border-zinc-200 bg-white px-2.5 text-xs outline-none focus:border-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={createEvent.isPending}
                      className="rounded bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
                    >
                      Přidat
                    </button>
                  </div>
                </form>
              )}

              {item.events.length === 0 ? (
                <p className="text-xs text-zinc-500">Žádné evidované termíny.</p>
              ) : (
                <div className="divide-y divide-zinc-200 rounded-lg border border-zinc-200">
                  {item.events.map((ev) => {
                    const days = getDaysRemaining(ev.valid_until);
                    const isOverdue = !ev.is_resolved && days !== null && days < 0;
                    const isSoon =
                      !ev.is_resolved && days !== null && days >= 0 && days <= 30;
                    return (
                      <div
                        key={ev.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p
                            className={`font-medium ${
                              ev.is_resolved ? "text-zinc-400 line-through" : "text-zinc-900"
                            }`}
                          >
                            {ev.title}
                          </p>
                          <p className="text-zinc-500">
                            {EVENT_TYPE_LABELS[ev.type]} · do{" "}
                            {formatDateCz(ev.valid_until)}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {!ev.is_resolved ? (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                                isOverdue
                                  ? "border-red-200 bg-red-50 text-red-700"
                                  : isSoon
                                    ? "border-amber-200 bg-amber-50 text-amber-800"
                                    : "border-zinc-200 bg-zinc-50 text-zinc-600"
                              }`}
                            >
                              {formatCountdownCz(days)}
                            </span>
                          ) : (
                            <span className="text-[11px] text-zinc-400">Vyřízeno</span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              updateEvent.mutate({
                                eventId: ev.id,
                                input: { is_resolved: !ev.is_resolved },
                              })
                            }
                            title={ev.is_resolved ? "Znovu otevřít" : "Označit vyřízené"}
                            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 3. Dokumenty a fotky */}
            <section className="space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
                  Dokumenty a fotky ({item.attachments.length})
                </h3>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Typ nové přílohy"
                    value={uploadType}
                    onChange={(e) =>
                      setUploadType(e.target.value as AttachmentType)
                    }
                    className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs text-zinc-700 outline-none focus:border-blue-600"
                  >
                    {ATTACHMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {ATTACHMENT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={uploadProgress !== null}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nahrát
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>

              {/* Drag & Drop upload target */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => {
                  if (uploadProgress === null) fileInputRef.current?.click();
                }}
                className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs transition ${
                  isDragging
                    ? "border-blue-600 bg-blue-50/50 text-blue-700"
                    : "border-zinc-300 bg-[#FAFAFA] text-zinc-500 hover:border-zinc-400"
                }`}
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Přetáhněte fotku nebo PDF sem (obrázky se automaticky zmenší do WebP)
                </span>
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

              {uploadNotice && (
                <p
                  className={`rounded-md border px-2.5 py-1.5 text-xs ${
                    uploadNotice.kind === "error"
                      ? "border-red-200 bg-red-50 text-red-700"
                      : "border-zinc-200 bg-zinc-50 text-zinc-700"
                  }`}
                >
                  {uploadNotice.text}
                </p>
              )}

              {item.attachments.length === 0 ? (
                <p className="text-xs text-zinc-500">Zatím bez příloh.</p>
              ) : (
                <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
                  {item.attachments.map((att) => (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => onOpenAttachment(att.id)}
                      className="flex w-36 shrink-0 flex-col justify-between overflow-hidden rounded-lg border border-zinc-200 bg-[#FAFAFA] text-left transition hover:border-zinc-300 hover:bg-zinc-100/70"
                    >
                      {att.thumb_url ? (
                        <div className="relative h-20 w-full border-b border-zinc-200 bg-white">
                          <img
                            src={att.thumb_url}
                            alt={att.filename}
                            className="h-full w-full object-cover"
                          />
                          <span className="absolute top-1.5 left-1.5 rounded border border-zinc-200/80 bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-zinc-800">
                            {ATTACHMENT_TYPE_LABELS[att.type]}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-1 px-2.5 pt-2.5">
                          <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-zinc-700">
                            {ATTACHMENT_TYPE_LABELS[att.type]}
                          </span>
                          {att.mime_type.startsWith("image/") ? (
                            <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 text-zinc-400" />
                          )}
                        </div>
                      )}
                      <div className="p-2.5">
                        <p className="truncate text-xs font-medium text-zinc-900">
                          {att.filename}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                          {att.extracted_text
                            ? "OCR k dispozici"
                            : att.ocr_status === "pending"
                              ? "Čeká na OCR"
                              : formatFileSize(att.size_bytes)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 4. Vnořené vybavení */}
            <section className="space-y-2.5 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
                  Vnořené vybavení ({item.children.length})
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    const directOwners = item.people
                      .filter((p) => p.role === "owner")
                      .map((p) => p.person_id);
                    const ownerIds =
                      directOwners.length > 0
                        ? directOwners
                        : item.people[0]?.person_id
                          ? [item.people[0].person_id]
                          : [];
                    onOpenAddChild({
                      id: item.id,
                      name: item.name,
                      place_id: item.place_id,
                      category_id: item.category_id,
                      owner_person_ids: ownerIds,
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Přidat součást
                </button>
              </div>
              {item.children.length === 0 ? (
                <p className="text-xs text-zinc-500">Žádné vnořené položky.</p>
              ) : (
                <div className="divide-y divide-zinc-200 rounded-lg border border-zinc-200">
                  {item.children.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => onSelectItem(child.id)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-zinc-50"
                    >
                      <span className="font-medium text-zinc-900">
                        {child.name}
                      </span>
                      <span className="text-zinc-500">
                        {child.place_path ?? "Bez místa"}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 5. Parametry (custom_fields) a poznámka */}
            <section className="space-y-3 p-4 sm:p-5">
              <h3 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
                Parametry a poznámka
              </h3>

              {(item.serial_number ||
                customFieldEntries.length > 0 ||
                activeTemplateDraft !== null) && (
                <div className="overflow-hidden rounded-lg border border-zinc-200 divide-y divide-zinc-200">
                  {item.serial_number && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="font-medium text-zinc-500">S/N</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-medium text-zinc-900">
                          {item.serial_number}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyValue("sn", item.serial_number!)}
                          aria-label="Kopírovat S/N"
                          className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"
                        >
                          {copiedKey === "sn" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {customFieldEntries.map(([key, val]) => {
                    const strVal = String(val);
                    const tpl = templateMap.get(key);
                    const displayLabel = tpl?.label ?? key;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <span className="font-medium text-zinc-500">
                          {displayLabel}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium text-zinc-900">
                            {strVal}
                            {tpl?.unit ? (
                              <span className="ml-1 font-sans text-zinc-500">
                                {tpl.unit}
                              </span>
                            ) : null}
                          </span>
                          <button
                            type="button"
                            onClick={() => void copyValue(key, strVal)}
                            aria-label={`Kopírovat ${displayLabel}`}
                            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"
                          >
                            {copiedKey === key ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemoveCustomField(key)}
                            aria-label={`Odebrat ${displayLabel}`}
                            className="rounded p-1 text-zinc-300 hover:bg-zinc-100 hover:text-red-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {activeTemplateDraft && (
                    <form
                      onSubmit={handleSaveTemplateDraft}
                      className="flex flex-wrap items-center justify-between gap-2 bg-[#FAFAFA] px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-zinc-700">
                        {activeTemplateDraft.label}
                      </span>
                      <div className="flex flex-1 items-center justify-end gap-1.5">
                        <input
                          ref={templateInputRef}
                          type="text"
                          value={templateDraftVal}
                          onChange={(e) => setTemplateDraftVal(e.target.value)}
                          placeholder={activeTemplateDraft.placeholder ?? "Hodnota..."}
                          className="h-7 min-w-[120px] flex-1 max-w-[200px] rounded border border-zinc-300 bg-white px-2 text-xs outline-none focus:border-blue-600"
                        />
                        {activeTemplateDraft.unit && (
                          <span className="text-zinc-500">
                            {activeTemplateDraft.unit}
                          </span>
                        )}
                        <button
                          type="submit"
                          disabled={!templateDraftVal.trim() || updateItem.isPending}
                          className="rounded bg-blue-600 px-2 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                        >
                          Uložit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTemplateDraft(null);
                            setTemplateDraftVal("");
                          }}
                          aria-label="Zrušit šablonové pole"
                          className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {unfilledTemplates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {unfilledTemplates
                    .filter((tpl) => tpl.key !== activeTemplateDraft?.key)
                    .map((tpl) => (
                      <button
                        key={tpl.key}
                        type="button"
                        onClick={() => {
                          setActiveTemplateDraft(tpl);
                          setTemplateDraftVal("");
                          setTimeout(() => templateInputRef.current?.focus(), 20);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-[#FAFAFA] px-2 py-1 text-xs font-medium text-zinc-600 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{tpl.label}</span>
                      </button>
                    ))}
                </div>
              )}

              <form onSubmit={handleAddCustomField} className="flex gap-2">
                <input
                  type="text"
                  value={newParamKey}
                  onChange={(e) => setNewParamKey(e.target.value)}
                  placeholder="Klíč (např. barva)"
                  className="h-8 w-1/3 rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                />
                <input
                  type="text"
                  value={newParamVal}
                  onChange={(e) => setNewParamVal(e.target.value)}
                  placeholder="Hodnota"
                  className="h-8 flex-1 rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={!newParamKey.trim() || updateItem.isPending}
                  className="rounded-md border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                >
                  Přidat
                </button>
              </form>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-500">
                  Poznámka
                </label>
                <textarea
                  rows={2}
                  value={editingNote}
                  onChange={(e) => {
                    setEditingNote(e.target.value);
                    setNoteDirty(true);
                  }}
                  placeholder="Volitelná poznámka k položce..."
                  className="w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs text-zinc-800 outline-none focus:border-blue-600"
                />
                {noteDirty && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSaveNote()}
                      disabled={updateItem.isPending}
                      className="rounded-md bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800"
                    >
                      Uložit poznámku
                    </button>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
}

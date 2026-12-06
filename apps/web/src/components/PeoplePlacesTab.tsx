import {
  PERSON_PLACE_ROLES,
  type CategoryFieldTemplate,
  type CategoryWithCount,
  type PersonPlaceRole,
  type PersonWithCounts,
  type PlaceMemberInput,
  type PlaceTreeNode,
} from "@inventar/shared";
import {
  ChevronRight,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import type { Perspective } from "../lib/api.js";
import {
  PLACE_ROLE_LABELS,
  formatWarrantyDurationCz,
  getInitials,
} from "../lib/format.js";
import {
  useCreateCategoryMutation,
  useCreatePersonMutation,
  useCreatePlaceMutation,
  useDeleteCategoryMutation,
  useDeletePersonMutation,
  useDeletePlaceMutation,
  usePlacesTreeQuery,
  useUpdateCategoryMutation,
  useUpdatePlaceMembersMutation,
} from "../lib/queries.js";
import { CATEGORY_ICON_OPTIONS, CategoryIcon } from "./CategoryIcon.js";

interface PeoplePlacesTabProps {
  people: PersonWithCounts[];
  categories: CategoryWithCount[];
  perspective: Perspective;
  onJumpToPlace: (placeId: string, parentPlaceId: string | null) => void;
  onJumpToPerson: (personId: string) => void;
  onJumpToCategory: (categoryId: string) => void;
  onPersonDeleted?: (personId: string) => void;
  onCascadeItemsDeleted?: () => void;
}

export function PeoplePlacesTab({
  people,
  categories,
  perspective,
  onJumpToPlace,
  onJumpToPerson,
  onJumpToCategory,
  onPersonDeleted,
  onCascadeItemsDeleted,
}: PeoplePlacesTabProps) {
  const [subTab, setSubTab] = useState<"places" | "people" | "categories">("places");
  const { data: placeTree = [], isLoading } = usePlacesTreeQuery(perspective);

  const createPlace = useCreatePlaceMutation(perspective);
  const deletePlace = useDeletePlaceMutation();
  const updatePlaceMembers = useUpdatePlaceMembersMutation();
  const createPerson = useCreatePersonMutation();
  const deletePerson = useDeletePersonMutation();
  const createCategory = useCreateCategoryMutation();
  const updateCategory = useUpdateCategoryMutation();
  const deleteCategory = useDeleteCategoryMutation();

  // Add / delete place / subplace
  const [addingForParent, setAddingForParent] = useState<{
    id: string | null;
    name: string;
  } | null>(null);
  const [placeName, setPlaceName] = useState("");
  const [placeAddress, setPlaceAddress] = useState("");
  const [confirmDeletePlaceId, setConfirmDeletePlaceId] = useState<string | null>(
    null,
  );
  const [placeError, setPlaceError] = useState<string | null>(null);

  // Edit place members
  const [editingPlace, setEditingPlace] = useState<PlaceTreeNode | null>(null);
  const [draftMembers, setDraftMembers] = useState<Map<string, PersonPlaceRole>>(
    new Map(),
  );

  // Add / delete person
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [personName, setPersonName] = useState("");
  const [personNickname, setPersonNickname] = useState("");
  const [confirmDeletePersonId, setConfirmDeletePersonId] = useState<string | null>(
    null,
  );
  const [personError, setPersonError] = useState<string | null>(null);

  // Categories CRUD
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [catName, setCatName] = useState("");
  const [catIcon, setCatIcon] = useState("package");
  const [catWarrantyMonths, setCatWarrantyMonths] = useState("24");
  const [catTemplates, setCatTemplates] = useState<CategoryFieldTemplate[]>([]);
  const [catError, setCatError] = useState<string | null>(null);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);

  function openNewCategoryForm() {
    setEditingCategoryId(null);
    setCatName("");
    setCatIcon("package");
    setCatWarrantyMonths("24");
    setCatTemplates([]);
    setCatError(null);
    setShowCategoryForm(true);
  }

  function openEditCategoryForm(cat: CategoryWithCount) {
    setEditingCategoryId(cat.id);
    setCatName(cat.name);
    setCatIcon(cat.icon);
    setCatWarrantyMonths(String(cat.default_warranty_months));
    setCatTemplates(cat.field_templates.map((t) => ({ ...t })));
    setCatError(null);
    setShowCategoryForm(true);
  }

  async function handleSaveCategory(e: FormEvent) {
    e.preventDefault();
    if (!catName.trim()) {
      setCatError("Zadejte název kategorie.");
      return;
    }
    setCatError(null);

    const warrantyNum = Math.max(0, Math.min(240, Number(catWarrantyMonths) || 0));
    const cleanedTemplates: CategoryFieldTemplate[] = [];
    for (const tpl of catTemplates) {
      const label = tpl.label.trim();
      if (!label) continue;
      const key =
        tpl.key.trim() ||
        label
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "");
      if (!key) continue;
      cleanedTemplates.push({
        key,
        label,
        ...(tpl.placeholder?.trim() ? { placeholder: tpl.placeholder.trim() } : {}),
        ...(tpl.unit?.trim() ? { unit: tpl.unit.trim() } : {}),
      });
    }

    try {
      if (editingCategoryId) {
        await updateCategory.mutateAsync({
          id: editingCategoryId,
          input: {
            name: catName.trim(),
            icon: catIcon,
            default_warranty_months: warrantyNum,
            field_templates: cleanedTemplates,
          },
        });
      } else {
        await createCategory.mutateAsync({
          name: catName.trim(),
          icon: catIcon,
          default_warranty_months: warrantyNum,
          field_templates: cleanedTemplates,
          sort_order: 100,
        });
      }
      setShowCategoryForm(false);
      setEditingCategoryId(null);
    } catch (err) {
      setCatError(
        err instanceof Error ? err.message : "Kategorii se nepodařilo uložit.",
      );
    }
  }

  function openMembersEditor(node: PlaceTreeNode) {
    const map = new Map<string, PersonPlaceRole>();
    for (const m of node.members) {
      map.set(m.person_id, m.role);
    }
    setDraftMembers(map);
    setEditingPlace(node);
  }

  async function handleSaveMembers() {
    if (!editingPlace) return;
    const members: PlaceMemberInput[] = Array.from(draftMembers.entries()).map(
      ([person_id, role]) => ({ person_id, role }),
    );
    await updatePlaceMembers.mutateAsync({
      placeId: editingPlace.id,
      members,
    });
    setEditingPlace(null);
  }

  async function handleCreatePlace(e: FormEvent) {
    e.preventDefault();
    if (!placeName.trim() || !addingForParent) return;
    await createPlace.mutateAsync({
      parent_place_id: addingForParent.id,
      name: placeName.trim(),
      address: placeAddress.trim() || null,
    });
    setPlaceName("");
    setPlaceAddress("");
    setAddingForParent(null);
  }

  async function handleCreatePerson(e: FormEvent) {
    e.preventDefault();
    if (!personName.trim()) return;
    await createPerson.mutateAsync({
      name: personName.trim(),
      nickname: personNickname.trim() || null,
    });
    setPersonName("");
    setPersonNickname("");
    setShowAddPerson(false);
  }

  function countPlaceSubtreeStats(node: PlaceTreeNode): {
    subplaces: number;
    items: number;
  } {
    let subplaces = node.children.length;
    let items = node.item_count;
    for (const child of node.children) {
      const childStats = countPlaceSubtreeStats(child);
      subplaces += childStats.subplaces;
      items += childStats.items;
    }
    return { subplaces, items };
  }

  function renderPlaceNode(node: PlaceTreeNode, depth = 0) {
    const stats = countPlaceSubtreeStats(node);
    const isConfirmingDelete = confirmDeletePlaceId === node.id;

    return (
      <div key={node.id}>
        <div
          className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-50 ${
            depth > 0 ? "border-t border-zinc-200 bg-[#FAFAFA]/60 pl-9" : ""
          }`}
        >
          <button
            type="button"
            onClick={() => onJumpToPlace(node.id, node.parent_place_id)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-500">
              <MapPin className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-medium text-zinc-900">
                  {node.name}
                </span>
                <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
                  {node.item_count} pol.
                </span>
              </div>
              {node.address && (
                <p className="truncate text-xs text-zinc-500">{node.address}</p>
              )}
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {/* Assigned people */}
            {node.members.length > 0 ? (
              <div className="flex items-center -space-x-1.5">
                {node.members.map((m) => (
                  <span
                    key={m.person_id}
                    title={`${m.name} (${PLACE_ROLE_LABELS[m.role]})`}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-white bg-zinc-200 text-[10px] font-semibold text-zinc-800"
                  >
                    {getInitials(m.name)}
                  </span>
                ))}
              </div>
            ) : (
              <span className="text-[11px] text-zinc-400">Dědí oprávnění</span>
            )}

            <button
              type="button"
              onClick={() => openMembersEditor(node)}
              className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              Členové
            </button>

            <button
              type="button"
              onClick={() =>
                setAddingForParent({ id: node.id, name: node.name })
              }
              className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <Plus className="h-3 w-3" />
              Pod-místo
            </button>

            <button
              type="button"
              onClick={() => {
                setPlaceError(null);
                setConfirmDeletePlaceId(
                  isConfirmingDelete ? null : node.id,
                );
              }}
              aria-label={`Smazat místo ${node.name}`}
              title={`Smazat ${depth > 0 ? "pod-místo" : "místo"} ${node.name}`}
              className="rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-400 hover:border-red-200 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {isConfirmingDelete && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-[#FAFAFA] py-2.5 pr-4 text-xs ${
              depth > 0 ? "pl-9" : "pl-4"
            }`}
          >
            <span className="text-zinc-600">
              Smazat {depth > 0 ? "pod-místo" : "místo"}{" "}
              <strong className="font-medium text-zinc-900">{node.name}</strong>
              {stats.subplaces > 0 ? ` (vč. ${stats.subplaces} pod-míst)` : ""} — co
              s předměty ({stats.items})?
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={deletePlace.isPending}
                onClick={async () => {
                  setPlaceError(null);
                  try {
                    await deletePlace.mutateAsync({ id: node.id, items: "keep" });
                    setConfirmDeletePlaceId(null);
                  } catch (err) {
                    setPlaceError(
                      err instanceof Error
                        ? err.message
                        : "Místo se nepodařilo smazat.",
                    );
                    setConfirmDeletePlaceId(null);
                  }
                }}
                className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50"
              >
                Zachovat předměty
              </button>
              <button
                type="button"
                disabled={deletePlace.isPending}
                onClick={async () => {
                  setPlaceError(null);
                  try {
                    const res = await deletePlace.mutateAsync({
                      id: node.id,
                      items: "delete",
                    });
                    setConfirmDeletePlaceId(null);
                    if (res.deleted_items_count > 0) {
                      onCascadeItemsDeleted?.();
                    }
                  } catch (err) {
                    setPlaceError(
                      err instanceof Error
                        ? err.message
                        : "Místo se nepodařilo smazat.",
                    );
                    setConfirmDeletePlaceId(null);
                  }
                }}
                className="rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                Smazat vč. předmětů
              </button>
              <button
                type="button"
                disabled={deletePlace.isPending}
                onClick={() => setConfirmDeletePlaceId(null)}
                className="rounded border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
              >
                Zrušit
              </button>
            </div>
          </div>
        )}

        {node.children.length > 0 && (
          <div className="divide-y divide-zinc-200">
            {node.children.map((child) => renderPlaceNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {/* Sticky segmented header */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-[#FAFAFA]/95 px-4 py-3 backdrop-blur-xs sm:px-6">
        <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5">
          <button
            type="button"
            onClick={() => setSubTab("places")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              subTab === "places"
                ? "bg-zinc-900 text-white"
                : "text-zinc-600 hover:text-zinc-900"
            }`}
          >
            Místa
          </button>
          <button
            type="button"
            onClick={() => setSubTab("people")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              subTab === "people"
                ? "bg-zinc-900 text-white"
                : "text-zinc-600 hover:text-zinc-900"
            }`}
          >
            Lidé
          </button>
          <button
            type="button"
            onClick={() => setSubTab("categories")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              subTab === "categories"
                ? "bg-zinc-900 text-white"
                : "text-zinc-600 hover:text-zinc-900"
            }`}
          >
            Kategorie
          </button>
        </div>

        {subTab === "places" ? (
          <button
            type="button"
            onClick={() => setAddingForParent({ id: null, name: "Kořenové místo" })}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Přidat místo
          </button>
        ) : subTab === "people" ? (
          <button
            type="button"
            onClick={() => setShowAddPerson((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Přidat osobu
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              showCategoryForm ? setShowCategoryForm(false) : openNewCategoryForm()
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Přidat kategorii
          </button>
        )}
      </div>

      <div className="space-y-4 px-4 py-4 sm:px-6">
        {subTab === "places" && (
          <>
            {placeError && (
              <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {placeError}
              </p>
            )}

            {addingForParent && (
              <form
                onSubmit={handleCreatePlace}
                className="space-y-2.5 rounded-lg border border-zinc-200 bg-white p-3.5"
              >
                <div className="flex items-center justify-between text-xs font-medium text-zinc-700">
                  <span>
                    Nové místo{" "}
                    {addingForParent.id ? `pod: ${addingForParent.name}` : "(hlavní)"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddingForParent(null)}
                    className="text-zinc-400 hover:text-zinc-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    value={placeName}
                    onChange={(e) => setPlaceName(e.target.value)}
                    placeholder="Název místa (např. Garáž, Sklep)"
                    className="h-8 flex-1 min-w-[180px] rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                  />
                  <input
                    type="text"
                    value={placeAddress}
                    onChange={(e) => setPlaceAddress(e.target.value)}
                    placeholder="Adresa (volitelné)"
                    className="h-8 flex-1 min-w-[180px] rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={createPlace.isPending}
                    className="h-8 rounded-md bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    Uložit místo
                  </button>
                </div>
              </form>
            )}

            {isLoading && placeTree.length === 0 ? (
              <p className="text-xs text-zinc-500">Načítám místa...</p>
            ) : (
              <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-200">
                {placeTree.map((root) => renderPlaceNode(root))}
              </div>
            )}
          </>
        )}

        {subTab === "people" && (
          <>
            {showAddPerson && (
              <form
                onSubmit={handleCreatePerson}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-white p-3.5"
              >
                <input
                  type="text"
                  required
                  value={personName}
                  onChange={(e) => setPersonName(e.target.value)}
                  placeholder="Jméno (např. Babička)"
                  className="h-8 flex-1 min-w-[150px] rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                />
                <input
                  type="text"
                  value={personNickname}
                  onChange={(e) => setPersonNickname(e.target.value)}
                  placeholder="Přezdívka (volitelné)"
                  className="h-8 flex-1 min-w-[150px] rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={createPerson.isPending}
                  className="h-8 rounded-md bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
                >
                  Přidat osobu
                </button>
              </form>
            )}

            {personError && (
              <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {personError}
              </p>
            )}

            <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-200">
              {people.map((person) => {
                const isConfirmingDelete = confirmDeletePersonId === person.id;
                return (
                  <div key={person.id}>
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-50">
                      <button
                        type="button"
                        onClick={() => onJumpToPerson(person.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-zinc-100 text-xs font-semibold text-zinc-700">
                          {getInitials(person.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-zinc-900">
                              {person.name}
                            </span>
                            {person.nickname && (
                              <span className="text-xs text-zinc-500">
                                ({person.nickname})
                              </span>
                            )}
                            {person.auth_user_id ? (
                              <span className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                                <UserCheck className="h-3 w-3" />
                                Účet
                              </span>
                            ) : (
                              <span className="rounded border border-zinc-200 px-1.5 py-0.5 text-[10px] text-zinc-500">
                                Bez účtu
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            {person.places_count} míst · {person.direct_items_count} přímých položek
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={people.length <= 1}
                        title={
                          people.length <= 1
                            ? "Poslední osobu nelze smazat"
                            : `Smazat osobu ${person.name}`
                        }
                        aria-label={`Smazat osobu ${person.name}`}
                        onClick={() => {
                          setPersonError(null);
                          setConfirmDeletePersonId(
                            isConfirmingDelete ? null : person.id,
                          );
                        }}
                        className="rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-400 hover:border-red-200 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {isConfirmingDelete && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-[#FAFAFA] px-4 py-2.5 text-xs">
                        <span className="text-zinc-600">
                          Smazat osobu{" "}
                          <strong className="font-medium text-zinc-900">
                            {person.name}
                          </strong>{" "}
                          — co s jejími předměty ({person.direct_items_count})?
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletePerson.isPending}
                            onClick={async () => {
                              setPersonError(null);
                              try {
                                await deletePerson.mutateAsync({
                                  id: person.id,
                                  items: "keep",
                                });
                                setConfirmDeletePersonId(null);
                                onPersonDeleted?.(person.id);
                              } catch (err) {
                                setPersonError(
                                  err instanceof Error
                                    ? err.message
                                    : "Osobu se nepodařilo smazat.",
                                );
                                setConfirmDeletePersonId(null);
                              }
                            }}
                            className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50"
                          >
                            Zachovat předměty
                          </button>
                          <button
                            type="button"
                            disabled={deletePerson.isPending}
                            onClick={async () => {
                              setPersonError(null);
                              try {
                                const res = await deletePerson.mutateAsync({
                                  id: person.id,
                                  items: "delete",
                                });
                                setConfirmDeletePersonId(null);
                                onPersonDeleted?.(person.id);
                                if (res.deleted_items_count > 0) {
                                  onCascadeItemsDeleted?.();
                                }
                              } catch (err) {
                                setPersonError(
                                  err instanceof Error
                                    ? err.message
                                    : "Osobu se nepodařilo smazat.",
                                );
                                setConfirmDeletePersonId(null);
                              }
                            }}
                            className="rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            Smazat předměty
                          </button>
                          <button
                            type="button"
                            disabled={deletePerson.isPending}
                            onClick={() => setConfirmDeletePersonId(null)}
                            className="rounded border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
                          >
                            Zrušit
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {subTab === "categories" && (
          <>
            {showCategoryForm && (
              <form
                onSubmit={handleSaveCategory}
                className="space-y-3 rounded-lg border border-zinc-200 bg-white p-3.5"
              >
                <div className="flex items-center justify-between text-xs font-medium text-zinc-700">
                  <span>
                    {editingCategoryId ? "Upravit kategorii" : "Nová kategorie"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCategoryForm(false);
                      setEditingCategoryId(null);
                    }}
                    className="text-zinc-400 hover:text-zinc-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {catError && (
                  <p className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                    {catError}
                  </p>
                )}

                <div className="grid gap-2 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500">
                      Název *
                    </label>
                    <input
                      type="text"
                      required
                      value={catName}
                      onChange={(e) => setCatName(e.target.value)}
                      placeholder="např. Chytrá domácnost"
                      className="h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500">
                      Ikona
                    </label>
                    <div className="flex items-center gap-1.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-[#FAFAFA] text-zinc-600">
                        <CategoryIcon name={catIcon} className="h-4 w-4" />
                      </div>
                      <select
                        value={catIcon}
                        onChange={(e) => setCatIcon(e.target.value)}
                        aria-label="Ikona kategorie"
                        className="h-8 flex-1 rounded-md border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-blue-600"
                      >
                        {CATEGORY_ICON_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500">
                      Výchozí záruka (měsíce)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={catWarrantyMonths}
                      onChange={(e) => setCatWarrantyMonths(e.target.value)}
                      className="h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                {/* Field templates builder */}
                <div className="space-y-2 border-t border-zinc-200/80 pt-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-zinc-600">
                      Šablony polí pro rychlé doplnění ({catTemplates.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCatTemplates((prev) => [
                          ...prev,
                          { key: "", label: "", placeholder: "", unit: "" },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-[#FAFAFA] px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                    >
                      <Plus className="h-3 w-3" />
                      Přidat pole
                    </button>
                  </div>

                  {catTemplates.map((tpl, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_1fr_1fr_72px_auto]"
                    >
                      <input
                        type="text"
                        value={tpl.label}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCatTemplates((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, label: val } : row,
                            ),
                          );
                        }}
                        placeholder="Popisek (např. Protokol)"
                        className="h-7 rounded border border-zinc-200 px-2 text-xs outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        value={tpl.key}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCatTemplates((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, key: val } : row,
                            ),
                          );
                        }}
                        placeholder="Klíč (volitelné)"
                        className="h-7 rounded border border-zinc-200 px-2 font-mono text-xs outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        value={tpl.placeholder ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCatTemplates((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, placeholder: val } : row,
                            ),
                          );
                        }}
                        placeholder="Nápověda"
                        className="h-7 rounded border border-zinc-200 px-2 text-xs outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        value={tpl.unit ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCatTemplates((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, unit: val } : row,
                            ),
                          );
                        }}
                        placeholder="Jedn."
                        className="h-7 rounded border border-zinc-200 px-2 text-xs outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setCatTemplates((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Odebrat pole šablony"
                        className="flex h-7 w-7 items-center justify-center rounded border border-zinc-200 text-zinc-400 hover:text-red-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCategoryForm(false);
                      setEditingCategoryId(null);
                    }}
                    className="h-8 rounded-md border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    Zrušit
                  </button>
                  <button
                    type="submit"
                    disabled={createCategory.isPending || updateCategory.isPending}
                    className="h-8 rounded-md bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {createCategory.isPending || updateCategory.isPending
                      ? "Ukládám..."
                      : editingCategoryId
                        ? "Uložit změny"
                        : "Vytvořit kategorii"}
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-200">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-50"
                >
                  <button
                    type="button"
                    onClick={() => onJumpToCategory(cat.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-[#FAFAFA] text-zinc-600">
                      <CategoryIcon name={cat.icon} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-zinc-900">
                          {cat.name}
                        </span>
                        <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
                          {cat.item_count} pol.
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-zinc-500">
                        {[
                          cat.default_warranty_months > 0
                            ? `Záruka ${formatWarrantyDurationCz(cat.default_warranty_months)}`
                            : "Bez výchozí záruky",
                          cat.field_templates.length > 0
                            ? `Pole: ${cat.field_templates.map((t) => t.label).join(", ")}`
                            : "Bez šablon polí",
                        ].join(" · ")}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {confirmDeleteCatId === cat.id ? (
                      <>
                        <span className="text-[11px] text-zinc-500">
                          Položky zůstanou:
                        </span>
                        <button
                          type="button"
                          disabled={deleteCategory.isPending}
                          onClick={async () => {
                            await deleteCategory.mutateAsync(cat.id);
                            setConfirmDeleteCatId(null);
                          }}
                          className="rounded border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                        >
                          Smazat
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(null)}
                          className="rounded border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                        >
                          Ne
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditCategoryForm(cat)}
                          aria-label={`Upravit kategorii ${cat.name}`}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                        >
                          <Pencil className="h-3 w-3" />
                          Upravit
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(cat.id)}
                          aria-label={`Smazat kategorii ${cat.name}`}
                          className="rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-400 hover:border-red-200 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Modal for editing place members */}
      {editingPlace && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/30 sm:items-center sm:p-4"
          onClick={() => setEditingPlace(null)}
        >
          <div
            className="w-full max-w-md rounded-t-xl border border-zinc-200 bg-white sm:rounded-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-zinc-500" />
                <h3 className="text-sm font-semibold text-zinc-900">
                  Členové místa: {editingPlace.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingPlace(null)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-zinc-200 px-4">
              {people.map((person) => {
                const currentRole = draftMembers.get(person.id);
                const enabled = currentRole !== undefined;
                return (
                  <div
                    key={person.id}
                    className="flex items-center justify-between py-2.5 text-xs"
                  >
                    <label className="flex cursor-pointer items-center gap-2.5 font-medium text-zinc-800">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => {
                          const next = new Map(draftMembers);
                          if (e.target.checked) {
                            next.set(person.id, "member");
                          } else {
                            next.delete(person.id);
                          }
                          setDraftMembers(next);
                        }}
                        className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                      />
                      <span>{person.name}</span>
                    </label>

                    {enabled && (
                      <select
                        value={currentRole}
                        onChange={(e) => {
                          const next = new Map(draftMembers);
                          next.set(person.id, e.target.value as PersonPlaceRole);
                          setDraftMembers(next);
                        }}
                        className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-blue-600"
                      >
                        {PERSON_PLACE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {PLACE_ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-200 px-4 py-3">
              <button
                type="button"
                onClick={() => setEditingPlace(null)}
                className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
              >
                Zrušit
              </button>
              <button
                type="button"
                disabled={updatePlaceMembers.isPending}
                onClick={() => void handleSaveMembers()}
                className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                {updatePlaceMembers.isPending ? "Ukládám..." : "Uložit členy"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

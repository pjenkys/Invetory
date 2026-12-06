import type {
  CategoryWithCount,
  ItemListEntry,
  PersonWithCounts,
  PlaceSummary,
} from "@inventar/shared";
import {
  AlertCircle,
  FileText,
  Lock,
  Search,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { Perspective } from "../lib/api.js";
import { formatCountdownCz, pluralizeCz } from "../lib/format.js";
import { CategoryIcon } from "./CategoryIcon.js";

interface InventoryTabProps {
  people: PersonWithCounts[];
  places: PlaceSummary[];
  categories: CategoryWithCount[];
  items: ItemListEntry[];
  isLoading: boolean;
  error: string | null;
  perspective: Perspective;
  onChangePerspective: (next: Perspective) => void;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  selectedRootPlaceId: string;
  onSelectRootPlaceId: (placeId: string) => void;
  selectedSubplaceId: string;
  onSelectSubplaceId: (placeId: string) => void;
  selectedCategoryId: string;
  onSelectCategoryId: (categoryId: string) => void;
  withoutPlace: boolean;
  onToggleWithoutPlace: (val: boolean) => void;
  selectedItemId: string | null;
  onSelectItemId: (id: string) => void;
}

function renderSnippet(snippet: string) {
  const parts = snippet.split(/(<mark>.*?<\/mark>)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("<mark>") && part.endsWith("</mark>")) {
      return (
        <mark
          key={idx}
          className="rounded-xs bg-amber-200/70 px-0.5 font-medium text-zinc-900"
        >
          {part.slice(6, -7)}
        </mark>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function ItemThumbnail({ item }: { item: ItemListEntry }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (item.primary_thumb_url && !imgFailed) {
    return (
      <img
        src={item.primary_thumb_url}
        alt={item.name}
        onError={() => setImgFailed(true)}
        className="h-9 w-9 shrink-0 rounded-md border border-zinc-200 bg-zinc-50 object-cover"
      />
    );
  }

  if (!item.category && item.is_private) {
    return (
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-500">
        <Lock className="h-4 w-4" />
      </div>
    );
  }

  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-500">
      <CategoryIcon name={item.category?.icon} className="h-4 w-4" />
    </div>
  );
}

export function InventoryTab({
  people,
  places,
  categories,
  items,
  isLoading,
  error,
  perspective,
  onChangePerspective,
  searchQuery,
  onChangeSearchQuery,
  selectedRootPlaceId,
  onSelectRootPlaceId,
  selectedSubplaceId,
  onSelectSubplaceId,
  selectedCategoryId,
  onSelectCategoryId,
  withoutPlace,
  onToggleWithoutPlace,
  selectedItemId,
  onSelectItemId,
}: InventoryTabProps) {
  const rootPlaces = useMemo(
    () => places.filter((p) => p.parent_place_id === null),
    [places],
  );

  const subplaces = useMemo(() => {
    if (!selectedRootPlaceId) return [];
    return places.filter((p) => p.parent_place_id === selectedRootPlaceId);
  }, [places, selectedRootPlaceId]);

  const activeRootPlace = useMemo(
    () => rootPlaces.find((p) => p.id === selectedRootPlaceId) ?? null,
    [rootPlaces, selectedRootPlaceId],
  );

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === selectedCategoryId) ?? null,
    [categories, selectedCategoryId],
  );

  const chipCls = (active: boolean) =>
    `shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition whitespace-nowrap ${
      active
        ? "border-zinc-900 bg-zinc-900 text-white"
        : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50"
    }`;

  return (
    <div className="flex flex-col">
      {/* Sticky search & 2-row chip filter bar */}
      <div className="sticky top-0 z-20 border-b border-zinc-200 bg-[#FAFAFA]/95 px-4 pt-3 pb-2.5 backdrop-blur-xs sm:px-6">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="Hledat položku, model, S/N, SPZ nebo text v PDF..."
            aria-label="Hledat v inventáři"
            className="h-9 w-full rounded-lg border border-zinc-200 bg-white pr-8 pl-9 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearchQuery("")}
              aria-label="Vymazat vyhledávání"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-zinc-400 hover:text-zinc-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Row 1: Perspective + Root Places + Bez místa + Kategorie */}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 pb-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangePerspective("family")}
              className={chipCls(perspective === "family")}
            >
              Vše
            </button>
            {people.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() => onChangePerspective(person.id)}
                className={chipCls(perspective === person.id)}
              >
                {person.name}
              </button>
            ))}
          </div>

          <span className="hidden h-4 w-px shrink-0 bg-zinc-200 sm:inline-block" />

          <div className="flex flex-wrap items-center gap-1.5">
            {rootPlaces.map((place) => {
              const active = !withoutPlace && selectedRootPlaceId === place.id;
              return (
                <button
                  key={place.id}
                  type="button"
                  onClick={() => {
                    onToggleWithoutPlace(false);
                    if (selectedRootPlaceId === place.id) {
                      onSelectRootPlaceId("");
                      onSelectSubplaceId("");
                    } else {
                      onSelectRootPlaceId(place.id);
                      onSelectSubplaceId("");
                    }
                  }}
                  className={chipCls(active)}
                >
                  {place.name}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                const next = !withoutPlace;
                onToggleWithoutPlace(next);
                if (next) {
                  onSelectRootPlaceId("");
                  onSelectSubplaceId("");
                }
              }}
              className={chipCls(withoutPlace)}
            >
              Bez místa
            </button>
          </div>

          <span className="hidden h-4 w-px shrink-0 bg-zinc-200 sm:inline-block" />

          <div
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition ${
              selectedCategory
                ? "border-zinc-900 bg-zinc-900 text-white"
                : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50"
            }`}
          >
            <CategoryIcon
              name={selectedCategory?.icon}
              className={`h-3.5 w-3.5 shrink-0 ${
                selectedCategory ? "text-zinc-200" : "text-zinc-500"
              }`}
            />
            <select
              aria-label="Filtrovat podle kategorie"
              value={selectedCategoryId}
              onChange={(e) => onSelectCategoryId(e.target.value)}
              className="cursor-pointer bg-transparent text-xs font-medium outline-none"
            >
              <option value="" className="bg-white text-zinc-900">
                Kategorie: Vše ({selectedCategoryId ? categories.reduce((s, c) => s + c.item_count, 0) : items.length})
              </option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id} className="bg-white text-zinc-900">
                  {cat.name} ({cat.item_count})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Row 2: Contextual subplaces */}
        {!withoutPlace && activeRootPlace && subplaces.length > 0 && (
          <div className="no-scrollbar mt-1.5 flex items-center gap-1.5 overflow-x-auto border-t border-zinc-200/70 pt-1.5">
            <button
              type="button"
              onClick={() => onSelectSubplaceId("")}
              className={chipCls(selectedSubplaceId === "")}
            >
              Vše ({activeRootPlace.name})
            </button>
            {subplaces.map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() =>
                  onSelectSubplaceId(selectedSubplaceId === sub.id ? "" : sub.id)
                }
                className={chipCls(selectedSubplaceId === sub.id)}
              >
                {sub.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Items List */}
      <div className="px-4 py-3 sm:px-6">
        {error && (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {isLoading && items.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-200">
            {[1, 2, 3].map((n) => (
              <div key={n} className="flex items-center gap-3 px-3.5 py-3">
                <div className="h-9 w-9 animate-pulse rounded-md bg-zinc-100" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 w-44 animate-pulse rounded bg-zinc-100" />
                  <div className="h-3 w-32 animate-pulse rounded bg-zinc-100" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-10 text-center">
            <p className="text-sm font-medium text-zinc-700">
              Žádná položka neodpovídá zvolenému filtru.
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Zkuste změnit osobu, místo nebo vyhledávaný výraz.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-200">
            {items.map((item) => {
              const selected = item.id === selectedItemId;
              const deadline = item.next_deadline;
              const isOverdue = deadline?.is_overdue ?? false;
              const isSoon =
                deadline !== null &&
                !isOverdue &&
                deadline.days_remaining <= 60;

              const directOwner = item.visible_people.find(
                (p) => p.item_role === "owner",
              );

              const metaParts: string[] = [
                item.place_path ?? "Bez místa",
                ...(directOwner ? [directOwner.name] : []),
                ...(item.attachments_count > 0
                  ? [
                      pluralizeCz(
                        item.attachments_count,
                        "příloha",
                        "přílohy",
                        "příloh",
                      ),
                    ]
                  : []),
                ...(item.children_count > 0
                  ? [
                      pluralizeCz(
                        item.children_count,
                        "součást",
                        "součásti",
                        "součástí",
                      ),
                    ]
                  : []),
              ];

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectItemId(item.id)}
                  className={`flex w-full flex-col gap-2 px-3.5 py-2.5 text-left transition ${
                    selected
                      ? "bg-zinc-100/90"
                      : "bg-white hover:bg-zinc-50"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <ItemThumbnail item={item} />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-zinc-900">
                            {item.name}
                          </span>
                          {item.is_private && (
                            <span
                              title="Soukromá položka"
                              className="inline-flex shrink-0 items-center text-zinc-500"
                            >
                              <Lock className="h-3.5 w-3.5" />
                            </span>
                          )}
                          {item.needs_review && (
                            <span className="shrink-0 rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                              Doplnit
                            </span>
                          )}
                        </div>

                        {deadline && (isOverdue || isSoon) && (
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                              isOverdue
                                ? "border-red-200 bg-red-50 text-red-700"
                                : "border-amber-200 bg-amber-50 text-amber-800"
                            }`}
                          >
                            {formatCountdownCz(deadline.days_remaining)}
                          </span>
                        )}
                      </div>

                      <p className="mt-0.5 truncate text-xs text-zinc-500">
                        {metaParts.join(" · ")}
                      </p>
                    </div>
                  </div>

                  {item.match_snippet && (
                    <div className="ml-12 flex items-start gap-1.5 rounded border border-zinc-200 bg-[#FAFAFA] px-2.5 py-1.5 text-xs leading-snug text-zinc-600">
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <span>{renderSnippet(item.match_snippet)}</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

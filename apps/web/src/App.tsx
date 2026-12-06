import {
  Archive,
  CalendarClock,
  MapPin,
  Package,
  Plus,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AttachmentViewerModal } from "./components/AttachmentViewerModal.js";
import { DeadlinesTab } from "./components/DeadlinesTab.js";
import { InventoryTab } from "./components/InventoryTab.js";
import { ItemDetailDrawer } from "./components/ItemDetailDrawer.js";
import { PeoplePlacesTab } from "./components/PeoplePlacesTab.js";
import { QuickAddSheet, type QuickAddParentItem } from "./components/QuickAddSheet.js";
import type { Perspective } from "./lib/api.js";
import {
  useCategoriesQuery,
  useItemsQuery,
  usePeopleQuery,
  usePlacesFlatQuery,
  useUpcomingEventsQuery,
} from "./lib/queries.js";

type NavTab = "inventory" | "deadlines" | "places";

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("inventory");
  const [perspective, setPerspective] = useState<Perspective>("family");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRootPlaceId, setSelectedRootPlaceId] = useState("");
  const [selectedSubplaceId, setSelectedSubplaceId] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [withoutPlace, setWithoutPlace] = useState(false);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null);

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddParent, setQuickAddParent] =
    useState<QuickAddParentItem | null>(null);
  const [sharedDraft, setSharedDraft] = useState<{
    title?: string;
    text?: string;
  } | null>(null);

  // Support PWA share_target / ?quick-add=1 entry point
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("quick-add") === "1") {
      setSharedDraft({
        title: params.get("title") ?? undefined,
        text: params.get("text") ?? params.get("url") ?? undefined,
      });
      setQuickAddOpen(true);
    }
  }, []);

  const { data: people = [] } = usePeopleQuery();
  const { data: places = [] } = usePlacesFlatQuery(perspective);
  const { data: categories = [] } = useCategoriesQuery(perspective);

  useEffect(() => {
    if (
      perspective !== "family" &&
      people.length > 0 &&
      !people.some((p) => p.id === perspective)
    ) {
      setPerspective("family");
      setSelectedRootPlaceId("");
      setSelectedSubplaceId("");
      setWithoutPlace(false);
    }
  }, [perspective, people]);

  useEffect(() => {
    if (places.length === 0) return;
    if (selectedRootPlaceId && !places.some((p) => p.id === selectedRootPlaceId)) {
      setSelectedRootPlaceId("");
      setSelectedSubplaceId("");
    } else if (
      selectedSubplaceId &&
      !places.some((p) => p.id === selectedSubplaceId)
    ) {
      setSelectedSubplaceId("");
    }
  }, [places, selectedRootPlaceId, selectedSubplaceId]);

  const effectivePlaceId = selectedSubplaceId || selectedRootPlaceId || undefined;
  const itemsQuery = useItemsQuery({
    perspective,
    q: searchQuery.trim() || undefined,
    place_id: withoutPlace ? undefined : effectivePlaceId,
    category_id: selectedCategoryId || undefined,
    without_place: withoutPlace || undefined,
    include_subplaces: true,
  });

  const upcomingQuery = useUpcomingEventsQuery(perspective);
  const attentionCount = useMemo(
    () =>
      (upcomingQuery.data ?? []).filter(
        (ev) => (ev.days_remaining ?? 9999) <= 30,
      ).length,
    [upcomingQuery.data],
  );

  function openQuickAdd(parent?: QuickAddParentItem) {
    setQuickAddParent(parent ?? null);
    setSharedDraft(null);
    setQuickAddOpen(true);
  }

  function handlePerspectiveChange(next: Perspective) {
    setPerspective(next);
    setSelectedRootPlaceId("");
    setSelectedSubplaceId("");
    setWithoutPlace(false);
  }

  function handleJumpToPlace(placeId: string | null, parentPlaceId: string | null = null) {
    if (!placeId) {
      setWithoutPlace(true);
      setSelectedRootPlaceId("");
      setSelectedSubplaceId("");
    } else if (parentPlaceId) {
      setWithoutPlace(false);
      setSelectedRootPlaceId(parentPlaceId);
      setSelectedSubplaceId(placeId);
    } else {
      setWithoutPlace(false);
      setSelectedRootPlaceId(placeId);
      setSelectedSubplaceId("");
    }
    setActiveTab("inventory");
  }

  function handleJumpToPerson(personId: string) {
    handlePerspectiveChange(personId);
    setActiveTab("inventory");
  }

  function handleJumpToCategory(categoryId: string) {
    setSelectedCategoryId(categoryId);
    setWithoutPlace(false);
    setSelectedRootPlaceId("");
    setSelectedSubplaceId("");
    setActiveTab("inventory");
  }

  const navItems: Array<{
    key: NavTab;
    label: string;
    icon: typeof Package;
    badge?: number;
  }> = [
    { key: "inventory", label: "Inventář", icon: Package },
    {
      key: "deadlines",
      label: "Termíny",
      icon: CalendarClock,
      badge: attentionCount > 0 ? attentionCount : undefined,
    },
    { key: "places", label: "Lidé a Místa", icon: MapPin },
  ];

  return (
    <div className="flex h-screen flex-col bg-[#FAFAFA] text-zinc-900 md:flex-row">
      {/* Desktop slim sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-zinc-200 bg-white md:flex">
        <div className="flex h-13 items-center gap-2.5 border-b border-zinc-200 px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-zinc-900 text-white">
            <Archive className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-zinc-900">
            Inventář
          </span>
        </div>

        <div className="p-3">
          <button
            type="button"
            onClick={() => openQuickAdd()}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white transition hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            Nová položka
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 px-2">
          {navItems.map(({ key, label, icon: Icon, badge }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium transition ${
                  active
                    ? "bg-zinc-100 text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 text-zinc-500" />
                  {label}
                </span>
                {badge !== undefined && (
                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-zinc-200 px-4 py-3 text-[11px] text-zinc-400">
          Rodinný přehled majetku
        </div>
      </aside>

      {/* Main split content + optional desktop right drawer */}
      <div className="flex min-w-0 flex-1 overflow-hidden pb-14 md:pb-0">
        <main className="min-w-0 flex-1 overflow-y-auto">
          {activeTab === "inventory" && (
            <InventoryTab
              people={people}
              places={places}
              categories={categories}
              items={itemsQuery.data ?? []}
              isLoading={itemsQuery.isLoading}
              error={
                itemsQuery.error instanceof Error ? itemsQuery.error.message : null
              }
              perspective={perspective}
              onChangePerspective={handlePerspectiveChange}
              searchQuery={searchQuery}
              onChangeSearchQuery={setSearchQuery}
              selectedRootPlaceId={selectedRootPlaceId}
              onSelectRootPlaceId={setSelectedRootPlaceId}
              selectedSubplaceId={selectedSubplaceId}
              onSelectSubplaceId={setSelectedSubplaceId}
              selectedCategoryId={selectedCategoryId}
              onSelectCategoryId={setSelectedCategoryId}
              withoutPlace={withoutPlace}
              onToggleWithoutPlace={setWithoutPlace}
              selectedItemId={selectedItemId}
              onSelectItemId={(id) => setSelectedItemId(id)}
            />
          )}

          {activeTab === "deadlines" && (
            <DeadlinesTab
              people={people}
              perspective={perspective}
              onChangePerspective={handlePerspectiveChange}
              onOpenItem={(itemId) => {
                setSelectedItemId(itemId);
                setActiveTab("inventory");
              }}
              onOpenAttachment={(attId) => setPreviewAttachmentId(attId)}
            />
          )}

          {activeTab === "places" && (
            <PeoplePlacesTab
              people={people}
              categories={categories}
              perspective={perspective}
              onJumpToPlace={(placeId, parentId) =>
                handleJumpToPlace(placeId, parentId)
              }
              onJumpToPerson={handleJumpToPerson}
              onJumpToCategory={handleJumpToCategory}
              onPersonDeleted={(deletedId) => {
                if (perspective === deletedId) {
                  handlePerspectiveChange("family");
                }
              }}
              onCascadeItemsDeleted={() => setSelectedItemId(null)}
            />
          )}
        </main>

        {/* Right detail slide-over drawer on desktop / full screen on mobile */}
        {selectedItemId && activeTab === "inventory" && (
          <ItemDetailDrawer
            itemId={selectedItemId}
            perspective={perspective}
            places={places}
            people={people}
            categories={categories}
            onClose={() => setSelectedItemId(null)}
            onSelectItem={(id) => setSelectedItemId(id)}
            onClickPlace={(placeId) => {
              const matched = places.find((p) => p.id === placeId);
              handleJumpToPlace(placeId, matched?.parent_place_id ?? null);
            }}
            onOpenAddChild={(parent) => openQuickAdd(parent)}
            onOpenAttachment={(attId) => setPreviewAttachmentId(attId)}
          />
        )}
      </div>

      {/* Mobile floating + button */}
      <button
        type="button"
        onClick={() => openQuickAdd()}
        aria-label="Přidat položku"
        className="fixed right-4 bottom-18 z-30 flex h-12 w-12 items-center justify-center rounded-full border border-blue-700 bg-blue-600 text-white transition active:scale-95 md:hidden"
      >
        <Plus className="h-5 w-5" />
      </button>

      {/* Mobile bottom 3-tab bar */}
      <nav
        aria-label="Hlavní navigace"
        className="fixed inset-x-0 bottom-0 z-30 grid h-14 grid-cols-3 border-t border-zinc-200 bg-white md:hidden"
      >
        {navItems.map(({ key, label, icon: Icon, badge }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? "text-zinc-900" : "text-zinc-500"
              }`}
            >
              <div className="relative">
                <Icon className="h-4 w-4" />
                {badge !== undefined && (
                  <span className="absolute -top-1 -right-2.5 rounded-full bg-amber-600 px-1 text-[9px] font-bold text-white">
                    {badge}
                  </span>
                )}
              </div>
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Quick Add Sheet */}
      <QuickAddSheet
        open={quickAddOpen}
        perspective={perspective}
        people={people}
        places={places}
        categories={categories}
        defaultPlaceId={effectivePlaceId}
        defaultCategoryId={selectedCategoryId || undefined}
        parentItem={quickAddParent}
        sharedDraft={sharedDraft}
        onClose={() => setQuickAddOpen(false)}
        onCreatedAndOpenDetail={(created) => {
          setSelectedItemId(created.id);
          setActiveTab("inventory");
        }}
      />

      {/* Fullscreen Document / Attachment Viewer */}
      <AttachmentViewerModal
        attachmentId={previewAttachmentId}
        perspective={perspective}
        onClose={() => setPreviewAttachmentId(null)}
      />
    </div>
  );
}

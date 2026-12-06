import type {
  ApplyExtractionRequest,
  CategoryWithCount,
  CreateCategoryInput,
  CreateItemEventBody,
  CreateItemInput,
  CreatePersonInput,
  CreatePlaceInput,
  DeleteItemsMode,
  ItemDetail,
  ItemListEntry,
  ItemPersonInput,
  PersonWithCounts,
  PlaceMemberInput,
  PlaceSummary,
  RenewItemEventInput,
  UpcomingEvent,
  UpdateCategoryInput,
  UpdateItemEventInput,
  UpdateItemInput,
} from "@inventar/shared";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, type ListItemsParams, type Perspective } from "./api.js";

export const queryKeys = {
  people: ["people"] as const,
  placesFlat: (perspective: Perspective) => ["places", "flat", perspective] as const,
  placesTree: (perspective: Perspective) => ["places", "tree", perspective] as const,
  categories: (perspective: Perspective) => ["categories", perspective] as const,
  items: (params: ListItemsParams) => ["items", params] as const,
  itemDetail: (id: string, perspective: Perspective) =>
    ["item", id, perspective] as const,
  upcomingEvents: (perspective: Perspective) =>
    ["events", "upcoming", perspective] as const,
  attachment: (id: string, perspective: Perspective) =>
    ["attachment", id, perspective] as const,
};

export function usePeopleQuery() {
  return useQuery({
    queryKey: queryKeys.people,
    queryFn: () => api.getPeople().then((r) => r.people),
    staleTime: 60_000,
  });
}

export function usePlacesFlatQuery(perspective: Perspective) {
  return useQuery({
    queryKey: queryKeys.placesFlat(perspective),
    queryFn: () => api.getPlacesFlat(perspective).then((r) => r.places),
    staleTime: 30_000,
  });
}

export function usePlacesTreeQuery(perspective: Perspective) {
  return useQuery({
    queryKey: queryKeys.placesTree(perspective),
    queryFn: () => api.getPlacesTree(perspective).then((r) => r.places),
    staleTime: 30_000,
  });
}

export function useCategoriesQuery(perspective: Perspective) {
  return useQuery({
    queryKey: queryKeys.categories(perspective),
    queryFn: () => api.getCategories(perspective).then((r) => r.categories),
    staleTime: 30_000,
  });
}

export function useItemsQuery(params: ListItemsParams) {
  return useQuery({
    queryKey: queryKeys.items(params),
    queryFn: () => api.getItems(params).then((r) => r.items),
    staleTime: 15_000,
  });
}

export function useItemDetailQuery(
  id: string | null,
  perspective: Perspective,
) {
  return useQuery({
    queryKey: queryKeys.itemDetail(id ?? "", perspective),
    queryFn: () => api.getItemDetail(id!, perspective).then((r) => r.item),
    enabled: Boolean(id),
    staleTime: 15_000,
    refetchInterval: (query) => {
      const hasPending = query.state.data?.attachments.some(
        (att) => att.ocr_status === "uploading" || att.ocr_status === "pending",
      );
      return hasPending ? 1500 : false;
    },
  });
}

export function useUpcomingEventsQuery(perspective: Perspective) {
  return useQuery({
    queryKey: queryKeys.upcomingEvents(perspective),
    queryFn: () =>
      api.getUpcomingEvents({ perspective, days: 3650, include_overdue: true })
        .then((r) => r.events),
    staleTime: 15_000,
  });
}

export function useAttachmentQuery(
  id: string | null,
  perspective: Perspective,
) {
  return useQuery({
    queryKey: queryKeys.attachment(id ?? "", perspective),
    queryFn: () => api.getAttachment(id!, perspective).then((r) => r.attachment),
    enabled: Boolean(id),
  });
}

export function useCreateItemMutation(perspective: Perspective) {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateItemInput) =>
      api.createItem(perspective, input).then((r) => r.item),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: ["items"] });
      const previousLists = qc.getQueriesData<ItemListEntry[]>({
        queryKey: ["items"],
      });

      const places =
        qc.getQueryData<PlaceSummary[]>(queryKeys.placesFlat(perspective)) ?? [];
      const categories =
        qc.getQueryData<CategoryWithCount[]>(queryKeys.categories(perspective)) ?? [];
      const people = qc.getQueryData<PersonWithCounts[]>(queryKeys.people) ?? [];
      const matchedPlace = input.place_id
        ? places.find((p) => p.id === input.place_id)
        : undefined;
      const matchedCategory = input.category_id
        ? categories.find((c) => c.id === input.category_id)
        : undefined;

      const optimisticEntry: ItemListEntry = {
        id: `optimistic-${Date.now()}`,
        place_id: input.place_id ?? null,
        parent_item_id: input.parent_item_id ?? null,
        category_id: input.category_id ?? null,
        category: matchedCategory
          ? {
              id: matchedCategory.id,
              slug: matchedCategory.slug,
              name: matchedCategory.name,
              icon: matchedCategory.icon,
            }
          : null,
        name: input.name,
        manufacturer: input.manufacturer ?? null,
        model: input.model ?? null,
        serial_number: input.serial_number ?? null,
        purchased_at: input.purchased_at ?? null,
        purchase_price: input.purchase_price ?? null,
        currency: input.currency ?? "CZK",
        status: input.status ?? "active",
        is_private: input.is_private ?? false,
        needs_review: input.needs_review ?? false,
        custom_fields: input.custom_fields ?? {},
        note: input.note ?? null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        place_name: matchedPlace?.name ?? null,
        place_path: matchedPlace?.place_path ?? null,
        parent_item_name: null,
        attachments_count: 0,
        children_count: 0,
        next_deadline: input.initial_event?.valid_until
          ? {
              id: "optimistic-event",
              type: input.initial_event.type,
              title: input.initial_event.title,
              valid_until: input.initial_event.valid_until,
              days_remaining: 730,
              is_overdue: false,
            }
          : null,
        visible_people: (input.owner_person_ids ?? [])
          .map((pid) => people.find((p) => p.id === pid))
          .filter((p): p is PersonWithCounts => Boolean(p))
          .map((p) => ({
            person_id: p.id,
            name: p.name,
            nickname: p.nickname,
            item_role: "owner",
            place_role: null,
          })),
        match_snippet: null,
      };

      for (const [key, list] of previousLists) {
        if (!Array.isArray(list)) continue;
        const keyParams = key[1] as ListItemsParams | undefined;
        if (keyParams?.q) continue;
        if (keyParams?.place_id && keyParams.place_id !== input.place_id) continue;
        if (keyParams?.category_id && keyParams.category_id !== input.category_id) continue;
        if (keyParams?.without_place && input.place_id) continue;
        qc.setQueryData<ItemListEntry[]>(key, [optimisticEntry, ...list]);
      }

      return { previousLists };
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx) return;
      for (const [key, data] of ctx.previousLists) {
        qc.setQueryData(key, data);
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["places"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["categories"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["events"] });
      void qc.invalidateQueries({ queryKey: queryKeys.people, refetchType: "all" });
    },
  });
}

export function useUpdateItemMutation(perspective: Perspective) {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateItemInput }) =>
      api.updateItem(id, perspective, input).then((r) => r.item),
    onMutate: async ({ id, input }) => {
      await qc.cancelQueries({ queryKey: ["item", id] });
      await qc.cancelQueries({ queryKey: ["items"] });

      const previousDetail = qc.getQueryData<ItemDetail>(
        queryKeys.itemDetail(id, perspective),
      );
      const previousLists = qc.getQueriesData<ItemListEntry[]>({
        queryKey: ["items"],
      });

      if (previousDetail) {
        const places =
          qc.getQueryData<PlaceSummary[]>(queryKeys.placesFlat(perspective)) ?? [];
        const matchedPlace =
          input.place_id === null
            ? null
            : input.place_id !== undefined
              ? places.find((p) => p.id === input.place_id)
              : undefined;

        const categories =
          qc.getQueryData<CategoryWithCount[]>(queryKeys.categories(perspective)) ?? [];
        const matchedCat =
          input.category_id === null
            ? null
            : input.category_id !== undefined
              ? (() => {
                  const found = categories.find((c) => c.id === input.category_id);
                  return found
                    ? { id: found.id, slug: found.slug, name: found.name, icon: found.icon }
                    : previousDetail.category;
                })()
              : previousDetail.category;

        const mergedCustomFields =
          input.custom_fields !== undefined
            ? Object.fromEntries(
                Object.entries({
                  ...previousDetail.custom_fields,
                  ...input.custom_fields,
                }).filter(([, v]) => v !== null),
              )
            : previousDetail.custom_fields;

        qc.setQueryData<ItemDetail>(queryKeys.itemDetail(id, perspective), {
          ...previousDetail,
          ...input,
          ...(matchedPlace === null
            ? { place_name: null, place_path: null }
            : matchedPlace !== undefined
              ? {
                  place_name: matchedPlace.name,
                  place_path: matchedPlace.place_path,
                }
              : {}),
          category: matchedCat,
          custom_fields: mergedCustomFields,
        });
      }

      for (const [key, list] of previousLists) {
        if (!Array.isArray(list)) continue;
        const places =
          qc.getQueryData<PlaceSummary[]>(queryKeys.placesFlat(perspective)) ?? [];
        const categories =
          qc.getQueryData<CategoryWithCount[]>(queryKeys.categories(perspective)) ?? [];
        qc.setQueryData<ItemListEntry[]>(
          key,
          list.map((row) =>
            row.id === id
              ? {
                  ...row,
                  ...(input.name !== undefined ? { name: input.name } : {}),
                  ...(input.place_id !== undefined
                    ? (() => {
                        if (input.place_id === null) {
                          return { place_id: null, place_name: null, place_path: null };
                        }
                        const matchedPlace = places.find(
                          (p) => p.id === input.place_id,
                        );
                        return matchedPlace
                          ? {
                              place_id: input.place_id,
                              place_name: matchedPlace.name,
                              place_path: matchedPlace.place_path,
                            }
                          : { place_id: input.place_id };
                      })()
                    : {}),
                  ...(input.category_id !== undefined
                    ? {
                        category_id: input.category_id,
                        category:
                          input.category_id === null
                            ? null
                            : (() => {
                                const found = categories.find(
                                  (c) => c.id === input.category_id,
                                );
                                return found
                                  ? {
                                      id: found.id,
                                      slug: found.slug,
                                      name: found.name,
                                      icon: found.icon,
                                    }
                                  : row.category;
                              })(),
                      }
                    : {}),
                  ...(input.status !== undefined ? { status: input.status } : {}),
                  ...(input.is_private !== undefined
                    ? { is_private: input.is_private }
                    : {}),
                  ...(input.needs_review !== undefined
                    ? { needs_review: input.needs_review }
                    : {}),
                }
              : row,
          ),
        );
      }

      return { previousDetail, previousLists };
    },
    onError: (_err, vars, ctx) => {
      if (!ctx) return;
      if (ctx.previousDetail) {
        qc.setQueryData(
          queryKeys.itemDetail(vars.id, perspective),
          ctx.previousDetail,
        );
      }
      for (const [key, data] of ctx.previousLists) {
        qc.setQueryData(key, data);
      }
    },
    onSettled: (_data, _err, vars) => {
      void qc.invalidateQueries({ queryKey: ["item", vars.id] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["places"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["categories"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useDeleteItemMutation(perspective: Perspective) {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => api.deleteItem(id, perspective),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["items"] });
      const previousLists = qc.getQueriesData<ItemListEntry[]>({
        queryKey: ["items"],
      });
      for (const [key, list] of previousLists) {
        if (!Array.isArray(list)) continue;
        qc.setQueryData<ItemListEntry[]>(
          key,
          list.filter((item) => item.id !== id),
        );
      }
      return { previousLists };
    },
    onError: (_err, _id, ctx) => {
      if (!ctx) return;
      for (const [key, data] of ctx.previousLists) {
        qc.setQueryData(key, data);
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["places"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["categories"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["events"] });
      void qc.invalidateQueries({ queryKey: queryKeys.people, refetchType: "all" });
    },
  });
}

export function useCreateEventMutation(perspective: Perspective) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      itemId,
      input,
    }: {
      itemId: string;
      input: CreateItemEventBody;
    }) => api.createItemEvent(itemId, perspective, input).then((r) => r.event),
    onSettled: (_data, _err, vars) => {
      void qc.invalidateQueries({ queryKey: ["item", vars.itemId] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useUpdateEventMutation(perspective: Perspective) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      eventId,
      input,
    }: {
      eventId: string;
      input: UpdateItemEventInput;
    }) => api.updateEvent(eventId, perspective, input).then((r) => r.event),
    onMutate: async ({ eventId, input }) => {
      await qc.cancelQueries({ queryKey: ["events"] });
      const previous = qc.getQueriesData<UpcomingEvent[]>({
        queryKey: ["events"],
      });
      if (input.is_resolved === true) {
        for (const [key, list] of previous) {
          if (!Array.isArray(list)) continue;
          qc.setQueryData<UpcomingEvent[]>(
            key,
            list.filter((e) => e.id !== eventId),
          );
        }
      }
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx) return;
      for (const [key, data] of ctx.previous) {
        qc.setQueryData(key, data);
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["events"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["item"] });
    },
  });
}

export function useRenewEventMutation(perspective: Perspective) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      eventId,
      input,
    }: {
      eventId: string;
      input: RenewItemEventInput;
    }) => api.renewEvent(eventId, perspective, input),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["events"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["item"] });
    },
  });
}

export function useCreatePlaceMutation(perspective: Perspective) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePlaceInput) =>
      api.createPlace(perspective, input).then((r) => r.place),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["places"] });
      void qc.invalidateQueries({ queryKey: queryKeys.people });
    },
  });
}

export function useDeletePlaceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, items }: { id: string; items: DeleteItemsMode }) =>
      api.deletePlace(id, items),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["places"] });
      void qc.invalidateQueries({ queryKey: ["items"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["item"] });
      void qc.invalidateQueries({ queryKey: ["categories"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["events"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: queryKeys.people });
    },
  });
}

export function useUpdatePlaceMembersMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      placeId,
      members,
    }: {
      placeId: string;
      members: PlaceMemberInput[];
    }) => api.updatePlaceMembers(placeId, members),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["places"] });
      void qc.invalidateQueries({ queryKey: queryKeys.people });
      void qc.invalidateQueries({ queryKey: ["items"] });
    },
  });
}

export function useCreateCategoryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCategoryInput) =>
      api.createCategory(input).then((r) => r.category),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["categories"] });
    },
  });
}

export function useUpdateCategoryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCategoryInput }) =>
      api.updateCategory(id, input).then((r) => r.category),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["categories"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["item"] });
    },
  });
}

export function useDeleteCategoryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteCategory(id),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["categories"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["item"] });
    },
  });
}

export function useCreatePersonMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePersonInput) =>
      api.createPerson(input).then((r) => r.person),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.people });
    },
  });
}

export function useDeletePersonMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, items }: { id: string; items: DeleteItemsMode }) =>
      api.deletePerson(id, items),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.people });
      void qc.invalidateQueries({ queryKey: ["places"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["items"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["item"] });
      void qc.invalidateQueries({ queryKey: ["categories"], refetchType: "all" });
      void qc.invalidateQueries({ queryKey: ["events"], refetchType: "all" });
    },
  });
}

export function useUpdateItemPeopleMutation(perspective: Perspective) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      itemId,
      people,
    }: {
      itemId: string;
      people: ItemPersonInput[];
    }) => api.updateItemPeople(itemId, perspective, people),
    onSettled: (data, _err, vars) => {
      if (data?.item) {
        qc.setQueryData(
          queryKeys.itemDetail(vars.itemId, perspective),
          data.item,
        );
      }
      void qc.invalidateQueries({ queryKey: ["item", vars.itemId] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["events"] });
      void qc.invalidateQueries({ queryKey: ["categories"] });
      void qc.invalidateQueries({ queryKey: queryKeys.people });
    },
  });
}

export function useDeleteAttachmentMutation(perspective: Perspective) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteAttachment(id, perspective),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["item"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["categories"] });
      void qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useApplyExtractionMutation(perspective: Perspective) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      attachmentId,
      input,
    }: {
      attachmentId: string;
      input: Partial<ApplyExtractionRequest>;
    }) => api.applyExtraction(attachmentId, perspective, input),
    onSettled: (data) => {
      if (data?.item) {
        qc.setQueryData(
          queryKeys.itemDetail(data.item.id, perspective),
          data.item,
        );
      }
      void qc.invalidateQueries({ queryKey: ["item"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: ["categories"] });
      void qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

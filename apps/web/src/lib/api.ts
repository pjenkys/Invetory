import type {
  ApplyExtractionRequest,
  ApplyExtractionResponse,
  Attachment,
  AttachmentUrlsResponse,
  Category,
  CategoryWithCount,
  ConfirmAttachmentResponse,
  CreateCategoryInput,
  CreateItemEventBody,
  CreateItemInput,
  CreatePersonInput,
  CreatePlaceInput,
  DeleteItemsMode,
  ItemDetail,
  ItemEvent,
  ItemListEntry,
  ItemPersonInput,
  ItemPersonSummary,
  ItemStatus,
  Person,
  PersonWithCounts,
  PlaceMemberInput,
  PlaceMemberSummary,
  PlaceSummary,
  PlaceTreeNode,
  PresignAttachmentRequest,
  PresignAttachmentResponse,
  RenewItemEventInput,
  UpcomingEvent,
  UpdateCategoryInput,
  UpdateItemEventInput,
  UpdateItemInput,
  UpdatePlaceInput,
} from "@inventar/shared";

export type Perspective = "family" | string;

const API_BASE = "/api/v1";

function buildHeaders(
  perspective: Perspective,
  extraHeaders?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(extraHeaders ?? {}),
  };
  if (perspective === "family") {
    headers["X-Dev-Scope"] = "family";
  } else {
    headers["X-Dev-Person-Id"] = perspective;
  }
  return headers;
}

async function request<T>(
  path: string,
  options: RequestInit & { perspective?: Perspective } = {},
): Promise<T> {
  const { perspective = "family", ...init } = options;
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: buildHeaders(
      perspective,
      init.headers as Record<string, string> | undefined,
    ),
  });

  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error ?? `Chyba požadavku (${res.status})`);
  }

  return (await res.json()) as T;
}

function buildQuery(params: Record<string, string | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export interface ListItemsParams {
  perspective: Perspective;
  q?: string;
  place_id?: string;
  category_id?: string;
  without_place?: boolean;
  include_subplaces?: boolean;
  status?: ItemStatus;
  needs_review?: boolean;
}

export const api = {
  getPeople(): Promise<{ people: PersonWithCounts[] }> {
    return request("/people");
  },

  createPerson(input: CreatePersonInput): Promise<{ person: Person }> {
    return request("/people", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  deletePerson(
    id: string,
    items: DeleteItemsMode = "keep",
  ): Promise<{ deleted: boolean; id: string; deleted_items_count: number }> {
    return request(`/people/${id}${buildQuery({ items })}`, {
      method: "DELETE",
    });
  },

  getPlacesFlat(perspective: Perspective): Promise<{ places: PlaceSummary[] }> {
    const personId = perspective === "family" ? undefined : perspective;
    return request(
      `/places${buildQuery({ tree: false, person_id: personId })}`,
      { perspective },
    );
  },

  getPlacesTree(perspective: Perspective): Promise<{ places: PlaceTreeNode[] }> {
    return request(`/places${buildQuery({ tree: true })}`, { perspective });
  },

  createPlace(
    perspective: Perspective,
    input: CreatePlaceInput,
  ): Promise<{ place: PlaceSummary }> {
    return request("/places", {
      method: "POST",
      body: JSON.stringify(input),
      perspective,
    });
  },

  updatePlace(
    id: string,
    input: UpdatePlaceInput,
  ): Promise<{ place: PlaceSummary }> {
    return request(`/places/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deletePlace(
    id: string,
    items: DeleteItemsMode = "keep",
  ): Promise<{
    deleted: boolean;
    id: string;
    deleted_places_count: number;
    deleted_items_count: number;
  }> {
    return request(`/places/${id}${buildQuery({ items })}`, {
      method: "DELETE",
    });
  },

  updatePlaceMembers(
    placeId: string,
    members: PlaceMemberInput[],
  ): Promise<{ place_id: string; members: PlaceMemberSummary[] }> {
    return request(`/places/${placeId}/members`, {
      method: "PUT",
      body: JSON.stringify({ members }),
    });
  },

  getCategories(perspective: Perspective): Promise<{ categories: CategoryWithCount[] }> {
    const personId = perspective === "family" ? undefined : perspective;
    return request(
      `/categories${buildQuery({ person_id: personId })}`,
      { perspective },
    );
  },

  createCategory(input: CreateCategoryInput): Promise<{ category: Category }> {
    return request("/categories", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateCategory(
    id: string,
    input: UpdateCategoryInput,
  ): Promise<{ category: Category }> {
    return request(`/categories/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteCategory(id: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/categories/${id}`, {
      method: "DELETE",
    });
  },

  getItems(params: ListItemsParams): Promise<{ items: ItemListEntry[] }> {
    const { perspective, ...filters } = params;
    const personId = perspective === "family" ? undefined : perspective;
    return request(
      `/items${buildQuery({
        person_id: personId,
        q: filters.q,
        place_id: filters.place_id,
        category_id: filters.category_id,
        without_place: filters.without_place ? true : undefined,
        include_subplaces: filters.include_subplaces,
        status: filters.status,
        needs_review: filters.needs_review,
      })}`,
      { perspective },
    );
  },

  getItemDetail(id: string, perspective: Perspective): Promise<{ item: ItemDetail }> {
    return request(`/items/${id}`, { perspective });
  },

  createItem(
    perspective: Perspective,
    input: CreateItemInput,
  ): Promise<{ item: ItemDetail }> {
    return request("/items", {
      method: "POST",
      body: JSON.stringify(input),
      perspective,
    });
  },

  updateItem(
    id: string,
    perspective: Perspective,
    input: UpdateItemInput,
  ): Promise<{ item: ItemDetail }> {
    return request(`/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      perspective,
    });
  },

  deleteItem(
    id: string,
    perspective: Perspective,
  ): Promise<{ deleted: boolean; id: string }> {
    return request(`/items/${id}`, {
      method: "DELETE",
      perspective,
    });
  },

  updateItemPeople(
    itemId: string,
    perspective: Perspective,
    people: ItemPersonInput[],
  ): Promise<{
    item_id: string;
    people: ItemPersonSummary[];
    item: ItemDetail | null;
  }> {
    return request(`/items/${itemId}/people`, {
      method: "PUT",
      body: JSON.stringify({ people }),
      perspective,
    });
  },

  getUpcomingEvents(params: {
    perspective: Perspective;
    days?: number;
    include_overdue?: boolean;
  }): Promise<{ events: UpcomingEvent[] }> {
    const personId =
      params.perspective === "family" ? undefined : params.perspective;
    return request(
      `/events/upcoming${buildQuery({
        person_id: personId,
        days: params.days !== undefined ? String(params.days) : "3650",
        include_overdue: params.include_overdue ?? true,
      })}`,
      { perspective: params.perspective },
    );
  },

  createItemEvent(
    itemId: string,
    perspective: Perspective,
    input: CreateItemEventBody,
  ): Promise<{ event: ItemEvent }> {
    return request(`/items/${itemId}/events`, {
      method: "POST",
      body: JSON.stringify(input),
      perspective,
    });
  },

  updateEvent(
    eventId: string,
    perspective: Perspective,
    input: UpdateItemEventInput,
  ): Promise<{ event: ItemEvent }> {
    return request(`/events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      perspective,
    });
  },

  renewEvent(
    eventId: string,
    perspective: Perspective,
    input: RenewItemEventInput,
  ): Promise<{ previous_event: ItemEvent; renewed_event: ItemEvent }> {
    return request(`/events/${eventId}/renew`, {
      method: "POST",
      body: JSON.stringify(input),
      perspective,
    });
  },

  getAttachment(
    id: string,
    perspective: Perspective,
  ): Promise<{ attachment: Attachment & { item_name: string | null } }> {
    return request(`/attachments/${id}`, { perspective });
  },

  presignAttachment(
    perspective: Perspective,
    input: PresignAttachmentRequest,
  ): Promise<PresignAttachmentResponse> {
    return request("/attachments/presign", {
      method: "POST",
      body: JSON.stringify(input),
      perspective,
    });
  },

  confirmAttachment(
    id: string,
    perspective: Perspective,
  ): Promise<ConfirmAttachmentResponse> {
    return request(`/attachments/${id}/confirm`, {
      method: "POST",
      perspective,
    });
  },

  getAttachmentUrls(
    id: string,
    perspective: Perspective,
  ): Promise<AttachmentUrlsResponse> {
    return request(`/attachments/${id}/url`, { perspective });
  },

  deleteAttachment(
    id: string,
    perspective: Perspective,
  ): Promise<{ deleted: boolean; id: string }> {
    return request(`/attachments/${id}`, {
      method: "DELETE",
      perspective,
    });
  },

  applyExtraction(
    id: string,
    perspective: Perspective,
    input: Partial<ApplyExtractionRequest>,
  ): Promise<ApplyExtractionResponse> {
    return request(`/attachments/${id}/apply-extraction`, {
      method: "POST",
      body: JSON.stringify(input),
      perspective,
    });
  },
};

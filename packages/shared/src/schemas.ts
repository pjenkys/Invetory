import { z } from "zod";

export const ITEM_STATUSES = [
  "active",
  "lent",
  "sold",
  "disposed",
  "in_service",
] as const;
export const ItemStatusSchema = z.enum(ITEM_STATUSES);
export type ItemStatus = z.infer<typeof ItemStatusSchema>;

export const ITEM_EVENT_TYPES = [
  "warranty",
  "extended_warranty",
  "service",
  "inspection",
  "insurance",
  "claim",
  "other",
] as const;
export const ItemEventTypeSchema = z.enum(ITEM_EVENT_TYPES);
export type ItemEventType = z.infer<typeof ItemEventTypeSchema>;

export const ATTACHMENT_TYPES = [
  "receipt",
  "warranty",
  "manual",
  "screenshot",
  "photo",
  "contract",
  "other",
] as const;
export const AttachmentTypeSchema = z.enum(ATTACHMENT_TYPES);
export type AttachmentType = z.infer<typeof AttachmentTypeSchema>;

export const OCR_STATUSES = [
  "uploading",
  "pending",
  "done",
  "failed",
  "skipped",
] as const;
export const OcrStatusSchema = z.enum(OCR_STATUSES);
export type OcrStatus = z.infer<typeof OcrStatusSchema>;

export const EXTRACTION_STATES = ["pending", "applied", "dismissed"] as const;
export const ExtractionStateSchema = z.enum(EXTRACTION_STATES);
export type ExtractionState = z.infer<typeof ExtractionStateSchema>;

export const AiDetectedItemSchema = z.object({
  name: z.string(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serial_number: z.string().nullable(),
  price: z.number().nullable(),
});
export type AiDetectedItem = z.infer<typeof AiDetectedItemSchema>;

export const AiExtractionResultSchema = z.object({
  vendor: z.string().nullable(),
  purchase_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  total_price: z.number().nullable(),
  currency: z.string().nullable(),
  is_b2b_ico_purchase: z.boolean(),
  detected_items: z.array(AiDetectedItemSchema),
  warranty_months: z.number().int().nullable(),
  extended_warranty_months: z.number().int().nullable(),
  warranty_valid_until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  confidence: z.number().min(0).max(1),
  raw_ocr_text: z.string(),
  warranty_note: z.string().nullable().optional(),
  is_statutory_warranty_estimate: z.boolean().optional(),
  suggested_category_slug: z.string().nullable().optional(),
});
export type AiExtractionResult = z.infer<typeof AiExtractionResultSchema>;

export const PERSON_PLACE_ROLES = [
  "owner",
  "resident",
  "member",
  "viewer",
] as const;
export const PersonPlaceRoleSchema = z.enum(PERSON_PLACE_ROLES);
export type PersonPlaceRole = z.infer<typeof PersonPlaceRoleSchema>;

export const PERSON_ITEM_ROLES = [
  "owner",
  "primary_user",
  "borrower",
] as const;
export const PersonItemRoleSchema = z.enum(PERSON_ITEM_ROLES);
export type PersonItemRole = z.infer<typeof PersonItemRoleSchema>;

const UuidSchema = z.string().uuid();
const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Očekáváno datum YYYY-MM-DD");
const CurrencySchema = z.string().trim().length(3).transform((val) => val.toUpperCase());
const Sha256Schema = z.string().regex(/^[0-9a-fA-F]{64}$/, "Očekáván 64znakový SHA-256 hex řetězec");

const QueryBooleanSchema = (defaultValue: boolean) =>
  z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((val) => {
      if (val === undefined) return defaultValue;
      if (typeof val === "boolean") return val;
      return val === "true" || val === "1";
    });

const OptionalQueryBooleanSchema = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((val) =>
    typeof val === "boolean" ? val : val === "true" || val === "1",
  )
  .optional();

// 1. People
export const PersonSchema = z.object({
  id: UuidSchema,
  name: z.string().min(1),
  nickname: z.string().nullable(),
  email: z.string().email().nullable(),
  auth_user_id: UuidSchema.nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Person = z.infer<typeof PersonSchema>;

export const PersonWithCountsSchema = PersonSchema.extend({
  places_count: z.number().int().nonnegative(),
  direct_items_count: z.number().int().nonnegative(),
});
export type PersonWithCounts = z.infer<typeof PersonWithCountsSchema>;

export const CreatePersonSchema = z.object({
  name: z.string().trim().min(1).max(150),
  nickname: z.string().trim().max(100).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  auth_user_id: UuidSchema.nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
});
export type CreatePersonInput = z.infer<typeof CreatePersonSchema>;

export const UpdatePersonSchema = CreatePersonSchema.partial();
export type UpdatePersonInput = z.infer<typeof UpdatePersonSchema>;

// 2. Places
export const PlaceSchema = z.object({
  id: UuidSchema,
  parent_place_id: UuidSchema.nullable(),
  name: z.string().min(1),
  address: z.string().nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Place = z.infer<typeof PlaceSchema>;

export const PlaceMemberInputSchema = z.object({
  person_id: UuidSchema,
  role: PersonPlaceRoleSchema,
});
export type PlaceMemberInput = z.infer<typeof PlaceMemberInputSchema>;

export const CreatePlaceSchema = z.object({
  parent_place_id: UuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(200),
  address: z.string().trim().max(500).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  members: z.array(PlaceMemberInputSchema).optional(),
});
export type CreatePlaceInput = z.infer<typeof CreatePlaceSchema>;

export const UpdatePlaceSchema = z.object({
  parent_place_id: UuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(200).optional(),
  address: z.string().trim().max(500).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
});
export type UpdatePlaceInput = z.infer<typeof UpdatePlaceSchema>;

export const UpdatePlaceMembersSchema = z.object({
  members: z
    .array(PlaceMemberInputSchema)
    .refine(
      (members) => new Set(members.map((m) => m.person_id)).size === members.length,
      "Seznam členů místa nesmí obsahovat duplicitní person_id.",
    ),
});
export type UpdatePlaceMembersInput = z.infer<typeof UpdatePlaceMembersSchema>;

export const ItemPersonInputSchema = z.object({
  person_id: UuidSchema,
  role: PersonItemRoleSchema,
});
export type ItemPersonInput = z.infer<typeof ItemPersonInputSchema>;

export const UpdateItemPeopleSchema = z.object({
  people: z
    .array(ItemPersonInputSchema)
    .refine(
      (people) => new Set(people.map((p) => p.person_id)).size === people.length,
      "Seznam osob u položky nesmí obsahovat duplicitní person_id.",
    ),
});
export type UpdateItemPeopleInput = z.infer<typeof UpdateItemPeopleSchema>;

export const DELETE_ITEMS_MODES = ["keep", "delete"] as const;
export const DeleteItemsModeSchema = z.enum(DELETE_ITEMS_MODES);
export type DeleteItemsMode = z.infer<typeof DeleteItemsModeSchema>;

export const DeleteCascadeQuerySchema = z.object({
  items: DeleteItemsModeSchema.optional().default("keep"),
});
export type DeleteCascadeQuery = z.infer<typeof DeleteCascadeQuerySchema>;

export const PlacesQuerySchema = z.object({
  tree: QueryBooleanSchema(false),
  person_id: UuidSchema.optional(),
});
export type PlacesQuery = z.infer<typeof PlacesQuerySchema>;

// 2b. Categories
export const CategoryFieldTemplateSchema = z.object({
  key: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  placeholder: z.string().trim().max(120).optional(),
  unit: z.string().trim().max(24).optional(),
});
export type CategoryFieldTemplate = z.infer<typeof CategoryFieldTemplateSchema>;

export const CategorySchema = z.object({
  id: UuidSchema,
  slug: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  icon: z.string().trim().min(1).max(64),
  default_warranty_months: z.number().int().nonnegative(),
  field_templates: z.array(CategoryFieldTemplateSchema),
  sort_order: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Category = z.infer<typeof CategorySchema>;

export const CategoryWithCountSchema = CategorySchema.extend({
  item_count: z.number().int().nonnegative(),
});
export type CategoryWithCount = z.infer<typeof CategoryWithCountSchema>;

export const CategoryRefSchema = z.object({
  id: UuidSchema,
  slug: z.string(),
  name: z.string(),
  icon: z.string(),
});
export type CategoryRef = z.infer<typeof CategoryRefSchema>;

export const CreateCategorySchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_]+$/, "Slug smí obsahovat jen malá písmena, čísla a podtržítka.")
    .optional(),
  name: z.string().trim().min(1).max(120),
  icon: z.string().trim().min(1).max(64).optional().default("package"),
  default_warranty_months: z.number().int().min(0).max(240).optional().default(24),
  field_templates: z.array(CategoryFieldTemplateSchema).optional().default([]),
  sort_order: z.number().int().min(0).max(10000).optional().default(100),
});
export type CreateCategoryInput = z.infer<typeof CreateCategorySchema>;

export const UpdateCategorySchema = CreateCategorySchema.partial();
export type UpdateCategoryInput = z.infer<typeof UpdateCategorySchema>;

// 3. Items & Events
export const CustomFieldsSchema = z.record(z.string(), z.unknown());
export type CustomFields = z.infer<typeof CustomFieldsSchema>;

export const ItemSchema = z.object({
  id: UuidSchema,
  place_id: UuidSchema.nullable(),
  parent_item_id: UuidSchema.nullable(),
  category_id: UuidSchema.nullable(),
  name: z.string().min(1),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serial_number: z.string().nullable(),
  purchased_at: IsoDateSchema.nullable(),
  purchase_price: z.number().nullable(),
  currency: z.string().length(3),
  status: ItemStatusSchema,
  is_private: z.boolean(),
  needs_review: z.boolean(),
  custom_fields: CustomFieldsSchema,
  note: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Item = z.infer<typeof ItemSchema>;

export const ItemEventSchema = z.object({
  id: UuidSchema,
  item_id: UuidSchema,
  type: ItemEventTypeSchema,
  title: z.string().min(1),
  starts_at: IsoDateSchema.nullable(),
  valid_until: IsoDateSchema.nullable(),
  notify_days_before: z.number().int(),
  is_resolved: z.boolean(),
  cost: z.number().nullable(),
  currency: z.string().length(3).nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
});
export type ItemEvent = z.infer<typeof ItemEventSchema>;

export const CreateItemEventBodySchema = z.object({
  type: ItemEventTypeSchema,
  title: z.string().trim().min(1).max(255),
  starts_at: IsoDateSchema.nullable().optional(),
  valid_until: IsoDateSchema.nullable().optional(),
  notify_days_before: z.number().int().min(0).max(3650).optional().default(30),
  is_resolved: z.boolean().optional().default(false),
  cost: z.number().nonnegative().nullable().optional(),
  currency: CurrencySchema.nullable().optional().default("CZK"),
  note: z.string().trim().max(2000).nullable().optional(),
});
export type CreateItemEventBody = z.infer<typeof CreateItemEventBodySchema>;

export const CreateItemEventSchema = CreateItemEventBodySchema.extend({
  item_id: UuidSchema,
});
export type CreateItemEventInput = z.infer<typeof CreateItemEventSchema>;

export const UpdateItemEventSchema = CreateItemEventBodySchema.partial();
export type UpdateItemEventInput = z.infer<typeof UpdateItemEventSchema>;

export const RenewItemEventSchema = z.object({
  valid_until: IsoDateSchema,
  starts_at: IsoDateSchema.nullable().optional(),
  title: z.string().trim().min(1).max(255).optional(),
  type: ItemEventTypeSchema.optional(),
  notify_days_before: z.number().int().min(0).max(3650).optional(),
  cost: z.number().nonnegative().nullable().optional(),
  currency: CurrencySchema.nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
});
export type RenewItemEventInput = z.infer<typeof RenewItemEventSchema>;

export const CreateItemSchema = z.object({
  place_id: UuidSchema.nullable().optional(),
  parent_item_id: UuidSchema.nullable().optional(),
  category_id: UuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(255),
  manufacturer: z.string().trim().max(120).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  serial_number: z.string().trim().max(120).nullable().optional(),
  purchased_at: IsoDateSchema.nullable().optional(),
  purchase_price: z.number().nonnegative().nullable().optional(),
  currency: CurrencySchema.optional().default("CZK"),
  status: ItemStatusSchema.optional().default("active"),
  is_private: z.boolean().optional().default(false),
  needs_review: z.boolean().optional().default(false),
  custom_fields: CustomFieldsSchema.optional().default({}),
  note: z.string().trim().max(4000).nullable().optional(),
  owner_person_ids: z.array(UuidSchema).optional(),
  initial_event: CreateItemEventBodySchema.optional(),
});
export type CreateItemInput = z.infer<typeof CreateItemSchema>;

export const UpdateItemSchema = z.object({
  place_id: UuidSchema.nullable().optional(),
  parent_item_id: UuidSchema.nullable().optional(),
  category_id: UuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(255).optional(),
  manufacturer: z.string().trim().max(120).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  serial_number: z.string().trim().max(120).nullable().optional(),
  purchased_at: IsoDateSchema.nullable().optional(),
  purchase_price: z.number().nonnegative().nullable().optional(),
  currency: CurrencySchema.optional(),
  status: ItemStatusSchema.optional(),
  is_private: z.boolean().optional(),
  needs_review: z.boolean().optional(),
  custom_fields: CustomFieldsSchema.optional(),
  note: z.string().trim().max(4000).nullable().optional(),
});
export type UpdateItemInput = z.infer<typeof UpdateItemSchema>;

export const ALLOWED_ATTACHMENT_IMAGE_MIMES = [
  "image/webp",
  "image/jpeg",
  "image/png",
] as const;
export const ALLOWED_ATTACHMENT_MIMES = [
  ...ALLOWED_ATTACHMENT_IMAGE_MIMES,
  "application/pdf",
] as const;
export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_SIZE_BYTES = 25 * 1024 * 1024;

// 5. Attachments
export const AttachmentSchema = z.object({
  id: UuidSchema,
  item_id: UuidSchema.nullable(),
  event_id: UuidSchema.nullable(),
  place_id: UuidSchema.nullable(),
  type: AttachmentTypeSchema,
  filename: z.string().min(1),
  mime_type: z.string().min(1),
  size_bytes: z.number().int().nonnegative(),
  sha256: Sha256Schema.nullable(),
  storage_key: z.string().min(1),
  thumb_key: z.string().nullable(),
  thumb_url: z.string().nullable().optional(),
  extracted_text: z.string().nullable(),
  ai_extraction: CustomFieldsSchema.nullable(),
  ocr_status: OcrStatusSchema,
  extraction_state: ExtractionStateSchema.optional().default("pending"),
  created_at: z.string(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

export const ApplyExtractionFieldsSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  category_id: UuidSchema.nullable().optional(),
  purchased_at: IsoDateSchema.nullable().optional(),
  purchase_price: z.number().nonnegative().nullable().optional(),
  currency: CurrencySchema.optional(),
  manufacturer: z.string().trim().max(120).nullable().optional(),
  model: z.string().trim().max(120).nullable().optional(),
  serial_number: z.string().trim().max(120).nullable().optional(),
});
export type ApplyExtractionFields = z.infer<typeof ApplyExtractionFieldsSchema>;

export const ApplyExtractionRequestSchema = z.object({
  dismiss: z.boolean().optional().default(false),
  fields: ApplyExtractionFieldsSchema.optional(),
  apply_suggested_category: z.boolean().optional().default(true),
  create_warranty_event: z.boolean().optional().default(false),
  warranty_title: z.string().trim().min(1).max(255).optional(),
  warranty_starts_at: IsoDateSchema.nullable().optional(),
  warranty_valid_until: IsoDateSchema.nullable().optional(),
  create_extended_warranty_event: z.boolean().optional().default(false),
  extended_warranty_valid_until: IsoDateSchema.nullable().optional(),
  clear_needs_review: z.boolean().optional().default(true),
});
export type ApplyExtractionRequest = z.infer<typeof ApplyExtractionRequestSchema>;

export interface ApplyExtractionResponse {
  attachment: Attachment;
  item: ItemDetail;
  created_events: ItemEvent[];
}

export const PresignAttachmentRequestSchema = z
  .object({
    item_id: UuidSchema,
    event_id: UuidSchema.nullable().optional(),
    type: AttachmentTypeSchema.optional().default("photo"),
    filename: z.string().trim().min(1).max(255),
    mime_type: z.enum(ALLOWED_ATTACHMENT_MIMES),
    size_bytes: z.number().int().positive(),
    sha256: Sha256Schema.transform((v) => v.toLowerCase()),
    thumb_size_bytes: z.number().int().positive().max(2 * 1024 * 1024).optional(),
    thumb_sha256: Sha256Schema.transform((v) => v.toLowerCase()).optional(),
  })
  .superRefine((data, ctx) => {
    const isPdf = data.mime_type === "application/pdf";
    const maxBytes = isPdf ? MAX_PDF_SIZE_BYTES : MAX_IMAGE_SIZE_BYTES;
    if (data.size_bytes > maxBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["size_bytes"],
        message: isPdf
          ? "PDF soubor nesmí být větší než 25 MB."
          : "Obrázek nesmí být větší než 10 MB.",
      });
    }

    if (
      (data.thumb_size_bytes !== undefined && data.thumb_sha256 === undefined) ||
      (data.thumb_size_bytes === undefined && data.thumb_sha256 !== undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["thumb_size_bytes"],
        message: "thumb_size_bytes a thumb_sha256 musí být zadány společně.",
      });
    }
  });
export type PresignAttachmentRequest = z.infer<typeof PresignAttachmentRequestSchema>;

export type PresignAttachmentResponse =
  | {
      duplicate: true;
      attachmentId: string;
      attachment: Attachment;
    }
  | {
      duplicate: false;
      attachmentId: string;
      storageKey: string;
      thumbKey: string | null;
      uploadUrl: string;
      requiredHeaders: Record<string, string>;
      thumbUploadUrl: string | null;
      thumbRequiredHeaders: Record<string, string> | null;
      expiresAt: string;
    };

export interface ConfirmAttachmentResponse {
  attachment: Attachment;
  queued: boolean;
}

export interface AttachmentUrlsResponse {
  downloadUrl: string;
  thumbUrl: string | null;
  expiresAt: string;
}

export const CreateAttachmentSchema = z
  .object({
    item_id: UuidSchema.nullable().optional(),
    event_id: UuidSchema.nullable().optional(),
    place_id: UuidSchema.nullable().optional(),
    type: AttachmentTypeSchema,
    filename: z.string().trim().min(1).max(255),
    mime_type: z.string().trim().min(1).max(150),
    size_bytes: z.number().int().nonnegative(),
    sha256: Sha256Schema.nullable().optional(),
    storage_key: z.string().trim().min(1).max(500),
    thumb_key: z.string().trim().max(500).nullable().optional(),
    extracted_text: z.string().nullable().optional(),
    ai_extraction: CustomFieldsSchema.nullable().optional(),
    ocr_status: OcrStatusSchema.optional().default("uploading"),
  })
  .refine((data) => data.item_id != null || data.place_id != null, {
    message: "Příloha musí být navázána alespoň na položku (item_id) nebo místo (place_id)",
  });
export type CreateAttachmentInput = z.infer<typeof CreateAttachmentSchema>;

// 6. M:N Relations
export const PersonPlaceSchema = z.object({
  person_id: UuidSchema,
  place_id: UuidSchema,
  role: PersonPlaceRoleSchema,
});
export type PersonPlace = z.infer<typeof PersonPlaceSchema>;

export const PersonItemSchema = z.object({
  person_id: UuidSchema,
  item_id: UuidSchema,
  role: PersonItemRoleSchema,
});
export type PersonItem = z.infer<typeof PersonItemSchema>;

// Query Schemas
export const ItemQuerySchema = z.object({
  person_id: UuidSchema.optional(),
  place_id: UuidSchema.optional(),
  category_id: UuidSchema.optional(),
  without_place: OptionalQueryBooleanSchema,
  include_subplaces: QueryBooleanSchema(true),
  status: ItemStatusSchema.optional(),
  needs_review: OptionalQueryBooleanSchema,
  parent_item_id: UuidSchema.optional(),
  q: z.string().trim().optional(),
});
export type ItemQuery = z.infer<typeof ItemQuerySchema>;

export const UpcomingEventsQuerySchema = z.object({
  person_id: UuidSchema.optional(),
  days: z.coerce.number().int().min(0).max(36500).optional().default(90),
  include_overdue: QueryBooleanSchema(true),
});
export type UpcomingEventsQuery = z.infer<typeof UpcomingEventsQuerySchema>;

// API Read Models
export interface ItemPersonSummary {
  person_id: string;
  name: string;
  nickname: string | null;
  role: PersonItemRole;
}

export interface VisiblePersonSummary {
  person_id: string;
  name: string;
  nickname: string | null;
  item_role: PersonItemRole | null;
  place_role: PersonPlaceRole | null;
}

export interface PlaceMemberSummary {
  person_id: string;
  name: string;
  nickname: string | null;
  role: PersonPlaceRole;
}

export interface PlaceSummary extends Place {
  parent_place_name: string | null;
  place_path: string;
  members: PlaceMemberSummary[];
  item_count: number;
}

export interface PlaceTreeNode extends PlaceSummary {
  children: PlaceTreeNode[];
}

export interface ChildItemSummary {
  id: string;
  name: string;
  category: CategoryRef | null;
  status: ItemStatus;
  place_id: string | null;
  place_name: string | null;
  place_path: string | null;
  is_private: boolean;
}

export interface NextDeadlineSummary {
  id: string;
  type: ItemEventType;
  title: string;
  valid_until: string;
  days_remaining: number;
  is_overdue: boolean;
}

export interface ItemListEntry extends Item {
  category: CategoryRef | null;
  place_name: string | null;
  place_path: string | null;
  parent_item_name: string | null;
  attachments_count: number;
  primary_thumb_url?: string | null;
  children_count: number;
  next_deadline: NextDeadlineSummary | null;
  visible_people: VisiblePersonSummary[];
  match_snippet: string | null;
}

export interface ItemDetail extends Item {
  category: CategoryRef | null;
  place_name: string | null;
  place_path: string | null;
  parent_item_name: string | null;
  people: ItemPersonSummary[];
  visible_people: VisiblePersonSummary[];
  events: ItemEvent[];
  attachments: Attachment[];
  children: ChildItemSummary[];
}

export interface UpcomingEvent extends ItemEvent {
  item_name: string;
  item_place_id: string | null;
  item_place_name: string | null;
  item_place_path: string | null;
  item_is_private: boolean;
  days_remaining: number | null;
  is_overdue: boolean;
  primary_attachment_id: string | null;
}

export interface InventoryOverview {
  stats: {
    total_items: number;
    private_items: number;
    needs_review_items: number;
    upcoming_events_count: number;
    places_count: number;
    people_count: number;
    attachments_count: number;
  };
  upcoming_events: UpcomingEvent[];
  needs_review_items: ItemListEntry[];
}

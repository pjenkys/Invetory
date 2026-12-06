import { GoogleGenAI, type Schema, Type } from "@google/genai";
import {
  type AiExtractionResult,
  AiExtractionResultSchema,
  type AttachmentType,
} from "@inventar/shared";
import { env } from "../config.js";
import { applyCzechWarrantyRules } from "./warranty.js";

export interface AiVisionExtractParams {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
  attachmentType: AttachmentType;
  supplementaryText?: string;
  availableCategories?: Array<{ slug: string; name: string }>;
}

export type AiVisionExtractor = (
  params: AiVisionExtractParams,
) => Promise<AiExtractionResult>;

let customExtractor: AiVisionExtractor | null = null;

export function setAiVisionExtractor(extractor: AiVisionExtractor | null): void {
  customExtractor = extractor;
}

export function isAiVisionAvailable(): boolean {
  return Boolean(customExtractor || env.GEMINI_API_KEY?.trim());
}

const GEMINI_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    vendor: { type: Type.STRING, nullable: true },
    purchase_date: {
      type: Type.STRING,
      nullable: true,
      description: "Datum nákupu ve formátu YYYY-MM-DD nebo null.",
    },
    total_price: { type: Type.NUMBER, nullable: true },
    currency: {
      type: Type.STRING,
      nullable: true,
      description: "Třípísmenný kód měny (např. CZK, EUR).",
    },
    is_b2b_ico_purchase: {
      type: Type.BOOLEAN,
      description:
        "True pouze pokud je na dokladu uvedeno IČO/DIČ kupujícího (odběratele), nikoliv jen prodávajícího.",
    },
    detected_items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          manufacturer: { type: Type.STRING, nullable: true },
          model: { type: Type.STRING, nullable: true },
          serial_number: { type: Type.STRING, nullable: true },
          price: { type: Type.NUMBER, nullable: true },
        },
        required: ["name", "manufacturer", "model", "serial_number", "price"],
      },
    },
    warranty_months: { type: Type.INTEGER, nullable: true },
    extended_warranty_months: { type: Type.INTEGER, nullable: true },
    warranty_valid_until: {
      type: Type.STRING,
      nullable: true,
      description: "Explicitní datum konce záruky YYYY-MM-DD, pokud je na dokladu.",
    },
    suggested_category_slug: {
      type: Type.STRING,
      nullable: true,
      description:
        "Slug nejvhodnější kategorie ze seznamu dostupných kategorií inventáře, jinak null.",
    },
    confidence: {
      type: Type.NUMBER,
      description: "Odhad jistoty extrakce od 0.0 do 1.0.",
    },
    raw_ocr_text: {
      type: Type.STRING,
      description: "Přepis čitelného textu dokladu v původním jazyce.",
    },
  },
  required: [
    "vendor",
    "purchase_date",
    "total_price",
    "currency",
    "is_b2b_ico_purchase",
    "detected_items",
    "warranty_months",
    "extended_warranty_months",
    "warranty_valid_until",
    "suggested_category_slug",
    "confidence",
    "raw_ocr_text",
  ],
};

async function callGeminiVision(
  params: AiVisionExtractParams,
): Promise<AiExtractionResult> {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY není nastaven.");
  }

  const ai = new GoogleGenAI({ apiKey });
  const base64Data = Buffer.from(params.bytes).toString("base64");

  const promptLines = [
    "Jsi přesný parser českých i mezinárodních účtenek, faktur, záručních listů a screenshotů objednávek.",
    `Název souboru: ${params.filename}, typ přílohy: ${params.attachmentType}.`,
    "Vytěž strukturovaná data v přesném JSON formátu.",
    "- Datum nákupu převeď do YYYY-MM-DD (pokud není zřejmé, vrať null).",
    "- is_b2b_ico_purchase nastav na true POUZE tehdy, pokud má KUPUJÍCÍ / ODBĚRATEL na faktuře uvedeno IČO (nikoliv IČO prodávajícího!).",
    "- Pokud je na dokladu výslovně uvedena záruka (např. 'záruka 36 měsíců', '+3 roky prodloužená záruka' nebo konkrétní datum), vyplň warranty_months / extended_warranty_months / warranty_valid_until. Jinak nech null.",
    "- Do raw_ocr_text přepiš všechen podstatný čitelný text dokumentu pro fulltextové vyhledávání.",
  ];

  if (params.availableCategories && params.availableCategories.length > 0) {
    const categoriesText = params.availableCategories
      .map((cat) => `${cat.slug} (${cat.name})`)
      .join(", ");
    promptLines.push(
      `- Do suggested_category_slug vyber přesně jeden nejvhodnější slug ze seznamu kategorií: ${categoriesText}. Pokud žádná neodpovídá nebo jde o nejednoznačný mix, vrať null.`,
    );
  }

  if (params.supplementaryText) {
    promptLines.push(
      `\nTextová vrstva z PDF (pro kontrolu):\n${params.supplementaryText.slice(0, 12000)}`,
    );
  }

  const response = await ai.models.generateContent({
    model: env.GEMINI_MODEL,
    contents: [
      {
        role: "user",
        parts: [
          { text: promptLines.join("\n") },
          {
            inlineData: {
              mimeType: params.mimeType,
              data: base64Data,
            },
          },
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseSchema: GEMINI_RESPONSE_SCHEMA,
      temperature: 0.1,
    },
  });

  const rawJson = response.text;
  if (!rawJson) {
    throw new Error("Gemini API nevrátilo žádný JSON výstup.");
  }

  const parsed = AiExtractionResultSchema.parse(JSON.parse(rawJson));
  return applyCzechWarrantyRules(parsed);
}

export async function extractWithAiVision(
  params: AiVisionExtractParams,
): Promise<AiExtractionResult> {
  if (customExtractor) {
    const raw = await customExtractor(params);
    return applyCzechWarrantyRules(AiExtractionResultSchema.parse(raw));
  }
  return callGeminiVision(params);
}

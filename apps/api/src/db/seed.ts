import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool, withTransaction } from "./pool.js";

// Deterministic UUIDs so repeated seed runs stay strictly idempotent.
const IDS = {
  people: {
    ja: "10000000-0000-4000-8000-000000000001",
    bracha: "10000000-0000-4000-8000-000000000002",
    tata: "10000000-0000-4000-8000-000000000003",
    mama: "10000000-0000-4000-8000-000000000004",
  },
  authUsers: {
    ja: "11000000-0000-4000-8000-000000000001",
  },
  places: {
    chata: "20000000-0000-4000-8000-000000000001",
    kulna: "20000000-0000-4000-8000-000000000002",
    oldricha39: "20000000-0000-4000-8000-000000000003",
  },
  items: {
    tvLgXy: "30000000-0000-4000-8000-000000000001",
    tvTclP610: "30000000-0000-4000-8000-000000000002",
    octavia3: "30000000-0000-4000-8000-000000000003",
    zimniKola: "30000000-0000-4000-8000-000000000004",
    soukromyTrezor: "30000000-0000-4000-8000-000000000005",
  },
  events: {
    lgStatutoryWarranty: "40000000-0000-4000-8000-000000000001",
    lgExtendedWarranty: "40000000-0000-4000-8000-000000000002",
    tclWarranty: "40000000-0000-4000-8000-000000000003",
    octaviaStk: "40000000-0000-4000-8000-000000000004",
  },
  attachments: {
    lgScreenshot: "50000000-0000-4000-8000-000000000001",
    lgExtendedCert: "50000000-0000-4000-8000-000000000002",
    lgManualPdf: "50000000-0000-4000-8000-000000000003",
    tclInvoicePdf: "50000000-0000-4000-8000-000000000004",
  },
} as const;

function sha256Hex(seedValue: string): string {
  return crypto.createHash("sha256").update(seedValue).digest("hex");
}

function addDaysIso(offsetDays: number): string {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

export async function runSeed(): Promise<void> {
  const todayMinusOneYear = addDaysIso(-365);
  const todayPlusOneYear = addDaysIso(365);
  const todayPlusFourYears = addDaysIso(365 * 4);
  const tclPurchaseDate = addDaysIso(-710);
  const tclWarrantyEnds = addDaysIso(20);
  const octaviaStkStart = addDaysIso(-716);
  const octaviaStkEnds = addDaysIso(14);

  await withTransaction(async (client) => {
    // 1. People: Já, Brácha, Táta, Máma
    const peopleData = [
      {
        id: IDS.people.ja,
        name: "Já",
        nickname: "Honza",
        email: "ja@inventar-rodina.cz",
        auth_user_id: IDS.authUsers.ja,
        note: "Správce rodinného inventáře",
      },
      {
        id: IDS.people.bracha,
        name: "Brácha",
        nickname: "Petr",
        email: "bracha@inventar-rodina.cz",
        auth_user_id: null,
        note: "Sdílený přístup na chatu",
      },
      {
        id: IDS.people.tata,
        name: "Táta",
        nickname: "Karel",
        email: "tata@inventar-rodina.cz",
        auth_user_id: null,
        note: "Majitel auta a chaty (bez uživatelského účtu)",
      },
      {
        id: IDS.people.mama,
        name: "Máma",
        nickname: "Jana",
        email: "mama@inventar-rodina.cz",
        auth_user_id: null,
        note: "Spoluvlastnice chaty (bez uživatelského účtu)",
      },
    ];

    for (const p of peopleData) {
      await client.query(
        `
        INSERT INTO people (id, name, nickname, email, auth_user_id, note)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          nickname = EXCLUDED.nickname,
          email = EXCLUDED.email,
          auth_user_id = EXCLUDED.auth_user_id,
          note = EXCLUDED.note
        `,
        [p.id, p.name, p.nickname, p.email, p.auth_user_id, p.note],
      );
    }

    // 2. Places: Chata, Kůlna (parent = Chata), Oldřicha 39 (only Já)
    const placesData = [
      {
        id: IDS.places.chata,
        parent_place_id: null,
        name: "Chata",
        address: "Bedřichov 148, Jizerské hory",
        note: "Rodinná rekreační chata sdílená celou rodinou",
      },
      {
        id: IDS.places.kulna,
        parent_place_id: IDS.places.chata,
        name: "Kůlna",
        address: "Bedřichov 148 – zahradní domek",
        note: "Dřevěná kůlna na zahradě u chaty pro nářadí a sezónní vybavení",
      },
      {
        id: IDS.places.oldricha39,
        parent_place_id: null,
        name: "Oldřicha 39",
        address: "Oldřicha 39, Praha 2",
        note: "Osobní byt",
      },
    ];

    for (const pl of placesData) {
      await client.query(
        `
        INSERT INTO places (id, parent_place_id, name, address, note)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (id) DO UPDATE SET
          parent_place_id = EXCLUDED.parent_place_id,
          name = EXCLUDED.name,
          address = EXCLUDED.address,
          note = EXCLUDED.note
        `,
        [pl.id, pl.parent_place_id, pl.name, pl.address, pl.note],
      );
    }

    // person_places: Chata assigned to all 4; Oldřicha 39 only to Já
    const personPlacesData = [
      { person_id: IDS.people.tata, place_id: IDS.places.chata, role: "owner" },
      { person_id: IDS.people.mama, place_id: IDS.places.chata, role: "owner" },
      { person_id: IDS.people.ja, place_id: IDS.places.chata, role: "member" },
      { person_id: IDS.people.bracha, place_id: IDS.places.chata, role: "member" },
      { person_id: IDS.people.ja, place_id: IDS.places.oldricha39, role: "owner" },
    ];

    for (const pp of personPlacesData) {
      await client.query(
        `
        INSERT INTO person_places (person_id, place_id, role)
        VALUES ($1, $2, $3)
        ON CONFLICT (person_id, place_id) DO UPDATE SET
          role = EXCLUDED.role
        `,
        [pp.person_id, pp.place_id, pp.role],
      );
    }

    // 3. Items (resolve category_id by slug)
    const catsRes = await client.query<{ id: string; slug: string }>(
      "SELECT id, slug FROM categories",
    );
    const catIdBySlug = new Map(catsRes.rows.map((r) => [r.slug, r.id]));

    const itemsData = [
      {
        id: IDS.items.tvLgXy,
        place_id: IDS.places.chata,
        parent_item_id: null,
        category_id: catIdBySlug.get("electronics") ?? null,
        name: "TV LG XY",
        manufacturer: "LG",
        model: "XY",
        serial_number: "LGXY-2025-CH01",
        purchased_at: todayMinusOneYear,
        purchase_price: 18990.0,
        currency: "CZK",
        status: "active",
        is_private: false,
        needs_review: false,
        custom_fields: {
          diagonal_inch: 55,
          panel_type: "4K OLED",
          hdmi_arc_port: "HDMI 2",
        },
        note: "Hlavní televize v obýváku na chatě",
      },
      {
        id: IDS.items.tvTclP610,
        place_id: IDS.places.oldricha39,
        parent_item_id: null,
        category_id: catIdBySlug.get("electronics") ?? null,
        name: "TV TCL P610",
        manufacturer: "TCL",
        model: "50P610",
        serial_number: "TCL610-PRG-0092",
        purchased_at: tclPurchaseDate,
        purchase_price: 9490.0,
        currency: "CZK",
        status: "active",
        is_private: false,
        needs_review: false,
        custom_fields: {
          diagonal_inch: 50,
          resolution: "4K UHD",
        },
        note: "Televize v ložnici na bytě Oldřicha 39",
      },
      {
        id: IDS.items.octavia3,
        place_id: null,
        parent_item_id: null,
        category_id: catIdBySlug.get("vehicle") ?? null,
        name: "Octavia 3",
        manufacturer: "Škoda",
        model: "Octavia III Combi 2.0 TDI",
        serial_number: "TMBJJ7NE5K0123456",
        purchased_at: "2021-05-18",
        purchase_price: 345000.0,
        currency: "CZK",
        status: "active",
        is_private: false,
        needs_review: false,
        custom_fields: {
          spz: "4A2 8910",
          vin: "TMBJJ7NE5K0123456",
          tyre_size: "205/55 R16",
        },
        note: "Rodinný vůz bez stálého místa uložení, přímo přiřazený tátovi",
      },
      {
        id: IDS.items.zimniKola,
        place_id: IDS.places.kulna,
        parent_item_id: IDS.items.octavia3,
        category_id: catIdBySlug.get("vehicle") ?? null,
        name: "Zimní kola Continental TS870",
        manufacturer: "Continental",
        model: "WinterContact TS 870",
        serial_number: "DOT-3424-SET4",
        purchased_at: "2024-10-15",
        purchase_price: 11600.0,
        currency: "CZK",
        status: "active",
        is_private: false,
        needs_review: false,
        custom_fields: {
          tyre_size: "205/55 R16 91H",
          quantity: 4,
          rim_material: "Ocelové disky",
          tread_depth_mm: 7.5,
        },
        note: "Sada 4 zimních pneumatik na discích pro Octavia 3 uložená v kůlně",
      },
      {
        id: IDS.items.soukromyTrezor,
        place_id: IDS.places.chata,
        parent_item_id: null,
        category_id: catIdBySlug.get("other") ?? null,
        name: "Osobní trezorová kazeta s doklady",
        manufacturer: "Yale",
        model: "Safe Box Mini",
        serial_number: "YL-SB-99102",
        purchased_at: "2023-07-04",
        purchase_price: 2490.0,
        currency: "CZK",
        status: "active",
        is_private: true,
        needs_review: false,
        custom_fields: {
          lock_type: "PIN + záložní klíč",
        },
        note: "Soukromá položka na sdílené chatě – viditelná jen pro vlastníka (Já)",
      },
    ];

    for (const item of itemsData) {
      await client.query(
        `
        INSERT INTO items (
          id, place_id, parent_item_id, category_id, name, manufacturer, model,
          serial_number, purchased_at, purchase_price, currency, status,
          is_private, needs_review, custom_fields, note
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16)
        ON CONFLICT (id) DO UPDATE SET
          place_id = EXCLUDED.place_id,
          parent_item_id = EXCLUDED.parent_item_id,
          category_id = EXCLUDED.category_id,
          name = EXCLUDED.name,
          manufacturer = EXCLUDED.manufacturer,
          model = EXCLUDED.model,
          serial_number = EXCLUDED.serial_number,
          purchased_at = EXCLUDED.purchased_at,
          purchase_price = EXCLUDED.purchase_price,
          currency = EXCLUDED.currency,
          status = EXCLUDED.status,
          is_private = EXCLUDED.is_private,
          needs_review = EXCLUDED.needs_review,
          custom_fields = EXCLUDED.custom_fields,
          note = EXCLUDED.note
        `,
        [
          item.id,
          item.place_id,
          item.parent_item_id,
          item.category_id,
          item.name,
          item.manufacturer,
          item.model,
          item.serial_number,
          item.purchased_at,
          item.purchase_price,
          item.currency,
          item.status,
          item.is_private,
          item.needs_review,
          JSON.stringify(item.custom_fields),
          item.note,
        ],
      );
    }

    // person_items assignments
    const personItemsData = [
      { person_id: IDS.people.ja, item_id: IDS.items.tvLgXy, role: "owner" },
      { person_id: IDS.people.tata, item_id: IDS.items.tvLgXy, role: "primary_user" },
      { person_id: IDS.people.ja, item_id: IDS.items.tvTclP610, role: "owner" },
      { person_id: IDS.people.tata, item_id: IDS.items.octavia3, role: "owner" },
      { person_id: IDS.people.tata, item_id: IDS.items.zimniKola, role: "owner" },
      { person_id: IDS.people.ja, item_id: IDS.items.soukromyTrezor, role: "owner" },
    ];

    for (const pi of personItemsData) {
      await client.query(
        `
        INSERT INTO person_items (person_id, item_id, role)
        VALUES ($1, $2, $3)
        ON CONFLICT (person_id, item_id) DO UPDATE SET
          role = EXCLUDED.role
        `,
        [pi.person_id, pi.item_id, pi.role],
      );
    }

    // 4. Item events
    const eventsData = [
      {
        id: IDS.events.lgStatutoryWarranty,
        item_id: IDS.items.tvLgXy,
        type: "warranty",
        title: "Zákonná záruka (2 roky)",
        starts_at: todayMinusOneYear,
        valid_until: todayPlusOneYear,
        notify_days_before: 30,
        is_resolved: false,
        cost: null,
        currency: "CZK",
        note: "Standardní dvouletá zákonná záruka prodejce",
      },
      {
        id: IDS.events.lgExtendedWarranty,
        item_id: IDS.items.tvLgXy,
        type: "extended_warranty",
        title: "Přikoupená prodloužená záruka (+3 roky)",
        starts_at: todayPlusOneYear,
        valid_until: todayPlusFourYears,
        notify_days_before: 60,
        is_resolved: false,
        cost: 2490.0,
        currency: "CZK",
        note: "Navazující pojistný certifikát na celkem 5 let krytí",
      },
      {
        id: IDS.events.tclWarranty,
        item_id: IDS.items.tvTclP610,
        type: "warranty",
        title: "Zákonná záruka TV TCL P610",
        starts_at: tclPurchaseDate,
        valid_until: tclWarrantyEnds,
        notify_days_before: 30,
        is_resolved: false,
        cost: null,
        currency: "CZK",
        note: "Blíží se konec dvouleté záruky – zkontrolovat případné vady obrazu",
      },
      {
        id: IDS.events.octaviaStk,
        item_id: IDS.items.octavia3,
        type: "inspection",
        title: "Pravidelná STK a měření emisí",
        starts_at: octaviaStkStart,
        valid_until: octaviaStkEnds,
        notify_days_before: 30,
        is_resolved: false,
        cost: 2200.0,
        currency: "CZK",
        note: "Objednat vůz na stanici technické kontroly před vypršením platnosti",
      },
    ];

    for (const ev of eventsData) {
      await client.query(
        `
        INSERT INTO item_events (
          id, item_id, type, title, starts_at, valid_until,
          notify_days_before, is_resolved, cost, currency, note
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        ON CONFLICT (id) DO UPDATE SET
          item_id = EXCLUDED.item_id,
          type = EXCLUDED.type,
          title = EXCLUDED.title,
          starts_at = EXCLUDED.starts_at,
          valid_until = EXCLUDED.valid_until,
          notify_days_before = EXCLUDED.notify_days_before,
          is_resolved = EXCLUDED.is_resolved,
          cost = EXCLUDED.cost,
          currency = EXCLUDED.currency,
          note = EXCLUDED.note
        `,
        [
          ev.id,
          ev.item_id,
          ev.type,
          ev.title,
          ev.starts_at,
          ev.valid_until,
          ev.notify_days_before,
          ev.is_resolved,
          ev.cost,
          ev.currency,
          ev.note,
        ],
      );
    }

    // 5. Attachments
    const attachmentsData = [
      {
        id: IDS.attachments.lgScreenshot,
        item_id: IDS.items.tvLgXy,
        event_id: IDS.events.lgStatutoryWarranty,
        place_id: null,
        type: "screenshot",
        filename: "lg-xy-eshop-objednavka.png",
        mime_type: "image/png",
        size_bytes: 482310,
        sha256: sha256Hex("lg-xy-eshop-objednavka.png"),
        storage_key: "seed/items/tv-lg-xy/eshop-objednavka.png",
        thumb_key: "seed/items/tv-lg-xy/thumbs/eshop-objednavka.webp",
        extracted_text:
          "Objednávka z e-shopu ElectroShop.cz: Televize LG XY 55\" 4K, cena 18 990 Kč, zákonná záruka 24 měsíců + prodloužená záruka +3 roky.",
        ai_extraction: {
          vendor: "ElectroShop.cz",
          price_czk: 18990,
          warranty_months: 60,
        },
        ocr_status: "done",
      },
      {
        id: IDS.attachments.lgExtendedCert,
        item_id: IDS.items.tvLgXy,
        event_id: IDS.events.lgExtendedWarranty,
        place_id: null,
        type: "warranty",
        filename: "lg-xy-certifikat-prodlouzene-zaruky.pdf",
        mime_type: "application/pdf",
        size_bytes: 215840,
        sha256: sha256Hex("lg-xy-certifikat-prodlouzene-zaruky.pdf"),
        storage_key: "seed/items/tv-lg-xy/certifikat-prodlouzene-zaruky.pdf",
        thumb_key: null,
        extracted_text:
          "Certifikát prodloužené záruky +3 roky pro televizor LG XY (SN: LGXY-2025-CH01). Pojistné krytí navazuje na zákonnou záruku.",
        ai_extraction: {
          certificate_no: "EXT-2025-88412",
          extra_years: 3,
        },
        ocr_status: "done",
      },
      {
        id: IDS.attachments.lgManualPdf,
        item_id: IDS.items.tvLgXy,
        event_id: null,
        place_id: null,
        type: "manual",
        filename: "lg-xy-uzivatelsky-manual.pdf",
        mime_type: "application/pdf",
        size_bytes: 3420912,
        sha256: sha256Hex("lg-xy-uzivatelsky-manual.pdf"),
        storage_key: "seed/items/tv-lg-xy/uzivatelsky-manual.pdf",
        thumb_key: null,
        extracted_text:
          "Uživatelský manuál LG XY. Kapitola 4: Připojení externího soundbaru přes port HDMI ARC (vstup HDMI 2) a aktivace funkce Simplink (HDMI-CEC) v nastavení zvuku.",
        ai_extraction: {
          topics: ["HDMI ARC", "Simplink", "Optický výstup", "Montáž VESA"],
          language: "cs",
        },
        ocr_status: "done",
      },
      {
        id: IDS.attachments.tclInvoicePdf,
        item_id: IDS.items.tvTclP610,
        event_id: IDS.events.tclWarranty,
        place_id: null,
        type: "receipt",
        filename: "tcl-p610-faktura.pdf",
        mime_type: "application/pdf",
        size_bytes: 164920,
        sha256: sha256Hex("tcl-p610-faktura.pdf"),
        storage_key: "seed/items/tv-tcl-p610/faktura.pdf",
        thumb_key: null,
        extracted_text:
          "Daňový doklad / Faktura č. FV20241109: TCL 50P610 4K Smart TV, sériové číslo TCL610-PRG-0092, celková částka 9 490,00 Kč včetně DPH.",
        ai_extraction: {
          invoice_number: "FV20241109",
          total_czk: 9490,
        },
        ocr_status: "done",
      },
    ];

    for (const att of attachmentsData) {
      await client.query(
        `
        INSERT INTO attachments (
          id, item_id, event_id, place_id, type, filename, mime_type,
          size_bytes, sha256, storage_key, thumb_key, extracted_text,
          ai_extraction, ocr_status, extraction_state
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, 'applied')
        ON CONFLICT (id) DO UPDATE SET
          item_id = EXCLUDED.item_id,
          event_id = EXCLUDED.event_id,
          place_id = EXCLUDED.place_id,
          type = EXCLUDED.type,
          filename = EXCLUDED.filename,
          mime_type = EXCLUDED.mime_type,
          size_bytes = EXCLUDED.size_bytes,
          sha256 = EXCLUDED.sha256,
          storage_key = EXCLUDED.storage_key,
          thumb_key = EXCLUDED.thumb_key,
          extracted_text = EXCLUDED.extracted_text,
          ai_extraction = EXCLUDED.ai_extraction,
          ocr_status = EXCLUDED.ocr_status,
          extraction_state = 'applied'
        `,
        [
          att.id,
          att.item_id,
          att.event_id,
          att.place_id,
          att.type,
          att.filename,
          att.mime_type,
          att.size_bytes,
          att.sha256,
          att.storage_key,
          att.thumb_key,
          att.extracted_text,
          JSON.stringify(att.ai_extraction),
          att.ocr_status,
        ],
      );
    }
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  try {
    await runSeed();
    console.log("Seed databáze proběhl úspěšně (idempotentní stav ověřen).");
  } finally {
    await pool.end();
  }
}

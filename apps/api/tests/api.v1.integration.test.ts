import type {
  Category,
  CategoryWithCount,
  ItemDetail,
  ItemEvent,
  ItemListEntry,
  Person,
  PersonWithCounts,
  PlaceSummary,
  PlaceTreeNode,
  UpcomingEvent,
} from "@inventar/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { pool } from "../src/db/pool.js";
import { runSeed } from "../src/db/seed.js";

const IDS = {
  people: {
    ja: "10000000-0000-4000-8000-000000000001",
    bracha: "10000000-0000-4000-8000-000000000002",
    tata: "10000000-0000-4000-8000-000000000003",
    mama: "10000000-0000-4000-8000-000000000004",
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
  attachments: {
    lgScreenshot: "50000000-0000-4000-8000-000000000001",
    tclInvoicePdf: "50000000-0000-4000-8000-000000000004",
  },
} as const;

const app = createApp();

async function apiJson<T>(
  path: string,
  options: {
    method?: string;
    personId?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.personId) {
    headers["X-Dev-Person-Id"] = options.personId;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await app.request(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json()) as T;
  return { status: res.status, data };
}

beforeAll(async () => {
  await runMigrations();
  await runSeed();
});

afterAll(async () => {
  await pool.end();
});

describe("REST API /api/v1 – viditelnost pro osobu a vyhledávání", () => {
  it("pohled Já (výchozí i přes X-Dev-Person-Id) vidí TV LG XY, TV TCL P610 a soukromou věc na Chatě, ale NEVIDÍ Octavia 3", async () => {
    for (const personHeader of [undefined, IDS.people.ja]) {
      const { status, data } = await apiJson<{ items: ItemListEntry[] }>(
        "/api/v1/items",
        { personId: personHeader },
      );

      expect(status).toBe(200);
      const names = data.items.map((item) => item.name);

      expect(names).toContain("TV LG XY");
      expect(names).toContain("TV TCL P610");
      expect(names).toContain("Osobní trezorová kazeta s doklady");
      expect(names).toContain("Zimní kola Continental TS870");
      expect(names).not.toContain("Octavia 3");
    }

    const octaviaDetail = await apiJson<{ error: string }>(
      `/api/v1/items/${IDS.items.octavia3}`,
      { personId: IDS.people.ja },
    );
    expect(octaviaDetail.status).toBe(404);
  });

  it("pohled Táta vidí TV LG XY, Octavia 3 a Zimní kola, ale NEVIDÍ TV TCL P610 ani soukromou věc Já na Chatě", async () => {
    const { status, data } = await apiJson<{ items: ItemListEntry[] }>(
      "/api/v1/items",
      { personId: IDS.people.tata },
    );

    expect(status).toBe(200);
    const names = data.items.map((item) => item.name);

    expect(names).toContain("TV LG XY");
    expect(names).toContain("Octavia 3");
    expect(names).toContain("Zimní kola Continental TS870");
    expect(names).not.toContain("TV TCL P610");
    expect(names).not.toContain("Osobní trezorová kazeta s doklady");

    const privateDetail = await apiJson<{ error: string }>(
      `/api/v1/items/${IDS.items.soukromyTrezor}`,
      { personId: IDS.people.tata },
    );
    expect(privateDetail.status).toBe(404);
  });

  it("pohled Brácha vidí TV LG XY (a veřejná Zimní kola v Kůlně), ale NEVIDÍ TV TCL P610, Octavia 3 ani soukromou věc na Chatě", async () => {
    const { status, data } = await apiJson<{ items: ItemListEntry[] }>(
      "/api/v1/items",
      { personId: IDS.people.bracha },
    );

    expect(status).toBe(200);
    const names = data.items.map((item) => item.name);

    expect(names).toContain("TV LG XY");
    expect(names).toContain("Zimní kola Continental TS870");
    expect(names).not.toContain("TV TCL P610");
    expect(names).not.toContain("Octavia 3");
    expect(names).not.toContain("Osobní trezorová kazeta s doklady");

    const privateDetail = await apiJson<{ error: string }>(
      `/api/v1/items/${IDS.items.soukromyTrezor}`,
      { personId: IDS.people.bracha },
    );
    expect(privateDetail.status).toBe(404);
  });

  it("fulltextové vyhledání 'HDMI ARC' najde TV LG XY a vrátí match_snippet z PDF návodu", async () => {
    const { status, data } = await apiJson<{ items: ItemListEntry[] }>(
      `/api/v1/items?q=${encodeURIComponent("HDMI ARC")}`,
      { personId: IDS.people.ja },
    );

    expect(status).toBe(200);
    expect(data.items).toHaveLength(1);
    const tv = data.items[0]!;
    expect(tv.name).toBe("TV LG XY");
    expect(tv.place_path).toBe("Chata");
    expect(tv.attachments_count).toBe(3);
    expect(tv.match_snippet).toBeTruthy();
    expect(tv.match_snippet).toContain("<mark>HDMI</mark>");
    expect(tv.match_snippet).toContain("<mark>ARC</mark>");
    expect(tv.match_snippet?.toLowerCase()).toContain("soundbaru");
  });

  it("filtr place_id respektuje include_subplaces a vrací place_path, next_deadline i visible_people", async () => {
    const withSubplaces = await apiJson<{ items: ItemListEntry[] }>(
      `/api/v1/items?place_id=${IDS.places.chata}&include_subplaces=true`,
      { personId: IDS.people.tata },
    );
    expect(withSubplaces.status).toBe(200);
    expect(withSubplaces.data.items.map((i) => i.name)).toEqual(
      expect.arrayContaining(["TV LG XY", "Zimní kola Continental TS870"]),
    );

    const kola = withSubplaces.data.items.find(
      (i) => i.name === "Zimní kola Continental TS870",
    )!;
    expect(kola.place_path).toBe("Chata -> Kůlna");
    expect(kola.visible_people.map((p) => p.name)).toEqual(
      expect.arrayContaining(["Já", "Brácha", "Táta", "Máma"]),
    );

    const withoutSubplaces = await apiJson<{ items: ItemListEntry[] }>(
      `/api/v1/items?place_id=${IDS.places.chata}&include_subplaces=false`,
      { personId: IDS.people.tata },
    );
    expect(withoutSubplaces.status).toBe(200);
    expect(withoutSubplaces.data.items.map((i) => i.name)).toEqual(["TV LG XY"]);
  });
});

describe("REST API /api/v1 – položky CRUD, termíny, lidé a místa", () => {
  it("umí založit položku s initial_event + owner_person_ids, číst detail, provést bezpečný JSONB merge a smazat ji", async () => {
    const created = await apiJson<{ item: ItemDetail }>("/api/v1/items", {
      method: "POST",
      personId: IDS.people.ja,
      body: {
        place_id: IDS.places.oldricha39,
        name: "Kávovar Sage Barista",
        category: "Kuchyně",
        manufacturer: "Sage",
        model: "BES875",
        purchase_price: 14990,
        custom_fields: {
          barva: "Nerez",
          tlak_bar: 15,
        },
        owner_person_ids: [IDS.people.ja],
        initial_event: {
          type: "warranty",
          title: "Zákonná záruka kávovaru",
          valid_until: "2028-12-06",
          notify_days_before: 30,
        },
      },
    });

    expect(created.status).toBe(201);
    const itemId = created.data.item.id;
    expect(created.data.item.events).toHaveLength(1);
    expect(created.data.item.place_path).toBe("Oldřicha 39");

    try {
      const detail = await apiJson<{ item: ItemDetail }>(`/api/v1/items/${itemId}`, {
        personId: IDS.people.ja,
      });
      expect(detail.status).toBe(200);
      expect(detail.data.item.people[0]?.person_id).toBe(IDS.people.ja);

      // Safe JSONB merge must preserve "barva" while adding "filtr" and updating "tlak_bar"
      const patched = await apiJson<{ item: ItemDetail }>(`/api/v1/items/${itemId}`, {
        method: "PATCH",
        personId: IDS.people.ja,
        body: {
          status: "in_service",
          needs_review: true,
          custom_fields: {
            tlak_bar: 9,
            filtr: "Claris",
          },
        },
      });

      expect(patched.status).toBe(200);
      expect(patched.data.item.status).toBe("in_service");
      expect(patched.data.item.needs_review).toBe(true);
      expect(patched.data.item.custom_fields).toEqual({
        barva: "Nerez",
        tlak_bar: 9,
        filtr: "Claris",
      });
    } finally {
      const deleted = await apiJson<{ deleted: boolean }>(`/api/v1/items/${itemId}`, {
        method: "DELETE",
        personId: IDS.people.ja,
      });
      expect(deleted.status).toBe(200);
      expect(deleted.data.deleted).toBe(true);

      const afterDelete = await apiJson<{ error: string }>(`/api/v1/items/${itemId}`, {
        personId: IDS.people.ja,
      });
      expect(afterDelete.status).toBe(404);
    }
  });

  it("Termíny (Radar): vrací upcoming seřazené dle valid_until s primary_attachment_id a podporuje renew v transakci", async () => {
    const upcomingJa = await apiJson<{ events: UpcomingEvent[] }>(
      "/api/v1/events/upcoming?days=400",
      { personId: IDS.people.ja },
    );
    expect(upcomingJa.status).toBe(200);
    const tclEvent = upcomingJa.data.events.find(
      (e) => e.item_id === IDS.items.tvTclP610,
    );
    expect(tclEvent).toBeDefined();
    expect(tclEvent!.primary_attachment_id).toBe(IDS.attachments.tclInvoicePdf);

    const lgEvent = upcomingJa.data.events.find(
      (e) => e.item_id === IDS.items.tvLgXy && e.type === "warranty",
    );
    expect(lgEvent).toBeDefined();
    expect(lgEvent!.primary_attachment_id).toBe(IDS.attachments.lgScreenshot);

    // Create a temporary event on Octavia 3 as Táta, patch it, then renew it and clean up.
    const added = await apiJson<{ event: ItemEvent }>(
      `/api/v1/items/${IDS.items.octavia3}/events`,
      {
        method: "POST",
        personId: IDS.people.tata,
        body: {
          type: "insurance",
          title: "Povinné ručení Octavia 3",
          starts_at: "2026-01-01",
          valid_until: "2026-12-31",
          cost: 5400,
        },
      },
    );
    expect(added.status).toBe(201);
    const oldEventId = added.data.event.id;
    let renewedEventId: string | null = null;

    try {
      const patched = await apiJson<{ event: ItemEvent }>(
        `/api/v1/events/${oldEventId}`,
        {
          method: "PATCH",
          personId: IDS.people.tata,
          body: { note: "Roční pojistka ČSOB" },
        },
      );
      expect(patched.status).toBe(200);
      expect(patched.data.event.note).toBe("Roční pojistka ČSOB");

      const renewed = await apiJson<{
        previous_event: ItemEvent;
        renewed_event: ItemEvent;
      }>(`/api/v1/events/${oldEventId}/renew`, {
        method: "POST",
        personId: IDS.people.tata,
        body: {
          valid_until: "2027-12-31",
          cost: 5650,
        },
      });
      expect(renewed.status).toBe(201);
      expect(renewed.data.previous_event.is_resolved).toBe(true);
      expect(renewed.data.renewed_event.is_resolved).toBe(false);
      expect(renewed.data.renewed_event.valid_until).toBe("2027-12-31");
      renewedEventId = renewed.data.renewed_event.id;
    } finally {
      await pool.query("DELETE FROM item_events WHERE id = ANY($1::uuid[])", [
        [oldEventId, ...(renewedEventId ? [renewedEventId] : [])],
      ]);
    }
  });

  it("Lidé a Místa: podporuje vytváření osoby bez účtu, strom míst ?tree=true a PUT /places/:id/members", async () => {
    const peopleRes = await apiJson<{ people: PersonWithCounts[] }>("/api/v1/people");
    expect(peopleRes.status).toBe(200);
    expect(peopleRes.data.people).toHaveLength(4);
    const ja = peopleRes.data.people.find((p) => p.name === "Já")!;
    expect(ja.places_count).toBe(2);

    const treeRes = await apiJson<{ places: PlaceTreeNode[] }>(
      "/api/v1/places?tree=true",
      { personId: IDS.people.ja },
    );
    expect(treeRes.status).toBe(200);
    const chataNode = treeRes.data.places.find((p) => p.name === "Chata")!;
    expect(chataNode).toBeDefined();
    expect(chataNode.children.map((c) => c.name)).toContain("Kůlna");
    expect(chataNode.members).toHaveLength(4);

    // Create person without auth_user_id and a temporary place with members
    const newPersonRes = await apiJson<{ person: Person }>("/api/v1/people", {
      method: "POST",
      body: { name: "Děda", nickname: "Pepa" },
    });
    expect(newPersonRes.status).toBe(201);
    expect(newPersonRes.data.person.auth_user_id).toBeNull();

    let newPlaceId: string | null = null;
    try {
      const newPlaceRes = await apiJson<{ place: PlaceSummary }>("/api/v1/places", {
        method: "POST",
        body: {
          parent_place_id: IDS.places.chata,
          name: "Půda",
          note: "Testovací pod-místo",
        },
      });
      expect(newPlaceRes.status).toBe(201);
      newPlaceId = newPlaceRes.data.place.id;

      const patchedPlace = await apiJson<{ place: PlaceSummary }>(
        `/api/v1/places/${newPlaceId}`,
        {
          method: "PATCH",
          body: { note: "Upravená poznámka" },
        },
      );
      expect(patchedPlace.status).toBe(200);
      expect(patchedPlace.data.place.note).toBe("Upravená poznámka");

      const membersRes = await apiJson<{
        place_id: string;
        members: Array<{ person_id: string; role: string }>;
      }>(`/api/v1/places/${newPlaceId}/members`, {
        method: "PUT",
        body: {
          members: [
            { person_id: newPersonRes.data.person.id, role: "viewer" },
            { person_id: IDS.people.ja, role: "owner" },
          ],
        },
      });
      expect(membersRes.status).toBe(200);
      expect(membersRes.data.members).toHaveLength(2);
    } finally {
      if (newPlaceId) {
        await pool.query("DELETE FROM places WHERE id = $1", [newPlaceId]);
      }
      await pool.query("DELETE FROM people WHERE id = $1", [
        newPersonRes.data.person.id,
      ]);
    }
  });

  it("Auth middleware správně odmítá neplatné X-Dev-Person-Id nebo nenastavené JWT", async () => {
    const invalidUuid = await apiJson<{ error: string }>("/api/v1/items", {
      headers: { "X-Dev-Person-Id": "not-a-uuid" },
    });
    expect(invalidUuid.status).toBe(400);

    const unknownPerson = await apiJson<{ error: string }>("/api/v1/items", {
      headers: { "X-Dev-Person-Id": "99999999-9999-4999-8999-999999999999" },
    });
    expect(unknownPerson.status).toBe(401);

    const missingJwtVerifier = await apiJson<{ error: string }>("/api/v1/items", {
      headers: { Authorization: "Bearer fake-token" },
    });
    expect(missingJwtVerifier.status).toBe(401);
  });

  it("Kategorie: CRUD, filtrování položek podle category_id a zachování položek po smazání kategorie", async () => {
    const listJa = await apiJson<{ categories: CategoryWithCount[] }>(
      "/api/v1/categories",
      { personId: IDS.people.ja },
    );
    expect(listJa.status).toBe(200);
    expect(listJa.data.categories.length).toBeGreaterThanOrEqual(8);

    const electronics = listJa.data.categories.find((c) => c.slug === "electronics")!;
    const vehicleJa = listJa.data.categories.find((c) => c.slug === "vehicle")!;
    expect(electronics.item_count).toBeGreaterThanOrEqual(2);
    expect(vehicleJa.item_count).toBeGreaterThanOrEqual(1); // Já nevidí soukromou Octavii 3

    const listTata = await apiJson<{ categories: CategoryWithCount[] }>(
      "/api/v1/categories",
      { personId: IDS.people.tata },
    );
    expect(listTata.status).toBe(200);
    const vehicleTata = listTata.data.categories.find((c) => c.slug === "vehicle")!;
    expect(vehicleTata.item_count).toBe(vehicleJa.item_count + 1); // Táta vidí navíc Octavii 3

    // Filtrování GET /items?category_id=... v kombinaci s place_id a q
    const filteredElectronics = await apiJson<{ items: ItemListEntry[] }>(
      `/api/v1/items?category_id=${electronics.id}&place_id=${IDS.places.oldricha39}&q=TCL`,
      { personId: IDS.people.ja },
    );
    expect(filteredElectronics.status).toBe(200);
    expect(filteredElectronics.data.items).toHaveLength(1);
    expect(filteredElectronics.data.items[0]?.id).toBe(IDS.items.tvTclP610);
    expect(filteredElectronics.data.items[0]?.category?.slug).toBe("electronics");

    // Vytvoření vlastní kategorie bez explicitního slugu (auto-generování z češtiny)
    const createdCatRes = await apiJson<{ category: Category }>(
      "/api/v1/categories",
      {
        method: "POST",
        personId: IDS.people.ja,
        body: {
          name: "Chytrá domácnost",
          icon: "cpu",
          default_warranty_months: 36,
          field_templates: [
            { key: "protocol", label: "Protokol", placeholder: "Zigbee / Matter" },
          ],
        },
      },
    );
    expect(createdCatRes.status).toBe(201);
    const createdCat = createdCatRes.data.category;
    expect(createdCat.slug).toBe("chytra_domacnost");
    expect(createdCat.default_warranty_months).toBe(36);
    expect(createdCat.field_templates).toHaveLength(1);

    // Položka v této kategorii
    const itemRes = await apiJson<{ item: ItemDetail }>("/api/v1/items", {
      method: "POST",
      personId: IDS.people.ja,
      body: {
        name: "Teploměr Aquara",
        category_id: createdCat.id,
        place_id: IDS.places.oldricha39,
      },
    });
    expect(itemRes.status).toBe(201);
    const tempItemId = itemRes.data.item.id;
    expect(itemRes.data.item.category?.slug).toBe("chytra_domacnost");

    try {
      const patchedCat = await apiJson<{ category: Category }>(
        `/api/v1/categories/${createdCat.id}`,
        {
          method: "PATCH",
          personId: IDS.people.ja,
          body: {
            name: "Chytrá domácnost IoT",
            default_warranty_months: 24,
          },
        },
      );
      expect(patchedCat.status).toBe(200);
      expect(patchedCat.data.category.name).toBe("Chytrá domácnost IoT");
      expect(patchedCat.data.category.default_warranty_months).toBe(24);

      const delCatRes = await apiJson<{ deleted: boolean }>(
        `/api/v1/categories/${createdCat.id}`,
        {
          method: "DELETE",
          personId: IDS.people.ja,
        },
      );
      expect(delCatRes.status).toBe(200);
      expect(delCatRes.data.deleted).toBe(true);

      // Položka zůstane zachována s category_id = null
      const itemAfterDel = await apiJson<{ item: ItemDetail }>(
        `/api/v1/items/${tempItemId}`,
        { personId: IDS.people.ja },
      );
      expect(itemAfterDel.status).toBe(200);
      expect(itemAfterDel.data.item.category_id).toBeNull();
      expect(itemAfterDel.data.item.category).toBeNull();
    } finally {
      await pool.query("DELETE FROM items WHERE id = $1", [tempItemId]);
      await pool.query("DELETE FROM categories WHERE id = $1", [createdCat.id]);
    }
  });

  it("Lidé a Položky: mazání osoby přes DELETE /people/:id, změna místa a PUT /items/:id/people", async () => {
    const personRes = await apiJson<{ person: Person }>("/api/v1/people", {
      method: "POST",
      body: { name: "Testovací osoba", nickname: "TO" },
    });
    expect(personRes.status).toBe(201);
    const tempPersonId = personRes.data.person.id;

    const itemRes = await apiJson<{ item: ItemDetail }>("/api/v1/items", {
      method: "POST",
      personId: IDS.people.ja,
      body: {
        name: "Přenosná položka",
        place_id: IDS.places.oldricha39,
      },
    });
    expect(itemRes.status).toBe(201);
    const tempItemId = itemRes.data.item.id;

    try {
      // Změna místa položky přes PATCH
      const movedRes = await apiJson<{ item: ItemDetail }>(
        `/api/v1/items/${tempItemId}`,
        {
          method: "PATCH",
          personId: IDS.people.ja,
          body: { place_id: IDS.places.kulna },
        },
      );
      expect(movedRes.status).toBe(200);
      expect(movedRes.data.item.place_id).toBe(IDS.places.kulna);
      expect(movedRes.data.item.place_path).toBe("Chata -> Kůlna");

      // Změna majitelů/rolí přes PUT /items/:id/people
      const peopleRes = await apiJson<{
        item_id: string;
        people: Array<{ person_id: string; role: string }>;
        item: ItemDetail | null;
      }>(`/api/v1/items/${tempItemId}/people`, {
        method: "PUT",
        headers: { "X-Dev-Scope": "family" },
        body: {
          people: [
            { person_id: tempPersonId, role: "owner" },
            { person_id: IDS.people.tata, role: "borrower" },
          ],
        },
      });
      expect(peopleRes.status).toBe(200);
      expect(peopleRes.data.people).toHaveLength(2);
      expect(peopleRes.data.item?.people.map((p) => `${p.person_id}:${p.role}`)).toContain(
        `${tempPersonId}:owner`,
      );

      // Soukromá položka nepovolí vyprázdnit vlastníky (testováno jako aktuální vlastník Táta)
      const makePrivateRes = await apiJson<{ item: ItemDetail }>(
        `/api/v1/items/${tempItemId}`,
        {
          method: "PATCH",
          personId: IDS.people.tata,
          body: { is_private: true },
        },
      );
      expect(makePrivateRes.status).toBe(200);

      const emptyPrivateRes = await apiJson<{ error: string }>(
        `/api/v1/items/${tempItemId}/people`,
        {
          method: "PUT",
          personId: IDS.people.tata,
          body: { people: [] },
        },
      );
      expect(emptyPrivateRes.status).toBe(400);

      // Smazání osoby odstraní vazbu z person_items, ale položka zůstane zachována
      const delPersonRes = await apiJson<{ deleted: boolean }>(
        `/api/v1/people/${tempPersonId}`,
        { method: "DELETE" },
      );
      expect(delPersonRes.status).toBe(200);
      expect(delPersonRes.data.deleted).toBe(true);

      const afterPersonDel = await apiJson<{ item: ItemDetail }>(
        `/api/v1/items/${tempItemId}`,
        { personId: IDS.people.tata },
      );
      expect(afterPersonDel.status).toBe(200);
      expect(
        afterPersonDel.data.item.people.some((p) => p.person_id === tempPersonId),
      ).toBe(false);
    } finally {
      await pool.query("DELETE FROM items WHERE id = $1", [tempItemId]);
      await pool.query("DELETE FROM people WHERE id = $1", [tempPersonId]);
    }
  });

  it("Kaskádové mazání osoby i místa/pod-místa: volba items=keep vs items=delete", async () => {
    // 1. Mazání osoby s items=delete smaže pouze její výhradní položky, spoluvlastněné zachová
    const personBRes = await apiJson<{ person: Person }>("/api/v1/people", {
      method: "POST",
      body: { name: "Dočasný vlastník" },
    });
    expect(personBRes.status).toBe(201);
    const pId = personBRes.data.person.id;

    const exclusiveItemRes = await apiJson<{ item: ItemDetail }>("/api/v1/items", {
      method: "POST",
      personId: pId,
      body: { name: "Výhradní věc osoby" },
    });
    const sharedItemRes = await apiJson<{ item: ItemDetail }>("/api/v1/items", {
      method: "POST",
      personId: IDS.people.ja,
      body: {
        name: "Spoluvlastněná věc",
        owner_person_ids: [IDS.people.ja, pId],
      },
    });
    const exclusiveId = exclusiveItemRes.data.item.id;
    const sharedId = sharedItemRes.data.item.id;

    try {
      const delPersonItemsRes = await apiJson<{
        deleted: boolean;
        deleted_items_count: number;
      }>(`/api/v1/people/${pId}?items=delete`, { method: "DELETE" });
      expect(delPersonItemsRes.status).toBe(200);
      expect(delPersonItemsRes.data.deleted).toBe(true);
      expect(delPersonItemsRes.data.deleted_items_count).toBe(1);

      const exCheck = await pool.query("SELECT id FROM items WHERE id = $1", [
        exclusiveId,
      ]);
      expect(exCheck.rows).toHaveLength(0);

      const shCheck = await pool.query("SELECT id FROM items WHERE id = $1", [
        sharedId,
      ]);
      expect(shCheck.rows).toHaveLength(1);
    } finally {
      await pool.query("DELETE FROM items WHERE id = ANY($1::uuid[])", [
        [exclusiveId, sharedId],
      ]);
      await pool.query("DELETE FROM people WHERE id = $1", [pId]);
    }

    // 2. Mazání místa a pod-místa: items=keep přesune předměty do Bez místa, items=delete je smaže
    const rootKeep = await apiJson<{ place: PlaceSummary }>("/api/v1/places", {
      method: "POST",
      body: { name: "Dočasný dům Keep" },
    });
    const subKeep = await apiJson<{ place: PlaceSummary }>("/api/v1/places", {
      method: "POST",
      body: { parent_place_id: rootKeep.data.place.id, name: "Podkroví Keep" },
    });
    const itemKeep = await apiJson<{ item: ItemDetail }>("/api/v1/items", {
      method: "POST",
      personId: IDS.people.ja,
      body: { name: "Zachovaná věc z pod-místa", place_id: subKeep.data.place.id },
    });

    const rootDel = await apiJson<{ place: PlaceSummary }>("/api/v1/places", {
      method: "POST",
      body: { name: "Dočasný sklad Delete" },
    });
    const subDel = await apiJson<{ place: PlaceSummary }>("/api/v1/places", {
      method: "POST",
      body: { parent_place_id: rootDel.data.place.id, name: "Skříň Delete" },
    });
    const itemDel = await apiJson<{ item: ItemDetail }>("/api/v1/items", {
      method: "POST",
      personId: IDS.people.ja,
      body: { name: "Smazaná věc ze skladu", place_id: subDel.data.place.id },
    });

    try {
      const delKeepRes = await apiJson<{
        deleted: boolean;
        deleted_places_count: number;
        deleted_items_count: number;
      }>(`/api/v1/places/${rootKeep.data.place.id}?items=keep`, {
        method: "DELETE",
      });
      expect(delKeepRes.status).toBe(200);
      expect(delKeepRes.data.deleted_places_count).toBe(2);
      expect(delKeepRes.data.deleted_items_count).toBe(0);

      const preservedItem = await apiJson<{ item: ItemDetail }>(
        `/api/v1/items/${itemKeep.data.item.id}`,
        { personId: IDS.people.ja },
      );
      expect(preservedItem.status).toBe(200);
      expect(preservedItem.data.item.place_id).toBeNull();

      const delAllRes = await apiJson<{
        deleted: boolean;
        deleted_places_count: number;
        deleted_items_count: number;
      }>(`/api/v1/places/${rootDel.data.place.id}?items=delete`, {
        method: "DELETE",
      });
      expect(delAllRes.status).toBe(200);
      expect(delAllRes.data.deleted_places_count).toBe(2);
      expect(delAllRes.data.deleted_items_count).toBe(1);

      const purgedCheck = await pool.query("SELECT id FROM items WHERE id = $1", [
        itemDel.data.item.id,
      ]);
      expect(purgedCheck.rows).toHaveLength(0);
    } finally {
      await pool.query("DELETE FROM items WHERE id = ANY($1::uuid[])", [
        [itemKeep.data.item.id, itemDel.data.item.id],
      ]);
      await pool.query("DELETE FROM places WHERE id = ANY($1::uuid[])", [
        [
          rootKeep.data.place.id,
          subKeep.data.place.id,
          rootDel.data.place.id,
          subDel.data.place.id,
        ],
      ]);
    }
  });
});

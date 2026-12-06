import type { PersonWithCounts, UpcomingEvent } from "@inventar/shared";
import { FileText, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import type { Perspective } from "../lib/api.js";
import {
  EVENT_TYPE_LABELS,
  addYearsToIsoDate,
  formatCountdownCz,
  formatDateCz,
  getTodayIso,
} from "../lib/format.js";
import { useRenewEventMutation, useUpcomingEventsQuery } from "../lib/queries.js";

interface DeadlinesTabProps {
  people: PersonWithCounts[];
  perspective: Perspective;
  onChangePerspective: (next: Perspective) => void;
  onOpenItem: (itemId: string) => void;
  onOpenAttachment: (attachmentId: string) => void;
}

export function DeadlinesTab({
  people,
  perspective,
  onChangePerspective,
  onOpenItem,
  onOpenAttachment,
}: DeadlinesTabProps) {
  const { data: events = [], isLoading, error } = useUpcomingEventsQuery(perspective);
  const renewMutation = useRenewEventMutation(perspective);

  const [renewingEventId, setRenewingEventId] = useState<string | null>(null);
  const [customDate, setCustomDate] = useState<string>(getTodayIso());

  const grouped = useMemo(() => {
    const attention: UpcomingEvent[] = [];
    const soon: UpcomingEvent[] = [];
    const active: UpcomingEvent[] = [];

    for (const ev of events) {
      const days = ev.days_remaining ?? 9999;
      if (days <= 30) {
        attention.push(ev);
      } else if (days <= 90) {
        soon.push(ev);
      } else {
        active.push(ev);
      }
    }

    return { attention, soon, active };
  }, [events]);

  const chipCls = (active: boolean) =>
    `shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition whitespace-nowrap ${
      active
        ? "border-zinc-900 bg-zinc-900 text-white"
        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
    }`;

  async function handleRenew(ev: UpcomingEvent, validUntil: string) {
    await renewMutation.mutateAsync({
      eventId: ev.id,
      input: {
        valid_until: validUntil,
        starts_at: ev.valid_until ?? getTodayIso(),
      },
    });
    setRenewingEventId(null);
  }

  function renderSection(
    title: string,
    subtitle: string,
    list: UpcomingEvent[],
    tone: "attention" | "soon" | "active",
  ) {
    return (
      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xs font-semibold tracking-wide text-zinc-700 uppercase">
            {title}
          </h2>
          <span className="text-xs text-zinc-500">
            {subtitle} · {list.length}
          </span>
        </div>

        {list.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-4 text-xs text-zinc-500">
            V této kategorii nejsou žádné termíny.
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white divide-y divide-zinc-200">
            {list.map((ev) => {
              const isOverdue = ev.is_overdue;
              const isRenewing = renewingEventId === ev.id;
              const baseDate = ev.valid_until ?? getTodayIso();

              return (
                <div key={ev.id} className="px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenItem(ev.item_id)}
                          className="text-sm font-medium text-zinc-900 hover:text-blue-600"
                        >
                          {ev.item_name}
                        </button>
                        {ev.item_place_path && (
                          <span className="text-xs text-zinc-500">
                            · {ev.item_place_path}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-600">
                        {EVENT_TYPE_LABELS[ev.type]}: {ev.title} ·{" "}
                        <span className="text-zinc-500">
                          {formatDateCz(ev.valid_until)}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-2 py-0.5 text-xs font-medium ${
                          isOverdue
                            ? "border-red-200 bg-red-50 text-red-700"
                            : tone === "attention"
                              ? "border-amber-200 bg-amber-50 text-amber-800"
                              : "border-zinc-200 bg-zinc-50 text-zinc-600"
                        }`}
                      >
                        {formatCountdownCz(ev.days_remaining)}
                      </span>

                      {ev.primary_attachment_id && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenAttachment(ev.primary_attachment_id!)
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                        >
                          <FileText className="h-3.5 w-3.5 text-zinc-500" />
                          Otevřít doklad
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (isRenewing) {
                            setRenewingEventId(null);
                          } else {
                            setCustomDate(addYearsToIsoDate(baseDate, 1));
                            setRenewingEventId(ev.id);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5 text-zinc-500" />
                        Obnovit
                      </button>
                    </div>
                  </div>

                  {isRenewing && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-md border border-zinc-200 bg-[#FAFAFA] px-3 py-2 text-xs">
                      <span className="font-medium text-zinc-600">
                        Nová platnost:
                      </span>
                      <button
                        type="button"
                        disabled={renewMutation.isPending}
                        onClick={() =>
                          void handleRenew(ev, addYearsToIsoDate(baseDate, 1))
                        }
                        className="rounded border border-zinc-200 bg-white px-2.5 py-1 font-medium text-zinc-800 hover:bg-zinc-100"
                      >
                        +1 rok
                      </button>
                      <button
                        type="button"
                        disabled={renewMutation.isPending}
                        onClick={() =>
                          void handleRenew(ev, addYearsToIsoDate(baseDate, 2))
                        }
                        className="rounded border border-zinc-200 bg-white px-2.5 py-1 font-medium text-zinc-800 hover:bg-zinc-100"
                      >
                        +2 roky
                      </button>
                      <input
                        type="date"
                        value={customDate}
                        onChange={(e) => setCustomDate(e.target.value)}
                        className="h-7 rounded border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        disabled={renewMutation.isPending || !customDate}
                        onClick={() => void handleRenew(ev, customDate)}
                        className="rounded bg-blue-600 px-2.5 py-1 font-medium text-white hover:bg-blue-700"
                      >
                        Potvrdit
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="flex flex-col">
      {/* Sticky perspective bar */}
      <div className="sticky top-0 z-20 border-b border-zinc-200 bg-[#FAFAFA]/95 px-4 py-3 backdrop-blur-xs sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-sm font-semibold text-zinc-900">
            Termíny a záruky
          </h1>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => onChangePerspective("family")}
              className={chipCls(perspective === "family")}
            >
              Všichni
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
        </div>
      </div>

      <div className="space-y-6 px-4 py-4 sm:px-6">
        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error instanceof Error ? error.message : "Chyba při načítání termínů."}
          </p>
        )}

        {isLoading && events.length === 0 ? (
          <p className="text-xs text-zinc-500">Načítám termíny...</p>
        ) : (
          <>
            {renderSection(
              "Vyžaduje pozornost",
              "prošlé a do 30 dnů",
              grouped.attention,
              "attention",
            )}
            {renderSection("Brzy", "1–3 měsíce", grouped.soon, "soon")}
            {renderSection("Aktivní", "nad 3 měsíce", grouped.active, "active")}
          </>
        )}
      </div>
    </div>
  );
}

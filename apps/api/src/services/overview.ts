import type { InventoryOverview, PlaceSummary } from "@inventar/shared";
import { type AuthContext, resolvePersonScope } from "../middleware/auth.js";
import { listUpcomingEventsV1 } from "./events.js";
import { listItemsV1 } from "./items.js";
import { listPeopleV1, listPlacesV1 } from "./people-places.js";

export async function getOverviewV1(
  auth: AuthContext,
  requestedPersonId?: string,
): Promise<InventoryOverview> {
  const scope = resolvePersonScope(auth, requestedPersonId);
  const effectiveAuth: AuthContext = {
    ...auth,
    personId: scope.viewerPersonId,
  };

  const [visibleItems, upcomingEvents, places, people] = await Promise.all([
    listItemsV1(effectiveAuth, {
      person_id: scope.filterPersonId,
      include_subplaces: true,
    }),
    listUpcomingEventsV1(effectiveAuth, {
      person_id: scope.filterPersonId,
      days: 3650,
      include_overdue: true,
    }),
    listPlacesV1(effectiveAuth, {
      tree: false,
      person_id: scope.viewerPersonId,
    }) as Promise<PlaceSummary[]>,
    listPeopleV1(),
  ]);

  const needsReviewItems = visibleItems.filter((item) => item.needs_review);
  const attachmentsCount = visibleItems.reduce(
    (sum, item) => sum + item.attachments_count,
    0,
  );

  return {
    stats: {
      total_items: visibleItems.length,
      private_items: visibleItems.filter((item) => item.is_private).length,
      needs_review_items: needsReviewItems.length,
      upcoming_events_count: upcomingEvents.length,
      places_count: places.length,
      people_count: people.length,
      attachments_count: attachmentsCount,
    },
    upcoming_events: upcomingEvents,
    needs_review_items: needsReviewItems,
  };
}

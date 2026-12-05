import { AnniversaryMotif, PageHero } from "../components/PageHero";
import { EventDays } from "./EventDays";

/** Event Days (2026-12-05): its own menu section for Budget / RBI days and the Nifty heavyweights' own event dates. */
export function EventDaysPage() {
  return (
    <div className="page anniv-page events-page">
      <PageHero
        tone="events"
        eyebrow="Calendar · what moves Nifty"
        title="Event Days"
        subtitle="Results and meetings of Nifty's biggest companies, Budget, election and RBI days — and what the market did on those days before."
        motif={<AnniversaryMotif />}
      >
        <span className="hero-pill">Updated every evening</span>
        <span className="hero-pill hero-pill-soft">History only — not a signal</span>
      </PageHero>
      <EventDays />
    </div>
  );
}

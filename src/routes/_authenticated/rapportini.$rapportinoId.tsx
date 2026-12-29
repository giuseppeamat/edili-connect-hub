import { createFileRoute } from "@tanstack/react-router";
import { RapportinoDetail } from "@/components/rapportini/rapportino-detail";

export const Route = createFileRoute("/_authenticated/rapportini/$rapportinoId")({
  head: () => ({
    meta: [
      { title: "Dettaglio rapportino — CantiereOS" },
      { name: "description", content: "Dettaglio del rapportino operativo." },
      { property: "og:title", content: "Dettaglio rapportino — CantiereOS" },
      { property: "og:description", content: "Presenze e ore per lavorazione nel rapportino operativo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RapportinoDetailPage,
});

function RapportinoDetailPage() {
  const { rapportinoId } = Route.useParams();
  return <RapportinoDetail rapportinoId={rapportinoId} />;
}

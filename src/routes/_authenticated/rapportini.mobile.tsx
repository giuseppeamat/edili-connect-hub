import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { MobileRapportino } from "@/components/rapportini/mobile-rapportino";
export const Route = createFileRoute("/_authenticated/rapportini/mobile")({
  validateSearch: z.object({ id: z.string().uuid().optional() }),
  head: () => ({
    meta: [
      { title: "Rapportino da telefono — CantiereOS" },
      {
        name: "description",
        content:
          "Presenze, ore per persona e lavorazione nel rapportino giornaliero di CantiereOS.",
      },
      { property: "og:title", content: "Rapportino da telefono — CantiereOS" },
      {
        property: "og:description",
        content: "Compilazione del rapportino giornaliero per squadra e lavorazione.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => {
    const { id } = Route.useSearch();
    return <MobileRapportino {...(id ? { rapportinoId: id } : {})} />;
  },
});

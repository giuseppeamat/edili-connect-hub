<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Rapportini: righe persona–ore–lavorazione (`rapportini_personale.lavorazione_id` → voce budget con `preventivo_voce_id`); il costo per lavorazione è in `rapportini_costi.lavorazione_id`, mentre `budget_voce_id` resta la voce mensile "Manodopera interna". Why: D/E sommano il reale per lavorazione senza duplicare i totali di budget.
- Le RPC righe personale identificano le righe per `id` (fallback persona+lavorazione); limite 24 h per persona = somma righe, verificato da trigger differito. Why: la stessa persona può comparire su più righe.
- The mobile rapportino flow uses allowlisted operational DTOs and one atomic draft RPC delegating completed edits to C1 correction/accounting; incomplete inputs persist in the existing report, not browser storage. Why: recovery and economic-field exclusion must hold at the server boundary.
- Keep desktop rapportino presentation separate from the mobile flow; share C1 hour rules and the canonical work selector. Why: mobile ergonomics must not change desktop accounting or correction behavior.
- Scheda Lavorazioni (blocco D): una lavorazione = `preventivo_voce_id` delle voci budget; manodopera reale da `rapportini_costi.lavorazione_id`, altri costi da `importo_sostenuto` delle voci budget collegate, ore da rapportini approvati; semaforo e stima a finire calcolati in `src/lib/consuntivo-lavorazioni.ts`. Why: un solo punto testato per le regole, e nessun doppio conteggio con la voce mensile "Manodopera interna".
- `get_consuntivo_lavorazioni` omette i campi economici lato server per chi non ha `can_see_econ`; la spunta "Completata" si scrive solo via `set_lavorazione_completata` (proprietario/amministratore). Why: il capocantiere vede solo ore.
- Analisi lavorazioni is a separate report module: its read RPC delegates to get_consuntivo_lavorazioni, and its calculations delegate to calcolaRiga/marginePct/semaforo; report-only assignments never update estimates or budgets. Why: cross-project comparisons must match D without changing the source modules.
- Costi sostenuti di commessa: unica fonte la RPC `get_costi_sostenuti_commesse`, letta con `fetchCostiSostenuti` e applicata con `applicaCosti` (`src/lib/costi-sostenuti.ts`); i valori derivati si calcolano in lettura e `commesse.costi_sostenuti` resta la sola parte inserita a mano. Why: elenco, Panoramica, Budget e dashboard devono dare lo stesso numero senza riscrivere dati.
- Il dettaglio rapportino è il componente `RapportinoDetail` (desktop e telefono), usato sia dalla pagina `/rapportini/$rapportinoId` sia dentro la commessa con stato in `?tab&rapportino&rtab`. Why: stesse funzioni e permessi nei due punti di ingresso, senza copie.
- The enterprise price list is a separate module (`prezziario_voci`); estimate rows reference immutable, RPC-only price snapshots shared by copies/versions, and price-list sales prices never populate planned costs or hours. Why: updates must not change existing estimates or leak internal thresholds into customer documents.

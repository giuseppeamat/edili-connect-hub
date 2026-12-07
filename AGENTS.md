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

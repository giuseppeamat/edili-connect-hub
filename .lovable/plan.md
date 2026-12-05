# Piano modifiche cliente — Controllo di gestione, Rapportini, Contabilità, Resi

Verificato sul database: `preventivo_categorie` (macrovoci) e `preventivo_voci` (sottovoci, con `categoria_id`, costo/prezzo/margine); `commessa_fasi`; `commessa_budget_voci` (tipo ricavo/costo, categorie manodopera/materiali/subappalti/noleggi…, `preventivo_voce_id`, `fase_id`); `rapportini` ha un solo `fase_id` e un campo `ore` (0–240); `rapportini_personale` (ore 0–24 per persona, tariffa congelata); `rapportini_costi` (per persona, con `fase_id` e `budget_voce_id`, storno via stato). Non esistono tabelle fatture né catalogo voci.

---

## BLOCCO 1 — Controllo di gestione per lavorazione

### A. Catalogo voci e import computo — complessità ALTA (import), MEDIA (catalogo)
- Esiste: macrovoci/sottovoci solo dentro il singolo preventivo; `preventivo_templates` (da verificare se riusabile come base).
- Aggiungere: tabelle `catalogo_macrovoci` e `catalogo_sottovoci` per organizzazione (codice, descrizione, unità, prezzo/costo di riferimento, ore/unità di riferimento), con seed delle 6 macrovoci standard; pagina "Catalogo lavorazioni"; nel preventivo "Aggiungi da catalogo". Ogni macrovoce/sottovoce del preventivo conserva un `catalogo_*_id` facoltativo: è la chiave che rende possibile il confronto tra cantieri (punto E).
- Import computo, prima versione realistica: **Excel/CSV con mappatura colonne** (codice, descrizione, U.M., quantità, prezzo, macrovoce), anteprima, salvataggio della mappatura per riuso. Gli export ACCA/Primus si esportano già in Excel, quindi coperti da qui.
- Seconda versione: **PDF con AI** (stesso schema delle bolle: estrazione → schermata verifica → conferma). Terza (opzionale): formato nativo ACCA XPWE/XML, solo se il cliente fornisce file reali.
- Rischi: nessuno sui dati esistenti (solo colonne nuove nullable).

### B. Ore e costi previsti per sottovoce — complessità MEDIA
- Esiste: `costo_unitario`/`costo_totale` unici per voce.
- Aggiungere su `preventivo_voci`: `ore_previste`, `costo_manodopera_previsto` (ore × tariffa aziendale già esistente), `costo_materiali_previsto`, `costo_noli_previsto`, `costo_subappalti_previsto`; `costo_totale` diventa la somma quando i dettagli sono valorizzati, altrimenti resta come oggi.
- Conversione in commessa: l'import budget crea le voci di costo per categoria legate a `preventivo_voce_id` e copia le ore previste.
- Rischi: preventivi già convertiti non vengono toccati; i preventivi vecchi hanno dettagli vuoti (trattati come "costo non ripartito").

### C. Rapportino con ore per lavorazione — complessità ALTA
- Aggiungere tabella `rapportini_personale_lavorazioni` (riga personale → sottovoce commessa, ore). Vincolo: somma ore lavorazioni = ore della persona (verificato all'invio, non in bozza).
- La "sottovoce della commessa" = `commessa_budget_voci` di tipo ricavo/importata dal preventivo (o nuova tabella `commessa_lavorazioni` se più pulito: decisione nel blocco tecnico).
- Contabilizzazione: `rapportini_costi` passa a una riga per persona × lavorazione (aggiunta colonna `lavorazione_id`), costo = ore × tariffa congelata della persona.
- Mobile: scheda "Ripartisci ore" con griglia persone × lavorazioni, pulsanti rapidi "uguale per tutti" (es. 2h a tutti su una voce) e indicatore "ore residue da ripartire". Il capocantiere vede solo ore, mai costi (pattern `can_see_econ` già esistente).
- Rapportini esistenti: restano validi senza ripartizione; nei report finiscono in "Non attribuito a lavorazione" della commessa. Nessuna migrazione dei costi già contabilizzati. Opzionale: ripartizione retroattiva manuale con storno/ricontabilizzazione.
- Rischi: è il punto più delicato (contabilizzazione, storni, ricalcolo retroattivo già esistente da adeguare).

### D. Preventivo vs consuntivo per sottovoce e macrovoce — complessità MEDIA-ALTA
- Esiste: budget per voce con previsto/impegnato/sostenuto e KPI commessa.
- Aggiungere: RPC `get_consuntivo_lavorazioni(commessa_id)` che per sottovoce/macrovoce restituisce ricavo, costo previsto, costo reale (manodopera da `rapportini_costi`, materiali da righe bolla, noli/subappalti da subappalti e bolle, poi fatture ricevute dal punto G), ore previste vs reali, margine e semaforo. Richiede che righe bolla e subappalti abbiano una sottovoce facoltativa.
- Semaforo: verde margine ≥ 20%, giallo 0–20%, rosso < 0. Regola testata con Vitest.
- Nuova scheda "Lavorazioni" nel dettaglio commessa, aggiornata in tempo reale, solo per ruoli economici (gli altri vedono solo ore).

### E. Report su tutti i cantieri — complessità MEDIA
- Pagina "Analisi lavorazioni": raggruppa per voce di catalogo (da A) su tutte le commesse, con margine %, ore/unità reali vs previste, semaforo, filtri per periodo e stato commessa. Voci senza legame al catalogo raggruppate per descrizione o escluse.

## BLOCCO 2 — Rapportini

### F. Modifica rapportino, data compresa — complessità MEDIA
- Esiste: modifica solo in bozza/respinto; ricalcolo retroattivo costi con dry-run; storno per riga.
- Proposta: azione "Correggi rapportino" anche su approvato/contabilizzato. Alla conferma: storno di tutte le righe di costo esistenti, salvataggio modifiche (data, ore, persone, lavorazioni), ricontabilizzazione con la **tariffa valida alla nuova data**; se manca la tariffa, la riga va in "tariffa mancante" come oggi. Anteprima prima/dopo del costo per i ruoli economici. Motivo obbligatorio e audit log.
- Chi: proprietario, amministratore/amministrazione, responsabile commessa; capocantiere solo sui propri rapportini non ancora approvati. Bloccato se la commessa è chiusa/budget bloccato.
- Rischi: cambio periodo di riferimento del costo (mese contabile diverso) — da segnalare nell'anteprima.

## BLOCCO 3 — Contabilità

### G. Fatture emesse e ricevute — complessità ALTA
- Aggiungere `fatture` (direzione emessa/ricevuta, cliente o fornitore, numero, data, data competenza IVA, imponibile, IVA, totale, regime IVA, stato pagamento, commessa facoltativa, documento collegato) e `fatture_righe` (descrizione, imponibile, aliquota, natura IVA, sottovoce facoltativa).
- Import: **XML FatturaPA** prima (formato strutturato, affidabile, contiene aliquote, natura N6.x reverse charge, split payment `EsigibilitaIVA=S`); PDF con AI dopo, riusando il flusso bolle.
- Le fatture ricevute collegate a commessa/sottovoce alimentano il costo reale in D, evitando doppi conteggi con bolle già collegate (collegamento fattura ↔ bolle).

### H. Liquidazione IVA mensile — complessità MEDIA
- Pagina per mese: IVA a debito (emesse esigibili), IVA a credito (ricevute detraibili), saldo, dettaglio per aliquota 22/10/4.
- Prima versione: aliquote ordinarie, **reverse charge** (fattura ricevuta: IVA sia a debito che a credito, saldo zero; fattura emessa: nessuna IVA), **split payment** (emessa: IVA esclusa dal debito), esente/non imponibile. Fuori dalla prima versione: IVA per cassa, pro-rata, credito anno precedente (solo campo manuale), F24. Report indicativo, da validare col commercialista.

## BUG

### I. Resi con prezzo negativo — complessità BASSA-MEDIA
- Trovato: vincoli `>= 0` su `preventivo_voci` (prezzo, costo, quantità), `commessa_budget_voci` (prezzo, quantità, importi), `rapportini_bolle_righe` (prezzo ≥ 0 e quantità > 0); nell'interfaccia `min="0"` in `bolle-section.tsx` e nel form bolla.
- Soluzione proposta: **tipo riga "reso"** (`tipo_riga` = normale/reso) sulle righe bolla: l'utente inserisce quantità e prezzo positivi, il totale riga è calcolato negativo. I vincoli restano (niente numeri negativi "sporchi"), i totali bolla sommano correttamente, il badge "Reso" è visibile. Stesso approccio per bolle intere di reso (DDT di reso: flag sulla testata). Su preventivi/budget i resi non servono: non si toccano.
- Rischi: nessuno sulle righe esistenti (default "normale"); da adeguare calcolo totali, verifica totali dell'estrazione AI e costo reale in D.

---

## Ordine proposto (blocchi piccoli, uno alla volta)

1. **I — Resi** (bug, isolato, rapido).
2. **F — Modifica rapportino con data** (si appoggia su storno/ricontabilizzazione esistenti; serve prima di C).
3. **A1 — Catalogo lavorazioni** + collegamento nel preventivo.
4. **B — Ore e costi previsti per sottovoce** + import nel budget commessa.
5. **C1 — Ripartizione ore per lavorazione** (modello dati + contabilizzazione).
6. **C2 — Interfaccia mobile ripartizione** e verifica con capocantiere.
7. **D — Scheda Lavorazioni con semaforo** (manodopera + bolle + subappalti).
8. **E — Report tra cantieri**.
9. **A2 — Import computo Excel/CSV**, poi **A3 — PDF con AI**.
10. **G1 — Fatture manuali + import XML FatturaPA**, poi **G2 — PDF**; collegamento al costo reale in D.
11. **H — Liquidazione IVA mensile**.

Ogni blocco chiude con: migrazione, test Vitest sulle regole (semaforo, somma ore, reso negativo, IVA reverse charge/split), prova dal vivo con utente proprietario e capocantiere, typecheck e build.

## Dettagli tecnici
- Tutte le nuove tabelle: `organization_id`, GRANT + RLS, trigger tenant, `updated_at` per optimistic locking, audit via `_log_audit`.
- Scritture via RPC SECURITY DEFINER; letture economiche filtrate con `can_see_econ` / `_rp_can_see_costs`.
- `rapportini_costi`: aggiunta `lavorazione_id` nullable; unicità per (`rapportino_personale_id`, `lavorazione_id`) sulle righe contabilizzate.
- Righe bolla: `tipo_riga` + `totale_riga` firmato calcolato; aggiornare `totaliBolla`, `verificaTotali` e `list_bolle`.
- Decisione da prendere al punto C: usare `commessa_budget_voci` come "sottovoce commessa" oppure nuova `commessa_lavorazioni` (consigliata: separa ricavo/struttura dai costi).

## Domande aperte
- Il cliente ha file reali di computo (Excel/PDF/ACCA) da usare come esempio?
- Per le fatture serve anche lo scadenziario pagamenti/incassi già nella prima versione?

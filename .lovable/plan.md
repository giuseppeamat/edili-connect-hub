# Piano modifiche cliente — Controllo di gestione, Rapportini, Contabilità, Resi

Verificato sul database: `preventivo_categorie` (macrovoci) e `preventivo_voci` (sottovoci, con `categoria_id`, costo/prezzo/margine); `commessa_fasi`; `commessa_budget_voci` (tipo ricavo/costo, categorie manodopera/materiali/subappalti/noleggi…, `preventivo_voce_id`, `fase_id`); `rapportini` ha un solo `fase_id` e un campo `ore` (0–240); `rapportini_personale` (ore 0–24 per persona, tariffa congelata); `rapportini_costi` (per persona, con `fase_id` e `budget_voce_id`, storno via stato). Non esistono tabelle fatture né catalogo voci.

---

## BLOCCO 1 — Controllo di gestione per lavorazione

### A. Catalogo voci e import computo — complessità ALTA
- Esiste: macrovoci/sottovoci solo dentro il singolo preventivo; nessun catalogo.
- Aggiungere: `catalogo_macrovoci` e `catalogo_sottovoci` per organizzazione (codice, descrizione, U.M., prezzo/costo di riferimento, ore/unità di riferimento, sinonimi per la mappatura). Pagina "Catalogo lavorazioni"; nel preventivo "Aggiungi da catalogo". Macrovoci e sottovoci del preventivo conservano un `catalogo_*_id` facoltativo (chiave per il confronto tra cantieri, punto E).
- Seed macrovoci (da PriMus + Excel + richiesta cliente): Accantieramento; Demolizioni; Scavi, rinterri, drenaggi e vespai; Opere strutturali in c.a. e acciaio; Opere murarie; Intonaci; Tinteggi e verniciature; Pavimenti e rivestimenti; Pacchetti pavimenti (sottofondi, massetti, isolanti); Soglie e bancali; Coibentazione; Opere in cartongesso; Finitura copertura; Impermeabilizzazioni; Lattonerie; Porte interne; Infissi esterni; Opere da fabbro; Fognature e utenze; Assistenza muraria agli impianti; Impianto elettrico; Impianto idraulico/termico; Sistemazioni esterne; Scala condominiale.
- Import computo, prima versione con **entrambi i formati**:
  - **Excel/CSV** (struttura del file del cliente): intestazione colonne trovata automaticamente (COD., DESCRIZIONE, MISURE, U.M., QUANTITA', PREZZO, IMPORTO); righe "FASE NN - NOME" = macrovoce; righe con codice (001, 014bis…) = sottovoce; righe senza codice sotto una voce (es. "Pareti esterne e murature di spessore 30 cm", "Tramezze", che nel computo di esempio fanno parte delle "nuove opere") = righe di dettaglio/misura della voce (descrizione + misura + U.M. + quantità), visibili nell'anteprima e salvate con la voce, mentre la quantità della voce resta la somma delle sue righe; righe "TOTALE…", vuote, titoli progetto/committente = ignorate. Mappatura colonne correggibile e salvabile.
  - **PDF PriMus**: estrazione testo locale (come le bolle) + lettura AI con schema rigido; intestazioni "Nome (Cat N)" = macrovoce; blocco voce = Num.Ord. + codice tariffa + data + descrizione lunga; righe di misura (par.ug./lung./larg./H peso) ignorate; quantità presa da "SOMMANO <U.M.> <quantità>"; prezzi vuoti ammessi; "RIPORTO" e riepilogo categorie finale ignorati (il riepilogo serve solo come controllo di coerenza). Documento di riferimento: 35 pagine, quindi elaborazione a pagine con avanzamento.
  - **Mappatura automatica** categoria/fase del computo → macrovoce del catalogo: prima per nome normalizzato e sinonimi, poi suggerimento AI (es. "PARETI E FINITURE VERTICALI" → Opere murarie / Intonaci / Tinteggi, scegliendo per singola voce quando la fase copre più macrovoci). Anteprima con macrovoce modificabile per riga, "Crea nuova macrovoce" se manca, confidenza per riga; nulla salvato prima della conferma.
  - Destinazione: nuovo preventivo o preventivo esistente (aggiunta voci). Formato nativo ACCA XPWE rimandato.
- Rischi: nessuno sui dati esistenti (solo colonne nuove nullable). Rischio tecnico: PDF lunghi e descrizioni spezzate su più righe — mitigato con test sui due file del cliente.

### B. Ore e costi previsti per sottovoce — complessità MEDIA
- Esiste: `costo_unitario`/`costo_totale` unici per voce.
- Aggiungere su `preventivo_voci`: `ore_previste`, `costo_manodopera_previsto` (ore × tariffa aziendale già esistente), `costo_materiali_previsto`, `costo_noli_previsto`, `costo_subappalti_previsto`; `costo_totale` diventa la somma quando i dettagli sono valorizzati, altrimenti resta come oggi.
- Conversione in commessa: l'import budget crea le voci di costo per categoria legate a `preventivo_voce_id` e copia le ore previste.
- Rischi: preventivi già convertiti non vengono toccati; i preventivi vecchi hanno dettagli vuoti (trattati come "costo non ripartito").

### C. Rapportino con ore per lavorazione — complessità ALTA
- Modello **a righe**: in un rapportino si aggiungono righe "Persona – ore – Lavorazione"; la stessa persona può comparire su più righe con lavorazioni diverse. Le ore di una persona sono la **somma delle sue righe** (max 24 al giorno per persona, tetto squadra 240 come oggi). Niente più vincolo "somma lavorazioni = ore persona".
- Dati: le righe diventano le righe di `rapportini_personale` (aggiunta `lavorazione_id` nullable, tolta l'unicità persona per rapportino se presente); il controllo 24h passa da "per riga" a "per persona sommata". Lavorazione = sottovoce della commessa (nuova `commessa_lavorazioni` generata dall'import del preventivo, consigliata).
- Contabilizzazione: una riga di costo per riga del rapportino (ore × tariffa della persona alla data), attribuita alla lavorazione.
- Mobile: lista di righe con pulsante grande "+ Aggiungi riga" (persona, ore a scatti di 30 min, lavorazione con ricerca); scorciatoia "Stesse ore a più persone": scegli attività e ore, spunta più persone, crea una riga per ciascuna; riepilogo ore per persona in fondo con avviso oltre 24h. Il capocantiere non vede costi né margini.
- Rapportini esistenti: le righe attuali restano valide con lavorazione vuota → nei report "Non attribuito a lavorazione". Nessuna modifica ai costi già contabilizzati; attribuzione successiva possibile con la correzione del punto F.

### D. Preventivo vs consuntivo per sottovoce e macrovoce — complessità MEDIA-ALTA
- Esiste: budget per voce con previsto/impegnato/sostenuto e KPI commessa.
- Aggiungere: RPC `get_consuntivo_lavorazioni(commessa_id)` che per sottovoce/macrovoce restituisce ricavo, costo previsto, costo reale (manodopera da `rapportini_costi`, materiali da righe bolla, noli/subappalti da subappalti e bolle, poi fatture ricevute dal punto G), ore previste vs reali, margine e semaforo. Richiede che righe bolla e subappalti abbiano una sottovoce facoltativa.
- Semaforo: verde margine ≥ 20%, giallo 0–20%, rosso < 0, con la **percentuale sempre visibile accanto al colore** (es. giallo 14,2%, rosso −3,5%), su sottovoce, macrovoce, commessa e report. Senza ricavo: grigio "n.d.". Regole testate con Vitest.
- Nuova scheda "Lavorazioni" nel dettaglio commessa, aggiornata in tempo reale, solo per ruoli economici (gli altri vedono solo ore).

### E. Report su tutti i cantieri — complessità MEDIA
- Pagina "Analisi lavorazioni": raggruppa per voce di catalogo (da A) su tutte le commesse, con margine %, ore/unità reali vs previste, semaforo, filtri per periodo e stato commessa. Voci senza legame al catalogo raggruppate per descrizione o escluse.

## BLOCCO 2 — Rapportini

### F. Correzione rapportini, data compresa — complessità MEDIA-ALTA
- Caso reale: il titolare inserisce più giorni insieme e sbaglia data, persone, ore o lavorazioni; deve correggere **tutto anche dopo l'approvazione**.
- Azione "Modifica" su rapportini in qualsiasi stato tranne annullato. Al salvataggio di un rapportino già contabilizzato: storno delle righe di costo esistenti e ricontabilizzazione automatica con la **tariffa valida alla nuova data** (tariffa mancante → stato "tariffa mancante" come oggi). Lo stato approvato resta.
- Tracciamento: nuova tabella `rapportini_modifiche` (chi, quando, motivo facoltativo, valori prima/dopo per testata e righe). Nel dettaglio: "Modificato da Mario Rossi il 12/12 alle 18:30" e scheda "Storico modifiche" con il confronto prima/dopo. I costi nello storico sono visibili solo ai ruoli economici.
- Motivo: facoltativo.
- Chi: proprietario, amministratore/amministrazione, responsabile commessa: tutto, anche dopo l'approvazione. Capocantiere: crea rapportini anche con **data passata** e corregge i propri **solo prima dell'approvazione**.
- Limiti: bloccato su commessa chiusa/annullata; anteprima dell'effetto sui costi per i ruoli economici, con avviso se cambia mese di competenza.

## BLOCCO 3 — Contabilità

### G. Fatture emesse e ricevute con scadenziario — complessità ALTA
- Aggiungere `fatture` (direzione emessa/ricevuta, cliente o fornitore, numero, data, data competenza IVA, imponibile, IVA, totale, regime IVA, stato pagamento, commessa facoltativa, documento collegato) e `fatture_righe` (descrizione, imponibile, aliquota, natura IVA, sottovoce facoltativa).
- Import: **XML FatturaPA** prima (formato strutturato, affidabile, contiene aliquote, natura N6.x reverse charge, split payment `EsigibilitaIVA=S`); PDF con AI dopo, riusando il flusso bolle.
- **Scadenziario nella prima versione**: tabella `fatture_scadenze` (una o più rate per fattura: data scadenza, importo, data pagamento/incasso effettiva, importo pagato, note). Ricevute = pagamenti a fornitori, emesse = incassi da clienti. Il titolare segna a mano pagato/incassato con la data effettiva, la modifica o la annulla; la scadenza in fattura resta come riferimento. Elenco con evidenza "Scaduta" e "In scadenza" (7 giorni) e totali da pagare/incassare; integrazione nello Scadenziario esistente. Le scadenze si leggono anche dall'XML (DatiPagamento).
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
2. **F1 — Correzione rapportini + storico modifiche + data passata per capocantiere** (senza lavorazioni).
3. **A1 — Catalogo lavorazioni** con seed macrovoci + collegamento nel preventivo.
4. **A2 — Import computo Excel/CSV**, verificato sul file del cliente.
5. **A3 — Import computo PDF PriMus** + mappatura automatica macrovoci, verificato sul PDF del cliente.
6. **B — Ore e costi previsti per sottovoce** + creazione lavorazioni commessa dal preventivo.
7. **C1 — Righe persona/ore/lavorazione** (dati + contabilizzazione + 24h per persona).
8. **C2 — Interfaccia mobile a righe** con scorciatoia multi-persona; **F2** estende la correzione alle lavorazioni.
9. **D — Scheda Lavorazioni con semaforo e percentuale**.
10. **E — Report tra cantieri**.
11. **G1 — Fatture manuali + scadenziario pagamenti/incassi**.
12. **G2 — Import XML FatturaPA**, poi **G3 — PDF**; collegamento al costo reale in D.
13. **H — Liquidazione IVA mensile**.

Ogni blocco chiude con: migrazione, test Vitest sulle regole (semaforo, somma ore, reso negativo, IVA reverse charge/split), prova dal vivo con utente proprietario e capocantiere (import verificato sui due computi reali), typecheck e build.

## Dettagli tecnici
- Tutte le nuove tabelle: `organization_id`, GRANT + RLS, trigger tenant, `updated_at` per optimistic locking, audit via `_log_audit`.
- Scritture via RPC SECURITY DEFINER; letture economiche filtrate con `can_see_econ` / `_rp_can_see_costs`.
- `rapportini_costi`: aggiunta `lavorazione_id` nullable; unicità per (`rapportino_personale_id`, `lavorazione_id`) sulle righe contabilizzate.
- Righe bolla: `tipo_riga` + `totale_riga` firmato calcolato; aggiornare `totaliBolla`, `verificaTotali` e `list_bolle`.
- Decisione da prendere al punto C: usare `commessa_budget_voci` come "sottovoce commessa" oppure nuova `commessa_lavorazioni` (consigliata: separa ricavo/struttura dai costi).

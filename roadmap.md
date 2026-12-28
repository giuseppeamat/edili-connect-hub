# Blocco E — Analisi lavorazioni
- [x] Una migrazione: lettura trasversale con riuso del consuntivo, assegnazioni isolate e autorizzate con audit.
- [x] Report con filtri, gruppi, dettaglio, assegnazioni e telefono senza overflow.
- [x] 439 test verdi (16 nuovi), due prove SQL annullate: parità D, assegnazioni, audit, filtri, permessi e isolamento; browser desktop e 390px con scritture bloccate e gruppi simulati; tipi/build verdi.
- [x] Conteggi in sola lettura: tutte le 6 aziende con 0 lavorazioni collegate; 0 dei 13 preventivi con sconto/maggiorazione globale. Nessuna pubblicazione o aggiornamento pacchetti.
- [x] Confermato: mantenere can_see_econ attuale, responsabile senza ruolo economico escluso.

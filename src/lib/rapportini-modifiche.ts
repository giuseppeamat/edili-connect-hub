/**
 * Storico modifiche rapportini — tipi e formattazione confronto prima/dopo.
 * Funzioni pure testate con Vitest; i valori economici sono inclusi solo se canSeeCosts === true.
 */

export type SnapshotPersonaleRow = {
  /** Presente negli snapshot da C1 in poi: identifica la riga persona–ore–lavorazione. */
  riga_id?: string | null;
  lavorazione_id?: string | null;
  lavorazione_label?: string | null;
  membro_id: string;
  membro_nome: string;
  ore: number;
  mansione?: string | null;
  nota?: string | null;
};

export type SnapshotOperativo = {
  data?: string | null;
  commessa_id?: string | null;
  commessa_label?: string | null;
  cantiere_id?: string | null;
  cantiere_label?: string | null;
  fase_id?: string | null;
  fase_label?: string | null;
  ora_inizio?: string | null;
  ora_fine?: string | null;
  pausa_minuti?: number | null;
  ore?: number | null;
  descrizione_lavori?: string | null;
  note?: string | null;
  stato?: string | null;
  personale?: SnapshotPersonaleRow[] | null;
};

export type SnapshotEconomicoRiga = {
  membro_id: string;
  membro_nome: string;
  ore: number;
  tariffa_oraria?: number | null;
  costo?: number | null;
  stato_contabilizzazione?: string | null;
};

export type SnapshotEconomico = {
  costo_totale: number;
  righe?: SnapshotEconomicoRiga[] | null;
};

export type RapportinoModificaRow = {
  id: string;
  rapportino_id: string;
  modificato_da: string | null;
  modificato_da_nome: string;
  modificato_at: string;
  motivo: string | null;
  prima: SnapshotOperativo;
  dopo: SnapshotOperativo;
  prima_economico: SnapshotEconomico | null;
  dopo_economico: SnapshotEconomico | null;
  can_see_costs: boolean;
};

export type PreviewCorreggiResult = {
  visibile: boolean;
  gia_contabilizzato: boolean;
  periodo_prima: string | null;
  periodo_dopo: string | null;
  cambio_periodo: boolean;
  costo_prima: number | null;
  costo_dopo: number | null;
  righe_tariffa_mancante: number;
  righe_conflitto: number;
  dettaglio: Array<{
    membro_id: string;
    membro_nome: string;
    ore_prima: number | null;
    ore_dopo: number;
    tariffa_prima: number | null;
    tariffa_dopo: number | null;
    costo_prima: number | null;
    costo_dopo: number | null;
    stato_dopo: string;
  }>;
};

export type DiffItem = {
  kind: "campo" | "personale" | "economico";
  testo: string;
};

function troncaLav(s: string, max = 60): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

function formatOre(v: number | string | null | undefined): string {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return "0 h";
  const rounded = Math.round(n * 100) / 100;
  const str = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toLocaleString("it-IT", { maximumFractionDigits: 2 });
  return `${str} h`;
}

function formatEurIt(v: number | null | undefined): string {
  return new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR",
  }).format(Number(v ?? 0));
}

function formatIsoDate(iso: string | null | undefined, includeYear: boolean): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return includeYear ? `${m[3]}/${m[2]}/${m[1]}` : `${m[3]}/${m[2]}`;
}

function cleanStr(v: string | null | undefined): string {
  return (v ?? "").trim();
}

function clipText(v: string, max = 80): string {
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
}

/** Formatta l'intestazione "Modificato da Mario Rossi il 12/12/2026 alle 18:30". */
export function formatUltimaModifica(nome: string, isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return `Modificato da ${nome}`;
  const data = new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
  const ora = new Intl.DateTimeFormat("it-IT", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `Modificato da ${nome} il ${data} alle ${ora}`;
}

export function formatDataOraModifica(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp;
  const data = new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
  const ora = new Intl.DateTimeFormat("it-IT", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${data} alle ${ora}`;
}

export function formatMeseCompetenza(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const m = /^(\d{4})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return new Intl.DateTimeFormat("it-IT", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

/** Produce elenco leggibile di modifiche tra snapshot prima e dopo. */
export function formatDiffModifica(
  prima: SnapshotOperativo | null | undefined,
  dopo: SnapshotOperativo | null | undefined,
  opts?: {
    canSeeCosts?: boolean;
    primaEconomico?: SnapshotEconomico | null;
    dopoEconomico?: SnapshotEconomico | null;
  },
): DiffItem[] {
  const items: DiffItem[] = [];
  const p = prima ?? {};
  const d = dopo ?? {};

  // 1. Data
  if ((p.data ?? null) !== (d.data ?? null)) {
    const sameYear =
      !!p.data && !!d.data && p.data.slice(0, 4) === d.data.slice(0, 4);
    items.push({
      kind: "campo",
      testo: `Data: ${formatIsoDate(p.data, !sameYear)} → ${formatIsoDate(d.data, !sameYear)}`,
    });
  }

  // 2. Commessa / Cantiere / Fase
  if ((p.commessa_id ?? null) !== (d.commessa_id ?? null)) {
    items.push({
      kind: "campo",
      testo: `Commessa: ${p.commessa_label ?? "—"} → ${d.commessa_label ?? "—"}`,
    });
  }
  if ((p.cantiere_id ?? null) !== (d.cantiere_id ?? null)) {
    items.push({
      kind: "campo",
      testo: `Cantiere: ${p.cantiere_label ?? "Nessuno"} → ${d.cantiere_label ?? "Nessuno"}`,
    });
  }
  if ((p.fase_id ?? null) !== (d.fase_id ?? null)) {
    items.push({
      kind: "campo",
      testo: `Fase: ${p.fase_label ?? "Nessuna"} → ${d.fase_label ?? "Nessuna"}`,
    });
  }

  // 3. Orari e pausa
  if ((p.ora_inizio ?? null) !== (d.ora_inizio ?? null) || (p.ora_fine ?? null) !== (d.ora_fine ?? null)) {
    const pOrario = p.ora_inizio || p.ora_fine ? `${p.ora_inizio ?? "—"}–${p.ora_fine ?? "—"}` : "—";
    const dOrario = d.ora_inizio || d.ora_fine ? `${d.ora_inizio ?? "—"}–${d.ora_fine ?? "—"}` : "—";
    items.push({ kind: "campo", testo: `Orario: ${pOrario} → ${dOrario}` });
  }
  if (Number(p.pausa_minuti ?? 0) !== Number(d.pausa_minuti ?? 0)) {
    items.push({
      kind: "campo",
      testo: `Pausa: ${Number(p.pausa_minuti ?? 0)} min → ${Number(d.pausa_minuti ?? 0)} min`,
    });
  }

  // 4. Personale (aggiunti, rimossi, ore/mansione/nota modificate)
  const pPers = p.personale ?? [];
  const dPers = d.personale ?? [];
  const chiave = (r: SnapshotPersonaleRow) => r.riga_id ?? r.membro_id;
  const lav = (r: SnapshotPersonaleRow) => cleanStr(r.lavorazione_label) || "non attribuito";
  const conLav = (r: SnapshotPersonaleRow, nome: string) =>
    r.riga_id || r.lavorazione_label ? `${nome} · ${troncaLav(lav(r))}` : nome;
  const pMap = new Map(pPers.map((r) => [chiave(r), r]));
  const dMap = new Map(dPers.map((r) => [chiave(r), r]));
  let hasPersDiff = false;

  for (const row of dPers) {
    const prev = pMap.get(chiave(row));
    const nomeBase = cleanStr(row.membro_nome) || "Persona";
    const nome = conLav(row, nomeBase);
    if (!prev) {
      hasPersDiff = true;
      items.push({ kind: "personale", testo: `Aggiunto ${nome} ${formatOre(row.ore)}` });
    } else {
      if ((prev.lavorazione_id ?? null) !== (row.lavorazione_id ?? null) || lav(prev) !== lav(row)) {
        hasPersDiff = true;
        items.push({
          kind: "personale",
          testo: `${nomeBase} (lavorazione): ${troncaLav(lav(prev))} → ${troncaLav(lav(row))}`,
        });
      }
      const prevOre = Number(prev.ore ?? 0);
      const nextOre = Number(row.ore ?? 0);
      if (prevOre !== nextOre) {
        hasPersDiff = true;
        items.push({
          kind: "personale",
          testo: `${nome}: ${formatOre(prevOre)} → ${formatOre(nextOre)}`,
        });
      } else if (cleanStr(prev.mansione) !== cleanStr(row.mansione)) {
        hasPersDiff = true;
        items.push({
          kind: "personale",
          testo: `${nome} (mansione): ${cleanStr(prev.mansione) || "—"} → ${cleanStr(row.mansione) || "—"}`,
        });
      } else if (cleanStr(prev.nota) !== cleanStr(row.nota)) {
        hasPersDiff = true;
        items.push({
          kind: "personale",
          testo: `${nome} (nota): ${cleanStr(prev.nota) || "—"} → ${cleanStr(row.nota) || "—"}`,
        });
      }
    }
  }

  for (const prev of pPers) {
    if (!dMap.has(chiave(prev))) {
      hasPersDiff = true;
      const nome = conLav(prev, cleanStr(prev.membro_nome) || "Persona");
      items.push({ kind: "personale", testo: `Rimosso ${nome} ${formatOre(prev.ore)}` });
    }
  }

  // Ore testata (se non già spiegate dal dettaglio personale o se senza personale)
  if (Number(p.ore ?? 0) !== Number(d.ore ?? 0) && (!hasPersDiff || (pPers.length === 0 && dPers.length === 0))) {
    items.push({
      kind: "campo",
      testo: `Ore totali: ${formatOre(p.ore)} → ${formatOre(d.ore)}`,
    });
  }

  // 5. Descrizione e note
  if (cleanStr(p.descrizione_lavori) !== cleanStr(d.descrizione_lavori)) {
    items.push({
      kind: "campo",
      testo: `Descrizione: "${clipText(cleanStr(p.descrizione_lavori) || "—")}" → "${clipText(cleanStr(d.descrizione_lavori) || "—")}"`,
    });
  }
  if (cleanStr(p.note) !== cleanStr(d.note)) {
    items.push({
      kind: "campo",
      testo: `Note: ${cleanStr(p.note) ? `"${clipText(cleanStr(p.note))}"` : "—"} → ${cleanStr(d.note) ? `"${clipText(cleanStr(d.note))}"` : "—"}`,
    });
  }

  // 6. Valori economici (solo se autorizzato)
  if (opts?.canSeeCosts && opts.primaEconomico && opts.dopoEconomico) {
    const cPrima = Number(opts.primaEconomico.costo_totale ?? 0);
    const cDopo = Number(opts.dopoEconomico.costo_totale ?? 0);
    if (Math.round(cPrima * 100) !== Math.round(cDopo * 100)) {
      items.push({
        kind: "economico",
        testo: `Costo manodopera: ${formatEurIt(cPrima)} → ${formatEurIt(cDopo)}`,
      });
    }
  }

  return items;
}
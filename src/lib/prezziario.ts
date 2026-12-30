/**
 * Prezziario dell'impresa: listino di VENDITA, separato dal catalogo lavorazioni.
 * Qui stanno solo regole pure (varianti, titolo breve, ricerca, avvisi sul
 * prezzo, confronto per codice): niente costi, ore previste o margini.
 * Prezzo minimo, massimo sconto, listino CCIAA e avvisi sono dati interni.
 */
import { normalizzaRicerca, paroleRicerca } from "@/lib/ricerca-testo";

export type PrezziPrezziario = {
  prezzo_listino_cciaa: number | null;
  prezzo_minimo: number | null;
  prezzo_preventivo: number | null;
  prezzo_massimo_sconto: number | null;
};

export type DatiVocePrezziario = PrezziPrezziario & {
  codice: string;
  capitolo: string | null;
  descrizione: string;
  unita_misura: string | null;
};

export type VocePrezziario = DatiVocePrezziario & {
  id: string;
  ordine: number;
  archived_at: string | null;
  updated_at: string;
};

export type PrezziarioPayload = {
  can_see_prices: boolean;
  can_manage: boolean;
  revisione: string;
  voci: VocePrezziario[];
};

export const CAMPI_PREZZO = [
  { campo: "prezzo_listino_cciaa", etichetta: "Listino CCIAA" },
  { campo: "prezzo_minimo", etichetta: "Prezzo minimo" },
  { campo: "prezzo_preventivo", etichetta: "Prezzo da preventivo" },
  { campo: "prezzo_massimo_sconto", etichetta: "Prezzo con massimo sconto" },
] as const satisfies readonly { campo: keyof PrezziPrezziario; etichetta: string }[];

export const SENZA_CAPITOLO = "Senza capitolo";

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** Prezzo con al massimo 4 decimali, null se assente o non valido. */
export function prezzo4(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? round4(x) : null;
}

/** "€ 12,3456": almeno 2 decimali, fino a 4. */
export function formatPrezzo(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return new Intl.NumberFormat("it-IT", {
    style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 4,
  }).format(v);
}

/** Chiave di confronto dei codici: maiuscole, senza spazi (come nel database). */
export function normalizzaCodice(codice: unknown): string {
  return String(codice ?? "").replace(/\s+/g, "").toUpperCase();
}

/** Unità di misura mancante o "n.d.": la voce è "da completare". */
export function umNonDisponibile(um: unknown): boolean {
  const t = String(um ?? "").trim().toLowerCase().replace(/[\s.\/-]/g, "");
  return t === "nd" || t === "na";
}
export function daCompletare(v: { unita_misura: string | null }): boolean {
  return !v.unita_misura || !v.unita_misura.trim() || umNonDisponibile(v.unita_misura);
}

// ---------------------------------------------------------------- Varianti

/**
 * Varianti = stesso codice con lettera finale diversa (es. "A.01.010.a" e
 * "A.01.010.b"). Restituisce il codice base, o null se il codice non termina
 * con una lettera dopo una cifra.
 */
export function codiceBaseVariante(codice: string): string | null {
  const m = /^(.*\d)[\s.\-_/]*([a-z]{1,2})\)?$/i.exec(codice.trim());
  if (!m || !m[1]) return null;
  return normalizzaCodice(m[1]);
}

export type TestoVariante = {
  /** Inizio della descrizione (parte comune alle varianti, o le prime parole). */
  inizio: string;
  /** Parte finale che distingue la variante; null se la voce non ha varianti. */
  distintiva: string | null;
};

const spazi = (s: string) => s.replace(/\s+/g, " ").trim();

function tronca(testo: string, max: number): string {
  const t = spazi(testo);
  if (t.length <= max) return t;
  const taglio = t.slice(0, max - 1);
  const ultimo = taglio.lastIndexOf(" ");
  return `${(ultimo > max * 0.6 ? taglio.slice(0, ultimo) : taglio).replace(/[\s,;:.\-–]+$/, "")}…`;
}

/** Numero di parole iniziali comuni a tutti i testi. */
function paroleComuni(testi: string[][]): number {
  const primo = testi[0];
  if (!primo) return 0;
  let n = 0;
  for (; n < primo.length; n++) {
    const p = primo[n];
    if (!testi.every((t) => t[n] === p)) break;
  }
  return n;
}

/**
 * Per ogni voce calcola l'inizio della descrizione e, per le varianti, la parte
 * finale che cambia rispetto alle altre voci con lo stesso codice base.
 */
export function testiVarianti<T extends { id: string; codice: string; descrizione: string }>(
  voci: readonly T[],
): Map<string, TestoVariante> {
  const gruppi = new Map<string, T[]>();
  for (const v of voci) {
    const base = codiceBaseVariante(v.codice);
    if (!base) continue;
    const g = gruppi.get(base);
    if (g) g.push(v); else gruppi.set(base, [v]);
  }
  const out = new Map<string, TestoVariante>();
  for (const g of gruppi.values()) {
    if (g.length < 2) continue;
    const parole = g.map((v) => spazi(v.descrizione).split(" "));
    const comuni = paroleComuni(parole);
    const prefisso = (parole[0] ?? []).slice(0, comuni).join(" ");
    // Solo se la parte comune è consistente: altrimenti non sono "quasi uguali".
    if (prefisso.length < 12) continue;
    g.forEach((v, i) => {
      const coda = (parole[i] ?? []).slice(comuni).join(" ").replace(/^[\s,;:.\-–]+/, "");
      out.set(v.id, { inizio: tronca(prefisso, 110), distintiva: coda || null });
    });
  }
  for (const v of voci) {
    if (!out.has(v.id)) out.set(v.id, { inizio: tronca(v.descrizione, 110), distintiva: null });
  }
  return out;
}

/**
 * Titolo breve della voce di preventivo: comprende la parte distintiva della
 * variante. null se coincide con la descrizione completa.
 */
export function titoloBreveVoce(descrizione: string, testo: TestoVariante | undefined): string | null {
  const completa = spazi(descrizione);
  const titolo = testo?.distintiva
    ? `${tronca(testo.inizio, 90)} — ${tronca(testo.distintiva, 140)}`
    : tronca(completa, 160);
  return titolo === completa ? null : titolo.slice(0, 240);
}

// ------------------------------------------------------------------ Ricerca

export type VoceIndicizzata<T> = { voce: T; testo: string };

/** Testo normalizzato una volta sola: la ricerca resta veloce con centinaia di voci lunghe. */
export function indicizzaPrezziario<T extends { codice: string; descrizione: string }>(
  voci: readonly T[],
): VoceIndicizzata<T>[] {
  return voci.map((voce) => ({
    voce,
    testo: `${normalizzaRicerca(voce.codice)} ${normalizzaCodice(voce.codice).toLowerCase()} \u0001 ${normalizzaRicerca(voce.descrizione)}`,
  }));
}

/** Più parole in qualsiasi ordine, senza badare ad accenti e maiuscole; filtro facoltativo per capitolo. */
export function cercaPrezziario<T extends { capitolo: string | null }>(
  indice: readonly VoceIndicizzata<T>[],
  testo: string,
  capitolo?: string | null,
): T[] {
  const parole = paroleRicerca(testo);
  const out: T[] = [];
  for (const r of indice) {
    if (capitolo && (r.voce.capitolo ?? SENZA_CAPITOLO) !== capitolo) continue;
    if (parole.every((p) => r.testo.includes(p))) out.push(r.voce);
  }
  return out;
}

export function capitoliPrezziario(voci: readonly { capitolo: string | null }[]): string[] {
  const out: string[] = [];
  const visti = new Set<string>();
  for (const v of voci) {
    const c = v.capitolo ?? SENZA_CAPITOLO;
    if (!visti.has(c)) { visti.add(c); out.push(c); }
  }
  return out;
}

// ------------------------------------------------------- Avvisi sul prezzo

export type AvvisoPrezzo = { livello: "minimo" | "massimo_sconto"; soglia: number; testo: string };

/** Prezzo netto unitario dopo lo sconto della voce. */
export function prezzoNettoVoce(prezzoUnitario: unknown, scontoPct: unknown): number {
  const p = Number(prezzoUnitario ?? 0);
  const s = Number(scontoPct ?? 0);
  return round4((Number.isFinite(p) ? p : 0) * (1 - (Number.isFinite(s) ? s : 0) / 100));
}

/**
 * Avviso interno (non blocca il salvataggio, mai nel PDF): sotto il prezzo
 * minimo (rosso) oppure sotto il prezzo con massimo sconto.
 */
export function avvisoPrezzo(
  prezzoUnitario: unknown,
  scontoPct: unknown,
  prezzi: Pick<PrezziPrezziario, "prezzo_minimo" | "prezzo_massimo_sconto"> | null | undefined,
): AvvisoPrezzo | null {
  if (!prezzi) return null;
  const netto = prezzoNettoVoce(prezzoUnitario, scontoPct);
  const minimo = prezzo4(prezzi.prezzo_minimo);
  const massimo = prezzo4(prezzi.prezzo_massimo_sconto);
  if (minimo !== null && netto < minimo) {
    return { livello: "minimo", soglia: minimo, testo: `Sotto il prezzo minimo (${formatPrezzo(minimo)})` };
  }
  if (massimo !== null && netto < massimo) {
    return { livello: "massimo_sconto", soglia: massimo, testo: `Sotto il massimo sconto (${formatPrezzo(massimo)})` };
  }
  return null;
}

// -------------------------------------------- Confronto per codice (import)

export type VoceModificata<A, N> = { attuale: A; nuova: N; campi: (keyof DatiVocePrezziario)[] };

export type ConfrontoPrezziario<A, N> = {
  nuove: N[];
  modificate: VoceModificata<A, N>[];
  invariate: number;
  /** Voci attive che nel file non ci sono più: si archiviano solo su conferma. */
  assenti: A[];
};

const CAMPI_CONFRONTO: (keyof DatiVocePrezziario)[] = [
  "codice", "capitolo", "descrizione", "unita_misura",
  "prezzo_listino_cciaa", "prezzo_minimo", "prezzo_preventivo", "prezzo_massimo_sconto",
];

function uguale(campo: keyof DatiVocePrezziario, a: unknown, b: unknown): boolean {
  if (campo.startsWith("prezzo_")) return prezzo4(a) === prezzo4(b);
  const ta = String(a ?? "").trim();
  const tb = String(b ?? "").trim();
  return ta === tb;
}

/**
 * Confronta il file con il prezziario attivo, per codice; a parità di codice
 * (codici doppi) vale l'ordine di comparsa. Stessa regola applicata dal
 * database al momento della conferma.
 */
export function confrontaPrezziario<A extends DatiVocePrezziario, N extends DatiVocePrezziario>(
  attuali: readonly A[],
  nuove: readonly N[],
): ConfrontoPrezziario<A, N> {
  const perCodice = new Map<string, A[]>();
  for (const a of attuali) {
    const k = normalizzaCodice(a.codice);
    const l = perCodice.get(k);
    if (l) l.push(a); else perCodice.set(k, [a]);
  }
  const usate = new Map<string, number>();
  const out: ConfrontoPrezziario<A, N> = { nuove: [], modificate: [], invariate: 0, assenti: [] };
  for (const n of nuove) {
    const k = normalizzaCodice(n.codice);
    const i = usate.get(k) ?? 0;
    usate.set(k, i + 1);
    const attuale = perCodice.get(k)?.[i];
    if (!attuale) { out.nuove.push(n); continue; }
    const campi = CAMPI_CONFRONTO.filter((c) => !uguale(c, attuale[c], n[c]));
    if (campi.length === 0) out.invariate += 1;
    else out.modificate.push({ attuale, nuova: n, campi });
  }
  for (const [k, lista] of perCodice) {
    out.assenti.push(...lista.slice(usate.get(k) ?? 0));
  }
  return out;
}

/**
 * Copia/nuova versione: conserva il collegamento alla copia immutabile dei
 * quattro prezzi del momento e il titolo breve. Non rilegge mai il listino.
 */
export function copiaPrezziarioVoce(v: { prezziario_snapshot_id?: string | null; titolo_breve?: string | null }): {
  prezziario_snapshot_id: string | null; titolo_breve: string | null;
} {
  return { prezziario_snapshot_id: v.prezziario_snapshot_id ?? null, titolo_breve: v.titolo_breve ?? null };
}

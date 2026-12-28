import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  COMPUTO_MAX_VOCI,
  computoTestoConEtichetta,
  detectHeaderAndMapping,
  matchMacrovoceCatalogo,
  parseComputoMatrix,
  readSpreadsheetFile,
  type ComputoColumnMapping,
  type ComputoParsedFase,
} from "@/lib/computo-parser";
import {
  mergeAiExtractedItems,
  parsePrimusPdfPages,
  PRIMUS_MAX_BYTES,
  type AiExtractedPrimusItem,
  type PrimusParseOutput,
} from "@/lib/computo-primus-parser";
import {
  extractComputoPdfPages,
  parseComputoPdfAiBlock,
  suggestComputoMacrovociAi,
} from "@/lib/computo-pdf.functions";
import {
  catalogoKeys,
  getCatalogoLavorazioni,
  saveCatalogoMacrovoce,
} from "@/lib/catalogo.functions";
import {
  computoProfiliKeys,
  deleteComputoImportProfilo,
  importComputoExcelPreventivo,
  listComputoImportProfili,
  saveComputoImportProfilo,
  type ComputoImportProfilo,
  type ImportComputoResult,
} from "@/lib/computo-import.functions";
import { normalizeCatalogoText } from "@/lib/catalogo";
import { eur } from "@/lib/format";
import { ComputoColumnMappingBar } from "@/components/preventivi/computo-column-mapping-bar";
import {
  ComputoPreviewTree,
  voceNeedsReview,
  type FaseAiSuggestion,
} from "@/components/preventivi/computo-preview-tree";

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

type ClienteLite = { id: string; denominazione: string | null; ragione_sociale: string | null };

type Props =
  | {
      mode: "new";
      clienti: ClienteLite[];
      onImported: (result: ImportComputoResult) => void;
      disabled?: boolean;
    }
  | {
      mode: "existing";
      preventivoId: string;
      onImported: (result: ImportComputoResult) => void;
      disabled?: boolean;
    };

export function ImportaComputoDialog(props: Props) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);
  const [open, setOpen] = useState(false);

  // File & sheet state
  const [fileName, setFileName] = useState<string>("");
  const [sheets, setSheets] = useState<Array<{ name: string; rows: string[][] }>>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerRowIndex, setHeaderRowIndex] = useState<number | undefined>(undefined);
  const [customMapping, setCustomMapping] = useState<ComputoColumnMapping | undefined>(undefined);
  const [selectedProfiloId, setSelectedProfiloId] = useState<string | null>(null);
  const [parsingFile, setParsingFile] = useState(false);
  const [pdfOutput, setPdfOutput] = useState<PrimusParseOutput | null>(null);
  const [pdfProgress, setPdfProgress] = useState<{ label: string; pct: number } | null>(null);
  const [showCoerenzaDetails, setShowCoerenzaDetails] = useState(false);
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<Record<number, FaseAiSuggestion>>({});

  // Nuovo preventivo header fields (mode === "new")
  const [oggetto, setOggetto] = useState("");
  const [titolo, setTitolo] = useState("");
  const [clienteId, setClienteId] = useState<string>("");
  const [dataPreventivo, setDataPreventivo] = useState(() => new Date().toISOString().slice(0, 10));

  // Preview interactive state
  const [faseMacroMap, setFaseMacroMap] = useState<Record<number, string | null>>({});
  const [voceMacroOverrides, setVoceMacroOverrides] = useState<Record<string, string | null>>({});
  const [excludedKeys, setExcludedKeys] = useState<Set<string>>(() => new Set());
  const [rememberPhaseMap, setRememberPhaseMap] = useState<Record<number, boolean>>({});
  const [aggiungiAlCatalogo, setAggiungiAlCatalogo] = useState(false);

  const getCatalogoFn = useServerFn(getCatalogoLavorazioni);
  const saveMacroFn = useServerFn(saveCatalogoMacrovoce);
  const listProfiliFn = useServerFn(listComputoImportProfili);
  const saveProfiloFn = useServerFn(saveComputoImportProfilo);
  const deleteProfiloFn = useServerFn(deleteComputoImportProfilo);
  const importFn = useServerFn(importComputoExcelPreventivo);
  const extractPdfPagesFn = useServerFn(extractComputoPdfPages);
  const parsePdfAiBlockFn = useServerFn(parseComputoPdfAiBlock);
  const suggestMacrovociAiFn = useServerFn(suggestComputoMacrovociAi);

  const { data: catalogo } = useQuery({
    queryKey: catalogoKeys.list(false),
    queryFn: () => getCatalogoFn({ data: { includeArchived: false } }),
    enabled: open,
  });

  const { data: profili = [] } = useQuery({
    queryKey: computoProfiliKeys.all,
    queryFn: () => listProfiliFn(),
    enabled: open,
  });

  const currentRows = sheets[sheetIndex]?.rows ?? [];

  const parsed = useMemo(() => {
    if (pdfOutput) return pdfOutput.result;
    if (currentRows.length === 0) return null;
    return parseComputoMatrix(currentRows, {
      ...(headerRowIndex !== undefined ? { headerRowIndex } : {}),
      ...(customMapping ? { mapping: customMapping } : {}),
    });
  }, [pdfOutput, currentRows, headerRowIndex, customMapping]);

  // Auto-match macrovoci catalogo al cambio del risultato parsificato o del catalogo
  useEffect(() => {
    if (!parsed) return;
    const macros = catalogo?.macrovoci ?? [];
    const nextMap: Record<number, string | null> = {};
    for (const fase of parsed.fasi) {
      const match = matchMacrovoceCatalogo(fase.titoloPulito, macros);
      nextMap[fase.index] = match?.macrovoceId ?? null;
    }
    setFaseMacroMap(nextMap);
    setVoceMacroOverrides({});
    setExcludedKeys(new Set());
    setRememberPhaseMap({});
    setAiSuggestions({});
  }, [parsed, catalogo?.macrovoci]);

  // Precompila oggetto / suggerisce cliente dai metadati letti dal file (solo in modalità nuovo preventivo)
  useEffect(() => {
    if (props.mode !== "new" || !parsed) return;
    if (!oggetto && parsed.metadata.progetto) {
      setOggetto(parsed.metadata.progetto.slice(0, 500));
    }
    if (!clienteId && parsed.metadata.committente) {
      const normComm = normalizeCatalogoText(parsed.metadata.committente);
      const match = props.clienti.find((c) => {
        const den = normalizeCatalogoText(c.denominazione);
        const rag = normalizeCatalogoText(c.ragione_sociale);
        return (den && (den === normComm || den.includes(normComm) || normComm.includes(den))) ||
          (rag && (rag === normComm || rag.includes(normComm) || normComm.includes(rag)));
      });
      if (match) setClienteId(match.id);
    }
  }, [parsed, props, oggetto, clienteId]);

  const resetState = () => {
    cancelledRef.current = true;
    setFileName("");
    setSheets([]);
    setSheetIndex(0);
    setHeaderRowIndex(undefined);
    setCustomMapping(undefined);
    setSelectedProfiloId(null);
    setPdfOutput(null);
    setPdfProgress(null);
    setShowCoerenzaDetails(false);
    setOnlyNeedsReview(false);
    setAiSuggestions({});
    setOggetto("");
    setTitolo("");
    setClienteId("");
    setDataPreventivo(new Date().toISOString().slice(0, 10));
    setFaseMacroMap({});
    setVoceMacroOverrides({});
    setExcludedKeys(new Set());
    setRememberPhaseMap({});
    setAggiungiAlCatalogo(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    cancelledRef.current = false;
    setParsingFile(true);
    setPdfOutput(null);
    setPdfProgress(null);
    setOnlyNeedsReview(false);
    setAiSuggestions({});
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".pdf") || file.type === "application/pdf") {
        if (file.size === 0) throw new Error("Il file PDF selezionato è vuoto.");
        if (file.size > PRIMUS_MAX_BYTES) {
          throw new Error("File PDF troppo grande: dimensione massima consentita 15 MB.");
        }
        setFileName(file.name);
        setSheets([]);
        setPdfProgress({ label: "Estrazione testo dalle pagine PDF…", pct: 20 });

        const b64 = await fileToBase64(file);
        if (cancelledRef.current) return;

        const extracted = await extractPdfPagesFn({
          data: { file_base64: b64, file_name: file.name },
        });
        if (cancelledRef.current) return;

        setPdfProgress({
          label: `Analisi struttura PriMus su ${extracted.totalPages} pagine…`,
          pct: 55,
        });
        let out = parsePrimusPdfPages(extracted.pages);
        if (cancelledRef.current) return;

        if (out.isScanned) {
          setPdfOutput(out);
          setPdfProgress(null);
          toast.error("PDF scansionato senza testo selezionabile: usa un PDF esportato da PriMus o un Excel/CSV.");
          return;
        }

        // Fallback AI SOLO per blocchi ambigui non letti dal parser deterministico
        if (out.ambiguousBlocks.length > 0) {
          const aiItems: AiExtractedPrimusItem[] = [];
          for (let i = 0; i < out.ambiguousBlocks.length; i++) {
            if (cancelledRef.current) {
              toast.info("Elaborazione AI annullata: mostrati i risultati già letti.");
              break;
            }
            const blk = out.ambiguousBlocks[i]!;
            const pct = 55 + Math.round(((i + 1) / out.ambiguousBlocks.length) * 40);
            setPdfProgress({
              label: `Fallback AI blocco ${i + 1}/${out.ambiguousBlocks.length} (pag. ${blk.pageStart}–${blk.pageEnd})…`,
              pct,
            });
            try {
              const res = await parsePdfAiBlockFn({
                data: {
                  block_text: blk.text,
                  page_start: blk.pageStart,
                  page_end: blk.pageEnd,
                  current_category: blk.currentCategory,
                },
              });
              if (cancelledRef.current) break;
              aiItems.push(...res.items);
            } catch (blockErr: any) {
              toast.warning(
                `Blocco pag. ${blk.pageStart}–${blk.pageEnd}: ${blockErr?.message ?? "analisi AI non riuscita"}`,
              );
            }
          }
          if (aiItems.length > 0) {
            out = mergeAiExtractedItems(out, aiItems);
          }
        }

        setPdfOutput(out);
        setPdfProgress(null);
        return;
      }

      const loaded = await readSpreadsheetFile(file);
      setFileName(file.name);
      setSheets(loaded.sheets);
      setSheetIndex(0);

      // Applica profilo predefinito dell'organizzazione se presente e compatibile
      const firstRows = loaded.sheets[0]?.rows ?? [];
      const detected = detectHeaderAndMapping(firstRows);
      const defaultProf = profili.find((p) => p.is_default) ?? null;
      if (defaultProf && detected.matchedCount === 0) {
        setSelectedProfiloId(defaultProf.id);
        setCustomMapping(defaultProf.mapping);
        setHeaderRowIndex(detected.headerRowIndex);
      } else {
        setSelectedProfiloId(null);
        setCustomMapping(undefined);
        setHeaderRowIndex(undefined);
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Impossibile leggere il file selezionato");
    } finally {
      setParsingFile(false);
      setPdfProgress(null);
    }
  };

  const unmatchedFasi = useMemo(() => {
    if (!parsed) return [];
    return parsed.fasi.filter((f) => !(faseMacroMap[f.index] ?? null));
  }, [parsed, faseMacroMap]);

  const suggestAiMut = useMutation({
    mutationFn: async () => {
      const activeMacros = (catalogo?.macrovoci ?? [])
        .filter((m) => !m.archived_at)
        .map((m) => ({ id: m.id, descrizione: m.descrizione }));
      if (unmatchedFasi.length === 0 || activeMacros.length === 0) return { suggestions: [] };
      return suggestMacrovociAiFn({
        data: {
          unmatched: unmatchedFasi.map((f) => ({ fase_index: f.index, titolo: f.titoloPulito })),
          macrovoci: activeMacros,
        },
      });
    },
    onSuccess: (res) => {
      const next: Record<number, FaseAiSuggestion> = {};
      for (const s of res.suggestions) {
        next[s.fase_index] = { macrovoceId: s.macrovoce_id, motivazione: s.motivazione };
      }
      setAiSuggestions(next);
      if (res.suggestions.length > 0) {
        toast.success(`Ricevuti ${res.suggestions.length} suggerimenti: conferma quelli corretti.`);
      } else {
        toast.info("Nessun suggerimento affine trovato nel catalogo.");
      }
    },
    onError: (e: any) => toast.error(e?.message ?? "Errore nei suggerimenti AI"),
  });

  const saveProfiloMut = useMutation({
    mutationFn: ({ nome, isDefault }: { nome: string; isDefault: boolean }) => {
      if (!parsed) throw new Error("Carica prima un file");
      return saveProfiloFn({ data: { nome, mapping: parsed.mapping, is_default: isDefault } });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: computoProfiliKeys.all });
      setSelectedProfiloId(res.id);
      toast.success(`Profilo "${res.nome}" salvato per l'organizzazione`);
    },
    onError: (e: any) => toast.error(e?.message ?? "Errore salvataggio profilo"),
  });

  const deleteProfiloMut = useMutation({
    mutationFn: (id: string) => deleteProfiloFn({ data: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: computoProfiliKeys.all });
      setSelectedProfiloId(null);
      toast.success("Profilo eliminato");
    },
    onError: (e: any) => toast.error(e?.message ?? "Errore eliminazione profilo"),
  });

  const createMacroMut = useMutation({
    mutationFn: async ({ descrizione, faseIndex }: { descrizione: string; faseIndex: number }) => {
      const created = await saveMacroFn({ data: { descrizione } });
      return { id: created.id, faseIndex };
    },
    onSuccess: ({ id, faseIndex }) => {
      qc.invalidateQueries({ queryKey: catalogoKeys.all });
      setFaseMacroMap((prev) => ({ ...prev, [faseIndex]: id }));
      toast.success("Macrovoce aggiunta al catalogo");
    },
    onError: (e: any) => toast.error(e?.message ?? "Errore creazione macrovoce"),
  });

  const includedVoci = useMemo(() => {
    if (!parsed) return [];
    return parsed.fasi.flatMap((f) => f.voci.filter((v) => !excludedKeys.has(v.key)));
  }, [parsed, excludedKeys]);

  const stats = useMemo(() => {
    const totalVoci = includedVoci.length;
    const totalDettagli = includedVoci.reduce((acc, v) => acc + v.dettagli.length, 0);
    const totalImporto = Math.round(includedVoci.reduce((acc, v) => acc + v.importoCalcolato, 0) * 100) / 100;
    const blockingErrors = includedVoci.filter(
      (v) => v.issues.includes("quantita_non_numerica") || v.issues.includes("prezzo_non_numerico"),
    ).length;
    const warnings = includedVoci.filter(
      (v) =>
        v.issues.includes("prezzo_mancante") ||
        v.issues.includes("um_mancante") ||
        v.issues.includes("quantita_mancante"),
    ).length;
    const phaseDiscrepancies = parsed ? parsed.fasi.filter((f) => !f.totaleCoerente).length : 0;
    const reviewCount = parsed
      ? parsed.fasi.flatMap((f) => f.voci).filter(voceNeedsReview).length
      : 0;
    return {
      totalVoci,
      totalDettagli,
      totalImporto,
      blockingErrors,
      warnings,
      phaseDiscrepancies,
      reviewCount,
      daQuotare: includedVoci.filter((v) => v.statoPrezzo === "da_quotare").length,
      compresi: includedVoci.filter((v) => v.statoPrezzo === "compreso").length,
      discrepanti: includedVoci.filter((v) => v.issues.includes("importo_discordante")).length,
      differenza: Math.round(includedVoci.reduce((sum, v) => sum + (v.importoFile === null ? 0 : v.importoCalcolato - v.importoFile), 0) * 100) / 100,
    };
  }, [includedVoci, parsed]);

  const importMut = useMutation({
    mutationFn: async () => {
      if (!parsed) throw new Error("Carica prima un file");
      if (includedVoci.length === 0) throw new Error("Seleziona almeno una voce da importare");
      if (includedVoci.length > COMPUTO_MAX_VOCI) {
        throw new Error(`Limite massimo di ${COMPUTO_MAX_VOCI} voci superato (${includedVoci.length}).`);
      }
      if (props.mode === "new" && !oggetto.trim()) {
        throw new Error("Inserisci l'oggetto del nuovo preventivo");
      }

      const sinonimi_da_salvare: Array<{ macrovoce_id: string; sinonimo: string }> = [];
      for (const fase of parsed.fasi) {
        const macroId = faseMacroMap[fase.index];
        if (rememberPhaseMap[fase.index] && macroId && fase.titoloPulito.trim()) {
          sinonimi_da_salvare.push({ macrovoce_id: macroId, sinonimo: fase.titoloPulito.trim() });
        }
      }

      const righe = includedVoci.map((v) => {
        const override = voceMacroOverrides[v.key];
        const macrovoce_id = override !== undefined ? override : (faseMacroMap[v.faseIndex] ?? null);
        return {
          fase_titolo: v.faseTitolo,
          macrovoce_id,
          codice: v.codice,
          titolo_breve: computoTestoConEtichetta(v, v.titoloBreve),
          descrizione: computoTestoConEtichetta(v, v.descrizione),
          unita_misura: v.unitaMisura,
          quantita: Math.max(0, v.quantita),
          prezzo_unitario: Math.max(0, v.prezzoUnitario ?? 0),
          dettagli: v.dettagli
            .filter((d) => !d.quantitaInvalida)
            .map((d) => ({
              descrizione: d.descrizione,
              misura: d.misura,
              unita_misura: d.unita_misura,
              quantita: Math.max(0, d.quantita ?? 0),
            })),
        };
      });

      return importFn({
        data: {
          preventivo_id: props.mode === "existing" ? props.preventivoId : null,
          nuovo_preventivo:
            props.mode === "new"
              ? {
                  oggetto: oggetto.trim(),
                  titolo: titolo.trim() || null,
                  cliente_id: clienteId || null,
                  data_preventivo: dataPreventivo || undefined,
                }
              : null,
          nome_file: fileName || null,
          aggiungi_al_catalogo: aggiungiAlCatalogo,
          sinonimi_da_salvare,
          righe,
        },
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["preventivi"] });
      qc.invalidateQueries({ queryKey: ["preventivo", res.preventivo_id] });
      qc.invalidateQueries({ queryKey: ["preventivo-cat", res.preventivo_id] });
      qc.invalidateQueries({ queryKey: ["preventivo-voci", res.preventivo_id] });
      qc.invalidateQueries({ queryKey: ["preventivo-voci-dettagli", res.preventivo_id] });
      qc.invalidateQueries({ queryKey: catalogoKeys.all });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success(
        `Importate ${res.voci_importate} voci (${res.dettagli_importati} righe dettaglio) nel preventivo ${res.numero}`,
      );
      setOpen(false);
      resetState();
      props.onImported(res);
    },
    onError: (e: any) => toast.error(e?.message ?? "Errore durante l'importazione"),
  });

  const handleToggleFase = (fase: ComputoParsedFase, include: boolean) => {
    setExcludedKeys((prev) => {
      const next = new Set(prev);
      for (const v of fase.voci) {
        if (include) next.delete(v.key);
        else next.add(v.key);
      }
      return next;
    });
  };

  const handleSelectProfilo = (profilo: ComputoImportProfilo | null) => {
    setSelectedProfiloId(profilo?.id ?? null);
    if (profilo) {
      setCustomMapping(profilo.mapping);
    } else {
      setCustomMapping(undefined);
    }
  };

  const overLimit = includedVoci.length > COMPUTO_MAX_VOCI;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) resetState();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" disabled={props.disabled}>
          <FileSpreadsheet className="h-4 w-4 mr-1.5" />
          Importa computo
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-5xl w-[95vw] max-h-[90vh] flex flex-col p-0 gap-0">
        <DialogHeader className="px-5 py-4 border-b shrink-0">
          <DialogTitle>
            {props.mode === "new"
              ? "Importa computo (Excel / CSV / PDF PriMus) in un nuovo preventivo"
              : "Importa computo (Excel / CSV / PDF PriMus) nel preventivo"}
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Caricamento file */}
          <div className="rounded-lg border border-dashed p-4 bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="text-sm font-medium flex items-center gap-2">
                <Upload className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="truncate">
                  {fileName || "Seleziona un file computo (.xlsx, .xls, .csv, .pdf)"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Supporta Excel/CSV e PDF esportati da PriMus: nulla viene salvato nel database fino a “Conferma import”.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                className="hidden"
                onChange={(e) => void handleFileChange(e.target.files?.[0])}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={parsingFile}
                onClick={() => fileRef.current?.click()}
              >
                {parsingFile ? "Lettura…" : fileName ? "Cambia file" : "Scegli file"}
              </Button>
            </div>
          </div>

          {/* Barra di avanzamento PDF / fallback AI con pulsante Annulla */}
          {pdfProgress && (
            <div className="rounded-lg border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium">{pdfProgress.label}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => {
                    cancelledRef.current = true;
                    setPdfProgress(null);
                    setParsingFile(false);
                  }}
                >
                  <X className="h-3.5 w-3.5 mr-1" />
                  Annulla
                </Button>
              </div>
              <Progress value={pdfProgress.pct} className="h-2" />
            </div>
          )}

          {/* Dati nuovo preventivo (solo da lista preventivi) */}
          {props.mode === "new" && (
            <div className="grid gap-3 sm:grid-cols-2 rounded-lg border p-3 bg-card">
              <div className="sm:col-span-2">
                <Label className="text-xs">Oggetto preventivo *</Label>
                <Input
                  value={oggetto}
                  onChange={(e) => setOggetto(e.target.value)}
                  placeholder="Es. Completamento fabbricato residenziale"
                />
              </div>
              <div>
                <Label className="text-xs">Titolo interno (opzionale)</Label>
                <Input value={titolo} onChange={(e) => setTitolo(e.target.value)} placeholder="Titolo breve" />
              </div>
              <div>
                <Label className="text-xs">Cliente</Label>
                <Select value={clienteId || "__none__"} onValueChange={(v) => setClienteId(v === "__none__" ? "" : v)}>
                  <SelectTrigger><SelectValue placeholder="Seleziona cliente..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— Nessun cliente —</SelectItem>
                    {props.clienti.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.denominazione || c.ragione_sociale}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Data preventivo</Label>
                <Input type="date" value={dataPreventivo} onChange={(e) => setDataPreventivo(e.target.value)} />
              </div>
            </div>
          )}

          {/* Anteprima strutturata */}
          {parsed && (
            <>
              {/* Metadati letti dal file */}
              {(parsed.metadata.progetto || parsed.metadata.committente || parsed.metadata.dataRiferimento) && (
                <div className="rounded-lg border bg-muted/20 p-3 text-xs grid gap-1 sm:grid-cols-3">
                  <div>
                    <span className="text-muted-foreground">Progetto nel file: </span>
                    <span className="font-medium">{parsed.metadata.progetto || "—"}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Committente: </span>
                    <span className="font-medium">{parsed.metadata.committente || "—"}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Data / Rev.: </span>
                    <span className="font-medium">{parsed.metadata.dataRiferimento || "—"}</span>
                  </div>
                </div>
              )}

              {/* Mappatura colonne e profili (solo Excel/CSV) */}
              {parsed.sourceFormat !== "pdf_primus" && (
                <ComputoColumnMappingBar
                sheets={sheets}
                sheetIndex={sheetIndex}
                onSheetChange={(idx) => {
                  setSheetIndex(idx);
                  setHeaderRowIndex(undefined);
                  setCustomMapping(undefined);
                  setSelectedProfiloId(null);
                }}
                headerRowIndex={parsed.headerRowIndex}
                onHeaderRowChange={(idx) => setHeaderRowIndex(idx)}
                headers={parsed.headers}
                mapping={parsed.mapping}
                onMappingChange={(next) => {
                  setCustomMapping(next);
                  setSelectedProfiloId(null);
                }}
                onResetAuto={() => {
                  setHeaderRowIndex(undefined);
                  setCustomMapping(undefined);
                  setSelectedProfiloId(null);
                }}
                profili={profili}
                selectedProfiloId={selectedProfiloId}
                onSelectProfilo={handleSelectProfilo}
                onSaveProfilo={async (nome, isDefault) => {
                  await saveProfiloMut.mutateAsync({ nome, isDefault });
                }}
                onDeleteProfilo={async (id) => {
                  await deleteProfiloMut.mutateAsync(id);
                }}
                savingProfilo={saveProfiloMut.isPending}
                />
              )}

              {/* Controllo coerenza col riepilogo finale del PDF PriMus */}
              {parsed.sourceFormat === "pdf_primus" && parsed.coerenzaRiepilogo && !pdfOutput?.isScanned && (
                <div className="rounded-lg border bg-muted/20">
                  <button
                    type="button"
                    onClick={() => setShowCoerenzaDetails((v) => !v)}
                    className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium hover:bg-muted/40 transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      {showCoerenzaDetails ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      Controllo coerenza PriMus ({parsed.totalPages ?? 0} pagine)
                      <Badge variant="secondary" className="text-[11px] font-normal">
                        {parsed.coerenzaRiepilogo.categorieNelCorpo} categorie con voci /{" "}
                        {parsed.coerenzaRiepilogo.categorieNelRiepilogo || parsed.coerenzaRiepilogo.categorieNelCorpo} nel riepilogo
                      </Badge>
                      <Badge variant="outline" className="text-[11px] font-normal">
                        {pdfOutput?.parserVociCount ?? 0} parser · {pdfOutput?.aiVociCount ?? 0} AI
                      </Badge>
                    </span>
                    {parsed.coerenzaRiepilogo.avvisi.length === 0 ? (
                      <span className="flex items-center gap-1 text-success">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Coerente ({parsed.coerenzaRiepilogo.vociTotaliLette}/{parsed.coerenzaRiepilogo.sommanoRilevati} SOMMANO)
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-destructive">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {parsed.coerenzaRiepilogo.avvisi.length} avvisi di coerenza
                      </span>
                    )}
                  </button>

                  {showCoerenzaDetails && (
                    <div className="border-t px-3 py-2.5 space-y-2 text-xs">
                      {parsed.coerenzaRiepilogo.categorie.map((c) => (
                        <div
                          key={`${c.catNumber}-${c.titolo}`}
                          className="flex flex-wrap items-center justify-between gap-2 border-b last:border-b-0 pb-1 last:pb-0"
                        >
                          <span>
                            <span className="font-mono text-muted-foreground mr-1.5">
                              Cat {c.catNumber}
                            </span>
                            {c.titolo}
                            {c.nota && (
                              <span className="ml-2 text-muted-foreground">({c.nota})</span>
                            )}
                          </span>
                          <span className="tabular-nums text-muted-foreground">
                            {c.vociLette} voci
                            {c.totaleRiepilogo !== null
                              ? ` · calcolato ${eur(c.totaleCalcolato)} / riepilogo ${eur(c.totaleRiepilogo)}`
                              : ""}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Riepilogo numeri e controllo totali */}
              <div className="rounded-lg border p-3 bg-card flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{parsed.fasi.length} fasi</Badge>
                  <Badge variant="secondary">{stats.totalVoci} voci selezionate</Badge>
                  {parsed.sourceFormat !== "pdf_primus" && (
                    <Badge variant="secondary">{stats.totalDettagli} righe dettaglio</Badge>
                  )}
                  {stats.warnings > 0 && (
                    <Badge variant="outline" className="bg-warning/20 text-warning-foreground border-warning/50">
                      {stats.warnings} con avvisi (prezzo/U.M. vuoti)
                    </Badge>
                  )}
                  {stats.blockingErrors > 0 && (
                    <Badge variant="destructive">
                      {stats.blockingErrors} con valori non numerici
                    </Badge>
                  )}
                  <label className="flex items-center gap-1.5 ml-1 text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyNeedsReview}
                      onChange={(e) => setOnlyNeedsReview(e.target.checked)}
                    />
                    Mostra solo da controllare ({stats.reviewCount})
                  </label>
                  {unmatchedFasi.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 text-[11px] px-2"
                      disabled={suggestAiMut.isPending}
                      onClick={() => suggestAiMut.mutate()}
                    >
                      <Sparkles className="h-3 w-3 mr-1" />
                      {suggestAiMut.isPending
                        ? "Suggerimenti…"
                        : `Suggerisci con AI (${unmatchedFasi.length} da assegnare)`}
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm">
                    Totale calcolato: {eur(stats.totalImporto)}
                  </span>
                  {parsed.totaliGeneraliFile.length > 0 && (
                    parsed.totaleFileCoerente && stats.phaseDiscrepancies === 0 ? (
                      <Badge variant="outline" className="text-xs">
                        <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-success" />
                        Coerente con TOTALE file
                      </Badge>
                    ) : (
                      <Badge variant="destructive" className="text-xs">
                        <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                        Discrepanza con TOTALE file ({parsed.totaliGeneraliFile.map((t) => eur(t.valore)).join(" / ")})
                      </Badge>
                    )
                  )}
                </div>
              </div>

              {stats.daQuotare > 0 && (
                <div className="rounded-lg border border-warning/50 bg-warning/15 p-3 text-sm">
                  {stats.daQuotare} voci da quotare: il totale non le comprende. Saranno importate a 0 con l’etichetta “Da quotare”.
                </div>
              )}
              {stats.compresi > 0 && <div className="text-sm">{stats.compresi} voci comprese, importate a 0 con l’etichetta “Compreso”.</div>}
              {(stats.discrepanti > 0 || (parsed.totaliGeneraliFile.length > 0 && !parsed.totaleFileCoerente)) && (
                <div role="alert" className="rounded-lg border border-destructive bg-destructive/10 p-3 text-sm font-medium text-destructive">
                  {stats.discrepanti} voci con importo diverso dal file (oltre 0,05 €). Differenza totale sulle voci: {eur(stats.differenza)}.
                  {parsed.totaliGeneraliFile.length > 0 && <span> Differenza dal totale generale del file: {eur(stats.totalImporto - parsed.totaliGeneraliFile[0]!.valore)}.</span>}
                </div>
              )}
              {overLimit && (
                <div className="rounded-lg border border-destructive bg-destructive/10 p-3 text-xs text-destructive font-medium">
                  Limite massimo di {COMPUTO_MAX_VOCI} voci per importazione superato ({includedVoci.length} selezionate).
                  Escludi alcune righe o suddividi il computo in più file.
                </div>
              )}

              {parsed.warnings.map((w) => (
                <div key={w} className="rounded-lg border border-warning/50 bg-warning/15 p-2.5 text-xs text-warning-foreground">
                  {w}
                </div>
              ))}

              {parsed.fasi.length === 0 ? (
                <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
                  {pdfOutput?.isScanned
                    ? "PDF scansionato privo di testo digitale. Esporta il computo direttamente da PriMus oppure carica il file Excel/CSV."
                    : "Nessuna voce riconosciuta. Verifica il file caricato o la mappatura colonne."}
                </div>
              ) : (
                <ComputoPreviewTree
                  fasi={parsed.fasi}
                  macrovociCatalogo={catalogo?.macrovoci ?? []}
                  faseMacroMap={faseMacroMap}
                  voceMacroOverrides={voceMacroOverrides}
                  excludedKeys={excludedKeys}
                  rememberPhaseMap={rememberPhaseMap}
                  onlyNeedsReview={onlyNeedsReview}
                  aiSuggestions={aiSuggestions}
                  onFaseMacroChange={(faseIdx, macroId) =>
                    setFaseMacroMap((prev) => ({ ...prev, [faseIdx]: macroId }))
                  }
                  onVoceMacroChange={(voceKey, macroId) =>
                    setVoceMacroOverrides((prev) => {
                      const next = { ...prev };
                      if (macroId === undefined) delete next[voceKey];
                      else next[voceKey] = macroId;
                      return next;
                    })
                  }
                  onToggleVoce={(voceKey) =>
                    setExcludedKeys((prev) => {
                      const next = new Set(prev);
                      if (next.has(voceKey)) next.delete(voceKey);
                      else next.add(voceKey);
                      return next;
                    })
                  }
                  onToggleFase={handleToggleFase}
                  onToggleRemember={(faseIdx, checked) =>
                    setRememberPhaseMap((prev) => ({ ...prev, [faseIdx]: checked }))
                  }
                  onCreateMacrovoce={async (descrizione, faseIndex) => {
                    await createMacroMut.mutateAsync({ descrizione, faseIndex });
                  }}
                  creatingMacro={createMacroMut.isPending}
                />
              )}
            </>
          )}
        </div>

        <DialogFooter className="px-5 py-3 border-t shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={aggiungiAlCatalogo}
              onChange={(e) => setAggiungiAlCatalogo(e.target.checked)}
            />
            Aggiungi le voci importate al catalogo (per le fasi associate)
          </label>

          <div className="flex items-center gap-2 justify-end">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Annulla
            </Button>
            <Button
              type="button"
              disabled={
                !parsed ||
                includedVoci.length === 0 ||
                overLimit ||
                importMut.isPending ||
                (props.mode === "new" && !oggetto.trim())
              }
              onClick={() => importMut.mutate()}
            >
              {importMut.isPending
                ? "Importazione in corso…"
                : `Conferma import (${stats.totalVoci} voci)`}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
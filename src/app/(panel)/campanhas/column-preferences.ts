"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Preferência de colunas da tabela de /campanhas — compartilhada entre a
 * tabela normal e as 3 tabelas do modo drill-down (campanha/conjunto/
 * anúncio), por isso vive fora de qualquer componente específico: mesmo
 * padrão de src/components/panel/values-context.tsx (useSyncExternalStore +
 * localStorage + listeners em módulo), sem precisar de Provider porque não
 * há nó visual pra envolver.
 *
 * Guarda DOIS pedaços: a ORDEM completa (todas as métricas do catálogo,
 * visíveis ou não — é o que o modal "Personalizar" lista e deixa arrastar) e
 * quais estão OCULTAS (um subconjunto da ordem). A tabela só usa a ordem
 * menos as ocultas.
 */

/**
 * Uma preferência POR ÁREA: esconder uma coluna numa área não mexe nas outras.
 * A chave antiga (sem área) era única para todas; ela só serve de ponto de
 * partida para a área que ainda não tem a sua, e nunca é gravada de novo.
 */
const LEGACY_KEY = "campanhas:colunas:v2";
const storageKey = (areaId: string) => `${LEGACY_KEY}:${areaId}`;

type StoredPrefs = { order: string[]; hidden: string[] };

let listeners: (() => void)[] = [];

function subscribe(onChange: () => void) {
  listeners.push(onChange);
  return () => {
    listeners = listeners.filter((l) => l !== onChange);
  };
}

// useSyncExternalStore exige o MESMO objeto enquanto o valor não muda — antes
// cada leitura fazia JSON.parse e devolvia objeto novo, o React entendia como
// mudança infinita e a página quebrava ("Maximum update depth exceeded") pra
// quem já tinha salvo a personalização de colunas. Cache pela string crua, por chave.
const cache = new Map<string, { raw: string | null; prefs: StoredPrefs | null }>();

function readStored(areaId: string): StoredPrefs | null {
  let raw: string | null = null;
  const key = storageKey(areaId);
  try {
    raw = localStorage.getItem(key) ?? localStorage.getItem(LEGACY_KEY);
  } catch {
    return null;
  }
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.prefs;
  let prefs: StoredPrefs | null = null;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
      if (Array.isArray(parsed.order) && Array.isArray(parsed.hidden)) {
        prefs = { order: parsed.order, hidden: parsed.hidden };
      }
    } catch {
      // preferência corrompida — volta ao default
    }
  }
  cache.set(key, { raw, prefs });
  return prefs;
}

/** No servidor (e enquanto não há preferência salva) usa o default do chamador. */
function getServerSnapshot(): StoredPrefs | null {
  return null;
}

function writeStored(areaId: string, prefs: StoredPrefs) {
  try {
    localStorage.setItem(storageKey(areaId), JSON.stringify(prefs));
  } catch {
    // ignora — preferência de UI, não é crítico persistir
  }
  listeners.forEach((l) => l());
}

export function useColumnPreferences(
  areaId: string,
  allIds: string[],
  defaultHiddenIds: string[],
): {
  /** Todas as métricas do catálogo, na ordem de exibição (visíveis + ocultas). */
  fullOrder: string[];
  hiddenIds: Set<string>;
  /** Só as visíveis, já na ordem — o que a tabela de verdade renderiza. */
  activeColumnIds: string[];
  setPrefs: (order: string[], hidden: string[]) => void;
  resetToDefault: () => void;
} {
  const read = useCallback(() => readStored(areaId), [areaId]);
  const stored = useSyncExternalStore(subscribe, read, getServerSnapshot);

  const fullOrder = useMemo(() => {
    const base = stored?.order ?? allIds;
    // Métrica nova no catálogo que ainda não está na ordem salva entra no fim
    // — sem isso, uma métrica adicionada depois nunca apareceria pra quem já
    // tinha uma preferência salva.
    const missing = allIds.filter((id) => !base.includes(id));
    return [...base.filter((id) => allIds.includes(id)), ...missing];
  }, [stored, allIds]);

  const hiddenIds = useMemo(
    () => new Set(stored?.hidden ?? defaultHiddenIds),
    [stored, defaultHiddenIds],
  );

  const activeColumnIds = useMemo(
    () => fullOrder.filter((id) => !hiddenIds.has(id)),
    [fullOrder, hiddenIds],
  );

  const setPrefs = useCallback(
    (order: string[], hidden: string[]) => writeStored(areaId, { order, hidden }),
    [areaId],
  );

  const resetToDefault = useCallback(
    () => writeStored(areaId, { order: allIds, hidden: defaultHiddenIds }),
    [areaId, allIds, defaultHiddenIds],
  );

  return { fullOrder, hiddenIds, activeColumnIds, setPrefs, resetToDefault };
}

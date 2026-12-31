import { useCallback, useState } from "react";

export function useGridFilters(none) {
  const [filters, setFilters] = useState(none);
  const [draft, setDraft] = useState(none);
  const openPanel = useCallback(() => setDraft(filters), [filters]);
  const apply = useCallback(
    () => setFilters((current) => ({ ...draft, text: current.text })),
    [draft],
  );
  const setText = useCallback(
    (text) => setFilters((current) => ({ ...current, text })),
    [],
  );
  const clearAll = useCallback(
    () => setFilters((current) => ({ ...none, text: current.text })),
    [none],
  );
  const drop = useCallback(
    (patch) => () => setFilters((current) => ({ ...current, ...patch })),
    [],
  );
  return {
    apply,
    clearAll,
    draft,
    drop,
    filters,
    openPanel,
    setDraft,
    setText,
  };
}

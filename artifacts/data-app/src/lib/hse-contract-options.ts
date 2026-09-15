import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  listExternalProjects,
  externalProjectValue,
} from "@/lib/hse-external-projects-api";

/**
 * The contracts an HSE record can be attached to: the parent contracts from
 * Contract Management, plus the External Project Register.
 *
 * Shared by Manpower Entry Monitoring and the PPE issuance register so the
 * two can never offer different lists — the value stored is the CTR number
 * for a contract and the project reference for a registered project, which is
 * that project's CTR number in every way that matters inside HSE.
 *
 * Every contract row is offered, including several that share one CTR number.
 * Where a code is shared, only the first row keeps it as its stored value and
 * the rest are identified by row id — see the note in the loop below.
 *
 * `GET /contracts` returns master rows only, which is what Contract
 * Management's front page lists. The levels below a master — the client
 * sections keyed in on the contract, and the SRFs — are deliberately not
 * offered: people are attached to the contract, not to one job under it.
 */
export type ContractOption = {
  id: number;
  ctrNumber: string | null;
  description: string | null;
  client: string | null;
};

export type HseContractOption = {
  value: string;
  label: string;
  /**
   * The readable name on its own — description, or client, or nothing.
   * Carried rather than parsed back out of `label`, which used to be done
   * with a trailing-bracket regex and silently returned the whole label the
   * moment anything was appended after the code.
   */
  name: string;
  external: boolean;
};

async function fetchContractOptions(): Promise<ContractOption[]> {
  const res = await fetch("/api/contracts", { credentials: "include" });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  const data = await res.json();
  // Every consumer iterates this. A server that answered with an error object
  // instead of a list would otherwise take the whole page down inside a
  // `for...of`, which is a worse failure than an empty picker.
  return Array.isArray(data) ? data : [];
}

export function useHseContractOptions(): HseContractOption[] {
  const { data: contracts } = useQuery({
    queryKey: ["hse-manpower-contract-options"],
    queryFn: fetchContractOptions,
  });
  const { data: projects } = useQuery({
    queryKey: ["hse-external-projects"],
    queryFn: listExternalProjects,
  });

  return useMemo(() => {
    const seen = new Set<string>();
    const options: HseContractOption[] = [];

    // Contracts are listed per ROW, not per CTR number. Two master contracts
    // really can carry the same CTR (and the same contract reference), and
    // this list used to key on the code — so every contract after the first
    // holder of a code was silently dropped and simply could not be picked.
    //
    // The stored value still has to be unique, because it is what identifies
    // the contract on the HSE record. So: the first holder of a code (lowest
    // id, which is stable) keeps the plain CTR, which is what every record
    // already written holds and must keep resolving; any further holder of
    // that same code falls back to its row id. Nothing already stored moves.
    const rows = [...(contracts ?? [])].sort((a, b) => a.id - b.id);
    const ctrTaken = new Set<string>();

    // The description leads and the code follows in brackets: people pick the
    // contract by what the job is, and a list scanned by an opaque code is a
    // list nobody can choose from. The code is still shown, and still
    // searchable. A contract with no description falls back to its client,
    // then to the code alone.
    for (const c of rows) {
      const ctr = c.ctrNumber?.trim() || "";
      const firstOfItsCode = !!ctr && !ctrTaken.has(ctr);
      if (ctr) ctrTaken.add(ctr);
      const value = firstOfItsCode ? ctr : `#${c.id}`;
      if (seen.has(value)) continue;
      seen.add(value);

      // Always show the real CTR, even for the rows that store an id — the
      // code is what people recognise. When a code is shared, the client is
      // appended so two identically-described contracts stay tellable apart.
      const shown = ctr || `#${c.id}`;
      const name = c.description || c.client;
      const base = name ? `${name} (${shown})` : shown;
      const label =
        !firstOfItsCode && c.client && c.description
          ? `${base} · ${c.client}`
          : base;
      options.push({ value, label, name: name ?? "", external: false });
    }
    for (const p of projects ?? []) {
      const value = externalProjectValue(p);
      if (seen.has(value)) continue;
      seen.add(value);
      const name = p.name || p.client;
      // Marked, because "which contract is this?" has a different answer for
      // a registered project — it is HSE's own record, not Operation's.
      options.push({
        value,
        label: `${name ? `${name} (${value})` : value} · External project`,
        name: name ?? "",
        external: true,
      });
    }
    return options.sort((a, b) => a.label.localeCompare(b.label));
  }, [contracts, projects]);
}

/**
 * Resolves a stored value back to something readable — the description alone
 * for a table cell or a chart axis, the description with its code for a form.
 */
export function useHseContractLabels() {
  const options = useHseContractOptions();
  return useMemo(() => {
    const byValue = new Map<string, string>();
    for (const o of options) {
      if (o.name && o.name !== o.value) byValue.set(o.value, o.name);
    }
    return {
      label: (stored: string | null | undefined) =>
        stored ? (byValue.get(stored) ?? stored) : "",
      full: (stored: string | null | undefined) => {
        if (!stored) return "";
        const d = byValue.get(stored);
        return d ? `${d} (${stored})` : stored;
      },
    };
  }, [options]);
}

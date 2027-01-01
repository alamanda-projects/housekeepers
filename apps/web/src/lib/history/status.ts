export const DAY_MS = 86_400_000;

export type StatusKind = "active" | "rare" | "noReads" | "notEnoughData";

export interface StatusInput {
  lastReadAt: number | null;
  lastReadSource: "source" | "delta" | null;
  observedSince: number;
}

export interface StatusRules {
  activeDays: number;
  idleDays: number;
}

export interface StatusResult {
  kind: StatusKind;
  ageDays: number;
  reference: "lastRead" | "observed";
  referenceAt: number;
}

/** Pure status calculation as defined in 02 §6 (data emas D2). */
export function computeStatus(
  input: StatusInput,
  now: number,
  rules: StatusRules,
): StatusResult {
  const fromSource = input.lastReadSource === "source" && input.lastReadAt !== null;
  let reference: "lastRead" | "observed";
  let referenceAt: number;

  if (fromSource) {
    reference = "lastRead";
    referenceAt = input.lastReadAt as number;
  } else if (input.lastReadAt !== null && input.lastReadAt >= input.observedSince) {
    reference = "lastRead";
    referenceAt = input.lastReadAt;
  } else {
    reference = "observed";
    referenceAt = input.observedSince;
  }

  const ageDays = Math.max(0, Math.floor((now - referenceAt) / DAY_MS));

  let kind: StatusKind;
  if (reference === "lastRead") {
    if (ageDays <= rules.activeDays) kind = "active";
    else if (ageDays >= rules.idleDays) kind = "noReads";
    else kind = "rare";
  } else if (ageDays >= rules.idleDays) {
    kind = "noReads";
  } else {
    kind = "notEnoughData";
  }

  return { kind, ageDays, reference, referenceAt };
}

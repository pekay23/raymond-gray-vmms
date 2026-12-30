/** New HV decisions require accepted evidence; existing decisions remain reviewable. */
export function hvEvidenceBlocker(available: boolean, acceptedCount: number): string | null {
  if (!available)
    return "Controlled evidence storage and scanning are unavailable in this workspace. An administrator must enable the reviewed evidence service before a new HV decision can be prepared.";
  if (acceptedCount === 0)
    return "No accepted evidence is available. Record and scan the required evidence before preparing a new HV decision.";
  return null;
}

export function dispatchBlockers(input: {
  requirements: { highVoltage: boolean } | null;
  acceptedEvidenceCount: number;
  evidenceAvailable: boolean;
  hvPermitReady?: boolean;
}): string[] {
  const blockers: string[] = [];
  if (!input.requirements) blockers.push("The approved technical requirements are unavailable. Ask the technical policy owner to review the policy.");
  if (input.requirements?.highVoltage && !input.hvPermitReady) blockers.push("High-voltage dispatch requires a current independently issued permit for this scope.");
  if (input.acceptedEvidenceCount === 0) {
    blockers.push(input.evidenceAvailable
      ? "Attach accepted equipment and safety evidence to this work order before dispatch."
      : "Accepted equipment and safety evidence is required. Evidence upload is unavailable in this workspace; contact the site administrator.");
  }
  return blockers;
}

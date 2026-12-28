export function dispatchBlockers(input: {
  requirements: { highVoltage: boolean } | null;
  acceptedEvidenceCount: number;
  evidenceAvailable: boolean;
}): string[] {
  const blockers: string[] = [];
  if (!input.requirements) blockers.push("The approved technical requirements are unavailable. Ask the technical policy owner to review the policy.");
  if (input.requirements?.highVoltage) blockers.push("High-voltage dispatch requires an approved permit workflow. Keep the work held and refer it to the technical manager.");
  if (input.acceptedEvidenceCount === 0) {
    blockers.push(input.evidenceAvailable
      ? "Attach accepted equipment and safety evidence to this work order before dispatch."
      : "Accepted equipment and safety evidence is required. Evidence upload is unavailable in this workspace; contact the site administrator.");
  }
  return blockers;
}

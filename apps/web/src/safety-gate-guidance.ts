/** Guidance never changes a gate or grants authority. */
const guidance: Record<string, string> = {
  G1: "Reception should record custody, condition evidence and safety triage. Escalate any hazard before proceeding.",
  G2: "Record diagnostic consent separately. Obtain attributable approval from the verified payer or authorised representative for the exact repair scope and charges before repair.",
  G3: "The Team Lead should confirm current vehicle-specific instructions, task competence, equipment and any HV restrictions. Keep work blocked while any required evidence or authority is missing.",
  G4: "Resolve safety holds through the authorised process. Arrange a distinct eligible inspector where required, then obtain named technical release.",
  G5: "Obtain technical release and the approved payer and commercial disposition before recording handover. Keep departure blocked until all applicable decisions are complete.",
};

export function safetyGateGuidance(code: string): string | undefined {
  return Object.hasOwn(guidance, code) ? guidance[code] : undefined;
}

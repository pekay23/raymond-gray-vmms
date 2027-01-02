import { siteRouteSlug } from "./site-route";
import type { Site } from "./api";

const workOrderRoleCodes = [
  "head-service-centre",
  "ev-team-lead",
  "ice-team-lead",
  "supervisor",
  "technician-engineer-trainee",
  "service-advisor",
  "quality-inspector",
  "parts-inventory",
  "parts-logistics",
  "warranty-customer-support",
  "ev-hv-specialist",
] as const;

const vehicleLearningRoleCodes = [
  "ev-hv-specialist",
  ...workOrderRoleCodes,
] as const;

const vehicleHistoryRoleCodes = [
  "head-service-centre",
  "sales-representative",
  "pdi-observer",
] as const;

const serviceHistoryRoleCodes = [
  "head-service-centre",
  "service-advisor",
  "ev-team-lead",
  "ice-team-lead",
  "supervisor",
  "technician-engineer-trainee",
] as const;

// The first staff rollout is the after-sales workshop pilot. Keep Sales and
// Finance setup out of its navigation and direct page routes until those
// workstreams are brought into the pilot deliberately.
const pilotModules = {
  salesDeliveries: false,
  financeSetup: false,
} as const;

// This is a navigation role only. It makes the management surface discoverable
// for an explicitly assigned System Administrator; every destination still
// enforces its own server-side grant when opened or mutated.
const systemAdministratorRoleCodes = [
  "system-administrator",
  "system-admin",
] as const;

export function isTeamLeadOnly(roleCodes: readonly string[]) {
  return roleCodes.length > 0 && roleCodes.every(role => role === "ev-team-lead" || role === "ice-team-lead");
}

export function isSupervisorOnly(roleCodes: readonly string[]) {
  return roleCodes.length > 0 && roleCodes.every(role => role === "supervisor");
}

export function isQualityInspectorOnly(roleCodes: readonly string[]) {
  return roleCodes.length > 0 && roleCodes.every(role => role === "quality-inspector");
}

export function isServiceAdvisorOnly(roleCodes: readonly string[]) {
  return roleCodes.length > 0 && roleCodes.every(role => role === "service-advisor");
}

const roleLabels: Record<string,string> = {
  "head-service-centre":"Head of Service Centre", "service-advisor":"Service Advisor",
  "ev-team-lead":"EV Team Lead", "ice-team-lead":"ICE Team Lead", supervisor:"Supervisor",
  "technician-engineer-trainee":"Technician / Engineer / Trainee", "quality-inspector":"Quality Inspector",
  "parts-inventory":"Parts & Inventory", "parts-logistics":"Parts Logistics", "warranty-customer-support":"Warranty / Customer Support",
  "finance-billing":"Finance / Billing", "compliance-records-hr":"Compliance / Records / HR",
  "ev-hv-specialist":"EV / HV Specialist", "sales-representative":"Sales Representative",
  "pdi-observer":"PDI Observer", "vmms-operator":"VMMS Operator", "system-administrator":"System Administrator",
  "managing-director":"Managing Director", "general-manager":"General Manager", dispatcher:"Dispatcher",
  hr:"Human Resources", "payroll-preparer":"Payroll Preparer", "payroll-approver":"Payroll Approver",
  billing:"Billing", "finance-approver":"Finance Approver", auditor:"Auditor",
  "partner-administrator":"Partner Administrator", "partner-technician":"Partner Technician",
};
export function workspaceRoleLabels(roleCodes: readonly string[]) {
  return [...new Set(roleCodes)].map(role=>roleLabels[role]??role.split("-").map(word=>word.charAt(0).toUpperCase()+word.slice(1)).join(" "));
}

export function workspaceCapabilities(site: Pick<Site, "roleCodes" | "canWrite">) {
  const roles = new Set(site.roleCodes);
  const isSystemAdministrator = systemAdministratorRoleCodes.some((role) => roles.has(role));
  const externalOnly = site.roleCodes.some(role=>["partner-administrator","partner-technician"].includes(role));
  const hasStaffRole = site.roleCodes.some((role) => !["vmms-operator","partner-administrator","partner-technician"].includes(role));
  const hasWorkOrderRole = isSystemAdministrator || workOrderRoleCodes.some((role) => roles.has(role));
  const canViewVehicleHistory = isSystemAdministrator || vehicleHistoryRoleCodes.some((role) => roles.has(role));
  const hasOperatorRole = roles.has("vmms-operator");
  const operatorOnly = hasOperatorRole && !hasStaffRole;
  const technicianOnly = roles.size > 0 && [...roles].every(role => role === "technician-engineer-trainee");
  const customerCare = ["system-administrator","system-admin","head-service-centre","service-advisor","dispatcher","warranty-customer-support"].some(role=>roles.has(role));

  return {
    hasStaffRole,
    externalOnly,
    canOpenPersonalEmployment: hasStaffRole,
    hasWorkOrderRole,
    isSystemAdministrator,
    canOpenToday: hasStaffRole || isSystemAdministrator,
    canOpenPartsRequests: isSystemAdministrator || ["head-service-centre","parts-inventory","parts-logistics","ev-team-lead","ice-team-lead","supervisor","service-advisor","quality-inspector","warranty-customer-support"].some(role=>roles.has(role)),
    canOpenEnquiries: customerCare,
    canOpenRequests: customerCare || roles.has("sales-representative"),
    canOpenWorkOrders: hasWorkOrderRole,
    canOpenVehicleHistory: canViewVehicleHistory,
    canOpenSalesDeliveries: pilotModules.salesDeliveries && canViewVehicleHistory,
    canOpenServiceHistory: isSystemAdministrator || serviceHistoryRoleCodes.some((role) => roles.has(role)),
    canOpenMyTasks: roles.has("technician-engineer-trainee"),
    canOpenHeadOverview: isSystemAdministrator || ["head-service-centre","managing-director","general-manager"].some(role=>roles.has(role)),
    canOpenSiteActivity: isSystemAdministrator || roles.has("head-service-centre") || roles.has("auditor"),
    canManageHvResponsibilities: isSystemAdministrator || roles.has("head-service-centre"),
    canManageTeam: isSystemAdministrator || roles.has("head-service-centre"),
    canSendStaffMessages: isSystemAdministrator || roles.has("head-service-centre"),
    canManageStaffAccounts: hasOperatorRole || isSystemAdministrator,
    canOpenDocuments: hasStaffRole || operatorOnly || isSystemAdministrator,
    canOpenVehicleLearning: isSystemAdministrator || vehicleLearningRoleCodes.some((role) => roles.has(role)),
    canOpenFinanceSetup: pilotModules.financeSetup && roles.has("finance-billing"),
    canRegisterVisit: customerCare && site.canWrite && !technicianOnly,
    canOpenQualityReport: roles.has("quality-inspector") || roles.has("head-service-centre"),
    operatorOnly: operatorOnly && !isSystemAdministrator,
  };
}

export type TodayWorkQueue =
  | { kind: "work-orders"; key: string; title: string; description: string; queue: "awaiting-operations" | "awaiting-lead" | "team-lead" | "supervisor"; action: string }
  | { kind: "task-reviews"; key: "task-reviews"; title: string; description: string; action: string }
  | { kind: "diagnostic-reviews"; key: "diagnostic-reviews"; title: string; description: string; action: string }
  | { kind: "checklist-reviews"; key: "checklist-reviews"; title: string; description: string; action: string }
  | { kind: "assigned-tasks"; key: string; title: string; description: string; action: string };

/** Build the Today work preview from the staff member's active site roles. */
export function todayWorkQueues(roleCodes: readonly string[]): TodayWorkQueue[] {
  const roles = new Set(roleCodes);
  const queues: TodayWorkQueue[] = [];

  if (roles.has("head-service-centre")) {
    queues.push(
      { kind: "work-orders", key: "operations-review", title: "Jobs to review", description: "New or changed jobs waiting for Operations review.", queue: "awaiting-operations", action: "Review job" },
      { kind: "work-orders", key: "lead-assignment", title: "Jobs needing a team lead", description: "Reviewed jobs that still need a qualified lead assigned.", queue: "awaiting-lead", action: "Assign lead" },
    );
  }
  if (roles.has("ev-team-lead") || roles.has("ice-team-lead")) {
    queues.push({ kind: "work-orders", key: "team-lead", title: "Jobs assigned to you", description: "Prepare plans and hand work to a Supervisor.", queue: "team-lead", action: "Continue job" });
  }
  if (roles.has("supervisor")) {
    queues.push({ kind: "work-orders", key: "supervisor", title: "Jobs with your team", description: "Review work assigned to your team and follow task progress.", queue: "supervisor", action: "Open job" });
  }
  if (roles.has("head-service-centre") || roles.has("ev-team-lead") || roles.has("ice-team-lead") || roles.has("supervisor")) {
    queues.push({ kind: "task-reviews", key: "task-reviews", title: "Technician reviews to answer", description: "Review requests from assigned technicians that still need a response.", action: "Open job" });
  }
  if (roles.has("head-service-centre") || roles.has("ev-team-lead") || roles.has("ice-team-lead")) {
    queues.push({ kind: "diagnostic-reviews", key: "diagnostic-reviews", title: "Latest diagnostic findings", description: "Review recorded findings, uncertainty, residual risks and restrictions for your jobs.", action: "Review finding" });
  }
  if (roles.has("head-service-centre") || roles.has("ev-team-lead") || roles.has("ice-team-lead") || roles.has("supervisor")) {
    queues.push({ kind: "checklist-reviews", key: "checklist-reviews", title: "Checklist records to review", description: "Confirm that a technician's record is supported or return it for correction.", action: "Review record" });
  }
  if (roles.has("technician-engineer-trainee")) {
    queues.push({ kind: "assigned-tasks", key: "assigned-tasks", title: "Your assigned tasks", description: "Acknowledge work and record updates, findings and evidence.", action: "Open my tasks" });
  }
  return queues;
}

export function workspaceHomePath(site: Site, sites: readonly Site[] = []): string {
  const capabilities = workspaceCapabilities(site);
  if (capabilities.externalOnly) return `/sites/${siteRouteSlug(site, sites)}/${site.roleCodes.includes("partner-administrator")?"partner-claims":"partner-tasks"}`;
  if (capabilities.operatorOnly) return `/sites/${siteRouteSlug(site, sites)}/staff/accounts`;
  return `/sites/${siteRouteSlug(site, sites)}/today`;
}

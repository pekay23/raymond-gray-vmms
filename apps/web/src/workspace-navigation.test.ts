import assert from "node:assert/strict";
import test from "node:test";
import type { Site } from "./api";
import { isServiceAdvisorOnly, todayWorkQueues, workspaceCapabilities, workspaceHomePath, workspaceRoleLabels } from "./workspace-navigation";

function site(roleCodes: string[], id = "10000000-0000-4000-8000-000000000001"): Site {
  return {
    id,
    name: "Synthetic Service Centre",
    code: "SYN",
    timeZone: "Africa/Accra",
    canWrite: true,
    roleCodes,
  };
}

test("workspace identifies active roles and keeps customer-care shortcuts role-specific",()=>{
  assert.deepEqual(workspaceRoleLabels(["service-advisor","supervisor","service-advisor"]),["Service Advisor","Supervisor"]);
  assert.equal(isServiceAdvisorOnly(["service-advisor"]),true);
  assert.equal(isServiceAdvisorOnly(["service-advisor","supervisor"]),false);
  for(const role of ["ev-team-lead","ice-team-lead","supervisor","technician-engineer-trainee","quality-inspector","parts-inventory"]) {
    assert.equal(workspaceCapabilities(site([role])).canOpenRequests,false,role);
    assert.equal(workspaceCapabilities(site([role])).canRegisterVisit,false,role);
  }
  assert.equal(workspaceCapabilities(site(["service-advisor"])).canRegisterVisit,true);
  assert.equal(workspaceCapabilities(site(["service-advisor"])).canOpenEnquiries,true);
  assert.equal(workspaceCapabilities(site(["parts-inventory","service-advisor"])).canRegisterVisit,true);
});

test("workshop roles receive operational destinations but Operator stays account-only", () => {
  const capabilities = workspaceCapabilities(site(["head-service-centre", "vmms-operator"]));
  assert.equal(capabilities.canOpenToday, true);
  assert.equal(capabilities.canOpenWorkOrders, true);
  assert.equal(capabilities.canManageStaffAccounts, true);
  assert.equal(capabilities.operatorOnly, false);
});

test("sales-only staff can record service requests while Sales pages remain outside the workshop pilot", () => {
  const capabilities = workspaceCapabilities(site(["sales-representative"]));
  assert.equal(capabilities.canOpenToday, true);
  assert.equal(capabilities.canOpenRequests, true);
  assert.equal(capabilities.canOpenEnquiries, false);
  assert.equal(capabilities.canOpenVehicleHistory, true);
  assert.equal(capabilities.canOpenSalesDeliveries, false);
  assert.equal(capabilities.canOpenWorkOrders, false);
  assert.equal(capabilities.canRegisterVisit, false);
  assert.equal(workspaceHomePath(site(["sales-representative"])), "/sites/synthetic-service-centre/today");
});

test("Operator-only landing remains account administration", () => {
  const accountSite = site(["vmms-operator"]);
  const capabilities = workspaceCapabilities(accountSite);
  assert.equal(capabilities.operatorOnly, true);
  assert.equal(capabilities.canOpenToday, false);
  assert.equal(capabilities.canOpenRequests, false);
  assert.equal(capabilities.canOpenWorkOrders, false);
  assert.equal(capabilities.canManageStaffAccounts, true);
  assert.equal(workspaceHomePath(accountSite), "/sites/synthetic-service-centre/staff/accounts");
});

test("System Administrator sees the management and operational shell without becoming an implicit grant", () => {
  const capabilities = workspaceCapabilities(site(["system-administrator"]));
  assert.equal(capabilities.isSystemAdministrator, true);
  assert.equal(capabilities.operatorOnly, false);
  assert.equal(capabilities.canOpenToday, true);
  assert.equal(capabilities.canOpenRequests, true);
  assert.equal(capabilities.canOpenWorkOrders, true);
  assert.equal(capabilities.canOpenHeadOverview, true);
  assert.equal(capabilities.canManageTeam, true);
  assert.equal(capabilities.canManageStaffAccounts, true);
  assert.equal(capabilities.canOpenDocuments, true);
  assert.equal(workspaceHomePath(site(["system-administrator"])), "/sites/synthetic-service-centre/today");
});

test("System Administrator alias is treated consistently for navigation", () => {
  const capabilities = workspaceCapabilities(site(["system-admin"]));
  assert.equal(capabilities.isSystemAdministrator, true);
  assert.equal(capabilities.canOpenWorkOrders, true);
});

test("Technician landing exposes personal task queue and not vehicle or Head reports", () => {
  const capabilities = workspaceCapabilities(site(["technician-engineer-trainee"]));
  assert.equal(capabilities.canOpenToday, true);
  assert.equal(capabilities.canOpenWorkOrders, true);
  assert.equal(capabilities.canOpenMyTasks, true);
  assert.equal(capabilities.canOpenVehicleHistory, false);
  assert.equal(capabilities.canOpenServiceHistory, true);
  assert.equal(capabilities.canOpenHeadOverview, false);
  assert.equal(capabilities.canRegisterVisit, false);
  assert.equal(workspaceCapabilities(site(["technician-engineer-trainee", "service-advisor"])).canRegisterVisit, true);
});

test("service history is available to workshop roles without granting it to sales-only staff or the Operator", () => {
  for (const role of ["head-service-centre", "service-advisor", "ev-team-lead", "ice-team-lead", "supervisor", "technician-engineer-trainee"]) {
    assert.equal(workspaceCapabilities(site([role])).canOpenServiceHistory, true, role);
  }
  for (const role of ["sales-representative", "pdi-observer", "vmms-operator", "finance-billing"]) {
    assert.equal(workspaceCapabilities(site([role])).canOpenServiceHistory, false, role);
  }
});

test("read-only workshop access cannot register a new visit", () => {
  const readOnly = { ...site(["service-advisor"]), canWrite: false };
  assert.equal(workspaceCapabilities(readOnly).canOpenWorkOrders, true);
  assert.equal(workspaceCapabilities(readOnly).canRegisterVisit, false);
});

test("site landing is calculated from the selected site role set and stays in the workshop pilot", () => {
  const workshop = site(["service-advisor"], "10000000-0000-4000-8000-000000000003");
  const sales = site(["sales-representative"], "10000000-0000-4000-8000-000000000004");
  assert.equal(workspaceHomePath(workshop), "/sites/synthetic-service-centre/today");
  assert.equal(workspaceHomePath(sales), "/sites/synthetic-service-centre/today");
});

test("vehicle learning is available to every after-sales role including Head, technician and trainee", () => {
  for (const role of ["head-service-centre","ev-team-lead","ice-team-lead","supervisor","technician-engineer-trainee","service-advisor","quality-inspector","parts-inventory","warranty-customer-support","ev-hv-specialist"]) {
    assert.equal(workspaceCapabilities(site([role])).canOpenVehicleLearning,true,role);
  }
  assert.equal(workspaceCapabilities(site(["sales-representative"])).canOpenVehicleLearning,false);
  assert.equal(workspaceCapabilities(site(["vmms-operator"])).canOpenVehicleLearning,false);
  for (const role of ["finance-billing","compliance-records-hr","billing","finance-approver","hr","payroll-preparer","payroll-approver","auditor","partner-administrator","partner-technician"]) {
    assert.equal(workspaceCapabilities(site([role])).canOpenVehicleLearning,false,role);
  }
  assert.equal(workspaceCapabilities(site(["finance-billing","service-advisor"])).canOpenVehicleLearning,true);
});

test("personal employment belongs to internal staff, including Finance, and excludes external accounts",()=>{
  for(const role of ["finance-billing","billing","finance-approver","compliance-records-hr","hr","payroll-preparer","payroll-approver","service-advisor"]) {
    assert.equal(workspaceCapabilities(site([role])).canOpenPersonalEmployment,true,role);
  }
  for(const role of ["partner-administrator","partner-technician","vmms-operator"]) {
    assert.equal(workspaceCapabilities(site([role])).canOpenPersonalEmployment,false,role);
  }
});

test("Finance setup stays outside the workshop pilot for every role", () => {
  assert.equal(workspaceCapabilities(site(["head-service-centre"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site(["finance-billing"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site(["head-service-centre", "finance-billing"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site(["finance-billing"])).canOpenWorkOrders, false);
  assert.equal(workspaceCapabilities(site(["finance-billing"])).canOpenVehicleLearning, false);
  assert.equal(workspaceCapabilities(site(["service-advisor"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site(["technician-engineer-trainee"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site(["compliance-records-hr"])).canOpenWorkOrders, false);
  assert.equal(workspaceCapabilities(site(["compliance-records-hr"])).canOpenVehicleLearning, false);
  assert.equal(workspaceCapabilities(site(["compliance-records-hr"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site(["sales-representative"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site(["vmms-operator"])).canOpenFinanceSetup, false);
  assert.equal(workspaceCapabilities(site([])).canOpenFinanceSetup, false);
});

test("Today builds the right work previews for combined workshop roles", () => {
  assert.deepEqual(todayWorkQueues(["head-service-centre", "ev-team-lead", "supervisor", "technician-engineer-trainee"]).map(({ key }) => key), [
    "operations-review",
    "lead-assignment",
    "team-lead",
    "supervisor",
    "task-reviews",
    "diagnostic-reviews",
    "checklist-reviews",
    "assigned-tasks",
  ]);
  assert.deepEqual(todayWorkQueues(["service-advisor"]).map(({ key }) => key), []);
  assert.deepEqual(todayWorkQueues(["supervisor"]).map(({ key }) => key), ["supervisor", "task-reviews", "checklist-reviews"]);
  assert.deepEqual(todayWorkQueues(["ev-team-lead"]).map(({ key }) => key), ["team-lead", "task-reviews", "diagnostic-reviews", "checklist-reviews"]);
  assert.deepEqual(todayWorkQueues(["vmms-operator"]), []);
});

test("P03 partner and management destinations stay separate", () => {
  for (const [role, destination] of [["partner-administrator","partner-claims"],["partner-technician","partner-tasks"]]) {
    const partner=site([role!]);
    const capabilities=workspaceCapabilities(partner);
    assert.equal(capabilities.externalOnly,true);
    assert.equal(capabilities.canOpenToday,false);
    assert.equal(capabilities.canOpenWorkOrders,false);
    assert.equal(capabilities.canManageStaffAccounts,false);
    assert.equal(workspaceHomePath(partner),`/sites/synthetic-service-centre/${destination}`);
  }
  for (const role of ["managing-director","general-manager"]) {
    const capabilities=workspaceCapabilities(site([role]));
    assert.equal(capabilities.canOpenHeadOverview,true);
    assert.equal(capabilities.canManageTeam,false);
    assert.equal(capabilities.canManageStaffAccounts,false);
  }
  assert.equal(workspaceCapabilities(site(["auditor"])).canOpenSiteActivity,true);
  assert.equal(workspaceCapabilities(site(["ev-hv-specialist"])).canOpenVehicleLearning,true);
});

test("team leads use assigned jobs without registering visits unless they also hold an intake role", () => {
  for (const roles of [["ev-team-lead"], ["ice-team-lead"], ["ev-team-lead", "ice-team-lead"]]) {
    assert.equal(workspaceCapabilities(site(roles)).canRegisterVisit, false);
    assert.equal(workspaceCapabilities(site(roles)).canOpenWorkOrders, true);
  }
  assert.equal(workspaceCapabilities(site(["ev-team-lead", "service-advisor"])).canRegisterVisit, true);
});

test("Supervisors use assigned jobs and can register visits only with another applicable role", () => {
  assert.equal(workspaceCapabilities(site(["supervisor"])).canRegisterVisit, false);
  assert.equal(workspaceCapabilities(site(["supervisor", "service-advisor"])).canRegisterVisit, true);
  assert.equal(workspaceCapabilities(site(["supervisor"])).canOpenWorkOrders, true);
});

test("Quality Inspectors see quality reporting without intake or customer-care shortcuts", () => {
  const quality=workspaceCapabilities(site(["quality-inspector"]));
  assert.equal(quality.canOpenQualityReport,true);
  assert.equal(quality.canOpenWorkOrders,true);
  assert.equal(quality.canOpenRequests,false);
  assert.equal(quality.canRegisterVisit,false);
  assert.equal(workspaceCapabilities(site(["quality-inspector","service-advisor"])).canOpenRequests,true);
});

test("Finance setup stays disabled independently of personal employment", () => {
  for (const role of ["finance-billing","billing","finance-approver","head-service-centre"]) {
    const capabilities=workspaceCapabilities(site([role]));
    assert.equal(capabilities.canOpenPersonalEmployment,true,role);
    assert.equal(capabilities.canOpenFinanceSetup,false,role);
  }
});

test("HV responsibility configuration is limited to site management", () => {
  for (const role of ["head-service-centre","system-administrator"])
    assert.equal(workspaceCapabilities(site([role])).canManageHvResponsibilities,true);
  for (const role of ["technician-engineer-trainee","quality-inspector","ev-hv-specialist","finance-billing"])
    assert.equal(workspaceCapabilities(site([role])).canManageHvResponsibilities,false);
});

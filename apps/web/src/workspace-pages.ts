import { matchPath } from "react-router-dom";

/** Navigation descriptions only. Access is enforced by the route and server. */
export const workspacePages = [
  ["attendance-clock", "Clock in and out", "Record and review your attendance.", "Personal access"],
  ["vehicle-billing", "Billing workspace", "Review permitted billing records and actions.", "Restricted finance"],
  ["vehicle-billing/preview/:orderId", "Invoice preview", "Review approved charges without issuing an invoice.", "Restricted finance"],
  ["vehicle-billing/:kind/:recordId", "Billing record", "Review the selected billing record.", "Restricted finance"],
  ["vehicle-payer-statements", "Payer statements", "Review permitted payer balances and transactions.", "Restricted finance"],
  ["today", "Today", "Review work and follow-ups for your role.", "Internal staff"],
  ["overview", "Service-centre overview", "Review service-centre performance and outstanding work.", "Management"],
  ["activity", "Site activity", "Review permitted site audit activity.", "Management, audit"],
  ["overview/print", "Print overview", "Print the service-centre overview.", "Management"],
  ["parts-requests", "Parts and inventory", "Review parts requests, catalogue proposals and site stock.", "Workshop parts roles"],
  ["work-orders", "Work orders", "Find and review workshop visits.", "Workshop"],
  ["requests", "Requests and callbacks", "Review reported requests and follow-ups.", "Internal staff"],
  ["requests/:requestId/reception", "Record vehicle visit", "Confirm a request at reception.", "Workshop writers"],
  ["service-history", "Service history", "Find service visits by VIN.", "Workshop history roles"],
  ["my-tasks", "My assigned tasks", "Review and update your assigned work.", "Technicians"],
  ["intake", "Record vehicle visit", "Register a visit for Operations review.", "Workshop writers"],
  ["hv-responsibilities", "HV responsibilities", "Manage site nominations for HV reviews and permits.", "Head, administration"],
  ["staff", "People and roles", "Review site roles and team assignments.", "Management, administration"],
  ["staff/accounts", "Staff accounts", "Review controlled staff account access.", "Operator, administration"],
  ["messages", "Staff messages", "Review and send permitted staff messages.", "Management, administration"],
  ["documents", "Documents", "Find controlled service-centre references.", "Internal staff, operator"],
  ["quality-inspection-report", "Daily inspection report", "Review recorded independent inspection results.", "Quality and Head, subject to inspection grant"],
  ["vehicle-learning", "Vehicle learning", "Review vehicle learning resources.", "Workshop, relevant staff"],
  ["vehicle-payroll", "Vehicle payroll", "Review vehicle payroll workflows.", "Restricted payroll"],
  ["my-employment", "My employment and pay", "Review your employment and pay information.", "Personal access"],
  ["vehicle-payroll/periods/:periodId/payables", "Payroll payables", "Review payables for the selected period.", "Restricted payroll"],
  ["csv-import", "CSV import", "Review controlled data imports.", "Restricted import"],
  ["legacy-vehicles", "Legacy vehicles", "Review archived vehicle records.", "Restricted archive"],
  ["vehicle-hr", "Attendance and leave", "Review permitted attendance and leave records.", "Restricted HR"],
  ["vehicle-refunds", "Vehicle refunds", "Review permitted refund requests.", "Restricted finance"],
  ["management-ledger", "Management ledger", "Review permitted financial ledger entries.", "Restricted finance"],
  ["financial-documents", "Financial documents", "Review permitted financial documents.", "Restricted finance"],
  ["service-rates", "Service rates", "Review configured service rates.", "Restricted finance"],
  ["ev-assessments/:caseId", "EV assessment", "Review the selected assessment and its restrictions.", "Restricted EV"],
  ["vehicle-finance-report", "Vehicle finance overview", "Review permitted vehicle finance reports.", "Restricted finance"],
  ["partner-claims", "Partner claims", "Review your partner claims.", "Partner administrators"],
  ["partner-tasks", "Partner tasks", "Review your assigned partner work.", "Partner technicians"],
  ["finance-setup", "Finance setup", "Review finance configuration.", "Restricted finance"],
  ["sales-deliveries", "Sales and PDI history", "Review permitted sales and PDI records.", "Deferred sales"],
  ["work-orders/:orderId/print", "Print work order", "Print the selected work order.", "Workshop print"],
  ["work-orders/:orderId/progress-report", "Task progress report", "Print the selected task progress report.", "Workshop print"],
  ["work-orders/:orderId/checklists/:checklistId/report", "Checklist report", "Print the selected checklist report.", "Workshop print"],
  ["work-orders/:orderId", "Work order details", "Review the current job and permitted next actions.", "Workshop"],
] as const;

export function workspacePage(pathname: string, siteId: string) {
  const prefix = `/sites/${siteId}/`;
  if (!pathname.startsWith(prefix)) return undefined;
  const path = pathname.slice(prefix.length);
  return workspacePages.find(([pattern]) => matchPath({ path: `/${pattern}`, end: true }, `/${path}`));
}

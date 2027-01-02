import { z } from "zod";
import { siteDisplayName } from "./site-route";
import { SiteClock } from "./site-clock";
import { VehiclePayrollWorkspace } from './vehicle-payroll-workspace';
import { resolveSiteRoute, siteRouteSlug } from "./site-route";
import { SiteLinksProvider } from "./site-links";
import { GreenfieldCsv } from './greenfield-csv';
import { LegacyVehicleArchive } from './legacy-vehicle-archive';
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useState } from "react";
import { VehiclePayrollMe } from './vehicle-payroll-me';
import { MyAttendance } from './my-attendance';
import { useScopedWorkspaceAccess } from './scoped-workspace-access';
import { VehiclePayrollPayablePosting } from './vehicle-payroll-payables';
import { VehicleHr,VehicleRefunds,VehicleManagementLedger,VehicleFinancialDocuments,VehicleRates } from './vehicle-admin-workflows';
import { EvAssessment } from './ev-assessment';
import { VehicleInvoicePreview } from "./vehicle-invoice-preview";
import { VehicleBillingWorkspace, VehicleBillingRecord } from "./vehicle-billing-workspace";
import { VehiclePayerStatements } from './vehicle-commercial-summary';
import { VehicleFinanceReport } from './vehicle-finance-report';
import { PartnerClaims, PartnerClaimsNav } from './partner-claims';
import { PartnerTasks } from './partner-tasks';
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { Link, NavLink } from "./site-links";
import {
  ArrowLeft,
  ArrowRight,
  Activity,
  Building2,
  BookOpen,
  CarFront,
  ClipboardCheck,
  ClipboardList,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Gauge,
  LogOut,
  Menu,
  X,
  MessageSquareText,
  Settings2,
  UsersRound,
  UserRound,
  UserRoundPlus,
  ShieldCheck,
} from "lucide-react";
import { ownerOidcStartResponseSchema, ownerSessionSchema, ownerVehicleListSchema, request, rpLogoutResponseSchema, sessionSchema } from "./api";
import type { Site, StaffSession } from "./api";
import { clearAccountDrafts, clearAllWorkspaceDrafts } from "./drafts";
import { Button, Failure, FormError, Loading, cn, useOnline } from "./ui";
import { WorkshopPicture } from "./workshop-picture";
import brandImages from "./generated/brand-images.json";
import { workspaceCapabilities, workspaceHomePath, workspaceRoleLabels } from "./workspace-navigation";

const PartsWorkspace = lazy(() => import('./parts-requests').then(({ PartsWorkspace: page }) => ({ default: page })));
const Reception = lazy(() => import("./pages/reception").then(({ Reception: page }) => ({ default: page })));
const ServiceRequests = lazy(() => import("./pages/service-requests").then(({ ServiceRequests: page }) => ({ default: page })));
const ServiceHistory = lazy(() => import("./pages/service-history").then(({ ServiceHistory: page }) => ({ default: page })));
const Intake = lazy(() => import("./pages/intake").then(({ Intake: page }) => ({ default: page })));
const MyAssignedTasks = lazy(() => import("./pages/my-assigned-tasks").then(({ MyAssignedTasks: page }) => ({ default: page })));
const WorkOrderDetail = lazy(() => import("./pages/work-order").then(({ WorkOrderDetail: page }) => ({ default: page })));
const PrintWorkOrder = lazy(() => import("./pages/print-work-order").then(({ PrintWorkOrder: page }) => ({ default: page })));
const PrintTaskProgressReport = lazy(() => import("./pages/print-task-progress-report").then(({ PrintTaskProgressReport: page }) => ({ default: page })));
const PrintMaintenanceChecklistReport = lazy(() => import("./pages/print-maintenance-checklist-report").then(({ PrintMaintenanceChecklistReport: page }) => ({ default: page })));
const HvResponsibilities = lazy(() => import("./pages/hv-responsibilities").then(({ HvResponsibilities: page }) => ({ default: page })));
const Workforce = lazy(() => import("./pages/workforce").then(({ Workforce: page }) => ({ default: page })));
const HeadOverview = lazy(() => import("./pages/head-overview").then(({ HeadOverview: page }) => ({ default: page })));
const HeadActivity = lazy(() => import("./pages/head-activity").then(({ HeadActivity: page }) => ({ default: page })));
const PrintHeadOverview = lazy(() => import("./pages/print-head-overview").then(({ PrintHeadOverview: page }) => ({ default: page })));
const Messages = lazy(() => import("./pages/messages").then(({ Messages: page }) => ({ default: page })));
const StaffAccounts = lazy(() => import("./pages/staff-accounts").then(({ StaffAccounts: page }) => ({ default: page })));
const Documents = lazy(() => import("./pages/documents").then(({ Documents: page }) => ({ default: page })));
const QualityInspectionReport = lazy(() => import("./pages/quality-inspection-report").then(({ QualityInspectionReport: page }) => ({ default: page })));
const VehicleLearning = lazy(() => import("./pages/vehicle-learning").then(({ VehicleLearning: page }) => ({ default: page })));
const FinanceSetup = lazy(() => import("./pages/finance-setup").then(({ FinanceSetup: page }) => ({ default: page })));
const SalesDeliveries = lazy(() => import("./pages/sales-deliveries").then(({ SalesDeliveries: page }) => ({ default: page })));
const Today = lazy(() => import("./pages/today").then(({ Today: page }) => ({ default: page })));

const StaffContext = createContext<{
  session: StaffSession;
  site: Site;
} | null>(null);
const signOutChannelName = "vmms-browser-session";
const signOutStorageKey = "vmms:browser-session-ended";
const signOutTabId = crypto.randomUUID();

function notifyOtherTabsOfSignOut() {
  try {
    const channel = new BroadcastChannel(signOutChannelName);
    channel.postMessage({ type: "signed-out", sourceTabId: signOutTabId });
    channel.close();
  } catch {
    /* The storage event below is the fallback for browsers without BroadcastChannel. */
  }
  try {
    window.localStorage.setItem(signOutStorageKey, `${Date.now()}-${Math.random()}`);
  } catch {
    /* The current tab still signs out when cross-tab storage is unavailable. */
  }
}

export function useStaff() {
  const value = useContext(StaffContext);
  if (!value) throw new Error("Staff workspace is unavailable.");
  return value;
}

// Retain the opaque link only in this tab during the shared sign-in redirect.
function captureRequestContinuation() {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const token = fragment.get("request-continuation");
  if (token === null) return;
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
    try { sessionStorage.setItem("vmms-request-continuation", JSON.stringify({token, expires: Date.now() + 15 * 60_000})); } catch { /* Storage unavailable. */ }
  }
}

export function App() {
  useLayoutEffect(() => {
    captureRequestContinuation();
    window.addEventListener("hashchange", captureRequestContinuation);
    return () => window.removeEventListener("hashchange", captureRequestContinuation);
  }, []);
  const client = useQueryClient();
  const location = useLocation();
  const signedOutRoute = location.pathname === "/signed-out";
  useEffect(() => {
    const updateViewportLayout = () => {
      const width = Math.min(window.innerWidth, window.visualViewport?.width ?? window.innerWidth);
      document.documentElement.dataset.vmmsCompactViewport = width <= 640 ? "true" : "false";
      document.documentElement.dataset.vmmsZoomCompactViewport = width <= 640
        && window.matchMedia("(pointer: fine)").matches
        && (window.devicePixelRatio >= 2
          || (window.visualViewport !== null && window.visualViewport.width < window.innerWidth * 0.75))
        ? "true"
        : "false";
      document.documentElement.style.setProperty("--vmms-visual-viewport-width", `${Math.max(1, Math.ceil(width))}px`);
    };
    updateViewportLayout();
    window.addEventListener("resize", updateViewportLayout);
    window.visualViewport?.addEventListener("resize", updateViewportLayout);
    return () => {
      window.removeEventListener("resize", updateViewportLayout);
      window.visualViewport?.removeEventListener("resize", updateViewportLayout);
      delete document.documentElement.dataset.vmmsCompactViewport;
      delete document.documentElement.dataset.vmmsZoomCompactViewport;
      document.documentElement.style.removeProperty("--vmms-visual-viewport-width");
    };
  }, []);
  const requestedAudience = new URLSearchParams(window.location.search).get("audience");
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => request("/session", sessionSchema),
    enabled: !signedOutRoute,
  });
  const ownerSession = useQuery({
    queryKey: ["owner-session"],
    queryFn: () => request("/owner/session", ownerSessionSchema),
    enabled: !signedOutRoute,
  });
  useEffect(() => {
    const clearOtherTab = () => {
      try { clearAllWorkspaceDrafts(); } catch { /* Storage may be unavailable in this tab. */ }
      client.clear();
      window.location.replace("/");
    };
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(signOutChannelName);
      channel.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (typeof event.data === "object" && event.data !== null && "type" in event.data && event.data.type === "signed-out"
          && "sourceTabId" in event.data && event.data.sourceTabId !== signOutTabId) clearOtherTab();
      });
    } catch {
      /* Use the storage event fallback below. */
    }
    const storageEnded = (event: StorageEvent) => {
      if (event.key === signOutStorageKey && event.newValue) clearOtherTab();
    };
    window.addEventListener("storage", storageEnded);
    return () => {
      channel?.close();
      window.removeEventListener("storage", storageEnded);
    };
  }, [client]);
  useEffect(() => {
    const expired = () => {
      const current = client.getQueryData(["session"]);
      const parsed = sessionSchema.safeParse(current);
      if (parsed.success && parsed.data.authenticated) {
        try {
          clearAccountDrafts(parsed.data.user.id);
        } catch {
          /* The browser may deny storage access. */
        }
      }
      client.removeQueries({
        predicate: (query) => query.queryKey[0] !== "session",
      });
      client.setQueryData(["session"], { authenticated: false });
    };
    window.addEventListener("vmms-session-expired", expired);
    return () => window.removeEventListener("vmms-session-expired", expired);
  }, [client]);
  useEffect(() => {
    const expired = () => {
      client.removeQueries({ queryKey: ["owner-vehicles"] });
      client.setQueryData(["owner-session"], { authenticated: false });
    };
    window.addEventListener("vmms-owner-session-expired", expired);
    return () => window.removeEventListener("vmms-owner-session-expired", expired);
  }, [client]);
  if (signedOutRoute) return <SignedOutPage />;
  if (session.isPending || ownerSession.isPending)
    return (
      <div className="mx-auto max-w-3xl p-8">
        <Loading label="Connecting to Raymond Gray" />
      </div>
    );
  if (session.isError || ownerSession.isError)
    return (
      <div className="mx-auto max-w-xl p-6 pt-20">
        <Brand />
        <h1 className="mb-6 mt-10 text-2xl font-semibold">
          Your access could not be confirmed
        </h1>
        <Failure
          error={session.isError ? session.error : ownerSession.error}
          retry={() => {
            void session.refetch();
            void ownerSession.refetch();
          }}
        />
      </div>
    );
  if (requestedAudience === "owner") {
    return ownerSession.data.authenticated ? <OwnerPortal /> : <SignIn initialAudience="owner" />;
  }
  if (requestedAudience === "staff") {
    return session.data.authenticated ? <StaffWorkspace staff={session.data} /> : <SignIn initialAudience="staff" />;
  }
  if (session.data.authenticated && ownerSession.data.authenticated)
    return <ChooseWorkspace />;
  if (!session.data.authenticated)
    return ownerSession.data.authenticated ? <OwnerPortal /> : <SignIn initialAudience="staff" />;
  const staff = session.data;
  return <StaffWorkspace staff={staff} />;
}

function SignedOutPage() {
  const centralUnavailable = new URLSearchParams(window.location.search).get("central") === "unavailable";
  return (
    <main className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 py-10 sm:px-6">
      <div className="w-full max-w-lg">
        <div className="mb-8 flex justify-center"><Brand /></div>
        <section className="panel p-6 sm:p-8" aria-labelledby="signed-out-title">
          <h1 id="signed-out-title" className="text-3xl font-semibold text-zinc-950">You’re signed out</h1>
          <p className="mt-3 text-sm leading-6 text-zinc-600">Your VMMS sessions on this browser have been cleared. Choose an account type when you’re ready to sign in again.</p>
          {centralUnavailable&&<p role="status" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            We could not confirm sign-out from the shared account service. On a shared device, also close your shared account session before leaving.
          </p>}
          <nav className="mt-6 grid gap-3" aria-label="Sign in options">
            <Link className="button button-primary" to="/?audience=staff">Sign in to the staff workspace</Link>
            <Link className="button button-secondary" to="/?audience=owner">Sign in as a vehicle owner</Link>
          </nav>
        </section>
      </div>
    </main>
  );
}

function StaffWorkspace({ staff }: { staff: StaffSession }) {
  const firstSite = staff.sites[0];
  if (!firstSite || firstSite.roleCodes.length === 0)
    return (
      <div className="mx-auto max-w-xl p-8 pt-20">
        <Brand />
        <h1 className="mt-10 text-2xl font-semibold">
          {firstSite ? "No work role is assigned" : "You do not have service-centre access yet"}
        </h1>
        {firstSite && <p className="mt-2 text-sm text-zinc-500">{siteDisplayName(firstSite)}</p>}
        <p className="mt-3 text-zinc-500">
          {firstSite
            ? "You are signed in, but a service-centre administrator must assign your work role before you can use the workspace."
            : "Ask your service-centre administrator to give your account access."}
        </p>
        <SignOut />
      </div>
    );
  return (
    <Routes>
      <Route path="/sites/:siteId" element={<SiteRoute session={staff} />}>
        <Route index element={<WorkspaceHomeRedirect />} />
        <Route path="today" element={<WorkspaceAccess allow="canOpenToday"><Today /></WorkspaceAccess>} />
        <Route path="overview" element={<WorkspaceAccess allow="canOpenHeadOverview"><HeadOverview /></WorkspaceAccess>} />
        <Route path="activity" element={<WorkspaceAccess allow="canOpenSiteActivity"><HeadActivity /></WorkspaceAccess>} />
        <Route path="overview/print" element={<WorkspaceAccess allow="canOpenHeadOverview"><PrintHeadOverview /></WorkspaceAccess>} />
        <Route path="parts-requests" element={<WorkspaceAccess allow="canOpenPartsRequests"><PartsWorkspace /></WorkspaceAccess>} />
        <Route path="work-orders" element={<WorkspaceAccess allow="canOpenWorkOrders"><Reception /></WorkspaceAccess>} />
        <Route path="requests" element={<WorkspaceAccess allow="canOpenRequests"><ServiceRequests /></WorkspaceAccess>} />
        <Route path="service-history" element={<WorkspaceAccess allow="canOpenServiceHistory"><ServiceHistory /></WorkspaceAccess>} />
        <Route path="my-tasks" element={<WorkspaceAccess allow="canOpenMyTasks"><MyAssignedTasks /></WorkspaceAccess>} />
        <Route path="intake" element={<WorkspaceAccess allow="canRegisterVisit"><Intake /></WorkspaceAccess>} />
        <Route path="requests/:requestId/reception" element={<WorkspaceAccess allow="canRegisterVisit"><Intake /></WorkspaceAccess>} />
        <Route path="hv-responsibilities" element={<WorkspaceAccess allow="canManageHvResponsibilities"><HvResponsibilities /></WorkspaceAccess>} />
        <Route path="staff" element={<WorkspaceAccess allow="canManageTeam"><Workforce /></WorkspaceAccess>} />
        <Route path="staff/accounts" element={<WorkspaceAccess allow="canManageStaffAccounts"><StaffAccounts /></WorkspaceAccess>} />
        <Route path="messages" element={<WorkspaceAccess allow="canSendStaffMessages"><Messages /></WorkspaceAccess>} />
        <Route path="documents" element={<WorkspaceAccess allow="canOpenDocuments"><Documents /></WorkspaceAccess>} />
        <Route path="quality-inspection-report" element={<WorkspaceAccess allow="canOpenQualityReport"><QualityInspectionReport /></WorkspaceAccess>} />
        <Route path="vehicle-learning" element={<WorkspaceAccess allow="canOpenVehicleLearning"><VehicleLearning /></WorkspaceAccess>} />
        <Route path="vehicle-payroll" element={<VehiclePayrollWorkspace />} />
        <Route path="my-employment" element={<WorkspaceAccess allow="canOpenPersonalEmployment"><VehiclePayrollMe /></WorkspaceAccess>} />
        <Route path="attendance-clock" element={<WorkspaceAccess allow="canOpenPersonalEmployment"><MyAttendance /></WorkspaceAccess>} />
        <Route path="vehicle-payroll/periods/:periodId/payables" element={<PayrollPayablesRoute />} />
        <Route path="csv-import" element={<GreenfieldCsv />} />
        <Route path="legacy-vehicles" element={<LegacyVehicleArchive />} />
        <Route path="vehicle-hr" element={<WorkspaceAccess allow="canOpenPersonalEmployment"><VehicleHr /></WorkspaceAccess>} />
        <Route path="vehicle-refunds" element={<VehicleRefunds />} />
        <Route path="management-ledger" element={<VehicleManagementLedger />} />
        <Route path="financial-documents" element={<VehicleFinancialDocuments />} />
        <Route path="service-rates" element={<VehicleRates />} />
        <Route path="ev-assessments/:caseId" element={<EvAssessmentRoute />} />
        <Route path="vehicle-billing/preview/:orderId" element={<VehicleInvoicePreview />} />
        <Route path="vehicle-billing/:kind/:recordId" element={<VehicleBillingRecord />} />
        <Route path="vehicle-payer-statements" element={<VehiclePayerStatements />} />
        <Route path="vehicle-billing" element={<VehicleBillingWorkspace />} />
        <Route path="vehicle-finance-report" element={<FinanceOverviewAccess />} />
        <Route path="partner-claims" element={<PartnerClaims />} />
        <Route path="partner-tasks" element={<PartnerTasks />} />
        <Route path="finance-setup" element={<WorkspaceAccess allow="canOpenFinanceSetup"><FinanceSetup /></WorkspaceAccess>} />
        <Route path="sales-deliveries" element={<WorkspaceAccess allow="canOpenSalesDeliveries"><SalesDeliveries /></WorkspaceAccess>} />
        <Route path="work-orders/:orderId/print" element={<WorkspaceAccess allow="canOpenWorkOrders"><PrintWorkOrder /></WorkspaceAccess>} />
        <Route path="work-orders/:orderId/progress-report" element={<WorkspaceAccess allow="canOpenWorkOrders"><PrintTaskProgressReport /></WorkspaceAccess>} />
        <Route path="work-orders/:orderId/checklists/:checklistId/report" element={<WorkspaceAccess allow="canOpenWorkOrders"><PrintMaintenanceChecklistReport /></WorkspaceAccess>} />
        <Route path="work-orders/:orderId" element={<WorkspaceAccess allow="canOpenWorkOrders"><WorkOrderDetail /></WorkspaceAccess>} />
      </Route>
      <Route
        path="*"
        element={<Navigate to={workspaceHomePath(firstSite, staff.sites)} replace />}
      />
    </Routes>
  );
}

function WorkspaceHomeRedirect() {
  const { siteId } = useParams();
  const { session } = useStaff();
  const site = resolveSiteRoute(siteId, session.sites);
  return <Navigate to={site ? workspaceHomePath(site, session.sites) : "/"} replace />;
}

function WorkspaceAccess({ allow, children }: { allow: keyof ReturnType<typeof workspaceCapabilities>; children: ReactNode }) {
  const { site, session } = useStaff();
  const capabilities = workspaceCapabilities(site);
  return capabilities[allow] ? children : <Navigate to={workspaceHomePath(site, session.sites)} replace />;
}

function FinanceOverviewAccess() {
  const { site, session } = useStaff();
  const access = useScopedWorkspaceAccess(site.id);
  if (access.isPending) return <Loading label="Checking finance access" />;
  return access.data?.financeOverview ? <VehicleFinanceReport /> : <Navigate to={workspaceHomePath(site, session.sites)} replace />;
}

function ScopedWorkflowLinks({siteId}:{siteId:string}) {
  const {site,session}=useStaff();
  const routeId=siteRouteSlug(site,session.sites);
  const access=useScopedWorkspaceAccess(siteId);
  const nav=access.data?.navigation;
  const links: [string,string,string][]=[
    ['billing','vehicle-billing','Billing workspace'],['refunds','vehicle-refunds','Refunds and corrections'],
    ['ledger','management-ledger','Management ledger'],['documents','financial-documents','Financial documents'],
    ['rates','service-rates','Service rates'],['legacy','legacy-vehicles','Historical vehicle bookings'],
    ['csv','csv-import','CSV and manual entry'],['payroll','vehicle-payroll','Vehicle payroll'],
  ];
  return <>{links.filter(([key])=>nav?.[key]).map(([,path,label])=>
    <NavLink key={path} className="nav-link" to={`/sites/${routeId}/${path}`}>{label}</NavLink>)}
    {nav?.payer &&
      <NavLink className="nav-link" to={`/sites/${routeId}/vehicle-payer-statements`}>Payer statements</NavLink>}
  </>;
}

function ScopedWorkspaceLinks({ siteId }: { siteId: string }) {
  const {site,session}=useStaff();
  const routeId=siteRouteSlug(site,session.sites);
  const access = useScopedWorkspaceAccess(siteId);
  return <>
    <NavLink className="nav-link" to={`/sites/${routeId}/vehicle-hr`}>
      {access.data?.manageHr ? 'Attendance and leave' : 'My leave and corrections'}
    </NavLink>
    {access.data?.financeOverview && <NavLink className="nav-link" to={`/sites/${routeId}/vehicle-finance-report`}>Vehicle finance overview</NavLink>}
  </>;
}

function PayrollPayablesRoute() {
  const { site } = useStaff();
  const { periodId } = useParams<{ periodId: string }>();
  if (!periodId) return <p className="p-5" role="alert">A payroll period is required.</p>;
  return <WorkspaceAccess allow="canOpenFinanceSetup"><VehiclePayrollPayablePosting siteId={site.id} periodId={periodId} /></WorkspaceAccess>;
}

function EvAssessmentRoute() {
  const { caseId } = useParams();
  return caseId ? <EvAssessment caseId={caseId} /> : <Navigate to=".." replace />;
}

function ChooseWorkspace() {
  const client = useQueryClient();
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  async function signOutAndSwitch() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      const result = await request("/auth/oidc/logout", rpLogoutResponseSchema, { method: "POST", body: { destination: "signed-out" } });
      await client.cancelQueries();
      client.clear();
      try { clearAllWorkspaceDrafts(); } catch { /* Server sessions are already revoked. */ }
      notifyOtherTabsOfSignOut();
      window.location.replace(result.logoutUrl ?? "/signed-out?central=unavailable");
    } catch {
      setSignOutError("We could not confirm sign-out. Check your connection and try again before leaving this shared device.");
      setSigningOut(false);
    }
  }
  return (
    <div className="sign-in-layout grid w-full min-w-0 grid-cols-[minmax(0,1fr)] min-h-dvh lg:grid-cols-2">
      <div className="sign-in-visual relative isolate flex min-w-0 flex-col overflow-hidden bg-zinc-950 p-6 text-white sm:p-10 lg:p-16">
        <WorkshopPicture />
        <div className="absolute inset-0 -z-10 bg-zinc-950/20" aria-hidden="true" />
        <Brand dark compact />
        <div className="w-full min-w-0 max-w-lg py-10 [overflow-wrap:anywhere] lg:pb-10 lg:pt-20">
          <h1 className="max-w-full text-balance text-3xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-4xl lg:text-5xl">
            Vehicle service portal
          </h1>
          <p className="mt-5 hidden max-w-sm text-pretty text-sm leading-6 text-zinc-200 sm:block lg:text-base lg:leading-7">
            Choose the workspace for the work you are here to do.
          </p>
        </div>
      </div>
      <main className="flex items-center justify-center px-6 py-12 sm:px-12">
        <div className="w-full max-w-sm">
          <p className="text-sm text-zinc-500">Raymond Gray portal</p>
          <h2 className="mt-2 text-3xl font-semibold text-zinc-950">Choose your workspace</h2>
          <p className="mb-8 mt-3 text-pretty text-sm leading-6 text-zinc-500">
            Your team and vehicle-owner access are kept separate, even when they use the same identity.
          </p>
          <div className="grid gap-3">
            <Button type="button" className="w-full" onClick={() => window.location.assign("/?audience=staff")}>
              Team member workspace
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
            <Button type="button" variant="secondary" className="w-full" onClick={() => window.location.assign("/?audience=owner")}>
              Vehicle owner access
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
          <button type="button" className="mt-6 min-h-11 text-sm text-zinc-600 underline underline-offset-4 hover:text-zinc-950" onClick={signOutAndSwitch} disabled={signingOut}>
            {signingOut ? "Signing out…" : "Sign out of this browser"}
          </button>
          {signOutError && <p role="alert" className="mt-2 text-sm text-red-700">{signOutError}</p>}
        </div>
      </main>
    </div>
  );
}

function Brand({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  const brandImage = dark ? brandImages.variants.white : brandImages.variants.standard;
  return (
    <div>
      <picture>
        <source
          type="image/webp"
          srcSet={brandImage.webp.map((image) => `${image.src} ${image.width}w`).join(", ")}
          sizes={compact ? "64px" : "176px"}
        />
        <img
          src={brandImage.fallback}
          alt="Raymond Gray"
          width={brandImage.width}
          height={brandImage.height}
          sizes={compact ? "64px" : "176px"}
          className={cn("h-auto max-w-full", compact ? "w-16" : "w-44")}
        />
      </picture>
      <p
        className={cn("brand-caption mt-2 text-xs", dark ? "text-zinc-200" : "text-zinc-500", compact && "hidden")}
      >
        Vehicle maintenance management
      </p>
    </div>
  );
}

type SignInAudience = "staff" | "owner";
const signInAudiences: SignInAudience[] = ["staff", "owner"];

function SignIn({ initialAudience }: { initialAudience: SignInAudience }) {
  const online = useOnline();
  const signInResult = new URLSearchParams(window.location.search).get("signin");
  const [audience, setAudience] = useState<SignInAudience>(initialAudience);
  const [claimToken, setClaimToken] = useState<string | undefined>();
  const [invitationError, setInvitationError] = useState<string | null>(null);
  const ownerStart = useMutation({
    mutationFn: () => request("/owner/auth/oidc/start", ownerOidcStartResponseSchema, {
      method: "POST",
      body: claimToken === undefined ? {} : { claimToken },
    }),
    onSuccess: (result) => window.location.assign(result.authorizationUrl),
  });
  useLayoutEffect(() => {
    const readInvitationFragment = () => {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const token = fragment.get("owner-invitation");
      if (token === null) return;
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
      setAudience("owner");
      if (/^[A-Za-z0-9_-]{43,128}$/.test(token)) setClaimToken(token);
      else setInvitationError("This invitation link could not be read. Open the original link again or contact the service centre.");
    };
    readInvitationFragment();
    window.addEventListener("hashchange", readInvitationFragment);
    return () => window.removeEventListener("hashchange", readInvitationFragment);
  }, []);
  function continueSignIn() {
    if (audience === "owner") {
      ownerStart.mutate();
      return;
    }
    window.location.assign("/api/v1/auth/oidc/start");
  }
  return (
    <div className="sign-in-layout grid w-full min-w-0 grid-cols-[minmax(0,1fr)] min-h-dvh lg:grid-cols-2">
      <div className="sign-in-visual relative isolate flex min-w-0 flex-col overflow-hidden bg-zinc-950 p-6 text-white sm:p-10 lg:p-16">
        <WorkshopPicture />
        <div className="sign-in-image-wash absolute inset-0 z-10" aria-hidden="true" />
        <div className="relative z-20"><Brand dark /></div>
        <div className="relative z-20 w-full min-w-0 max-w-lg py-10 [overflow-wrap:anywhere] lg:pb-10 lg:pt-20">
          <h1 className="max-w-full text-balance text-3xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-4xl lg:text-5xl">
            Vehicle service portal
          </h1>
          <p className="mt-5 hidden max-w-sm text-pretty text-sm leading-6 text-zinc-200 sm:block lg:text-base lg:leading-7">
            Staff manage the work; approved vehicle owners can follow the
            service records shared with them.
          </p>
        </div>
        <div className="relative z-20 mt-auto hidden w-fit items-center gap-2 rounded-md bg-zinc-950/70 px-3 py-2 text-xs text-zinc-100 lg:flex">
          <ShieldCheck className="size-4" aria-hidden="true" />
          Individual account access
        </div>
      </div>
      <main className="flex items-center justify-center px-6 py-12 sm:px-12">
        <div className="w-full max-w-sm">
          <p className="text-sm text-zinc-500">Welcome to Raymond Gray</p>
          <h2 className="mt-2 text-3xl font-semibold text-zinc-950">
            {audience === "owner" ? "Vehicle owner sign in" : "Sign in to VMMS"}
          </h2>
          <p className="mt-3 text-pretty text-sm leading-6 text-zinc-500">
            {audience === "owner"
              ? "Continue with the account named in your invitation. Vehicle-owner access is approved by the service centre."
              : "Use your own approved team account, including on a shared computer. Continue to the secure sign-in page."}
          </p>
          <fieldset className="mb-6 mt-7">
            <legend className="text-sm font-medium text-zinc-800">I’m signing in as</legend>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {signInAudiences.map((option) => (
                <label key={option} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-zinc-300 px-3 py-2 text-sm text-zinc-700">
                  <input
                    type="radio"
                    name="sign-in-audience"
                    value={option}
                    checked={audience === option}
                    onChange={() => setAudience(option)}
                    className="size-4 accent-emerald-700"
                  />
                  <span>{option === "staff" ? "Team member" : "Vehicle owner"}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {signInResult === "not-approved" && (
            <p role="status" className="mb-5 rounded-md border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              {audience === "owner"
                ? "This identity is not approved for vehicle-owner access. Contact the service centre that issued your invitation."
                : "Your identity is not approved for VMMS yet. Contact your service-centre administrator."}
            </p>
          )}
          {signInResult === "unavailable" && (
            <p role="status" className="mb-5 rounded-md border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              Secure sign-in is temporarily unavailable. Please try again shortly.
            </p>
          )}
          {signInResult === "failed" && (
            <p role="status" className="mb-5 rounded-md border-l-2 border-rose-500 bg-rose-50 px-3 py-2 text-sm text-rose-950">
              Sign-in could not be completed. Please try again.
            </p>
          )}
          {!online && (
            <p role="status" className="mb-4 text-sm text-amber-800">
              You are offline. Reconnect to sign in.
            </p>
          )}
          {invitationError && <p role="alert" className="mb-4 text-sm text-rose-800">{invitationError}</p>}
          {claimToken && <p role="status" className="mb-4 text-sm text-zinc-600">Invitation link ready. Continue with the account named in your invitation.</p>}
          <Button
            type="button"
            disabled={!online || ownerStart.isPending || Boolean(invitationError)}
            className="w-full"
            onClick={continueSignIn}
          >
            {ownerStart.isPending
              ? "Preparing secure sign-in…"
              : audience === "owner"
                ? claimToken ? "Continue with invitation" : "Continue as vehicle owner"
                : "Continue to secure sign-in"}
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
          <FormError error={ownerStart.error} />
          <p className="mt-8 text-xs leading-5 text-zinc-500">
            {audience === "owner"
              ? "If you have not received an invitation, contact your vehicle service centre."
              : "Need team access? Contact your service-centre administrator."}
          </p>
        </div>
      </main>
    </div>
  );
}

function OwnerContinuation() {
  const [result, setResult] = useState<{reference:string;service:string;summary:string}|null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState(() => {
    try {
      const item = JSON.parse(sessionStorage.getItem("vmms-request-continuation") ?? "null") as {token:string;expires:number}|null;
      return item && item.expires > Date.now() ? item.token : null;
    } catch { return null; }
  });
  if (!token && !result) return null;
  async function open() {
    if (!token) return;
    setBusy(true); setError(null);
    try {
      const data = await request("/owner/continue", z.object({reference:z.string(),service:z.string(),summary:z.string()}), {method:"POST",body:{token}});
      setResult(data);
      try { sessionStorage.removeItem("vmms-request-continuation"); } catch { /* Tab storage unavailable. */ }
      setToken(null);
    } catch (e) { setError(e); } finally { setBusy(false); }
  }
  return <section className="mt-6 border-l-2 border-emerald-700 pl-4" aria-label="Request continuation">
    <h3 className="font-semibold">Your request link</h3>
    {result ? <div role="status"><p>{result.reference} · {result.service}</p><p>{result.summary}</p></div>
      : <><p className="text-sm">Open the reviewed request summary for this account.</p>
        <button className="button button-primary" disabled={busy} onClick={() => { void open(); }}>{busy ? "Opening…" : "Open request summary"}</button></>}
    {error ? <p role="alert">This link could not be opened. Contact the service centre for a new link.</p> : null}
    {!result && <button className="button" onClick={() => { try { sessionStorage.removeItem("vmms-request-continuation"); } catch {} setToken(null); }}>Discard link</button>}
  </section>;
}

function OwnerPortal() {
  const client = useQueryClient();
  const online = useOnline();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<unknown>(null);
  const vehicles = useQuery({
    queryKey: ["owner-vehicles"],
    queryFn: () => request("/owner/vehicles", ownerVehicleListSchema),
    enabled: online,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  async function signOut(destination: "staff" | "owner") {
    setSigningOut(true);
    setSignOutError(null);
    try {
      const result = await request("/auth/oidc/logout", rpLogoutResponseSchema, { method: "POST", body: { destination } });
      await client.cancelQueries();
      client.clear();
      try { clearAllWorkspaceDrafts(); } catch { /* Server sessions are already revoked. */ }
      notifyOtherTabsOfSignOut();
      window.location.replace(result.logoutUrl ?? "/signed-out?central=unavailable");
    } catch (error) {
      setSignOutError(error);
      setSigningOut(false);
    }
  }
  return (
    <div className="sign-in-layout grid w-full min-w-0 grid-cols-[minmax(0,1fr)] min-h-dvh lg:grid-cols-2">
      <div className="sign-in-visual relative isolate flex min-w-0 flex-col overflow-hidden bg-zinc-950 p-6 text-white sm:p-10 lg:p-16">
        <WorkshopPicture />
        <div className="absolute inset-0 -z-10 bg-zinc-950/20" aria-hidden="true" />
        <Brand dark compact />
        <div className="w-full min-w-0 max-w-lg py-10 [overflow-wrap:anywhere] lg:pb-10 lg:pt-20">
          <div className="mb-5 flex w-fit max-w-full flex-wrap items-center gap-2 text-sm text-emerald-200 [overflow-wrap:anywhere]">
            <span className="size-1.5 rounded-full bg-emerald-400" />
            Approved vehicle owner
          </div>
          <h1 className="max-w-full text-balance text-3xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-4xl lg:text-5xl">
            Your service records, when they’re ready to share.
          </h1>
        </div>
      </div>
      <main className="flex items-center justify-center px-6 py-12 sm:px-12">
        <section className="w-full max-w-xl">
          <p className="text-sm text-zinc-500">Vehicle owner access</p>
          <h2 className="mt-2 text-3xl font-semibold text-zinc-950">Your account is connected</h2>
          <OwnerContinuation />
          <section className="mt-6 border-l-2 border-emerald-700 pl-4" aria-labelledby="owner-vehicles-title">
            <h3 id="owner-vehicles-title" className="text-sm font-semibold text-zinc-900">Vehicles linked to your account</h3>
            <p className="mt-2 text-sm leading-6 text-zinc-600">Only vehicles approved for your account appear here. Service updates and documents are not available yet.</p>
            {!online ? (
              <p role="status" className="mt-4 text-sm text-amber-800">Connect to the internet to view your vehicles. Owner details are not saved for offline use.</p>
            ) : vehicles.isPending ? (
              <div className="mt-4"><Loading label="Loading your vehicles" /></div>
            ) : vehicles.isError ? (
              <div className="mt-4"><Failure error={vehicles.error} retry={() => { void vehicles.refetch(); }} /></div>
            ) : vehicles.data.vehicles.length ? (
              <ul className="mt-4 space-y-3" aria-label="Vehicles linked to your account">
                {vehicles.data.vehicles.map((vehicle) => (
                  <li key={vehicle.id} className="rounded-lg border border-zinc-200 border-l-2 border-l-emerald-700 bg-white p-4">
                    <h4 className="text-sm font-semibold text-zinc-900">{vehicle.make} {vehicle.model}</h4>
                    <p className="mt-2 text-sm text-zinc-600">Registration: <span className="font-medium text-zinc-800">{vehicle.registration || "Not recorded"}</span></p>
                  </li>
                ))}
              </ul>
            ) : (
              <p role="status" className="mt-4 text-sm text-zinc-600">No vehicles are currently available to this account. Contact your service centre for help.</p>
            )}
          </section>
          <div className="mt-8 flex flex-col items-start gap-3">
            <button type="button" className="min-h-11 text-left text-sm text-zinc-600 underline underline-offset-4 hover:text-zinc-950" onClick={() => { void signOut("staff"); }} disabled={signingOut}>
              {signingOut ? "Signing out…" : "Switch to team member sign in"}
            </button>
            <button type="button" className="flex min-h-11 items-center gap-2 text-sm text-zinc-600 hover:text-zinc-950" onClick={() => { void signOut("owner"); }} disabled={signingOut}>
              <LogOut className="size-4" aria-hidden="true" />
              {signingOut ? "Signing out…" : "Sign out of owner access"}
            </button>
            <FormError error={signOutError} />
          </div>
        </section>
      </main>
    </div>
  );
}

function SignOut({
  compact = false,
}: {
  compact?: boolean;
}) {
  const client = useQueryClient();
  const logout = useMutation({
    mutationFn: () => request("/auth/oidc/logout", rpLogoutResponseSchema, { method: "POST", body: { destination: "signed-out" } }),
    onSuccess: async (result) => {
      await client.cancelQueries();
      try { clearAllWorkspaceDrafts(); } catch { /* Server sessions are already revoked. */ }
      client.clear();
      notifyOtherTabsOfSignOut();
      window.location.replace(result.logoutUrl ?? "/signed-out?central=unavailable");
    },
  });
  return (
    <div>
      <button
        aria-label={logout.isPending ? "Signing out" : "Sign out"}
        className={cn(
          "flex min-h-11 items-center gap-2 text-sm",
          compact ? "text-zinc-400 hover:text-white" : "mt-6 text-zinc-600",
        )}
        onClick={() => logout.mutate()}
        disabled={logout.isPending}
      >
        <LogOut className="size-4" aria-hidden="true" />
        <span className="workspace-signout-label">{logout.isPending ? "Signing out…" : "Sign out"}</span>
      </button>
      <FormError error={logout.error} />
    </div>
  );
}

function SiteRoute({ session }: { session: StaffSession }) {
  const { siteId } = useParams();
  const location = useLocation();
  const site = resolveSiteRoute(siteId, session.sites);
  if (!site) return <Navigate to="/" replace />;
  const slug = siteRouteSlug(site, session.sites);
  // Ambiguous names must never resolve to a different site.
  if (siteId !== slug) {
    const rest = location.pathname.replace(/^\/sites\/[^/]+/, "");
    return <Navigate to={`/sites/${slug}${rest}${location.search}${location.hash}`} replace />;
  }
  return <Workspace session={session} />;
}

function Workspace({ session }: { session: StaffSession }) {
  const { siteId } = useParams();
  const site = resolveSiteRoute(siteId, session.sites);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const online = useOnline();
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [navigationCollapsed, setNavigationCollapsed] = useState(false);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [moreExpanded, setMoreExpanded] = useState(false);
  if (!site) return <Navigate to="/" replace />;
  const capabilities = workspaceCapabilities(site);
  const scopedAccess=useScopedWorkspaceAccess(site.id,!capabilities.operatorOnly&&!capabilities.externalOnly);
  const accountOnly = capabilities.operatorOnly;
  const accountPath = `/sites/${siteRouteSlug(site, session.sites)}/staff/accounts`;
  const documentsPath = `/sites/${siteRouteSlug(site, session.sites)}/documents`;
  const documentsPage = location.pathname === documentsPath;
  const primaryPath = workspaceHomePath(site, session.sites);
  if (capabilities.externalOnly && ![
    ...(site.roleCodes.includes("partner-administrator")?[ `/sites/${siteRouteSlug(site, session.sites)}/partner-claims` ]:[]),
    ...(site.roleCodes.includes("partner-technician")?[ `/sites/${siteRouteSlug(site, session.sites)}/partner-tasks` ]:[]),
  ].includes(location.pathname)) return <Navigate to={primaryPath} replace />;
  const moreOpen = moreExpanded || [
    "overview", "activity", "my-tasks", "documents", "staff", "messages", "finance-setup",
    "vehicle-billing", "quality-inspection-report", "vehicle-learning", "my-employment", "vehicle-hr", "vehicle-refunds",
    "management-ledger", "financial-documents", "service-rates", "legacy-vehicles", "csv-import",
    "vehicle-payroll", "vehicle-finance-report", "partner-claims",
  ].some(section => location.pathname.startsWith(`/sites/${siteRouteSlug(site, session.sites)}/${section}`));
  if (accountOnly && location.pathname !== accountPath && location.pathname !== `${accountPath}/` && !documentsPage) {
    return <Navigate to={accountPath} replace />;
  }
  function changeSite(nextSite: string) {
    try {
      clearAccountDrafts(session.user.id);
    } catch {
      setSwitchError(
        "Tab storage could not be cleared. Close this tab before switching site.",
      );
      return;
    }
    client.removeQueries({
      predicate: (query) => query.queryKey[0] !== "session",
    });
    const next = session.sites.find((item) => item.id === nextSite);
    if (next) navigate(workspaceHomePath(next, session.sites));
  }
  return (
    <SiteLinksProvider sites={session.sites}>
    <StaffContext.Provider value={{ session, site }}>
      <a className="skip-link" href="#workspace-main">
        Skip to content
      </a>
      <div id="workspace-shell" data-navigation-collapsed={navigationCollapsed} data-mobile-navigation-open={mobileNavigationOpen} className="min-h-dvh min-[900px]:grid min-[900px]:grid-cols-[272px_minmax(0,1fr)] min-[900px]:h-dvh min-[900px]:overflow-hidden">
        <aside id="workspace-navigation" className="workspace-sidebar sticky top-0 z-30 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 self-start overscroll-contain bg-slate-950 px-4 py-3 text-slate-200 max-h-dvh overflow-y-auto min-[900px]:sticky min-[900px]:top-0 min-[900px]:flex min-[900px]:h-dvh min-[900px]:min-h-0 min-[900px]:flex-col min-[900px]:self-stretch min-[900px]:overflow-hidden min-[900px]:overscroll-contain min-[900px]:p-5">
          <Link
            to={primaryPath}
            className="workspace-brand-link col-start-1 row-start-1 min-w-0 min-[900px]:max-w-full"
          >
            <Brand dark />
          </Link>
          <button type="button" className="workspace-collapse-toggle hidden min-[900px]:inline-flex" aria-label={navigationCollapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!navigationCollapsed} aria-controls="workspace-primary-navigation" title={navigationCollapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setNavigationCollapsed(value => !value)}>
            {navigationCollapsed ? <ChevronRight className="size-5" aria-hidden="true" /> : <ChevronLeft className="size-5" aria-hidden="true" />}
          </button>
          <button type="button" className="workspace-mobile-menu-toggle hidden" aria-label={mobileNavigationOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileNavigationOpen} aria-controls="workspace-primary-navigation" onClick={() => setMobileNavigationOpen(value => !value)}>
            {mobileNavigationOpen ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}<span>{mobileNavigationOpen ? "Close" : "Menu"}</span>
          </button>
          <div className="workspace-site-context col-span-3 row-start-2 min-w-0 border-t border-slate-700 pt-2 min-[900px]:mt-7 min-[900px]:w-full min-[900px]:pt-5">
            <p className="workspace-site-kicker flex items-center gap-1.5 text-xs font-medium text-slate-400"><Building2 className="size-3.5" aria-hidden="true"/>Workspace</p>
            <p className="workspace-site-name mt-1 break-words text-sm font-semibold leading-5 text-white">{siteDisplayName(site)}</p>
            <p className="workspace-site-role mt-1 flex items-start gap-1.5 text-xs leading-5 text-slate-200" aria-label="Current roles"><UserRound className="mt-0.5 size-3.5 shrink-0 text-slate-400" aria-hidden="true"/><span className="min-w-0 break-words">{workspaceRoleLabels(site.roleCodes).join(" · ")}</span></p>
          </div>
          <nav
            id="workspace-primary-navigation"
            aria-label="Primary navigation"
            className="workspace-primary-nav col-span-2 row-start-3 flex min-w-0 flex-wrap gap-2 min-[900px]:mt-5 min-[900px]:min-h-0 min-[900px]:w-full min-[900px]:flex-1 min-[900px]:flex-col min-[900px]:flex-nowrap min-[900px]:overflow-y-auto"
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("a")) setMobileNavigationOpen(false);
            }}
          >
            {capabilities.externalOnly && <>
              {site.roleCodes.includes("partner-administrator")&&<NavLink className="nav-link" to={`/sites/${siteRouteSlug(site, session.sites)}/partner-claims`}>Partner claims</NavLink>}
              {site.roleCodes.includes("partner-technician")&&<NavLink className="nav-link" to={`/sites/${siteRouteSlug(site, session.sites)}/partner-tasks`}>My partner assignments</NavLink>}
            </>}
            {capabilities.canOpenPersonalEmployment && <NavLink aria-label="Clock in and out" title="Clock in and out" to={`/sites/${siteRouteSlug(site, session.sites)}/attendance-clock`} className={({isActive})=>cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none",isActive&&"nav-link-active")}>
              <Clock3 className="size-4 shrink-0" aria-hidden="true"/><span className="workspace-nav-label">Clock in and out</span>
            </NavLink>}
            {capabilities.canOpenToday && <NavLink end aria-label="Today" title="Today" to={`/sites/${siteRouteSlug(site, session.sites)}/today`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}>
              <Gauge className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Today</span>
            </NavLink>}
            {capabilities.canOpenRequests && <NavLink aria-label="Requests and callbacks" title="Requests and callbacks" to={`/sites/${siteRouteSlug(site, session.sites)}/requests`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}>
              <ClipboardList className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Requests and callbacks</span>
            </NavLink>}
            {capabilities.canOpenServiceHistory && <NavLink aria-label="Service history" title="Service history" to={`/sites/${siteRouteSlug(site, session.sites)}/service-history`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}>
              <ClipboardList className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Service history</span>
            </NavLink>}
            {capabilities.canOpenPartsRequests && <NavLink className="nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none" to={`/sites/${siteRouteSlug(site, session.sites)}/parts-requests`}><ClipboardList className="size-4 shrink-0" aria-hidden="true"/><span className="workspace-nav-label">Parts &amp; inventory</span></NavLink>}
            {capabilities.canOpenWorkOrders && <NavLink aria-label="Work orders" title="Work orders" to={`/sites/${siteRouteSlug(site, session.sites)}/work-orders`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}>
              <ClipboardCheck className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Work orders</span>
            </NavLink>}
            {capabilities.canOpenSalesDeliveries && <NavLink aria-label="Sales and PDI history" title="Sales and PDI history" to={`/sites/${siteRouteSlug(site, session.sites)}/sales-deliveries`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}>
              <CarFront className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Sales and PDI history</span>
            </NavLink>}
            {!capabilities.externalOnly&&<details open={moreOpen} onToggle={event => setMoreExpanded(event.currentTarget.open)} className="min-w-0 basis-full min-[900px]:basis-auto">
              <summary aria-label="More sections" title="More sections" onClick={event=>{
                if(navigationCollapsed){event.preventDefault();setNavigationCollapsed(false);setMoreExpanded(true);}
              }} className="nav-link min-h-11 cursor-pointer list-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white [&::-webkit-details-marker]:hidden"><BookOpen className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">More sections</span></summary>
              <div className="mt-2 flex min-w-0 flex-wrap gap-2 min-[900px]:flex-col">
                {capabilities.canOpenHeadOverview && <NavLink aria-label="Service-centre overview" title="Service-centre overview" to={`/sites/${siteRouteSlug(site, session.sites)}/overview`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><Gauge className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Service-centre overview</span></NavLink>}
                {capabilities.canOpenSiteActivity && scopedAccess.data?.navigation.activity && <NavLink aria-label="Site activity" title="Site activity" to={`/sites/${siteRouteSlug(site, session.sites)}/activity`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><Activity className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Site activity</span></NavLink>}
                {capabilities.canOpenMyTasks && <NavLink aria-label="My assigned tasks" title="My assigned tasks" to={`/sites/${siteRouteSlug(site, session.sites)}/my-tasks`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><ClipboardCheck className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">My assigned tasks</span></NavLink>}
                {capabilities.canOpenDocuments && <NavLink aria-label="Documents" title="Documents" to={documentsPath} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><BookOpen className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Documents</span></NavLink>}
                {capabilities.canOpenQualityReport && <NavLink className="nav-link" to={`/sites/${siteRouteSlug(site, session.sites)}/quality-inspection-report`}>Daily inspection report</NavLink>}
                {capabilities.canOpenVehicleLearning && <NavLink aria-label="Vehicle learning" title="Vehicle learning" to={`/sites/${siteRouteSlug(site, session.sites)}/vehicle-learning`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><BookOpen className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Vehicle learning</span></NavLink>}
                {capabilities.canOpenPersonalEmployment && <NavLink className="nav-link" to={`/sites/${siteRouteSlug(site, session.sites)}/my-employment`}>My employment and pay</NavLink>}
                {!accountOnly&&<>
                {capabilities.canOpenPersonalEmployment && <ScopedWorkspaceLinks siteId={site.id} />}
                {moreOpen && <>
                  <ScopedWorkflowLinks siteId={site.id} />
                  <PartnerClaimsNav siteId={site.id} />
                </>}
                </>}
                {capabilities.canOpenFinanceSetup && <NavLink aria-label="Finance setup" title="Finance setup" to={`/sites/${siteRouteSlug(site, session.sites)}/finance-setup`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><Settings2 className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Finance setup</span></NavLink>}
                {capabilities.canManageHvResponsibilities && <NavLink aria-label="HV responsibilities" title="HV responsibilities" to={`/sites/${siteRouteSlug(site, session.sites)}/hv-responsibilities`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><ShieldCheck className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">HV responsibilities</span></NavLink>}
                {capabilities.canManageTeam && <NavLink aria-label="People and roles" title="People and roles" to={`/sites/${siteRouteSlug(site, session.sites)}/staff`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><UsersRound className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">People and roles</span></NavLink>}
                {capabilities.canSendStaffMessages && <NavLink aria-label="Staff messages" title="Staff messages" to={`/sites/${siteRouteSlug(site, session.sites)}/messages`} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><MessageSquareText className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Staff messages</span></NavLink>}
                {capabilities.canManageStaffAccounts && <NavLink aria-label="Staff accounts" title="Staff accounts" to={accountPath} className={({ isActive }) => cn("nav-link min-w-0 flex-1 basis-36 min-[900px]:flex-none", isActive && "nav-link-active")}><UserRoundPlus className="size-4 shrink-0" aria-hidden="true" /><span className="workspace-nav-label">Staff accounts</span></NavLink>}
              </div>
            </details>}
          </nav>
          <div className="workspace-sidebar-account col-start-3 row-start-1 mt-0 min-w-0 min-[900px]:mt-auto min-[900px]:w-full min-[900px]:shrink-0 min-[900px]:border-t min-[900px]:border-slate-700 min-[900px]:pt-5">
            <p className="workspace-user-name hidden text-sm font-medium text-slate-100 min-[900px]:block">
              {session.user.displayName}
            </p>
            <p className="workspace-user-caption mt-1 hidden text-xs text-slate-400 min-[900px]:block">Personal staff account</p>
            <SignOut compact />
          </div>
        </aside>
        <div className="workspace-content min-w-0">
          {session.sites.length > 1 && <header className="flex flex-wrap items-center justify-end gap-3 border-b border-stone-200 bg-[#fbfaf7] px-5 py-2 sm:px-8">
            <label className="flex items-center gap-2 text-sm text-zinc-600" htmlFor="site-select">
              Service centre
              <select id="site-select" value={site.id} onChange={(event) => changeSite(event.target.value)} className="max-w-52">
                {session.sites.map((item) => <option key={item.id} value={item.id}>{siteDisplayName(item)}</option>)}
              </select>
            </label>
          </header>}
          {!online && (
            <div
              role="status"
              className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900 sm:px-8"
            >
                {accountOnly
                  ? "Connection lost. Account requests need a connection and are not saved offline."
                  : "Connection lost. You can keep an intake draft in this tab. Server changes need a connection."}
            </div>
          )}
          {switchError && (
            <div role="alert" className="p-4 text-sm text-red-800">
              {switchError}
            </div>
          )}
          <main
            id="workspace-main"
            className="mx-auto w-full max-w-7xl px-5 py-5 sm:px-8 sm:py-6"
            tabIndex={-1}
          >
            <Suspense fallback={<Loading label="Opening this workspace" />}>
              <Outlet key={site.id} />
            </Suspense>
          </main>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 px-5 py-5 text-xs text-zinc-600 sm:px-8">
            <span>Raymond Gray VMMS</span>
            <SiteClock timeZone={site.timeZone} />
          </footer>
        </div>
      </div>
    </StaffContext.Provider>
    </SiteLinksProvider>
  );
}

export function BackToQueue() {
  const { site, session } = useStaff();
  return (
    <Link
      className="mb-5 inline-flex min-h-11 items-center gap-2 text-sm text-zinc-600 hover:text-zinc-900"
      to={`/sites/${siteRouteSlug(site, session.sites)}/work-orders`}
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Work orders
    </Link>
  );
}

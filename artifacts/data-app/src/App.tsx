import { lazy, Suspense, type ComponentType } from "react";
import {
  Switch,
  Route,
  Router as WouterRouter,
  Redirect,
  useLocation,
} from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { AppLayout } from "@/components/layout";
import { AuthProvider, useAuth } from "@/components/auth-provider";
import { ModuleScope } from "@/components/module-scope";
import Login from "@/pages/login";
import { TutorialProvider } from "@/tutorial/tutorial-provider";

// Each page is its own chunk, so the first load (and the public QR pages
// crews open on site, often on mobile data) only downloads what it shows.
const PpeCollection = lazy(() => import("@/pages/ppe-collection"));
const TrainingAttendancePage = lazy(() => import("@/pages/training-attendance"));
const HseTraining = lazy(() => import("@/pages/hse-training"));
const AccountStatus = lazy(() => import("@/pages/account-status"));
const AdminUsers = lazy(() => import("@/pages/admin-users"));
const ToolboxAttendancePage = lazy(() => import("@/pages/toolbox-attendance"));
const HseDashboard = lazy(() => import("@/pages/hse-dashboard"));
const HseRiskRegister = lazy(() => import("@/pages/hse-risk-register"));
const HsePpe = lazy(() => import("@/pages/hse-ppe"));
const HseManpowerPage = lazy(() => import("@/pages/hse-manpower"));
const HseManpowerDatabasePage = lazy(() => import("@/pages/hse-manpower-database"));
const ReleaseLettersPage = lazy(() => import("@/pages/hse-release-letters"));
const UaucPage = lazy(() => import("@/pages/uauc"));
const IncidentRegisterPage = lazy(() => import("@/pages/incident-register"));
const SafeManhoursPage = lazy(() => import("@/pages/hse-safe-manhours"));
const HseExternalProjectsPage = lazy(() => import("@/pages/hse-external-projects"));
const HseLocationsPage = lazy(() => import("@/pages/hse-locations"));
const HseWeeklyActivityPage = lazy(() => import("@/pages/hse-weekly-activity"));
const HseAwarenessPage = lazy(() => import("@/pages/hse-awareness"));
const InspectionSchedulePage = lazy(() => import("@/pages/inspection-schedule"));
const HseToolbox = lazy(() => import("@/pages/hse-toolbox"));
const HseScheduledWaste = lazy(() => import("@/pages/hse-scheduled-waste"));
const SwDashboardPage = lazy(() => import("@/pages/hse-sw-dashboard"));
const swRegisters = () => import("@/pages/hse-sw-registers");
const SwInventoryPage = lazy(() =>
  swRegisters().then((m) => ({ default: m.SwInventoryPage })),
);
const SwInspectionPage = lazy(() =>
  swRegisters().then((m) => ({ default: m.SwInspectionPage })),
);
const SwContractorPage = lazy(() =>
  swRegisters().then((m) => ({ default: m.SwContractorPage })),
);
const SwPersonnelPage = lazy(() =>
  swRegisters().then((m) => ({ default: m.SwPersonnelPage })),
);
const SwIncidentPage = lazy(() =>
  swRegisters().then((m) => ({ default: m.SwIncidentPage })),
);
const SwActionPage = lazy(() =>
  swRegisters().then((m) => ({ default: m.SwActionPage })),
);
const BocPage = lazy(() => import("@/pages/boc"));
const OpenActionItemsPage = lazy(() => import("@/pages/open-action-items"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

// Preserve only account-link invitations across the existing LOS sign-in flow.
const accountLinkToken = new URLSearchParams(window.location.search).get("accountLink");
if (window.location.pathname === "/hse/release-letters" && accountLinkToken && /^[a-f0-9]{64}$/.test(accountLinkToken)) {
  sessionStorage.setItem("hse-account-link-return", `/hse/release-letters?accountLink=${accountLinkToken}`);
}

// Routes reachable without a session; /login uses normal Lenog sign-in.
function PublicRouter() {
  return (
    <Switch>
      <Route path="/login" component={Login} />
      <Route path="/account-status" component={AccountStatus} />
      <Route>
        <Redirect to="/login" />
      </Route>
    </Switch>
  );
}

// Routes that require role = super_admin on top of being signed in.
function SuperAdminRoute({
  component: Component,
}: {
  component: ComponentType;
}) {
  const { user } = useAuth();
  if (user?.role !== "super_admin") return <NotFound />;
  return <Component />;
}

// Frontend mirror of `requireOperationOrSuperAdmin` on the server: super
// admin, HSE super admin, an HSE module grant (null = never managed = full
// access), or the Operation department.
function HseRoute({
  component: Component,
}: {
  component: ComponentType;
}) {
  const { user } = useAuth();
  const allowed =
    !!user &&
    (user.role === "super_admin" ||
      user.role === "hse_super_admin" ||
      user.moduleAccess == null ||
      user.moduleAccess.includes("hse") ||
      (user.companyType === "lenog" && user.department === "Operation"));
  if (!allowed) return <NotFound />;
  return (
    <ModuleScope moduleKey="hse">
      <Component />
    </ModuleScope>
  );
}

function PageLoading() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center text-muted-foreground">
      Loading…
    </div>
  );
}

// After a publish, a tab still running the previous build asks for page
// chunks whose hashed names no longer exist. Reload once to pick up the new
// build instead of leaving a blank page; the session flag stops a reload loop
// when the chunk is genuinely unreachable (offline).
window.addEventListener("vite:preloadError", (event) => {
  try {
    if (sessionStorage.getItem("hse-chunk-reload")) return;
    sessionStorage.setItem("hse-chunk-reload", "1");
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => {
  // Once a build has loaded and settled, re-arm the reload for the next publish.
  setTimeout(() => {
    try {
      sessionStorage.removeItem("hse-chunk-reload");
    } catch {
      /* storage unavailable */
    }
  }, 10_000);
});

function AuthenticatedRouter() {
  // The tutorial sits above the layout: during a lesson it presents its own
  // account and remounts every screen on dummy data (see src/tutorial/).
  return (
    <TutorialProvider>
    <AppLayout>
      <Suspense fallback={<PageLoading />}>
        <Switch>
          <Route path="/">
            <Redirect to="/hse/dashboard" />
          </Route>
          <Route path="/hse/training"><Redirect to="/hse/training/overview" /></Route>
          <Route path="/hse/training/overview"><HseRoute component={() => <HseTraining view="overview" />} /></Route>
          <Route path="/hse/training/register"><HseRoute component={() => <HseTraining view="register" />} /></Route>
          <Route path="/hse/training/planner"><HseRoute component={() => <HseTraining view="planner" />} /></Route>
          <Route path="/hse/training/attendance"><HseRoute component={() => <HseTraining view="attendance" />} /></Route>
          <Route path="/hse/training/matrix"><HseRoute component={() => <HseTraining view="matrix" />} /></Route>
          <Route path="/hse/training/analytics"><HseRoute component={() => <HseTraining view="analytics" />} /></Route>
          <Route path="/hse/dashboard">
            <HseRoute component={HseDashboard} />
          </Route>
          <Route path="/hse/risks">
            <HseRoute component={HseRiskRegister} />
          </Route>
          {/* Same page, filtered to one assessment method each. */}
          <Route path="/hse/hirarc">
            <HseRoute component={() => <HseRiskRegister type="hirarc" />} />
          </Route>
          <Route path="/hse/jhsa">
            <HseRoute component={() => <HseRiskRegister type="jhsa" />} />
          </Route>
          <Route path="/hse/ppe">
            <HseRoute component={HsePpe} />
          </Route>
          <Route path="/hse/manpower">
            <HseRoute component={HseManpowerPage} />
          </Route>
          <Route path="/hse/manpower-database">
            <HseRoute component={HseManpowerDatabasePage} />
          </Route>
          <Route path="/hse/release-letters">
            <HseRoute component={ReleaseLettersPage} />
          </Route>
          <Route path="/hse/uauc">
            <HseRoute component={UaucPage} />
          </Route>
          <Route path="/hse/incidents">
            <HseRoute component={IncidentRegisterPage} />
          </Route>
          <Route path="/hse/safe-manhours">
            <HseRoute component={SafeManhoursPage} />
          </Route>
          <Route path="/hse/external-projects">
            <HseRoute component={HseExternalProjectsPage} />
          </Route>
          <Route path="/hse/locations">
            <HseRoute component={HseLocationsPage} />
          </Route>
          <Route path="/hse/weekly-activity">
            <HseRoute component={HseWeeklyActivityPage} />
          </Route>
          <Route path="/hse/awareness">
            <HseRoute component={HseAwarenessPage} />
          </Route>
          <Route path="/hse/inspections">
            <HseRoute component={InspectionSchedulePage} />
          </Route>
          <Route path="/hse/toolbox">
            <HseRoute component={HseToolbox} />
          </Route>
          <Route path="/hse/scheduled-waste">
            <HseRoute component={HseScheduledWaste} />
          </Route>
          <Route path="/hse/sw/dashboard">
            <HseRoute component={SwDashboardPage} />
          </Route>
          <Route path="/hse/sw/inventory">
            <HseRoute component={SwInventoryPage} />
          </Route>
          <Route path="/hse/sw/inspections">
            <HseRoute component={SwInspectionPage} />
          </Route>
          <Route path="/hse/sw/contractors">
            <HseRoute component={SwContractorPage} />
          </Route>
          <Route path="/hse/sw/personnel">
            <HseRoute component={SwPersonnelPage} />
          </Route>
          <Route path="/hse/sw/incidents">
            <HseRoute component={SwIncidentPage} />
          </Route>
          <Route path="/hse/sw/actions">
            <HseRoute component={SwActionPage} />
          </Route>
          <Route path="/hse/boc">
            <HseRoute component={BocPage} />
          </Route>
          <Route path="/hse/open-action-items">
            <HseRoute component={OpenActionItemsPage} />
          </Route>
          <Route path="/admin/users">
            <SuperAdminRoute component={AdminUsers} />
          </Route>
          {/* Signed-in users hitting /login etc. just land on the dashboard. */}
          <Route path="/login">
            <Redirect to="/" />
          </Route>
          <Route path="/account-status">
            <Redirect to="/" />
          </Route>
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </AppLayout>
    </TutorialProvider>
  );
}

function RootRouter() {
  const { status } = useAuth();

  if (status === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground">
        Loading…
      </div>
    );
  }

  return status === "signed-in" ? <AuthenticatedRouter /> : <PublicRouter />;
}

function AppRouterSplit() {
  const [location] = useLocation();
  // Toolbox attendance is opened by scanning a QR at the muster point. The
  // people reaching it are site crew with no account, so it resolves before
  // the auth provider is mounted.
  if (location === "/ppe/collection" || location === "/ppe/collection/") {
    return <PpeCollection />;
  }
  if (location.startsWith("/ppe-collection/")) {
    return <Switch><Route path="/ppe-collection/:token" component={PpeCollection} /></Switch>;
  }
  if (location.startsWith("/training-attendance/")) {
    return <Switch><Route path="/training-attendance/:token" component={TrainingAttendancePage} /></Switch>;
  }
  if (location.startsWith("/toolbox-attendance/")) {
    return (
      <Switch>
        <Route
          path="/toolbox-attendance/:token"
          component={ToolboxAttendancePage}
        />
      </Switch>
    );
  }
  return (
    <AuthProvider>
      <RootRouter />
    </AuthProvider>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Suspense fallback={<PageLoading />}>
            <AppRouterSplit />
          </Suspense>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

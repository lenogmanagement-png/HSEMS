import PpeCollection from "@/pages/ppe-collection";
import TrainingAttendancePage from "@/pages/training-attendance";
import HseTraining from "@/pages/hse-training";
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
import AccountStatus from "@/pages/account-status";
import AdminUsers from "@/pages/admin-users";
import ToolboxAttendancePage from "@/pages/toolbox-attendance";
import HseDashboard from "@/pages/hse-dashboard";
import HseRiskRegister from "@/pages/hse-risk-register";
import HsePpe from "@/pages/hse-ppe";
import HseManpowerPage from "@/pages/hse-manpower";
import HseManpowerDatabasePage from "@/pages/hse-manpower-database";
import ReleaseLettersPage from "@/pages/hse-release-letters";
import UaucPage from "@/pages/uauc";
import IncidentRegisterPage from "@/pages/incident-register";
import SafeManhoursPage from "@/pages/hse-safe-manhours";
import HseExternalProjectsPage from "@/pages/hse-external-projects";
import HseLocationsPage from "@/pages/hse-locations";
import HseWeeklyActivityPage from "@/pages/hse-weekly-activity";
import HseAwarenessPage from "@/pages/hse-awareness";
import InspectionSchedulePage from "@/pages/inspection-schedule";
import HseToolbox from "@/pages/hse-toolbox";
import HseScheduledWaste from "@/pages/hse-scheduled-waste";
import SwDashboardPage from "@/pages/hse-sw-dashboard";
import {
  SwInventoryPage,
  SwInspectionPage,
  SwContractorPage,
  SwPersonnelPage,
  SwIncidentPage,
  SwActionPage,
} from "@/pages/hse-sw-registers";
import BocPage from "@/pages/boc";
import OpenActionItemsPage from "@/pages/open-action-items";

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
  component: () => React.JSX.Element;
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
  component: () => React.JSX.Element;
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

function AuthenticatedRouter() {
  return (
    <AppLayout>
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
    </AppLayout>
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
          <AppRouterSplit />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

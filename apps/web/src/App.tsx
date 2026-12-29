import { memo, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Link, Redirect, Route, Switch, useLocation, useRoute, useSearch } from "wouter";
import { Signpost } from "lucide-react";
import { LoginPage } from "./auth/Login";
import { SignupPage, VerifyEmailPage } from "./auth/Signup";
import { ForgotPasswordPage, ResetPasswordPage } from "./auth/ForgotPassword";
import { InvitePage, JoinCodePage, JoinShortLink, OnboardPage } from "./auth/InviteOnboard";
import { PrivacyPage, TermsPage } from "./legal/LegalPages";
import { useApp } from "./state";
import { probablySignedIn } from "./live/preferences";
import { forgetReturn, keepSearch, readAddress, readReturn, rememberReturn } from "./nav";
import { PendingShell } from "./shell/PendingShell";
import { ConnectionRecovery } from "./shell/ConnectionRecovery";
import { StreetScene } from "./shell/StreetScene";
import { lazyComponent } from "./shell/lazyComponent";
import { usePageTitle } from "./shell/pageTitle";

// The signed-in app, so that the sign-in pages do not download every screen.
const ProductShell = lazyComponent(() => import("./shell/ProductShell").then((m) => m.ProductShell));
// One repair, for a plumber with a landlord’s link.
const JobPage = lazyComponent(() => import("./operators/JobPage").then((m) => m.JobPage));
// The account of a landlord or letting agent, which few people ever open.
const OperatorApp = lazyComponent(() => import("./operators/OperatorApp").then((m) => m.OperatorApp));

// Sign-in comes first: the form stands wherever an account is needed and none
// is known, from the first moment, while the session is still being checked.
// The app follows once there is a session. The form keeps its place here, above
// the routes, so what someone has typed survives the address becoming /login.
export function App() {
  const { session, authStatus } = useApp();
  const [path] = useLocation();
  const [atSignIn] = useRoute("/login");
  const [atOnboard] = useRoute("/onboard");
  // Decided once, as the page opens: the Neon client takes Google's code out of
  // the address while the check is still running.
  const [expected] = useState(expectsSession);
  const asksSignIn = (atOnboard || isAppPage(path)) && !session && (authStatus === "guest" || (authStatus === "loading" && !expected));
  if (atSignIn || asksSignIn) return <SignInPage />;
  return <Pages />;
}

/** A page of the signed-in app. An address Commune does not have needs no sign-in to say so. */
function isAppPage(path: string): boolean {
  return Boolean(readAddress(path).screen);
}

// Someone signed in here lately, or on the way back from Google (which names a
// one-time code in the address), sees the app's own loading page instead.
function expectsSession(): boolean {
  return probablySignedIn() || new URLSearchParams(window.location.search).has("neon_auth_session_verifier");
}

// Unaffected by App reading the session: only what each page reads re-renders it.
const Pages = memo(function Pages() {
  return (
    <Switch>
      <Route path="/hub-empty"><Redirect to={keepSearch("/hub")} replace /></Route>
      <Route path="/expenses-empty"><Redirect to={keepSearch("/expenses")} replace /></Route>
      <Route path="/settle-even"><Redirect to={keepSearch("/settle")} replace /></Route>
      <Route path="/home-empty"><Redirect to={keepSearch("/")} replace /></Route>
      {/* Billing and Analytics come back when they do something. */}
      <Route path="/billing"><Redirect to={keepSearch("/")} replace /></Route>
      <Route path="/analytics"><Redirect to={keepSearch("/")} replace /></Route>
      <Route path="/signup">
        <PageTitle title="Create your account" />
        <GuestOnly>
          <SignupPage />
        </GuestOnly>
      </Route>
      <Route path="/verify-email">
        <PageTitle title="Verify your email" />
        <VerifyEmailPage />
      </Route>
      <Route path="/forgot-password">
        <PageTitle title="Reset your password" />
        <GuestOnly>
          <ForgotPasswordPage />
        </GuestOnly>
      </Route>
      <Route path="/reset-password">
        <PageTitle title="Choose a new password" />
        <ResetPasswordPage />
      </Route>
      <Route path="/invite">
        <PageTitle title="Invitation" />
        <InvitePage />
      </Route>
      <Route path="/j/:code">
        {(params) => <JoinShortLink code={params.code} />}
      </Route>
      <Route path="/join">
        <PageTitle title="Join a commune" />
        <JoinCodePage />
      </Route>
      <Route path="/job/:token">
        {(params) => <><PageTitle title="A repair" /><Suspense fallback={null}><JobPage key={params.token} token={params.token} /></Suspense></>}
      </Route>
      <Route path="/privacy">
        <PageTitle title="Privacy" />
        <PrivacyPage />
      </Route>
      <Route path="/terms">
        <PageTitle title="Terms of use" />
        <TermsPage />
      </Route>
      <Route path="/operators/*?">
        <AuthenticatedOnly><Suspense fallback={null}><OperatorApp /></Suspense></AuthenticatedOnly>
      </Route>
      <Route path="/onboard">
        <PageTitle title="Name your commune" />
        <AuthenticatedOnly>
          <OnboardPage />
        </AuthenticatedOnly>
      </Route>
      <Route>
        <ProtectedApp />
      </Route>
    </Switch>
  );
});

function PageTitle({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}

function SignInPage() {
  const { authStatus, sessionNotice } = useApp();
  const [path] = useLocation();
  const search = useSearch();
  const [atSignIn] = useRoute("/login");
  // A link opened signed out (a reminder email's link to Settings, a shared
  // expense) opens after signing in. A session that ended keeps what is saved.
  return (
    <>
      <PageTitle title="Sign in" />
      {!atSignIn && authStatus === "guest"
        ? <ToSignIn requested={sessionNotice ? null : search ? `${path}?${search}` : path} /> : null}
      <GuestOnly>
        <LoginPage />
      </GuestOnly>
    </>
  );
}

function ToSignIn({ requested }: { requested: string | null }) {
  useLayoutEffect(() => { if (requested !== null) rememberReturn(requested); }, [requested]);
  return <Redirect to={keepSearch("/login")} replace />;
}

// The form shows while the session is checked. Someone already signed in
// moves on as soon as the check says so.
function GuestOnly({ children }: { children: ReactNode }) {
  const { session, authStatus } = useApp();
  if (authStatus === "error") return <AppUnavailable />;
  if (session) return <SignedIn hasHubs={session.hasHubs} />;
  return children;
}

// Signed in: on to the page that asked for a sign-in, or Home, or naming a
// first commune. Replaced, so Back does not return to the sign-in form.
function SignedIn({ hasHubs }: { hasHubs: boolean }) {
  const [target] = useState(() => readReturn() ?? (hasHubs ? "/" : "/onboard"));
  useEffect(() => forgetReturn(), []);
  return <Redirect to={keepSearch(target)} replace />;
}

function ProtectedApp() {
  const [path] = useLocation();
  const known = isAppPage(path);
  // Fetched while the session is checked; until it arrives, the same
  // loading page stays up.
  useEffect(() => { if (known) ProductShell.preload().catch(() => {}); }, [known]);
  if (!known) return <><PageTitle title="Page not found" /><NotFoundPage /></>;
  return <AuthenticatedOnly><Suspense fallback={<AppLoading />}><ProductShell /></Suspense></AuthenticatedOnly>;
}

// Without a session App shows the sign-in form instead, so this waits only for
// one it expects, or says why there is none.
function AuthenticatedOnly({ children }: { children: ReactNode }) {
  const { session, authStatus } = useApp();
  if (authStatus === "error") return <AppUnavailable />;
  if (!session) return <AppLoading />;
  return children;
}

function NotFoundPage() {
  return (
    <StreetScene label="Street runner, a game to play on a missing page">
      <Signpost className="c-street-icon" size={24} strokeWidth={1.5} aria-hidden="true" />
      <h1>This page isn’t here.</h1>
      <p>The link may be mistyped, or the page may have moved.</p>
      <div className="c-street-actions"><Link href={keepSearch("/")} className="a-btn">Go to Home</Link></div>
    </StreetScene>
  );
}

function AppLoading() {
  return <PendingShell />;
}

function AppUnavailable() {
  const { refresh, signOut } = useApp();
  return <ConnectionRecovery retry={refresh} signOut={signOut} />;
}

import { lazy, Suspense, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { ErrorBoundary, ErrorNotFound, LoadingPage, Starting, Unhealthy } from "src/components";
import { useAuthState } from "src/context";
import { useHealthState } from "src/hooks";
import { adminRedirect } from "src/modules/AdminRoutes";
import { publicPageOf } from "src/modules/ResetPassword";
import { AppShell } from "src/shell";

const ApiReference = lazy(() => import("src/pages/ApiReference"));
const Setup = lazy(() => import("src/pages/Setup"));
const Login = lazy(() => import("src/pages/Login"));
const ForgotPassword = lazy(() => import("src/pages/ForgotPassword"));
const ResetPassword = lazy(() => import("src/pages/ResetPassword"));
const Dashboard = lazy(() => import("src/pages/Dashboard"));
const Settings = lazy(() => import("src/pages/Settings"));
const Certificates = lazy(() => import("src/pages/Certificates"));
const DnsCredentials = lazy(() => import("src/pages/Certificates/DnsCredentials"));
const Domains = lazy(() => import("src/pages/Certificates/Domains"));
const DynamicDns = lazy(() => import("src/pages/Certificates/DynamicDns"));
const Access = lazy(() => import("src/pages/Access"));
const Monitoring = lazy(() => import("src/pages/Monitoring"));
const ProxyHosts = lazy(() => import("src/pages/Nginx/ProxyHosts"));
const RedirectionHosts = lazy(() => import("src/pages/Nginx/RedirectionHosts"));
const DeadHosts = lazy(() => import("src/pages/Nginx/DeadHosts"));
const Streams = lazy(() => import("src/pages/Nginx/Streams"));

// a failed chunk blocks only its own page: the boundary clears its error on the next navigation
function PageBoundary({ children }) {
	const { pathname } = useLocation();
	return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
}

// Users and Audit Log are Settings sections: their old addresses (and query strings) land there
function MovedToSettings() {
	const { pathname, search } = useLocation();
	return <Navigate to={adminRedirect(pathname, search) ?? "/settings"} replace />;
}

function Router() {
	const { health, state } = useHealthState();
	const { authenticated } = useAuthState();
	// the setup page is taking over an older installation: it stays, although a user exists and the backend may restart
	const [takingOver, setTakingOver] = useState(false);

	const setupPage = (
		<ErrorBoundary>
			<Suspense fallback={<LoadingPage fullScreen />}>
				<Setup onTakingOver={setTakingOver} />
			</Suspense>
		</ErrorBoundary>
	);
	if (takingOver) return setupPage;

	// the first answer is awaited; a backend that is still starting has its own page, other faults show Unhealthy
	if (state === "loading") {
		return <LoadingPage fullScreen />;
	}

	if (state === "starting") {
		return <Starting />;
	}

	if (state === "unhealthy") {
		return <Unhealthy />;
	}

	if (!health.data?.setup) return setupPage;

	// the pages of the password reset need no session and none of the signed-in views: they render for anyone (a
	// signed-in user keeps the page and its link), and they call no endpoint that needs a session
	const publicPage = publicPageOf(window.location.pathname);
	if (publicPage) {
		const Page = publicPage === "reset" ? ResetPassword : ForgotPassword;
		return (
			<ErrorBoundary>
				<Suspense fallback={<LoadingPage fullScreen />}>
					<Page />
				</Suspense>
			</ErrorBoundary>
		);
	}

	if (!authenticated) {
		return (
			<ErrorBoundary>
				<Suspense fallback={<LoadingPage fullScreen />}>
					<Login />
				</Suspense>
			</ErrorBoundary>
		);
	}

	return (
		<BrowserRouter>
			<Routes>
				<Route
					path="/api-reference"
					element={
						<ErrorBoundary>
							<Suspense fallback={<LoadingPage fullScreen />}>
								<ApiReference />
							</Suspense>
						</ErrorBoundary>
					}
				/>
				<Route
					path="*"
					element={
						<AppShell>
							<PageBoundary>
								<Suspense fallback={<LoadingPage noLogo delay={300} />}>
									<Routes>
										<Route path="*" element={<ErrorNotFound />} />
										<Route path="/certificates" element={<Certificates />} />
										<Route path="/certificates/dns-credentials" element={<DnsCredentials />} />
										<Route path="/certificates/domains" element={<Domains />} />
										<Route path="/certificates/dynamic-dns" element={<DynamicDns />} />
										<Route path="/access" element={<Access />} />
										<Route path="/audit-log" element={<MovedToSettings />} />
										<Route
											path="/settings"
											element={<Navigate to="/settings/landing-pages" replace />}
										/>
										<Route
											path="/settings/default-site"
											element={<Navigate to="/settings/landing-pages" replace />}
										/>
										<Route path="/settings/:section" element={<Settings />} />
										<Route path="/users" element={<MovedToSettings />} />
										<Route path="/monitoring" element={<Monitoring />} />
										<Route path="/monitoring/:tab" element={<Monitoring />} />
										<Route path="/nginx/proxy" element={<ProxyHosts />} />
										<Route path="/nginx/redirection" element={<RedirectionHosts />} />
										<Route path="/nginx/404" element={<DeadHosts />} />
										<Route path="/nginx/stream" element={<Streams />} />
										<Route path="/login" element={<Navigate to="/" replace />} />
										<Route path="/" element={<Dashboard />} />
									</Routes>
								</Suspense>
							</PageBoundary>
						</AppShell>
					}
				/>
			</Routes>
		</BrowserRouter>
	);
}

export default Router;

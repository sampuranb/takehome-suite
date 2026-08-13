import { useState } from "react";
import { Form, NavLink, Outlet, data, useLoaderData, useNavigate } from "react-router";
import { ChartNoAxesCombined, LayoutGrid, LogOut, NotebookPen, Tags } from "lucide-react";
import { authClient } from "../auth.client";
import { getRequiredUser } from "../auth.server";

export async function loader({ request }: { request: Request }) {
  const { user, headers } = await getRequiredUser(request);
  return data({ user }, { headers });
}

export default function AppLayout() {
  const { user } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await authClient.signOut();
      await navigate("/auth");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><span>P</span><span>A</span></span>
          <span className="brand-copy"><strong>Plan / Actual</strong><small>Monthly operating ledger</small></span>
        </div>
        <nav aria-label="Workspace">
          <NavLink to="/" end><span className="nav-index">01</span><LayoutGrid aria-hidden="true" /><span>Overview</span></NavLink>
          <NavLink to="/categories"><span className="nav-index">02</span><Tags aria-hidden="true" /><span>Categories</span></NavLink>
          <NavLink to="/planning"><span className="nav-index">03</span><NotebookPen aria-hidden="true" /><span>Planning</span></NavLink>
          <NavLink to="/report"><span className="nav-index">04</span><ChartNoAxesCombined aria-hidden="true" /><span>Report</span></NavLink>
        </nav>
        <div className="account-panel">
          <span className="account-kicker">Signed in</span>
          <strong>{user.name}</strong>
          <small>{user.email}</small>
          <Form onSubmit={(event) => { event.preventDefault(); void signOut(); }}>
            <button className="button-ghost" type="submit" disabled={signingOut}>
              <LogOut aria-hidden="true" />{signingOut ? "Signing out…" : "Sign out"}
            </button>
          </Form>
        </div>
      </aside>
      <div className="workspace">
        <main id="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

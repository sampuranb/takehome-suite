import { ArrowRight, LockKeyhole, MoveDownRight, MoveUpRight } from "lucide-react";
import { Link, data, useLoaderData } from "react-router";
import { getRequiredUser } from "../auth.server";
import { getReport } from "../features/reports.server";
import { formatBasisPoints } from "../features/reports.schema";
import { formatCents } from "../features/shared.schema";

function currentUtcMonth() {
  return new Date().toISOString().slice(0, 7);
}

function monthName(month: string) {
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
}

export function meta() {
  return [{ title: "Plan vs Actual Tracker" }];
}

export async function loader({ request }: { request: Request }) {
  const { user, headers } = await getRequiredUser(request);
  const month = currentUtcMonth();
  return data({ month, report: await getReport(user.id, { start: month, end: month }) }, { headers });
}

export default function Home() {
  const { month, report } = useLoaderData<typeof loader>();
  const hasPlan = report.totals.planCents > 0;
  const varianceClass = report.totals.varianceCents > 0 ? "variance-positive" : report.totals.varianceCents < 0 ? "variance-negative" : "variance-neutral";
  const VarianceIcon = report.totals.varianceCents > 0 ? MoveUpRight : MoveDownRight;

  return (
    <div className="page-stack overview-page">
      <header className="page-header ledger-heading">
        <div>
          <p className="folio">01 — Overview</p>
          <h1>Month-end, without the spreadsheet archaeology.</h1>
          <p>Your working position for {monthName(month)}. Enter the numbers once; the ledger keeps the story straight.</p>
        </div>
        <Link className="button-link" to={`/planning?month=${month}`}>
          Work on {month}<ArrowRight aria-hidden="true" />
        </Link>
      </header>

      <section className="position-sheet" aria-labelledby="position-title">
        <div className="position-primary">
          <div className="sheet-caption"><span>Current position</span><span>{month}</span></div>
          <p id="position-title">Net variance</p>
          <strong className={`position-value ${varianceClass}`}>
            {report.totals.varianceCents > 0 ? "+" : ""}{formatCents(report.totals.varianceCents)}
          </strong>
          <div className="position-note">
            <VarianceIcon aria-hidden="true" />
            <span>{hasPlan ? `${formatBasisPoints(report.totals.varianceBasisPoints)} against plan` : "Add a target to establish the baseline"}</span>
          </div>
        </div>

        <dl className="position-register">
          <div><dt>Planned</dt><dd>{formatCents(report.totals.planCents)}</dd></div>
          <div><dt>Recorded</dt><dd>{formatCents(report.totals.actualCents)}</dd></div>
          <div><dt>Categories in view</dt><dd>{report.rows.length}</dd></div>
        </dl>

        <aside className="position-action">
          <span className="status-mark">Next action</span>
          <h2>{report.rows.length === 0 ? "Build your ledger structure" : "Reconcile the current month"}</h2>
          <p>{report.rows.length === 0 ? "Add the categories you report against, then set this month’s targets." : "Review target lines, attach actual entries, then close the period when it balances."}</p>
          <Link to={report.rows.length === 0 ? "/categories" : `/planning?month=${month}`}>
            {report.rows.length === 0 ? "Add categories" : "Open working ledger"}<ArrowRight aria-hidden="true" />
          </Link>
        </aside>
      </section>

      <section className="workflow-section" aria-labelledby="workflow-title">
        <div className="section-intro">
          <p className="folio">Working order</p>
          <h2 id="workflow-title">Three records. One reliable close.</h2>
          <p>The structure follows the way month-end work actually happens.</p>
        </div>
        <ol className="workflow-register">
          <li>
            <span>01</span><div><strong>Define the chart</strong><p>Keep category names stable so reports remain readable month to month.</p></div><Link to="/categories" aria-label="Open categories"><ArrowRight aria-hidden="true" /></Link>
          </li>
          <li>
            <span>02</span><div><strong>Work the month</strong><p>Set a target, then append actual entries with the context future-you will need.</p></div><Link to={`/planning?month=${month}`} aria-label="Open planning"><ArrowRight aria-hidden="true" /></Link>
          </li>
          <li>
            <span>03</span><div><strong>Read the variance</strong><p>Scan the range, investigate the outliers, and use exact values—not chart estimates.</p></div><Link to="/report" aria-label="Open report"><ArrowRight aria-hidden="true" /></Link>
          </li>
        </ol>
      </section>

      <aside className="integrity-note">
        <LockKeyhole aria-hidden="true" />
        <div><strong>Locks are final by design.</strong><span>A closed month cannot be edited later, including through the API.</span></div>
      </aside>
    </div>
  );
}

import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { Form, Link, data, useLoaderData } from "react-router";
import { ArrowDownRight, ArrowUpRight, CalendarRange, CircleMinus } from "lucide-react";
import { getRequiredUser } from "../auth.server";
import { getReport } from "../features/reports.server";
import {
  formatBasisPoints,
  validateReportRange,
} from "../features/reports.schema";
import { formatCents } from "../features/shared.schema";

function currentUtcMonth() {
  return new Date().toISOString().slice(0, 7);
}

function monthLabel(month: string) {
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const [year, number] = month.split("-");
  return `${names[Number(number) - 1]} ${year}`;
}

export function meta() {
  return [{ title: "Report | Plan vs Actual" }];
}

export async function loader({ request }: { request: Request }) {
  const { user, headers } = await getRequiredUser(request);
  const url = new URL(request.url);
  try {
    const range = validateReportRange(
      url.searchParams.get("start"),
      url.searchParams.get("end"),
      currentUtcMonth(),
    );
    return data({ report: await getReport(user.id, range), rangeError: null }, { headers });
  } catch (error) {
    return data(
      {
        report: null,
        rangeError: error instanceof Error ? error.message : "Choose a valid range.",
      },
      { status: 400, headers },
    );
  }
}

export default function ReportPage() {
  const { report, rangeError } = useLoaderData<typeof loader>();
  const defaultMonth = currentUtcMonth();
  return (
    <div className="page-stack">
      <header className="page-header split report-header">
        <div>
          <p className="folio">04 — Variance report</p>
          <h1>Read the difference, then find its source.</h1>
          <p>One range, exact totals, and every category line behind the result.</p>
        </div>
        <Form method="get" action="/report" className="range-form">
          <label><span><CalendarRange aria-hidden="true" />Start month</span><input type="month" name="start" defaultValue={report?.range.start ?? defaultMonth} required /></label>
          <label><span>End month</span><input type="month" name="end" defaultValue={report?.range.end ?? defaultMonth} required /></label>
          <button type="submit">Refresh report</button>
        </Form>
      </header>

      {rangeError ? <div className="alert error" role="alert">{rangeError}</div> : null}
      {report ? (
        <>
          <section className="report-summary" aria-label="Range summary">
            <div className="report-summary-primary">
              <div className="sheet-caption"><span>Range position</span><span>{report.range.start} — {report.range.end}</span></div>
              <span>Net variance</span>
              <strong className={tone(report.totals.varianceCents)}>{signedMoney(report.totals.varianceCents)}</strong>
              <p className={tone(report.totals.varianceCents)}>{report.totals.varianceCents > 0 ? <ArrowUpRight aria-hidden="true" /> : report.totals.varianceCents < 0 ? <ArrowDownRight aria-hidden="true" /> : <CircleMinus aria-hidden="true" />}{formatBasisPoints(report.totals.varianceBasisPoints)} weighted variance</p>
            </div>
            <dl className="report-summary-register">
              <div><dt>Total plan</dt><dd>{formatCents(report.totals.planCents)}</dd></div>
              <div><dt>Total actual</dt><dd>{formatCents(report.totals.actualCents)}</dd></div>
              <div><dt>Lines reviewed</dt><dd>{report.rows.length}</dd></div>
            </dl>
          </section>

          {report.rows.length === 0 ? (
            <section className="panel empty-state"><h2>No categories to report</h2><p>Create categories and enter planning data to build this report.</p><Link className="button-link" to="/categories">Manage categories</Link></section>
          ) : (
            <>
              <section className="panel chart-panel" aria-labelledby="variance-chart-title">
                <div className="panel-heading register-head"><div><p className="section-number">Range movement</p><h2 id="variance-chart-title">Monthly net variance</h2></div><span>Above zero = over plan</span></div>
                <BarChart
                  responsive
                  style={{ width: "100%", height: 320 }}
                  data={report.monthlySeries}
                  accessibilityLayer
                  title="Monthly net variance"
                  desc="Bar chart of actual spending minus planned spending for each month. Exact values follow the chart."
                  margin={{ top: 12, right: 12, bottom: 4, left: 12 }}
                >
                  <CartesianGrid stroke="var(--rule)" strokeDasharray="2 6" vertical={false} />
                  <XAxis dataKey="month" tickFormatter={monthLabel} />
                  <YAxis
                    domain={[
                      (dataMin: number) => Math.min(dataMin, 0),
                      (dataMax: number) => Math.max(dataMax, 0),
                    ]}
                    tickFormatter={(value) => `$${Math.round(Number(value) / 100).toLocaleString()}`}
                  />
                  <Tooltip labelFormatter={(value) => monthLabel(String(value))} formatter={(value) => [signedMoney(Number(value)), "Net variance"]} />
                  <ReferenceLine y={0} stroke="var(--ink-muted)" />
                  <Bar dataKey="varianceCents" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                    {report.monthlySeries.map((point) => (
                      <Cell key={point.month} fill={point.varianceCents > 0 ? "var(--danger)" : point.varianceCents < 0 ? "var(--success)" : "var(--ink-muted)"} />
                    ))}
                  </Bar>
                </BarChart>
                <ul className="chart-values" aria-label="Monthly variance values">
                  {report.monthlySeries.map((point) => <li key={point.month}><span>{monthLabel(point.month)}</span><strong className={tone(point.varianceCents)}>{signedMoney(point.varianceCents)}</strong></li>)}
                </ul>
              </section>

              <section className="panel report-register" aria-labelledby="report-table-title">
                <div className="panel-heading register-head"><div><p className="section-number">Source lines</p><h2 id="report-table-title">Detailed comparison</h2></div><span>Missing actual = $0.00 · zero plan = N/A</span></div>
                <div className="table-wrap">
                  <table>
                    <caption className="sr-only">Plan versus actual by category and month</caption>
                    <thead><tr><th scope="col">Month</th><th scope="col">Category</th><th scope="col">Plan</th><th scope="col">Actual</th><th scope="col">Variance</th><th scope="col">Variance %</th></tr></thead>
                    <tbody>{report.rows.map((row) => <tr key={row.id}><td>{monthLabel(row.month)}</td><th scope="row">{row.categoryName}</th><td className="number">{formatCents(row.planCents)}</td><td className="number">{formatCents(row.actualCents)}</td><td className={`number ${tone(row.varianceCents)}`}>{signedMoney(row.varianceCents)}</td><td className={`number ${tone(row.varianceCents)}`}>{formatBasisPoints(row.varianceBasisPoints)}</td></tr>)}</tbody>
                    <tfoot><tr><th scope="row" colSpan={2}>Range total</th><td className="number">{formatCents(report.totals.planCents)}</td><td className="number">{formatCents(report.totals.actualCents)}</td><td className={`number ${tone(report.totals.varianceCents)}`}>{signedMoney(report.totals.varianceCents)}</td><td className={`number ${tone(report.totals.varianceCents)}`}>{formatBasisPoints(report.totals.varianceBasisPoints)}</td></tr></tfoot>
                  </table>
                </div>
              </section>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

function signedMoney(value: number) {
  return `${value > 0 ? "+" : ""}${formatCents(value)}`;
}
function tone(value: number) {
  return value > 0 ? "variance-positive" : value < 0 ? "variance-negative" : "variance-neutral";
}

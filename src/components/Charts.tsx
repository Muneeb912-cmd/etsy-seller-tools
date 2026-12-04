"use client";

import { useCallback, useState, type PointerEvent, type FocusEvent } from "react";
import type { Counted, HistogramBin } from "@/lib/analysis";
import { moneyShort, money, niceMax } from "./format";

/* Tooltip: one floating readout, driven by pointer or keyboard focus. Text only (React escapes it). */
interface TipState {
  x: number;
  y: number;
  value: string;
  label: string;
  detail?: string;
}

function useTooltip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const onMove = useCallback(
    (t: Omit<TipState, "x" | "y">) => (e: PointerEvent<HTMLElement>) =>
      setTip({ ...t, x: Math.min(e.clientX + 14, window.innerWidth - 300), y: e.clientY + 14 }),
    [],
  );
  const onFocus = useCallback(
    (t: Omit<TipState, "x" | "y">) => (e: FocusEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ ...t, x: Math.min(r.left + 20, window.innerWidth - 300), y: r.bottom + 6 });
    },
    [],
  );
  const hide = useCallback(() => setTip(null), []);
  const node = tip ? (
    <div className="tooltip" role="status" style={{ left: tip.x, top: tip.y }}>
      <strong>{tip.value}</strong>
      <span>
        <span className="key" />
        {tip.label}
      </span>
      {tip.detail ? <div className="sub">{tip.detail}</div> : null}
    </div>
  ) : null;
  return { onMove, onFocus, hide, node };
}

const BAR_GUTTER = 56; // px reserved at the right of a bar track for the end label

export function BarChart({
  title,
  subtitle,
  rows,
  unit = "listings",
  emptyText = "Nothing to show for this search.",
  maxRows = 12,
}: {
  title: string;
  subtitle?: string;
  rows: Counted[];
  unit?: string;
  emptyText?: string;
  /** Bars drawn; the table view always lists every row. */
  maxRows?: number;
}) {
  const tt = useTooltip();
  const shown = rows.slice(0, maxRows);
  const max = Math.max(1, ...shown.map((r) => r.count));
  return (
    <section className="card" aria-label={title}>
      <div className="chart-head">
        <h2>{title}</h2>
        {subtitle ? <p className="sub">{subtitle}</p> : null}
      </div>
      {rows.length === 0 ? (
        <p className="empty">{emptyText}</p>
      ) : (
        <>
          <ul className="bars">
            {shown.map((r) => {
              const ratio = r.count / max;
              const tip = { value: `${r.count} ${unit}`, label: r.term, detail: `${r.pct}% of analyzed listings` };
              return (
                <li
                  key={r.term}
                  className="bar-row"
                  tabIndex={0}
                  aria-label={`${r.term}: ${r.count} ${unit}, ${r.pct}%`}
                  onPointerMove={tt.onMove(tip)}
                  onPointerLeave={tt.hide}
                  onFocus={tt.onFocus(tip)}
                  onBlur={tt.hide}
                >
                  <span className="bar-label" title={r.term}>
                    {r.term}
                  </span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `calc((100% - ${BAR_GUTTER}px) * ${ratio})` }} />
                    <span className="bar-value" style={{ left: `calc((100% - ${BAR_GUTTER}px) * ${ratio} + 8px)` }}>
                      {r.count}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          <details className="tableview">
            <summary>{rows.length > shown.length ? `Show all ${rows.length} as table` : "Show as table"}</summary>
            <table>
              <thead>
                <tr>
                  <th>Term</th>
                  <th className="num">Listings</th>
                  <th className="num">Share</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.term}>
                    <td>{r.term}</td>
                    <td className="num">{r.count}</td>
                    <td className="num">{r.pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      {tt.node}
    </section>
  );
}

export function PriceHistogram({
  bins,
  currency,
  total,
}: {
  bins: HistogramBin[];
  currency: string | null;
  total: number;
}) {
  const tt = useTooltip();
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const yMax = niceMax(maxCount);
  const tallest = bins.findIndex((b) => b.count === maxCount);
  const range = (b: HistogramBin) =>
    b.open ? `${money(b.from, currency)} and up` : `${money(b.from, currency)} – ${money(b.to, currency)}`;

  return (
    <section className="card" aria-label="Price distribution">
      <div className="chart-head">
        <h2>Price distribution</h2>
        <p className="sub">How many listings sit in each price band{currency ? ` (${currency})` : ""}.</p>
      </div>
      {bins.length === 0 ? (
        <p className="empty">No priced listings to chart.</p>
      ) : (
        <>
          <div className="hist">
            <div className="hist-y" aria-hidden="true">
              {[0, 0.5, 1].map((f) => (
                <span key={f} style={{ bottom: `${f * 100}%` }}>
                  {Math.round(yMax * f)}
                </span>
              ))}
            </div>
            <div className="hist-plot">
              {[0.5, 1].map((f) => (
                <div key={f} className="hist-grid" style={{ bottom: `${f * 100}%` }} aria-hidden="true" />
              ))}
              <div className="hist-cols">
                {bins.map((b, i) => {
                  const tip = {
                    value: `${b.count} listings`,
                    label: range(b),
                    detail: `${Math.round((b.count / Math.max(1, total)) * 1000) / 10}% of priced listings`,
                  };
                  return (
                    <div
                      key={b.from}
                      className="hist-band"
                      tabIndex={0}
                      aria-label={`${range(b)}: ${b.count} listings`}
                      onPointerMove={tt.onMove(tip)}
                      onPointerLeave={tt.hide}
                      onFocus={tt.onFocus(tip)}
                      onBlur={tt.hide}
                    >
                      <div className="hist-col" style={{ height: `${(b.count / yMax) * 100}%` }}>
                        {i === tallest && b.count > 0 ? <span className="hist-cap">{b.count}</span> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="hist-x" aria-hidden="true">
              {bins.map((b) => (
                <span key={b.from}>{moneyShort(b.from, currency)}</span>
              ))}
            </div>
          </div>
          <details className="tableview">
            <summary>Show as table</summary>
            <table>
              <thead>
                <tr>
                  <th>Price band</th>
                  <th className="num">Listings</th>
                </tr>
              </thead>
              <tbody>
                {bins.map((b) => (
                  <tr key={b.from}>
                    <td>{range(b)}</td>
                    <td className="num">{b.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      {tt.node}
    </section>
  );
}

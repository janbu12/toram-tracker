import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatNumber, formatSpina } from '@toram/core';
import type { OrderStatus, RevenuePoint } from '@toram/core';

interface OrderStatusValue {
  key: OrderStatus;
  name: string;
  value: number;
}

interface DashboardChartsProps {
  orderStatuses: OrderStatusValue[];
  revenueByItem: RevenuePoint[];
}

const STATUS_COLORS: Record<OrderStatus, string> = {
  antre: 'var(--color-text-subtle)',
  farming: 'var(--color-info)',
  siap_kirim: 'var(--color-primary)',
  sebagian_terkirim: 'var(--color-warning)',
  selesai: 'var(--color-violet)',
  batal: 'var(--color-error)',
};

const currencyTooltip = (value: unknown) => formatSpina(Number(value));
const shortNumber = (value: number): string =>
  new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const shortLabel = (label: string): string => (label.length > 14 ? `${label.slice(0, 13)}…` : label);

export function DashboardCharts({ orderStatuses, revenueByItem }: DashboardChartsProps) {
  const totalOrders = orderStatuses.reduce((sum, row) => sum + row.value, 0);

  return (
    <div className="dashboard-insights-grid">
      <section className="card dashboard-chart-card" aria-labelledby="order-status-heading">
        <div>
          <h2 className="card-title" id="order-status-heading">Status pesanan</h2>
          <div className="card-sub">Jumlah pesanan aktif dan selesai, tidak termasuk yang dibatalkan.</div>
        </div>
        {totalOrders === 0 ? (
          <div className="chart-empty">Belum ada data pesanan.</div>
        ) : (
          <div className="status-chart-layout">
            <div className="status-donut">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={orderStatuses}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="62%"
                    outerRadius="88%"
                    paddingAngle={2}
                    stroke="var(--surface)"
                    strokeWidth={2}
                  >
                    {orderStatuses.map((row) => (
                      <Cell key={row.key} fill={STATUS_COLORS[row.key]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value, name) => [formatNumber(Number(value), { integer: true }), name]}
                    contentStyle={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', borderRadius: 6 }}
                    itemStyle={{ color: 'var(--ink)' }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="status-donut-center" aria-hidden="true">
                <strong className="numeric">{formatNumber(totalOrders, { integer: true })}</strong>
                <span>pesanan</span>
              </div>
            </div>
            <ul className="chart-legend" aria-label="Rincian status pesanan">
              {orderStatuses.map((row) => (
                <li key={row.key}>
                  <span className="chart-legend-dot" style={{ backgroundColor: STATUS_COLORS[row.key] }} />
                  <span className="chart-legend-name">{row.name}</span>
                  <strong className="numeric">{formatNumber(row.value, { integer: true })}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="card dashboard-chart-card" aria-labelledby="item-revenue-heading">
        <div>
          <h2 className="card-title" id="item-revenue-heading">Pendapatan per item</h2>
          <div className="card-sub">Item dengan pendapatan lunas tertinggi pada rentang terpilih.</div>
        </div>
        {revenueByItem.length === 0 ? (
          <div className="chart-empty">Belum ada pelunasan pada rentang ini.</div>
        ) : (
          <div className="item-revenue-chart" data-testid="item-revenue-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={revenueByItem}
                layout="vertical"
                margin={{ top: 6, right: 12, bottom: 4, left: 0 }}
              >
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 4" horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={shortNumber}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={72}
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  tickFormatter={shortLabel}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={112}
                />
                <Tooltip
                  labelFormatter={(_, payload) => String(payload?.[0]?.payload?.title ?? '')}
                  formatter={currencyTooltip}
                  contentStyle={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', borderRadius: 6 }}
                  itemStyle={{ color: 'var(--ink)' }}
                />
                <Bar dataKey="value" name="Pendapatan" fill="var(--color-primary)" radius={[0, 4, 4, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </div>
  );
}

export function RevenueTrendChart({ points }: { points: RevenuePoint[] }) {
  return (
    <div className="revenue-chart" data-testid="revenue-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 4" vertical={false} />
          <XAxis
            dataKey="label"
            interval="preserveStartEnd"
            tick={{ fill: 'var(--muted)', fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: 'var(--border)' }}
            minTickGap={12}
          />
          <YAxis
            tickFormatter={shortNumber}
            tick={{ fill: 'var(--muted)', fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={56}
          />
          <Tooltip
            labelFormatter={(_, payload) => String(payload?.[0]?.payload?.title ?? '')}
            formatter={currencyTooltip}
            contentStyle={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', borderRadius: 6 }}
            itemStyle={{ color: 'var(--ink)' }}
          />
          <Line
            type="monotone"
            dataKey="value"
            name="Pendapatan"
            stroke="var(--color-primary)"
            strokeWidth={3}
            dot={{ r: 3, fill: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 6 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

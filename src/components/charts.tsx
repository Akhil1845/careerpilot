"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const AXIS = { fontSize: 11, fill: "#64748b" };
const GRID = "#e2e8f0";
const PALETTE = ["#4f46e5", "#818cf8", "#a5b4fc", "#c7d2fe", "#16a34a", "#d97706", "#94a3b8"];

const tooltipStyle = {
  contentStyle: { borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12, boxShadow: "0 12px 32px -18px rgba(16,24,40,0.35)" },
  labelStyle: { color: "#111827", fontWeight: 600 },
};

export function ChartBars({ data, xKey, yKey, height = 210, color = "#4f46e5" }: { data: Record<string, unknown>[]; xKey: string; yKey: string; height?: number; color?: string }) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
          <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} interval={0} angle={-12} textAnchor="end" height={48} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...tooltipStyle} cursor={{ fill: "rgba(79,70,229,0.06)" }} />
          <Bar dataKey={yKey} fill={color} radius={[8, 8, 0, 0]} maxBarSize={44} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ChartArea({ data, xKey, yKey, height = 200, color = "#4f46e5" }: { data: Record<string, unknown>[]; xKey: string; yKey: string; height?: number; color?: string }) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <defs>
            <linearGradient id={`cp-grad-${yKey}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
          <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...tooltipStyle} />
          <Area type="monotone" dataKey={yKey} stroke={color} strokeWidth={2} fill={`url(#cp-grad-${yKey})`} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ChartPie({ data, nameKey, valueKey, height = 220 }: { data: Record<string, unknown>[]; nameKey: string; valueKey: string; height?: number }) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={data} dataKey={valueKey} nameKey={nameKey} innerRadius={52} outerRadius={82} paddingAngle={3} stroke="#fff" strokeWidth={2}>
            {data.map((_, i) => (
              <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
            ))}
          </Pie>
          <Tooltip {...tooltipStyle} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function LegendList({ data, nameKey, valueKey }: { data: Record<string, unknown>[]; nameKey: string; valueKey: string }) {
  return (
    <ul className="mt-3 space-y-1.5">
      {data.map((row, i) => (
        <li key={i} className="flex items-center justify-between gap-3 text-[12.5px] text-slate-600">
          <span className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />
            {String(row[nameKey])}
          </span>
          <span className="font-medium text-ink">{String(row[valueKey])}</span>
        </li>
      ))}
    </ul>
  );
}

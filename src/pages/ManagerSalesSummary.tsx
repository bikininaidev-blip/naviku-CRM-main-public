import { useState } from "react";
import { CRMLayout } from "@/components/layout/CRMLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useSalesSummary } from "@/hooks/useSalesSummary";
import { formatCurrency } from "@/lib/constants";
import { Skeleton } from "@/components/ui/skeleton";
import { Download, TrendingUp, DollarSign, Target, Percent } from "lucide-react";
import { toast } from "sonner";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
} from "recharts";

const COLORS = ["#0088FE", "#00C49F", "#FFBB28", "#FF8042", "#8884D8"];

// ✅ Responsive grid that auto-wraps based on available width (no rigid 6 columns)
const KPI_GRID_CLASS =
  "grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]";

export default function ManagerSalesSummary() {
  const [dateRange, setDateRange] = useState<{ start?: Date; end?: Date }>({});
  const { data: metrics, isLoading } = useSalesSummary(dateRange.start, dateRange.end);

  const exportCSV = () => {
    if (!metrics) return;

    const csvData = [
      ["Sales Summary Report"],
      [""],
      ["Metric", "Value"],
      ["Total Revenue", formatCurrency(metrics.totalRevenue, "IDR")],
      ["Total Margin", formatCurrency(metrics.totalMargin, "IDR")],
      ["Margin Percentage", `${(metrics.marginPercentage ?? 0).toFixed(1)}%`],
      ["Deals Closed", metrics.dealsClosed.toString()],
      [
        "Target Achievement",
        metrics.targetAchievement == null ? "—" : `${metrics.targetAchievement.toFixed(1)}%`,
      ],
      ["Average Deal Size", formatCurrency(metrics.averageDealSize, "IDR")],
      ["Conversion Rate", `${(metrics.conversionRate ?? 0).toFixed(1)}%`],
      [""],
      ["Top Performers"],
      ["Name", "Revenue", "Margin", "Deals"],
      ...metrics.topPerformers.map((p) => [
        p.name,
        formatCurrency(p.revenue, "IDR"),
        formatCurrency(p.margin, "IDR"),
        p.deals.toString(),
      ]),
    ];

    const csv = csvData.map((row) => row.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sales-summary-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    toast.success("CSV exported successfully");
  };

  const exportPDF = () => {
    toast.info("PDF export coming soon");
  };

  if (isLoading) {
    return (
      <CRMLayout>
        <div className="space-y-6">
          <Skeleton className="h-10 w-64" />
          <div className={KPI_GRID_CLASS}>
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
        </div>
      </CRMLayout>
    );
  }

  return (
    <CRMLayout>
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-3xl font-bold">Team Sales Summary</h1>

          <div className="flex flex-wrap gap-2">
            {/* {"IMPORTANT NOTICE" export csv will be implemented later when need arise - Jourast 21-12-2025} */}
            {/* <Button variant="outline" onClick={exportCSV}>
              <Download className="h-4 w-4 mr-2" />
              Export CSV
            </Button> */}
            {/* <Button variant="outline" onClick={exportPDF}>
              <Download className="h-4 w-4 mr-2" />
              Export PDF
            </Button> */}
          </div>
        </div>

        {/* KPI Cards (auto-fit grid + min-w-0 to prevent overflow pushing layout) */}
        <div className={KPI_GRID_CLASS}>
          <Card className="min-w-0">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Revenue</CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="min-w-0">
              <div className="text-2xl font-bold break-words">
                {formatCurrency(metrics?.totalRevenue || 0, "IDR")}
              </div>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Margin</CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="min-w-0">
              <div className="text-2xl font-bold break-words">
                {formatCurrency(metrics?.totalMargin || 0, "IDR")}
              </div>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Margin %</CardTitle>
              <Percent className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="min-w-0">
              <div className="text-2xl font-bold break-words">
                {(metrics?.marginPercentage ?? 0).toFixed(1)}%
              </div>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Deals Closed</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="min-w-0">
              <div className="text-2xl font-bold break-words">{metrics?.dealsClosed || 0}</div>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Target Achievement</CardTitle>
              <Target className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="min-w-0">
              <div className="text-2xl font-bold break-words">
                {metrics?.targetAchievement == null
                  ? "—"
                  : `${metrics.targetAchievement.toFixed(1)}%`}
              </div>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Avg Deal Size</CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="min-w-0">
              <div className="text-2xl font-bold break-words">
                {formatCurrency(metrics?.averageDealSize || 0, "IDR")}
              </div>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Conversion Rate</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="min-w-0">
              <div className="text-2xl font-bold break-words">
                {(metrics?.conversionRate ?? 0).toFixed(1)}%
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {/* Revenue and Margin Trend */}
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Revenue & Margin Trend</CardTitle>
            </CardHeader>
            <CardContent className="min-w-0">
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={metrics?.revenueByMonth || []}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" />
                  <YAxis />
                  <Tooltip />
                  <Line type="monotone" dataKey="revenue" stroke="#8884d8" name="Revenue" />
                  <Line type="monotone" dataKey="margin" stroke="#82ca9d" name="Margin" />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Pipeline by Stage */}
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Pipeline by Stage</CardTitle>
            </CardHeader>
            <CardContent className="min-w-0">
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie
                    data={metrics?.pipelineByStage || []}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={(entry) => entry.stage}
                    outerRadius={80}
                    fill="#8884d8"
                    dataKey="value"
                  >
                    {metrics?.pipelineByStage?.map((_, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>

        {/* Top Performers */}
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Top Performers (Revenue & Margin)</CardTitle>
          </CardHeader>
          <CardContent className="min-w-0">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={metrics?.topPerformers || []}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Bar dataKey="revenue" fill="#8884d8" name="Revenue" />
                <Bar dataKey="margin" fill="#82ca9d" name="Margin" />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </CRMLayout>
  );
}


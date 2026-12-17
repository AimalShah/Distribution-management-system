import { useState, useMemo, useEffect } from "react";
import type { DateRange } from "react-day-picker";
import { AlertCircle, RefreshCw } from "lucide-react";
import {
  Button,
  DateRangePicker,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@dms/ui";
import { SalesReportTab } from "../components/reports/SalesReportTab";
import { PurchaseReportTab } from "../components/reports/PurchaseReportTab";
import { InventoryReportTab } from "../components/reports/InventoryReportTab";
import { BrandReportTab } from "../components/reports/BrandReportTab";
import { AgingReportTab } from "../components/reports/AgingReportTab";
import { ListPageHeader } from "../components/list/ListPageHeader";
import { fetcher, failureMessage } from "../lib/api";
import useSWR from "swr";

export default function ReportsPage() {
  const [period, setPeriod] = useState<string>("monthly");
  const [selectedBrandId, setSelectedBrandId] = useState<string>("");

  const {
    data: brandsData,
    error: brandsError,
    mutate: mutateBrands,
  } = useSWR<{ data: Array<{ id: string; name: string }> }>(
    "/brands?pageSize=100",
    fetcher
  );

  const brands = brandsData?.data ?? [];

  const [dateRange, setDateRange] = useState<DateRange | undefined>(() => {
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth(), 1);

    return { from: start, to: end };
  });

  useEffect(() => {
    const now = new Date();
    let start: Date;
    const end = new Date();

    switch (period) {
      case "daily":
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case "weekly":
        start = new Date();
        start.setDate(now.getDate() - 7);
        break;
      case "monthly":
        start = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case "yearly":
        start = new Date(now.getFullYear(), 0, 1);
        break;
      case "custom":
        return;
      default:
        start = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    setDateRange({ from: start, to: end });
  }, [period]);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();

    if (dateRange?.from) {
      params.set("startDate", dateRange.from.toISOString());
    }

    if (dateRange?.to) {
      params.set("endDate", dateRange.to.toISOString());
    }

    if (selectedBrandId) {
      params.set("brandId", selectedBrandId);
    }

    return params.toString();
  }, [dateRange, selectedBrandId]);

  return (
    <div className="space-y-5 animate-slideInUp">
      {/* Invenza Breadcrumb & Action Header */}
      <ListPageHeader
        breadcrumb={
          <>
            <span className="hover:text-primary transition-colors cursor-pointer">
              Dashboard
            </span>
            <span>/</span>
            <span className="text-muted-foreground">Analytics</span>
            <span>/</span>
            <span className="text-foreground font-semibold">Reports</span>
          </>
        }
        title="Reports &amp; Analytics"
        subtitle="Audit sales revenue, procurement spend, and warehouse stock balances"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (dateRange) {
                setDateRange({ ...dateRange });
              }
            }}
            className="btn-secondary h-9 rounded-md cursor-pointer"
          >
            <RefreshCw className="size-3.5 mr-2" />
            Refresh
          </Button>
        }
      />

      {/* Date & Brand Filters Card */}
      <div className="card p-4 flex flex-wrap items-center justify-between gap-3 bg-card border-border">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground mr-1">Time Horizon:</span>
          <Select
            value={period}
            onValueChange={(val) => {
              setPeriod(val);
            }}
          >
            <SelectTrigger className="w-[140px] h-9 text-xs rounded-lg bg-background">
              <SelectValue placeholder="Period" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="daily">Daily</SelectItem>
              <SelectItem value="weekly">Weekly</SelectItem>
              <SelectItem value="monthly">Monthly</SelectItem>
              <SelectItem value="yearly">Yearly</SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>

          <DateRangePicker
            value={dateRange}
            onChange={(newRange) => {
              setDateRange(newRange);

              if (period !== "custom") {
                setPeriod("custom");
              }
            }}
            className="h-9 text-xs rounded-lg"
          />

          <span className="text-xs font-medium text-muted-foreground ml-3 mr-1">Brand:</span>
          {brandsError ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive"
            >
              <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {failureMessage(brandsError, "Failed to load brands")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void mutateBrands()}
                className="h-6 px-2 text-xs"
              >
                Retry
              </Button>
            </div>
          ) : (
            <Select
              value={selectedBrandId || "all"}
              onValueChange={(val) => {
                setSelectedBrandId(val === "all" ? "" : val);
              }}
            >
              <SelectTrigger
                data-testid="brand-filter-select"
                className="w-[160px] h-9 text-xs rounded-lg bg-background"
              >
                <SelectValue placeholder="All Brands" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Brands</SelectItem>
                {brands.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {/* Reports Tabs */}
      <Tabs defaultValue="salesReport" className="space-y-6">
        <TabsList className="bg-muted/40 p-1 rounded-xl">
          <TabsTrigger value="salesReport" className="rounded-lg text-xs font-medium px-4">Sales Report</TabsTrigger>
          <TabsTrigger value="purchaseReport" className="rounded-lg text-xs font-medium px-4">Purchase Report</TabsTrigger>
          <TabsTrigger value="inventoryReport" className="rounded-lg text-xs font-medium px-4">Inventory Report</TabsTrigger>
          <TabsTrigger value="brandReport" className="rounded-lg text-xs font-medium px-4">Brand Report</TabsTrigger>
          <TabsTrigger value="agingReport" className="rounded-lg text-xs font-medium px-4">Aging Report</TabsTrigger>
        </TabsList>

        <TabsContent value="salesReport">
          <SalesReportTab queryString={queryString} />
        </TabsContent>

        <TabsContent value="purchaseReport">
          <PurchaseReportTab queryString={queryString} />
        </TabsContent>

        <TabsContent value="inventoryReport">
          <InventoryReportTab queryString={queryString} />
        </TabsContent>

        <TabsContent value="brandReport">
          <BrandReportTab queryString={queryString} />
        </TabsContent>

        <TabsContent value="agingReport">
          <AgingReportTab queryString={queryString} />
        </TabsContent>
      </Tabs>
    </div>
  );
}


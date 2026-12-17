import { useState, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import useSWR from "swr";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Download,
  Edit,
  Filter,
  Layers,
  MoreHorizontal,
  Package,
  PackageCheck,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { invalidateDomains } from "../lib/mutation";
import { exportProductsCSV } from "../lib/csv";
import {
  Badge,
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@dms/ui";
import { api, failureMessage, fetcher } from "../lib/api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { formatMoney } from "../lib/format";
import { PageHead } from "../components/list/PageHead";
import { ListTablePanel } from "../components/list/ListTablePanel";
import { StatChip } from "../components/list/StatChip";

export interface ProductItem {
  id: string;
  name: string;
  productCode: string;
  unit: string;
  unitCost: number;
  unitPrice: number;
  retailPrice?: number;
  wholesalePrice?: number;
  isActive: boolean;
  categoryId?: string | null;
  brandId?: string | null;
  category?: { id: string; name: string } | null;
  brand?: { id: string; name: string } | null;
}

export default function ProductList() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [brandFilter, setBrandFilter] = useState<string>("all");

  // Query params
  const queryString = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });

    if (search.trim()) {
      params.set("search", search.trim());
    }

    if (statusFilter === "active") {
      params.set("isActive", "true");
    } else if (statusFilter === "inactive") {
      params.set("isActive", "false");
    }

    if (brandFilter && brandFilter !== "all") {
      params.set("brandId", brandFilter);
    }

    if (categoryFilter && categoryFilter !== "all") {
      params.set("categoryId", categoryFilter);
    }

    return params.toString();
  }, [page, pageSize, search, statusFilter, brandFilter, categoryFilter]);

  const { data, error, isLoading, mutate } = useSWR(
    `/products?${queryString}`,
    fetcher
  );

  // Categories list for filter dropdown
  const { data: categoriesData } = useSWR("/categories?page=1&pageSize=100", fetcher);
  const categories: { id: string; name: string }[] = categoriesData?.data ?? [];

  // Brands list for filter dropdown
  const { data: brandsData } = useSWR("/brands?page=1&pageSize=100", fetcher);
  const brands: { id: string; name: string }[] = brandsData?.data ?? [];

  const productList: ProductItem[] = data?.data ?? [];

  const totalProducts = data?.total ?? 0;
  const activeProducts = (data?.data ?? []).filter((p: ProductItem) => p.isActive).length;

  const [confirmTarget, setConfirmTarget] = useState<{ id: string; label: string } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const handleDelete = async () => {
    if (!confirmTarget) return;
    const target = confirmTarget;
    setConfirmBusy(true);

    try {
      await mutate(
        async () => {
          await api.delete(`/products/${target.id}`);
          invalidateDomains("products");

          return data;
        },
        {
          optimisticData: (current: any) => {
            if (!current?.data) return current;

            return {
              ...current,
              data: current.data.filter((p: ProductItem) => p.id !== target.id),
              total: Math.max(0, (current.total ?? 1) - 1),
            };
          },
          rollbackOnError: true,
          revalidate: true,
        }
      );
      toast.success("Product deleted successfully");
      setConfirmTarget(null);
    } catch (err: any) {
      toast.error(failureMessage(err, "Failed to delete product"));
    } finally {
      setConfirmBusy(false);
    }
  };

  const columns = useMemo<ColumnDef<ProductItem, any>[]>(
    () => [
      {
        accessorKey: "productCode",
        header: "Code",
        cell: ({ row }) => (
          <span className="font-mono text-sm font-medium text-foreground">
            {row.original.productCode}
          </span>
        ),
      },
      {
        accessorKey: "name",
        header: "Name",
        cell: ({ row }) => {
          const name = row.original.name;

          return (
            <div className="flex items-center gap-3">
              <div>
                <span className="font-semibold text-foreground block">
                  {name}
                </span>
                <span className="text-xs text-muted-foreground font-mono">
                  {row.original.productCode}
                </span>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "category.name",
        header: "Category",
        cell: ({ row }) => (
          <span className="text-xs font-medium text-muted-foreground bg-slate-100 dark:bg-slate-800/80 px-2 py-1 rounded-md">
            {row.original.category?.name || "—"}
          </span>
        ),
      },
      {
        accessorKey: "brand.name",
        header: "Brand",
        cell: ({ row }) => row.original.brand?.name || "—",
      },
      {
        accessorKey: "unit",
        header: "Unit",
        cell: ({ row }) => (
          <span className="uppercase text-xs text-muted-foreground font-semibold">
            {row.original.unit}
          </span>
        ),
      },
      {
        accessorKey: "unitCost",
        header: "Cost",
        cell: ({ row }) => (
          <div className="text-right font-mono text-xs tabular-nums text-muted-foreground">
            {formatMoney(row.original.unitCost)}
          </div>
        ),
      },
      {
        accessorKey: "retailPrice",
        header: "Retail Price",
        cell: ({ row }) => (
          <div className="text-right font-mono text-xs font-semibold tabular-nums text-foreground">
            {formatMoney(row.original.retailPrice ?? row.original.unitPrice)}
          </div>
        ),
      },
      {
        accessorKey: "wholesalePrice",
        header: "Wholesale Price",
        cell: ({ row }) => (
          <div className="text-right font-mono text-xs tabular-nums text-muted-foreground">
            {formatMoney(row.original.wholesalePrice ?? row.original.unitPrice)}
          </div>
        ),
      },
      {
        accessorKey: "isActive",
        header: "Status",
        cell: ({ row }) => (
          <Badge
            variant={row.original.isActive ? "default" : "secondary"}
            className={
              row.original.isActive
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                : "text-muted-foreground"
            }
          >
            {row.original.isActive ? "Active" : "Inactive"}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "Actions",
        cell: ({ row }) => {
          const product = row.original;

          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-8 p-0 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">
                  <span className="sr-only">Open menu</span>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem
                  onClick={() => navigate(`/products/${product.id}/edit`)}
                  className="cursor-pointer font-medium"
                >
                  <Edit className="size-4 mr-2 text-primary" />
                  Edit Product
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setConfirmTarget({ id: product.id, label: product.name })}
                  className="cursor-pointer text-destructive focus:text-destructive font-medium"
                >
                  <Trash2 className="size-4 mr-2" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [navigate]
  );

  const visibleColumns = useMemo(
    () => columns.filter((col: any) => col.header !== "Code"),
    [columns]
  );

  return (
    <div className="space-y-5 animate-slideInUp">
      {/* Operational Breadcrumb & Action Header */}
      <PageHead
        title="Product Catalog"
        subtitle="Manage inventory catalog items, pricing, SKUs, and stock visibility"
        breadcrumb={
          <>
            <Link to="/" className="hover:text-amber-600 transition-colors">Dashboard</Link>
            <span>/</span>
            <span className="text-stone-400">Stock &amp; Catalog</span>
          </>
        }
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportProductsCSV(data?.data || [])}
              disabled={isLoading || !data?.data?.length}
              className="h-8"
              data-testid="btn-export-products-csv"
            >
              <Download className="h-3.5 w-3.5 mr-1" />
              Export CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => mutate()}
              disabled={isLoading}
              className="h-8"
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
              Refresh
            </Button>
            <Link to="/products/new">
              <Button size="sm" className="h-8 bg-amber-500 hover:bg-amber-600 text-stone-900">
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Product
              </Button>
            </Link>
          </>
        }
      />

      {/* Operational KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
        <StatChip
          label="Total Products"
          value={isLoading ? "—" : totalProducts}
          sublabel="Catalog items"
          icon={<Package className="size-5" />}
          accent="blue"
        />
        <StatChip
          label="Active"
          value={isLoading ? "—" : activeProducts}
          sublabel="Available for sale"
          icon={<PackageCheck className="size-5" />}
          accent="green"
        />
        <StatChip
          label="Categories"
          value={isLoading ? "—" : categories.length}
          sublabel="Organized categories"
          icon={<Layers className="size-5" />}
          accent="amber"
        />
      </div>

      {/* Filter and Table Card */}
      <ListTablePanel
        isLoading={isLoading}
        isEmpty={productList.length === 0}
        error={error}
        onRetry={() => void mutate()}
        search={{
          value: search,
          onChange: (value) => {
            setSearch(value);
            setPage(1);
          },
          placeholder: "Search products by code or name...",
        }}
        filters={
          <>
            <Select
              value={statusFilter}
              onValueChange={(val) => {
                setStatusFilter(val);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-[120px] h-9 text-xs rounded-lg bg-background">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={categoryFilter}
              onValueChange={(val) => {
                setCategoryFilter(val);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-[140px] h-9 text-xs rounded-lg bg-background">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={brandFilter}
              onValueChange={(val) => {
                setBrandFilter(val);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-[140px] h-9 text-xs rounded-lg bg-background" data-testid="brand-filter">
                <SelectValue placeholder="Brand" />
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
          </>
        }
        skeleton={
          <div className="space-y-3 py-4">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        }
        table={
          <DataTable
            columns={visibleColumns}
            data={productList}
            pageCount={data?.pageCount ?? 1}
            pageIndex={page - 1}
            pageSize={pageSize}
            onPaginationChange={(nextPage) => setPage(nextPage + 1)}
          />
        }
        empty={
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-14 h-14 rounded-lg bg-muted/40 flex items-center justify-center mb-4">
              <Package className="size-7 text-muted-foreground" />
            </div>
            <h3 className="text-base font-semibold text-foreground">No products found</h3>
            <p className="text-xs text-muted-foreground max-w-sm mt-1 mb-4">
              {search || statusFilter !== "all" || categoryFilter !== "all"
                ? "Try adjusting your search query or filter options."
                : "Get started by creating your first product in the catalog."}
            </p>
            {!search && statusFilter === "all" && categoryFilter === "all" && (
              <Link to="/products/new">
                <Button size="sm" className="h-9 rounded-md bg-amber-500 hover:bg-amber-600 text-stone-900">
                  <Plus className="size-4 mr-2" />
                  Add Your First Product
                </Button>
              </Link>
            )}
          </div>
        }
      />
      <ConfirmDialog
        open={confirmTarget !== null}
        title={`Delete product "${confirmTarget?.label ?? ""}"?`}
        description="The product will be removed from the catalogue. Sales history that references it is kept."
        confirmLabel="Delete product"
        destructive
        busy={confirmBusy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}

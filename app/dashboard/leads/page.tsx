"use client";

import { Fragment, Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Edit, Plus, Trash2, Search, SlidersHorizontal, View, Phone, Mail, MapPin, X } from "lucide-react";
import { PAGE_LABEL, PAGE_URL_LABEL, leadPage } from "@/utils/leadPage";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Pagination } from "@/components/common/Pagination";
import { Button } from "@/components/ui/button";
import { MultiSelectFilter } from "@/components/common/MultiSelectFilter";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { Lead } from "@/app/types/lead";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import EditLeadForm from "@/components/common/EditLeadForm";
import ViewLead from "@/components/common/ViewLead";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import AddLeadForm from "@/components/common/AddLead";
import { usePermissions } from "@/components/common/PermissionsProvider";
import { PERMISSIONS } from "@/app/lib/constants/permissions";
import {
  LEAD_OUTCOMES,
  leadStatusChoices,
  LEAD_STATUS_CLASS,
  LEAD_STATUS_LABEL,
  type LeadStatus,
} from "@/app/lib/constants/leadStatus";


interface SourceOption {
  source: string;
  count: number;
}

/** First form answer as the lead's topic, and the remaining answers as "Label: value" (the page has its own badge). */
function splitFormData(formData: Lead["formData"]) {
  const entries = Object.entries(formData ?? {}).filter(
    ([k, v]) => String(v ?? "").trim() !== "" && k !== PAGE_LABEL && k !== PAGE_URL_LABEL,
  );
  const [first, ...rest] = entries;
  return {
    topic: first ? String(first[1]) : "",
    topicLabel: first ? first[0] : "",
    details: rest.map(([k, v]) => `${k}: ${v}`),
  };
}

interface PaginationInfo {
  currentPage: number;
  totalPages: number;
  totalCount: number;
  limit: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

// useSearchParams needs a Suspense boundary to prerender.
export default function LeadsPage() {
  return (
    <Suspense fallback={null}>
      <LeadsPageContent />
    </Suspense>
  );
}

function LeadsPageContent() {
  const router = useRouter();
  // Set when arriving from Page performance: only leads sent from this website path.
  const pagePath = useSearchParams().get("pagePath")?.trim() ?? "";
  // leads.view opens this page; changing, adding or deleting needs leads.manage.
  const { can } = usePermissions();
  const canManage = can(PERMISSIONS.LEADS_MANAGE);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [filteredLeads, setFilteredLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  // Filters pick several values; an empty list means "All".
  const [status, setStatus] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [sources, setSources] = useState<SourceOption[]>([]);
  // Website page the lead was sent from ("Home page", "Service page: SEO").
  const [pageFilter, setPageFilter] = useState<string[]>([]);
  const [pages, setPages] = useState<{ page: string; count: number }[]>([]);
  // The inputs above are drafts; the list is only fetched with these, set by Apply.
  const [applied, setApplied] = useState({
    status: [] as string[],
    source: [] as string[],
    page: [] as string[],
    search: "",
  });
  const sameValues = (a: string[], b: string[]) => a.length === b.length && a.every((v) => b.includes(v));
  const draftChanged =
    !sameValues(status, applied.status) ||
    !sameValues(sourceFilter, applied.source) ||
    !sameValues(pageFilter, applied.page) ||
    search.trim() !== applied.search;
  const hasActiveFilters =
    !!applied.search || !!pagePath || applied.status.length > 0 || applied.source.length > 0 || applied.page.length > 0;
  const applyFilters = () => {
    const next = { status, source: sourceFilter, page: pageFilter, search: search.trim() };
    // Re-applying the same filters still refreshes the list.
    if (!draftChanged) fetchLeads(1);
    else setApplied(next);
  };
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [pagination, setPagination] = useState<PaginationInfo>({
    currentPage: 1,
    totalPages: 1,
    totalCount: 0,
    limit: 10,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [editLead, setEditLead] = useState<Lead | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [viewLead, setViewLead] = useState<Lead | null>(null);
  const [showAddDialog, setShowAddDialog] = useState(false);


  const fetchLeads = async (page: number = 1) => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        page: page.toString(),
        limit: "10",
      });
      
      applied.status.forEach((s) => params.append("status", s));
      applied.source.forEach((s) => params.append("source", s));
      applied.page.forEach((p) => params.append("leadPage", p));
      if (pagePath) {
        params.append("pagePath", pagePath);
      }
      // Searched on the server, across every lead (not only this page).
      if (applied.search) {
        params.append("search", applied.search);
      }

      const res = await fetch(`/api/lead?${params.toString()}`);
      const data = await res.json();

      if (data.success && data.leads) {
        setLeads(data.leads);
        setFilteredLeads(data.leads);
        if (data.pagination) {
          setPagination(data.pagination);
        }
        if (Array.isArray(data.sources)) {
          setSources(data.sources);
        }
        if (Array.isArray(data.pages)) {
          setPages(data.pages);
        }
      } else {
        toast.error(data.message || "Failed to fetch leads", {
          closeButton: true,
        });
      }
    } catch (error) {
      console.error("Error fetching leads:", error);
      toast.error("Failed to load leads", {
        closeButton: true,
      });
    } finally {
      setLoading(false);
    }
  };

  // Runs on mount and whenever filters are applied.
  useEffect(() => {
    fetchLeads(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, pagePath]);

  // The server applies every filter; the list on screen is exactly what it returned.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- filtered list is state that fetchLeads also sets
    setFilteredLeads(leads);
  }, [leads]);

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  /** Two short lines for the Created column: "Today" / "12 Nov 2026" and the time. */
  const formatDateParts = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
    const day = sameDay(date, now)
      ? "Today"
      : sameDay(date, yesterday)
        ? "Yesterday"
        : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    return { day, time };
  };

  /** Inline status change from the table; reverts if the save fails. */
  const handleStatusChange = async (lead: Lead, next: LeadStatus) => {
    if (next === lead.status) return;
    const previous = lead.status;
    const apply = (value: LeadStatus) =>
      setLeads((all) => all.map((l) => (l._id === lead._id ? { ...l, status: value } : l)));
    apply(next);
    setUpdatingId(lead._id);
    try {
      const res = await fetch(`/api/lead/${lead._id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Failed to update status");
      }
      toast.success(`Marked as ${LEAD_STATUS_LABEL[next]}`);
      // Under a status filter the lead no longer belongs on this page.
      if (applied.status.length > 0) fetchLeads(pagination.currentPage);
    } catch (error) {
      apply(previous);
      toast.error(error instanceof Error ? error.message : "Failed to update status");
    } finally {
      setUpdatingId(null);
    }
  };

  const openView = (lead: Lead) => {
    setViewLead(lead);
    setEditLead(null);
    setDrawerOpen(true);
  };

  const getStatusColor = (status: LeadStatus) => LEAD_STATUS_CLASS[status] ?? LEAD_STATUS_CLASS.new;

  /** Status pill that changes the status in place. */
  const renderStatusSelect = (lead: Lead) => (
    <Select
      value={lead.status}
      onValueChange={(value) => handleStatusChange(lead, value as LeadStatus)}
      disabled={!canManage || updatingId === lead._id}
    >
      <SelectTrigger
        className={`!h-7 w-full max-w-[148px] rounded-full px-2.5 text-xs font-medium ${getStatusColor(lead.status)}`}
        aria-label={`Status for ${lead.name}`}
      >
        <SelectValue placeholder="Set status" />
      </SelectTrigger>
      <SelectContent>
        {leadStatusChoices(lead.status).map((s) => (
          <Fragment key={s}>
            {s === LEAD_OUTCOMES[0] && <SelectSeparator />}
            <SelectItem value={s} className="text-xs">
              {LEAD_STATUS_LABEL[s]}
            </SelectItem>
          </Fragment>
        ))}
      </SelectContent>
    </Select>
  );

  /** View / Edit / Delete buttons. */
  const renderActions = (lead: Lead, className = "") => (
    <div className={`flex items-center gap-1 ${className}`}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        title="View"
        aria-label="View lead"
        onClick={() => openView(lead)}
        className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground hover:bg-muted"
      >
        <View className="h-4 w-4" />
      </Button>
      {canManage && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title="Edit"
            aria-label="Edit lead"
            onClick={() => {
              setEditLead(lead);
              setViewLead(null);
              setDrawerOpen(true);
            }}
            className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground hover:bg-muted"
          >
            <Edit className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title="Delete"
            aria-label="Delete lead"
            onClick={() => handleDelete(lead._id)}
            className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </>
      )}
    </div>
  );

  const handleCreateLead = async (lead: unknown) => {
    try {
      const toastId = toast.loading("Creating lead...");

      const res = await fetch("/api/lead", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(lead),
      });

      toast.dismiss(toastId);

      if (!res.ok) {
        const error = await res.json();
        toast.error(error.message || "Failed to create lead");
        return;
      }

      toast.success("Lead created successfully!");
      fetchLeads(); // refresh list
    } catch (err) {
      toast.error("Error creating lead");
      console.error(err);
    }
  };

  const handleDelete = async (leadId: string) => {
    toast.warning("Are you sure you want to delete this lead?", {
      description: "This action cannot be undone.",
      duration: 6000,
      closeButton: true,
      action: {
        label: "Delete",
        onClick: async () => {
          try {
            const loadingToastId = toast.loading("Deleting lead...", {
              closeButton: true,
            });

            const res = await fetch(`/api/lead/${leadId}`, {
              method: "DELETE",
            });

            toast.dismiss(loadingToastId);

            if (res.ok) {
              toast.success("Lead deleted successfully!", {
                closeButton: true,
              });
              fetchLeads(); // Refresh the list
            } else {
              const data = await res.json();
              toast.error(data.message || "Failed to delete lead", {
                closeButton: true,
              });
            }
          } catch {
            toast.error("Failed to delete lead", {
              closeButton: true,
            });
          }
        },
      },
    });
  };

  const handleUpdatedLead = async (updatedLead: Lead) => {
    try {
      const toastId = toast.loading("Updating lead...");
      const res = await fetch(`/api/lead/${updatedLead._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(updatedLead),
      });

      toast.dismiss(toastId);

      if (!res.ok) {
        const err = await res.json();
        toast.error(err.message || "Failed to update lead");
        return;
      }

      await res.json();
      setDrawerOpen(false);
      fetchLeads();

      toast.success("Lead updated successfully!");
    } catch (error) {
      toast.error("Error updating lead");
      console.error(error);
    }
  };

  return (
    <div className="min-h-screen w-full bg-background px-4 py-6 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Page Header */}
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground mb-1">Leads</h1>
          <p className="text-sm text-muted-foreground">Manage your incoming leads</p>
        </div>

        {pagePath && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Showing leads sent from</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 py-0.5 pl-2.5 pr-1 text-xs font-medium text-brand-link">
              <MapPin className="h-3 w-3 shrink-0" />
              {pagePath}
              <button
                type="button"
                onClick={() => router.replace("/dashboard/leads")}
                className="rounded-full p-0.5 hover:bg-brand/20"
                aria-label="Show leads from every page"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          </div>
        )}

        {/* Filters and Actions */}
        {/* Sized by the width it has (container queries), so the sidebar being open or
            closed is accounted for: stacked on phones, two rows on tablets and small
            laptops, one row with fixed-width filters when there is room. */}
        <div className="@container">
        <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-3 @3xl:gap-4 @6xl:flex @6xl:items-center">
          <div className="relative col-span-2 min-w-0 @6xl:flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search leads by name, email, phone, company..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") applyFilters();
              }}
              className="pl-10 w-full rounded-lg border"
            />
          </div>

          {/* Narrow: last row, Apply and Add New side by side. Medium: beside the search.
              Wide: end of the single row. */}
          <div className="order-last col-span-2 flex gap-3 @3xl:order-none @3xl:col-span-1 @3xl:gap-4 @6xl:order-last @6xl:shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={applyFilters}
            disabled={loading && !draftChanged}
            className="relative min-w-0 flex-1 @6xl:flex-none"
            title={draftChanged ? "Apply the selected filters" : "Refresh the list"}
          >
            <SlidersHorizontal className="h-4 w-4 mr-2" />
            Apply
            {draftChanged && (
              <span
                className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background"
                aria-label="Filters not applied yet"
              />
            )}
          </Button>

          {canManage && (
          <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
            <DialogTrigger asChild>
              <Button className="min-w-0 flex-1 @6xl:flex-none">
                <Plus className="h-4 w-4 mr-2" />
                Add New
              </Button>
            </DialogTrigger>

            <DialogContent className="sm:max-w-[450px] max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="text-xl">Add New Lead</DialogTitle>
                <DialogDescription className="">
                  Enter lead details and save.
                </DialogDescription>
              </DialogHeader>

              <AddLeadForm
                onCreate={async (lead) => {
                  await handleCreateLead(lead);
                  setShowAddDialog(false);
                }}
              />
            </DialogContent>
          </Dialog>
          )}
          </div>

          <MultiSelectFilter
            allLabel="All Status"
            options={leadStatusChoices().map((s) => ({
              value: s,
              label: LEAD_STATUS_LABEL[s],
              separatorBefore: s === LEAD_OUTCOMES[0],
            }))}
            selected={status}
            onChange={setStatus}
            className="w-full min-w-0 @6xl:w-[180px] @6xl:shrink-0"
          />

          <MultiSelectFilter
            allLabel="All Sources"
            options={sources.map(({ source, count }) => ({ value: source, label: source, count }))}
            selected={sourceFilter}
            onChange={setSourceFilter}
            className="w-full min-w-0 @6xl:w-[220px] @6xl:shrink-0"
            contentClassName="max-w-[min(90vw,420px)]"
          />

          <MultiSelectFilter
            allLabel="All Pages"
            options={pages.map(({ page, count }) => ({ value: page, label: page, count }))}
            selected={pageFilter}
            onChange={setPageFilter}
            className="col-span-2 w-full min-w-0 @3xl:col-span-1 @6xl:w-[220px] @6xl:shrink-0"
            contentClassName="max-w-[min(90vw,420px)]"
          />

        </div>
        </div>

        {/* Leads Table — 5 columns with capped widths so it fits without
            sideways scrolling; Actions stays pinned right if the screen is narrow. */}
        <div className="hidden rounded-lg border bg-card p-4 lg:block">
          <Table className="min-w-[800px] table-fixed">
            <colgroup>
              <col className="w-[28%]" />
              <col />
              <col className="w-[168px]" />
              <col className="w-[112px]" />
              <col className="w-[116px]" />
            </colgroup>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-xs font-medium text-muted-foreground">Lead</TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">Topic / Source</TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">Status</TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">Created</TableHead>
                <TableHead className="sticky right-0 z-10 bg-card text-xs font-medium text-muted-foreground text-center">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                // Skeleton loading rows
                Array.from({ length: 5 }).map((_, index) => (
                  <TableRow key={`skeleton-${index}`} className="hover:bg-transparent">
                    <TableCell>
                      <div className="h-4 bg-muted rounded animate-pulse w-28 mb-2"></div>
                      <div className="h-3 bg-muted rounded animate-pulse w-40"></div>
                    </TableCell>
                    <TableCell>
                      <div className="h-4 bg-muted rounded animate-pulse w-32 mb-2"></div>
                      <div className="h-3 bg-muted rounded animate-pulse w-48"></div>
                    </TableCell>
                    <TableCell>
                      <div className="h-7 bg-muted rounded animate-pulse w-24"></div>
                    </TableCell>
                    <TableCell>
                      <div className="h-4 bg-muted rounded animate-pulse w-16 mb-2"></div>
                      <div className="h-3 bg-muted rounded animate-pulse w-12"></div>
                    </TableCell>
                    <TableCell className="sticky right-0 bg-card">
                      <div className="flex justify-center gap-2">
                        <div className="h-8 w-8 bg-muted rounded animate-pulse"></div>
                        <div className="h-8 w-8 bg-muted rounded animate-pulse"></div>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : filteredLeads.length > 0 ? (
                filteredLeads.map((lead) => {
                  const { topic, topicLabel, details } = splitFormData(lead.formData);
                  const source = lead.leadSource || "Website";
                  const page = leadPage(lead.formData);
                  const pageUrl = String(lead.formData?.[PAGE_URL_LABEL] ?? lead.formData?.[PAGE_LABEL] ?? "");
                  const { day, time } = formatDateParts(lead.createdAt);
                  return (
                    <TableRow
                      key={lead._id}
                      onClick={() => openView(lead)}
                      className="group cursor-pointer hover:bg-muted/40 transition-colors"
                    >
                      {/* Lead: name, email, phone */}
                      <TableCell className="align-top whitespace-normal">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate text-sm font-medium text-foreground-light" title={lead.name}>
                            {lead.name}
                          </span>
                          {lead.email && (
                            <a
                              href={`mailto:${lead.email}`}
                              onClick={(e) => e.stopPropagation()}
                              className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
                              title={lead.email}
                            >
                              <Mail className="h-3 w-3 shrink-0" />
                              <span className="truncate">{lead.email}</span>
                            </a>
                          )}
                          {lead.phoneNo && (
                            <a
                              href={`tel:${lead.phoneNo}`}
                              onClick={(e) => e.stopPropagation()}
                              className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
                              title={`Call ${lead.phoneNo}`}
                            >
                              <Phone className="h-3 w-3 shrink-0" />
                              <span className="truncate">{lead.phoneNo}</span>
                            </a>
                          )}
                        </div>
                      </TableCell>

                      {/* Topic (first form answer), the other answers, then the source page */}
                      <TableCell className="align-top whitespace-normal">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span
                            className="line-clamp-2 break-words text-sm text-foreground-light"
                            title={topic ? `${topicLabel}: ${topic}` : undefined}
                          >
                            {topic || <span className="text-muted-foreground">—</span>}
                          </span>
                          {details.length > 0 && (
                            <span
                              className="line-clamp-2 break-words text-xs text-muted-foreground"
                              title={details.join("\n")}
                            >
                              {details.join(" · ")}
                            </span>
                          )}
                          <span
                            className="line-clamp-2 break-words text-xs italic text-muted-foreground/80"
                            title={source}
                          >
                            {source}
                          </span>
                          {page && (
                            <span
                              className="mt-1 inline-flex w-fit max-w-full items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand-link"
                              title={pageUrl.startsWith("/") ? `Sent from ${pageUrl}` : page}
                            >
                              <MapPin className="h-3 w-3 shrink-0" />
                              <span className="truncate">{page}</span>
                            </span>
                          )}
                        </div>
                      </TableCell>

                      {/* Status: change it right here */}
                      <TableCell className="align-top" onClick={(e) => e.stopPropagation()}>
                        {renderStatusSelect(lead)}
                      </TableCell>

                      {/* Created: short date + time, full timestamp on hover */}
                      <TableCell className="align-top whitespace-nowrap" title={formatDate(lead.createdAt)}>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm text-foreground-light">{day}</span>
                          <span className="text-xs text-muted-foreground">{time}</span>
                        </div>
                      </TableCell>

                      {/* Actions: pinned to the right edge */}
                      <TableCell
                        className="sticky right-0 align-top bg-card group-hover:bg-muted transition-colors"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {renderActions(lead, "justify-center")}
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    {hasActiveFilters
                      ? "No leads found matching your filters"
                      : "No leads found"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>

        {/* Phones and tablets: one card per lead instead of a sideways-scrolling table. */}
        <div className="divide-y rounded-lg border bg-card lg:hidden">
          {loading ? (
            Array.from({ length: 5 }).map((_, index) => (
              <div key={`m-skeleton-${index}`} className="space-y-2 p-4">
                <div className="h-4 w-32 animate-pulse rounded bg-muted" />
                <div className="h-3 w-48 animate-pulse rounded bg-muted" />
                <div className="h-3 w-40 animate-pulse rounded bg-muted" />
                <div className="h-7 w-28 animate-pulse rounded-full bg-muted" />
              </div>
            ))
          ) : filteredLeads.length > 0 ? (
            filteredLeads.map((lead) => {
              const { topic, details } = splitFormData(lead.formData);
              const page = leadPage(lead.formData);
              const { day, time } = formatDateParts(lead.createdAt);
              return (
                <div
                  key={lead._id}
                  onClick={() => openView(lead)}
                  className="flex cursor-pointer flex-col gap-2 p-4 transition-colors hover:bg-muted/40"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-medium text-foreground-light" title={lead.name}>
                      {lead.name}
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted-foreground" title={formatDate(lead.createdAt)}>
                      {day} · {time}
                    </span>
                  </div>

                  <div className="flex min-w-0 flex-col gap-0.5" onClick={(e) => e.stopPropagation()}>
                    {lead.email && (
                      <a
                        href={`mailto:${lead.email}`}
                        className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <Mail className="h-3 w-3 shrink-0" />
                        <span className="truncate">{lead.email}</span>
                      </a>
                    )}
                    {lead.phoneNo && (
                      <a
                        href={`tel:${lead.phoneNo}`}
                        className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <Phone className="h-3 w-3 shrink-0" />
                        <span>{lead.phoneNo}</span>
                      </a>
                    )}
                  </div>

                  {(topic || details.length > 0) && (
                    <div className="flex min-w-0 flex-col gap-0.5">
                      {topic && <span className="line-clamp-2 break-words text-sm text-foreground-light">{topic}</span>}
                      {details.length > 0 && (
                        <span className="line-clamp-2 break-words text-xs text-muted-foreground">{details.join(" · ")}</span>
                      )}
                    </div>
                  )}

                  {page && (
                    <span className="inline-flex w-fit max-w-full items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand-link">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">{page}</span>
                    </span>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-1" onClick={(e) => e.stopPropagation()}>
                    {renderStatusSelect(lead)}
                    {renderActions(lead)}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {hasActiveFilters
                ? "No leads found matching your filters"
                : "No leads found"}
            </p>
          )}
        </div>

        <Sheet
          open={drawerOpen}
          onOpenChange={(open) => {
            setDrawerOpen(open);
            if (!open) {
              setEditLead(null);
              setViewLead(null);
            }
          }}
        >
          <SheetContent
            side="right"
            className="w-full sm:w-[420px] overflow-y-auto"
          >
            {/* VIEW MODE */}
            {viewLead && (
              <>
                <SheetHeader>
                  <SheetTitle className="text-2xl">
                    View Lead
                  </SheetTitle>
                  <SheetDescription className="">
                    Lead details
                  </SheetDescription>
                </SheetHeader>

                <ViewLead lead={viewLead} />
              </>
            )}
            {editLead && (
              <>
                <SheetHeader>
                  <SheetTitle className="text-2xl">
                    Edit Lead
                  </SheetTitle>
                  <SheetDescription className="">
                    Update the lead and save.
                  </SheetDescription>
                </SheetHeader>

                <EditLeadForm lead={editLead} onSave={handleUpdatedLead} />
              </>
            )}
          </SheetContent>
        </Sheet>

        {/* Pagination (the count line shows even with a single page) */}
        {!loading && (
          <Pagination
            currentPage={pagination.currentPage}
            totalPages={pagination.totalPages}
            totalCount={pagination.totalCount}
            limit={pagination.limit}
            onPageChange={fetchLeads}
            itemLabel="leads"
            note={applied.search ? " (filtered by search)" : undefined}
          />
        )}
      </div>
    </div>
  );
}

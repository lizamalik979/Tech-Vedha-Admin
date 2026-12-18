"use client";

import React, { useRef, useState, useEffect } from "react";
import { Search, ArrowUpDown, UserPlus, Eye, EyeOff, Trash2 } from "lucide-react";
import { deleteUser, getUserTransferInfo, type UserTransferInfo } from "@/lib/apiCallingUser";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/common/Pagination";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  tableWrapCell,
} from "@/components/ui/table";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { toApiError } from "@/app/dashboard/_lib/api-error";
import axios from "axios";
import ViewUser from "@/components/common/ViewUser";
import { usePermissions } from "@/components/common/PermissionsProvider";
import { roleBadgeClass, roleLabel } from "@/components/common/roleDisplay";
import { listRoles, type AdminRoleDTO } from "@/lib/apiCallingRoles";
import { FieldError } from "@/components/common/FieldError";
import { PASSWORD_MAX, USERNAME_MAX, validateEmail, validatePassword, validateUsername } from "@/app/lib/validation/forms";

interface User {
  id: string;
  username: string;
  email: string;
  createdAt: string;
  updatedAt: string;
  role: string;
  roleId?: string | null;
  roleKey?: string;
  roleName?: string;
  /** The signed-in user may change this user's role / password / delete them. */
  canManage?: boolean;
}

const OWNED_LABELS: { key: keyof NonNullable<UserTransferInfo["owned"]>; label: string }[] = [
  { key: "jmtServicePages", label: "service page" },
  { key: "autosaves", label: "autosaved draft" },
  { key: "posts", label: "blog post" },
  { key: "servicePages", label: "main-site page" },
  { key: "packageBlocks", label: "package block" },
];

const ownedSummary = (owned: UserTransferInfo["owned"]) =>
  OWNED_LABELS.filter(({ key }) => owned?.[key])
    .map(({ key, label }) => `${owned![key]} ${label}${owned![key] === 1 ? "" : "s"}`)
    .join(", ");

interface PaginationInfo {
  currentPage: number;
  totalPages: number;
  totalCount: number;
  limit: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  // The list follows the search box once typing pauses (Enter / Apply Filters apply it at once)
  const [debouncedSearch, flushSearch] = useDebouncedValue(search.trim());
  // Only the newest request may update the table, so a slow earlier search can't overwrite it
  const fetchRequest = useRef(0);
  const [sortBy, setSortBy] = useState<string>("createdAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [pagination, setPagination] = useState<PaginationInfo>({
    currentPage: 1,
    totalPages: 1,
    totalCount: 0,
    limit: 10,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [viewUser, setViewUser] = useState<User | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [loadingUser, setLoadingUser] = useState(false);

  // Current logged-in user info
  const { user: currentUser } = usePermissions();
  const currentUserId = currentUser?.id ?? "";

  // Roles the signed-in user may hand out (role picker in Create User)
  const [assignableRoles, setAssignableRoles] = useState<AdminRoleDTO[]>([]);
  const [rolesSeeded, setRolesSeeded] = useState(true);

  // Delete user state — only users you outrank; the Super Admin can never be deleted
  const [userToDelete, setUserToDelete] = useState<User | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const canDelete = (u: User) => !!u.canManage && u.id !== currentUserId && u.roleKey !== "superadmin";

  // Who takes over the work of the user being deleted
  const [transferInfo, setTransferInfo] = useState<UserTransferInfo | null>(null);
  const [transferTo, setTransferTo] = useState("");
  const transferRequest = useRef("");

  const requestDelete = async (user: User) => {
    setUserToDelete(user);
    setTransferInfo(null);
    setTransferTo("");
    transferRequest.current = user.id;
    const info = await getUserTransferInfo(user.id);
    // Ignore the answer if the dialog moved on to someone else meanwhile
    if (transferRequest.current === user.id) setTransferInfo(info);
  };
  const needsRecipient = !transferInfo?.success || (!!transferInfo.ownsWork && !transferTo);

  // Create user dialog state
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const checkCreateForm = (f: { username: string; email: string; password: string; roleId: string }) => {
    const errors: Record<string, string> = {};
    const add = (field: string, error: string | null) => {
      if (error) errors[field] = error;
    };
    add("username", validateUsername(f.username));
    add("email", validateEmail(f.email));
    add("password", validatePassword(f.password));
    add("roleId", f.roleId ? null : "Choose a role.");
    return errors;
  };
  /** Updates a Create User field; once it shows an error, re-checks it so the message clears when fixed. */
  const setCreateField = (field: "username" | "email" | "password" | "roleId", value: string) => {
    const next = { ...createForm, [field]: value };
    setCreateForm(next);
    if (createErrors[field]) {
      setCreateErrors((prev) => {
        const rest = { ...prev };
        const error = checkCreateForm(next)[field];
        if (error) rest[field] = error;
        else delete rest[field];
        return rest;
      });
    }
  };
  const createInvalid = (field: string) =>
    createErrors[field] ? { "aria-invalid": true as const, "aria-describedby": `create-${field}-error` } : {};
  const [createForm, setCreateForm] = useState({
    username: "",
    email: "",
    password: "",
    roleId: "",
  });

  const fetchUsers = async (page: number = 1) => {
    const requestId = ++fetchRequest.current;
    try {
      setLoading(true);
      const params = new URLSearchParams({
        page: page.toString(),
        limit: pagination.limit.toString(),
      });

      if (debouncedSearch) {
        params.append("search", debouncedSearch);
      }

      if (sortBy) {
        params.append("sortBy", sortBy);
      }

      if (sortOrder) {
        params.append("sortOrder", sortOrder);
      }

      const res = await axios.get(`/api/users?${params.toString()}`, {
        withCredentials: true,
      });
      const data = await res.data;
      if (requestId !== fetchRequest.current) return;
      if (data.success && data.users) {
        setUsers(data.users);
        if (data.pagination) {
          setPagination(data.pagination);
        }
      } else {
        toast.error(data.message || "Failed to fetch users", {
          closeButton: true,
        });
      }
    } catch (error) {
      if (requestId !== fetchRequest.current) return;
      console.error("Error fetching users:", error);
      toast.error("Failed to load users", {
        closeButton: true,
      });
    } finally {
      if (requestId === fetchRequest.current) setLoading(false);
    }
  };

  const fetchUserDetails = async (userId: string) => {
    try {
      setLoadingUser(true);
      const res = await axios.get(`/api/users/${userId}`, {
        withCredentials: true,
      });
      const data = await res.data;

      if (data.success && data.user) {
        setViewUser(data.user);
        setSheetOpen(true);
      } else {
        toast.error(data.message || "Failed to fetch user details", {
          closeButton: true,
        });
      }
    } catch (error) {
      console.error("Error fetching user details:", error);
      toast.error("Failed to load user details", {
        closeButton: true,
      });
    } finally {
      setLoadingUser(false);
    }
  };

  useEffect(() => {
    listRoles({ assignable: true }).then((res) => {
      if (res.success && res.roles) {
        setAssignableRoles(res.roles);
        setRolesSeeded(res.seeded !== false);
      }
    });
  }, []);

  useEffect(() => {
    // Loads page 1 on mount, and again when the (debounced) search or sort changes
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/dependency change; the fetcher sets state
    fetchUsers(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, sortBy, sortOrder]);

  /** Enter / Apply Filters: use the typed search now instead of waiting for the pause. */
  const applySearchNow = () => {
    // A new term reloads through the effect above; an unchanged one just refreshes
    if (search.trim() !== debouncedSearch) flushSearch();
    else fetchUsers(1);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors = checkCreateForm(createForm);
    setCreateErrors(errors);
    const first = Object.keys(errors)[0];
    if (first) {
      document.getElementById(first === "roleId" ? "create-role" : `create-${first}`)?.focus();
      return;
    }
    try {
      setCreateLoading(true);
      const res = await axios.post("/api/users", createForm, { withCredentials: true });
      if (res.data.success) {
        toast.success("User created successfully", { closeButton: true });
        setCreateDialogOpen(false);
        setCreateForm({ username: "", email: "", password: "", roleId: "" });
        setCreateErrors({});
        fetchUsers(1);
      }
    } catch (error) {
      const msg = toApiError(error).response?.data?.message || "Failed to create user";
      toast.error(msg, { closeButton: true });
    } finally {
      setCreateLoading(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!userToDelete) return;
    setDeleteLoading(true);
    const res = await deleteUser(userToDelete.id, transferInfo?.ownsWork ? transferTo : undefined);
    setDeleteLoading(false);
    if (res.success) {
      toast.success(`${userToDelete.username} was deleted`, { closeButton: true });
      if (viewUser?.id === userToDelete.id) {
        setSheetOpen(false);
        setViewUser(null);
      }
      setUserToDelete(null);
      // Step back a page if we just removed the last row on this page
      const page = users.length === 1 && pagination.currentPage > 1 ? pagination.currentPage - 1 : pagination.currentPage;
      fetchUsers(page);
    } else {
      toast.error(res.message || "Failed to delete user", { closeButton: true });
    }
  };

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

  const handleSearchKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      applySearchNow();
    }
  };

  const handleSortChange = (field: string) => {
    if (sortBy === field) {
      // Toggle sort order if same field
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      // Set new field with default desc order
      setSortBy(field);
      setSortOrder("desc");
    }
  };

  const handleViewUser = (userId: string) => {
    fetchUserDetails(userId);
  };


  return (
    <div className="min-h-screen w-full bg-background px-4 py-6 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground mb-1">Users</h1>
            <p className="text-sm text-muted-foreground">Manage all system users</p>
          </div>
          <Button
            onClick={() => setCreateDialogOpen(true)}
            className="flex items-center gap-2 cursor-pointer"
          >
            <UserPlus className="h-4 w-4" />
            Create User
          </Button>
        </div>

        {/* Search and Filters */}
        <div className="rounded-lg border bg-card p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row gap-4">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyPress}
                placeholder="Search users by username or email..."
                className="pl-10 w-full"
              />
            </div>

            {/* Sort By Dropdown */}
            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger className="w-full sm:w-[180px]">
                <SelectValue placeholder="Sort By" />
              </SelectTrigger>
              <SelectContent className="">
                <SelectItem value="createdAt" className="cursor-pointer">
                  Created Date
                </SelectItem>
                <SelectItem value="username" className="cursor-pointer">
                  Username
                </SelectItem>
                <SelectItem value="email" className="cursor-pointer">
                  Email
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Sort Order Dropdown */}
            <Select
              value={sortOrder}
              onValueChange={(value) => setSortOrder(value as "asc" | "desc")}
            >
              <SelectTrigger className="w-full sm:w-[150px]">
                <SelectValue placeholder="Order" />
              </SelectTrigger>
              <SelectContent className="">
                <SelectItem value="desc" className="cursor-pointer">
                  Descending
                </SelectItem>
                <SelectItem value="asc" className="cursor-pointer">
                  Ascending
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Apply Search Button */}
            <Button
              onClick={applySearchNow}
              className="cursor-pointer whitespace-nowrap"
            >
              Apply Filters
            </Button>
          </div>
        </div>

        {/* Users Table */}
        <div className="rounded-lg border bg-card p-4 sm:p-6">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-xs font-medium text-muted-foreground">
                  <div className="flex items-center gap-2 cursor-pointer" onClick={() => handleSortChange("username")}>
                    Username
                    <ArrowUpDown className="h-4 w-4" />
                  </div>
                </TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">
                  <div className="flex items-center gap-2 cursor-pointer" onClick={() => handleSortChange("email")}>
                    Email
                    <ArrowUpDown className="h-4 w-4" />
                  </div>
                </TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">
                  <div className="flex items-center gap-2 cursor-pointer" onClick={() => handleSortChange("createdAt")}>
                    Created At
                    <ArrowUpDown className="h-4 w-4" />
                  </div>
                </TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">Updated At</TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">Role</TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                // Skeleton loading rows
                Array.from({ length: 5 }).map((_, index) => (
                  <TableRow
                    key={`skeleton-${index}`}
                    className="hover:bg-transparent"
                  >
                    <TableCell>
                      <div className="h-4 bg-muted rounded animate-pulse w-32"></div>
                    </TableCell>
                    <TableCell>
                      <div className="h-4 bg-muted rounded animate-pulse w-48"></div>
                    </TableCell>
                    <TableCell>
                      <div className="h-4 bg-muted rounded animate-pulse w-40"></div>
                    </TableCell>
                    <TableCell>
                      <div className="h-4 bg-muted rounded animate-pulse w-40"></div>
                    </TableCell>
                    <TableCell>
                      <div className="h-8 w-8 bg-muted rounded animate-pulse mx-auto"></div>
                    </TableCell>
                  </TableRow>
                ))
              ) : users.length > 0 ? (
                users.map((user) => (
                  <React.Fragment key={user.id}>
                    <TableRow
                      className="hover:bg-muted/40 transition-colors cursor-pointer"
                      onClick={() => handleViewUser(user.id)}
                    >
                      <TableCell className={`text-foreground-light font-medium ${tableWrapCell}`}>
                        {user.username}
                      </TableCell>
                      <TableCell className={`text-foreground-light ${tableWrapCell}`}>
                        {user.email}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {formatDate(user.createdAt)}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {formatDate(user.updatedAt)}
                      </TableCell>
                      <TableCell className="text-foreground-light">
                        <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold border ${roleBadgeClass(user.roleKey ?? user.role)}`}>
                          {roleLabel(user)}
                        </span>
                      </TableCell>
                      {(
                        <TableCell className="text-right">
                          {canDelete(user) && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${user.username}`}
                              title="Delete user"
                              className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                              onClick={(e) => {
                                e.stopPropagation();
                                requestDelete(user);
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  </React.Fragment>
                ))
              ) : (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    colSpan={6}
                    className="text-center py-8 text-muted-foreground"
                  >
                    {debouncedSearch
                      ? "No users found matching your search"
                      : "No users found"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          {/* Pagination (the count line shows even with a single page) */}
          {!loading && (
            <Pagination
              framed={false}
              className="mt-6 pt-4 border-t border-border"
              currentPage={pagination.currentPage}
              totalPages={pagination.totalPages}
              totalCount={pagination.totalCount}
              limit={pagination.limit}
              onPageChange={fetchUsers}
              itemLabel="users"
              note={debouncedSearch ? " (filtered by search)" : undefined}
            />
          )}
        </div>

        {/* User Details Sheet */}
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent
            side="right"
            className="!max-w-[600px] !w-full overflow-y-auto"
          >
            {viewUser && (
              <>
                <SheetHeader className="pb-3">
                  <SheetTitle className="text-lg">
                    User Details
                  </SheetTitle>
                  <SheetDescription className="">
                    Complete user information
                  </SheetDescription>
                </SheetHeader>

                {loadingUser ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="text-muted-foreground">Loading user details...</div>
                  </div>
                ) : (
                  <ViewUser
                    user={viewUser}
                    onRoleUpdate={() => fetchUsers(pagination.currentPage)}
                    onDeleteRequest={(u) => requestDelete(u as User)}
                  />
                )}
              </>
            )}
          </SheetContent>
        </Sheet>

        {/* Delete User Confirmation Dialog */}
        <Dialog
          open={!!userToDelete}
          onOpenChange={(open) => {
            if (!open && !deleteLoading) setUserToDelete(null);
          }}
        >
          <DialogContent className="border sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-xl">Delete user?</DialogTitle>
              <DialogDescription>
                This permanently deletes{" "}
                <span className="font-semibold text-foreground">{userToDelete?.username}</span>{" "}
                ({userToDelete?.email}). This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            {!transferInfo ? (
              <p className="text-sm text-muted-foreground">Checking this user&apos;s work...</p>
            ) : !transferInfo.success ? (
              <p className="text-sm text-destructive">{transferInfo.message}</p>
            ) : transferInfo.ownsWork && (
              <div className="space-y-2">
                <p className="text-sm text-foreground-light">
                  They own {ownedSummary(transferInfo.owned)}. Choose who takes over this work.
                </p>
                <Label htmlFor="transfer-to" className="text-sm">New owner</Label>
                <Select value={transferTo} onValueChange={setTransferTo}>
                  <SelectTrigger id="transfer-to" className="w-full">
                    <SelectValue placeholder="Select a user" />
                  </SelectTrigger>
                  <SelectContent className="">
                    {transferInfo.candidates?.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-foreground! cursor-pointer">
                        {c.username} ({c.roleName})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {transferInfo.candidates?.length
                    ? "Only users with the same access or more are listed."
                    : "No other user has enough access. Give someone the same role first."}
                </p>
              </div>
            )}
            <div className="flex gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setUserToDelete(null)}
                disabled={deleteLoading}
                className="flex-1 cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDeleteUser}
                disabled={deleteLoading || needsRecipient}
                className="flex-1 cursor-pointer disabled:opacity-50"
              >
                {deleteLoading ? "Deleting..." : "Delete User"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Create User Dialog */}
        <Dialog open={createDialogOpen} onOpenChange={(open) => {
          setCreateDialogOpen(open);
          if (!open) {
            setCreateForm({ username: "", email: "", password: "", roleId: "" });
            setCreateErrors({});
          }
        }}>
          <DialogContent className="border sm:max-w-md max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-xl">Create New User</DialogTitle>
              <DialogDescription className="">
                Fill in the details to create a new user account.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreateUser} noValidate className="space-y-4 mt-2">
              <div className="space-y-1">
                <Label htmlFor="create-username" className="text-sm">Username</Label>
                <Input
                  id="create-username"
                  value={createForm.username}
                  onChange={(e) => setCreateField("username", e.target.value)}
                  placeholder="username"
                  required
                  maxLength={USERNAME_MAX}
                  autoComplete="off"
                  className=""
                  {...createInvalid("username")}
                />
                <FieldError id="create-username-error" message={createErrors.username} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="create-email" className="text-sm">Email</Label>
                <Input
                  id="create-email"
                  type="email"
                  value={createForm.email}
                  onChange={(e) => setCreateField("email", e.target.value)}
                  placeholder="user@example.com"
                  required
                  maxLength={191}
                  autoComplete="off"
                  className=""
                  {...createInvalid("email")}
                />
                <FieldError id="create-email-error" message={createErrors.email} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="create-password" className="text-sm">Password</Label>
                <div className="relative">
                  <Input
                    id="create-password"
                    type={showPassword ? "text" : "password"}
                    value={createForm.password}
                    onChange={(e) => setCreateField("password", e.target.value)}
                    placeholder="Min 8 characters"
                    required
                    minLength={8}
                    maxLength={PASSWORD_MAX}
                    autoComplete="new-password"
                    className="pr-10"
                    {...createInvalid("password")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <FieldError id="create-password-error" message={createErrors.password} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="create-role" className="text-sm">Role</Label>
                <Select
                  value={createForm.roleId}
                  onValueChange={(val) => setCreateField("roleId", val)}
                  required
                >
                  <SelectTrigger id="create-role" className="" {...createInvalid("roleId")}>
                    <SelectValue placeholder="Select a role" />
                  </SelectTrigger>
                  <SelectContent className="">
                    {assignableRoles.map((r) => (
                      <SelectItem key={r.id} value={r.id} className="text-foreground! cursor-pointer">
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError id="create-roleId-error" message={createErrors.roleId} />
                {!rolesSeeded && (
                  <p className="text-xs text-warning">
                    Roles haven&apos;t been set up yet. Run <code>npm run seed:roles</code> on the server.
                  </p>
                )}
              </div>
              <div className="flex gap-3 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateDialogOpen(false)}
                  className="flex-1 cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={createLoading}
                  className="flex-1 cursor-pointer disabled:opacity-50"
                >
                  {createLoading ? "Creating..." : "Create User"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
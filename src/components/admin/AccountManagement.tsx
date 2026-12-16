import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  GraduationCap,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { formatDate } from '../../lib/format-date';

export interface AccountRecord {
  id: number;
  name: string;
  email: string;
  nim_nip: string;
  role: 'student' | 'admin';
  createdAt: string | null;
  activeBorrowings: number;
  totalBorrowings: number;
}

interface AccountManagementProps {
  initialUsers: AccountRecord[];
  currentUserId: number;
}

type RoleFilter = 'all' | 'student' | 'admin';
type BorrowingFilter = 'all' | 'active' | 'none_active' | 'never';
type ActionFilter = 'all' | 'deletable' | 'protected';
type SortOption =
  | 'newest'
  | 'oldest'
  | 'name_asc'
  | 'name_desc'
  | 'nim_asc'
  | 'nim_desc'
  | 'loans_active_desc'
  | 'loans_total_desc';
type ColumnMenuKey =
  | 'pengguna'
  | 'nim_nip'
  | 'peran'
  | 'peminjaman'
  | 'terdaftar'
  | 'aksi';

interface OpenColumnMenu {
  key: ColumnMenuKey;
  top: number;
  left: number;
}

interface FeedbackState {
  type: 'success' | 'error';
  message: string;
}

interface FormState {
  name: string;
  nim_nip: string;
  email: string;
  role: 'student' | 'admin';
  password: string;
}

type DeleteTarget =
  | { mode: 'single'; user: AccountRecord }
  | { mode: 'bulk'; ids: number[]; count: number };

const PAGE_SIZE = 10;

const INITIAL_FORM: FormState = {
  name: '',
  nim_nip: '',
  email: '',
  role: 'student',
  password: '',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export const AccountManagement: React.FC<AccountManagementProps> = ({
  initialUsers,
  currentUserId,
}) => {
  const [users, setUsers] = useState<AccountRecord[]>(initialUsers);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [borrowingFilter, setBorrowingFilter] = useState<BorrowingFilter>('all');
  const [actionFilter, setActionFilter] = useState<ActionFilter>('all');
  const [sortOption, setSortOption] = useState<SortOption>('newest');
  const [openColumnMenu, setOpenColumnMenu] = useState<OpenColumnMenu | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [bulkLoading, setBulkLoading] = useState<string | null>(null);

  // Create / Edit Modal state
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editingUser, setEditingUser] = useState<AccountRecord | null>(null);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [showPassword, setShowPassword] = useState(false);
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formErrorField, setFormErrorField] = useState<string | null>(null);

  // Delete Confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // KPI metrics computed from live users state
  const stats = useMemo(() => {
    const total = users.length;
    const students = users.filter((u) => u.role === 'student').length;
    const admins = users.filter((u) => u.role === 'admin').length;
    const borrowingUsers = users.filter((u) => u.activeBorrowings > 0).length;
    return { total, students, admins, borrowingUsers };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = users.filter((u) => {
      const matchesRole = roleFilter === 'all' || u.role === roleFilter;
      const matchesBorrowing =
        borrowingFilter === 'all' ||
        (borrowingFilter === 'active' && u.activeBorrowings > 0) ||
        (borrowingFilter === 'none_active' && u.activeBorrowings === 0) ||
        (borrowingFilter === 'never' && u.totalBorrowings === 0);

      const isProtected =
        u.id === currentUserId ||
        (u.role === 'admin' && stats.admins <= 1) ||
        u.activeBorrowings > 0;
      const matchesAction =
        actionFilter === 'all' ||
        (actionFilter === 'deletable' && !isProtected) ||
        (actionFilter === 'protected' && isProtected);

      const matchesQuery =
        !q ||
        u.name.toLowerCase().includes(q) ||
        u.nim_nip.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q);

      return matchesRole && matchesBorrowing && matchesAction && matchesQuery;
    });

    return [...list].sort((a, b) => {
      switch (sortOption) {
        case 'name_asc':
          return a.name.localeCompare(b.name, 'id-ID', { sensitivity: 'base' });
        case 'name_desc':
          return b.name.localeCompare(a.name, 'id-ID', { sensitivity: 'base' });
        case 'nim_asc':
          return a.nim_nip.localeCompare(b.nim_nip, 'id-ID', { numeric: true });
        case 'nim_desc':
          return b.nim_nip.localeCompare(a.nim_nip, 'id-ID', { numeric: true });
        case 'loans_active_desc':
          return (
            b.activeBorrowings - a.activeBorrowings ||
            b.totalBorrowings - a.totalBorrowings
          );
        case 'loans_total_desc':
          return (
            b.totalBorrowings - a.totalBorrowings ||
            b.activeBorrowings - a.activeBorrowings
          );
        case 'oldest': {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tA - tB || a.id - b.id;
        }
        case 'newest':
        default: {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tB - tA || b.id - a.id;
        }
      }
    });
  }, [
    users,
    roleFilter,
    borrowingFilter,
    actionFilter,
    sortOption,
    searchQuery,
    currentUserId,
    stats.admins,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedUsers = useMemo(() => {
    const start = (safeCurrentPage - 1) * PAGE_SIZE;
    return filteredUsers.slice(start, start + PAGE_SIZE);
  }, [filteredUsers, safeCurrentPage]);

  // Keep page within bounds and prune stale selection IDs
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  useEffect(() => {
    const visibleSelectable = new Set(
      filteredUsers.filter((u) => u.id !== currentUserId).map((u) => u.id)
    );
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleSelectable.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filteredUsers, currentUserId]);

  // Escape key & outside click / scroll handler for column menus and active dialogs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openColumnMenu) {
        setOpenColumnMenu(null);
      } else if (deleteTarget && !deleteSubmitting) {
        setDeleteTarget(null);
        setDeleteError(null);
      } else if (isAccountModalOpen && !formSubmitting) {
        setIsAccountModalOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    openColumnMenu,
    deleteTarget,
    deleteSubmitting,
    isAccountModalOpen,
    formSubmitting,
  ]);

  useEffect(() => {
    if (!openColumnMenu) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('[data-column-menu-popover]') ||
        target?.closest('[data-column-menu-trigger]')
      ) {
        return;
      }
      setOpenColumnMenu(null);
    };

    const handleViewportChange = () => {
      setOpenColumnMenu(null);
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('resize', handleViewportChange);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [openColumnMenu]);

  const selectableOnPage = useMemo(
    () => paginatedUsers.filter((u) => u.id !== currentUserId),
    [paginatedUsers, currentUserId]
  );

  const allOnPageSelected =
    selectableOnPage.length > 0 &&
    selectableOnPage.every((u) => selectedIds.includes(u.id));

  const someOnPageSelected =
    selectableOnPage.some((u) => selectedIds.includes(u.id)) && !allOnPageSelected;

  const hasActiveFilter =
    roleFilter !== 'all' ||
    borrowingFilter !== 'all' ||
    actionFilter !== 'all' ||
    sortOption !== 'newest' ||
    searchQuery.trim().length > 0;

  const handleResetFilters = () => {
    setRoleFilter('all');
    setBorrowingFilter('all');
    setActionFilter('all');
    setSortOption('newest');
    setSearchQuery('');
    setOpenColumnMenu(null);
    setCurrentPage(1);
  };

  const toggleColumnMenu = (
    key: ColumnMenuKey,
    buttonEl: HTMLButtonElement
  ) => {
    setOpenColumnMenu((prev) => {
      if (prev?.key === key) return null;
      const rect = buttonEl.getBoundingClientRect();
      const menuWidth = 224;
      const centeredLeft = rect.left + rect.width / 2 - menuWidth / 2;
      const clampedLeft = Math.max(
        12,
        Math.min(centeredLeft, window.innerWidth - menuWidth - 12)
      );
      return {
        key,
        top: rect.bottom + 6,
        left: clampedLeft,
      };
    });
  };

  const toggleSelectAllOnPage = () => {
    const pageIds = selectableOnPage.map((u) => u.id);
    if (allOnPageSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const toggleRowSelection = (id: number) => {
    if (id === currentUserId) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const openCreateModal = () => {
    setModalMode('create');
    setEditingUser(null);
    setForm(INITIAL_FORM);
    setShowPassword(false);
    setFormError(null);
    setFormErrorField(null);
    setIsAccountModalOpen(true);
  };

  const openEditModal = (account: AccountRecord) => {
    setModalMode('edit');
    setEditingUser(account);
    setForm({
      name: account.name,
      nim_nip: account.nim_nip,
      email: account.email,
      role: account.role,
      password: '',
    });
    setShowPassword(false);
    setFormError(null);
    setFormErrorField(null);
    setIsAccountModalOpen(true);
  };

  const closeAccountModal = () => {
    if (formSubmitting) return;
    setIsAccountModalOpen(false);
  };

  const isEditingSelf = modalMode === 'edit' && editingUser?.id === currentUserId;
  const isEditingLastAdmin =
    modalMode === 'edit' && editingUser?.role === 'admin' && stats.admins <= 1;
  const isRoleLocked = isEditingSelf || isEditingLastAdmin;

  const handleAccountSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setFormErrorField(null);
    setFormSubmitting(true);

    try {
      const endpoint =
        modalMode === 'create'
          ? '/api/users/create'
          : `/api/users/${editingUser?.id}/update`;

      const payload: Record<string, string> = {
        name: form.name.trim(),
        nim_nip: form.nim_nip.trim(),
        email: form.email.trim().toLowerCase(),
        role: form.role,
      };

      if (modalMode === 'create' || form.password.length > 0) {
        payload.password = form.password;
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        setFormError(data.error || 'Gagal menyimpan data akun.');
        setFormErrorField(data.field || null);
        return;
      }

      if (modalMode === 'create') {
        const newAccount: AccountRecord = {
          id: data.user.id,
          name: data.user.name,
          email: data.user.email,
          nim_nip: data.user.nim_nip,
          role: data.user.role,
          createdAt: data.user.createdAt || new Date().toISOString(),
          activeBorrowings: 0,
          totalBorrowings: 0,
        };
        setUsers((prev) => [newAccount, ...prev]);
        setCurrentPage(1);
      } else if (editingUser) {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === editingUser.id
              ? {
                  ...u,
                  name: data.user.name,
                  email: data.user.email,
                  nim_nip: data.user.nim_nip,
                  role: data.user.role,
                }
              : u
          )
        );
      }

      setFeedback({
        type: 'success',
        message: data.message || 'Data akun berhasil disimpan.',
      });
      setIsAccountModalOpen(false);
    } catch {
      setFormError('Terjadi kesalahan jaringan saat menghubungi server.');
    } finally {
      setFormSubmitting(false);
    }
  };

  const openSingleDeleteModal = (account: AccountRecord) => {
    setDeleteError(null);
    setDeleteTarget({ mode: 'single', user: account });
  };

  const openBulkDeleteModal = () => {
    if (selectedIds.length === 0) return;
    setDeleteError(null);
    setDeleteTarget({
      mode: 'bulk',
      ids: selectedIds,
      count: selectedIds.length,
    });
  };

  const closeDeleteModal = () => {
    if (deleteSubmitting) return;
    setDeleteTarget(null);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteSubmitting(true);
    setDeleteError(null);

    try {
      if (deleteTarget.mode === 'single') {
        const targetId = deleteTarget.user.id;
        const res = await fetch(`/api/users/${targetId}/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        const data = await res.json();

        if (!res.ok) {
          setDeleteError(data.error || 'Gagal menghapus akun.');
          return;
        }

        setUsers((prev) => prev.filter((u) => u.id !== targetId));
        setSelectedIds((prev) => prev.filter((id) => id !== targetId));
        setFeedback({
          type: 'success',
          message: data.message || 'Akun berhasil dihapus.',
        });
        setDeleteTarget(null);
      } else {
        const res = await fetch('/api/users/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'delete',
            ids: deleteTarget.ids,
          }),
        });
        const data = await res.json();

        if (!res.ok) {
          setDeleteError(data.error || 'Gagal menghapus akun terpilih.');
          return;
        }

        const deletedSet = new Set<number>(data.deletedIds || []);
        setUsers((prev) => prev.filter((u) => !deletedSet.has(u.id)));
        setSelectedIds([]);
        setFeedback({
          type: 'success',
          message: data.message || 'Akun terpilih berhasil dihapus.',
        });
        setDeleteTarget(null);
      }
    } catch {
      setDeleteError('Terjadi kesalahan jaringan saat menghapus akun.');
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const handleBulkRoleChange = async (action: 'set_student' | 'set_admin') => {
    if (selectedIds.length === 0 || bulkLoading) return;
    setBulkLoading(action);
    setFeedback(null);

    try {
      const res = await fetch('/api/users/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ids: selectedIds,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setFeedback({
          type: 'error',
          message: data.error || 'Gagal memperbarui peran akun.',
        });
        return;
      }

      const targetRole: 'student' | 'admin' =
        action === 'set_admin' ? 'admin' : 'student';
      const updatedSet = new Set<number>(data.updatedIds || []);

      setUsers((prev) =>
        prev.map((u) => (updatedSet.has(u.id) ? { ...u, role: targetRole } : u))
      );
      setSelectedIds([]);
      setFeedback({
        type: 'success',
        message: data.message || 'Peran akun berhasil diperbarui.',
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Terjadi kesalahan jaringan saat memproses aksi massal.',
      });
    } finally {
      setBulkLoading(null);
    }
  };

  const startItemIndex =
    filteredUsers.length === 0 ? 0 : (safeCurrentPage - 1) * PAGE_SIZE + 1;
  const endItemIndex = Math.min(
    safeCurrentPage * PAGE_SIZE,
    filteredUsers.length
  );

  return (
    <div className="space-y-5">
      {/* Top Action Header Card */}
      <div className="bg-white p-5 rounded-xl border border-gray-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-ink tracking-tight">
            Manajemen Akun Pengguna
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Kelola akun mahasiswa dan petugas perpustakaan, peran akses, serta reset kata sandi
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] sm:min-h-0 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold border border-primary-dark/15 shadow-xs transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 self-start sm:self-auto"
        >
          <UserPlus className="w-4 h-4 shrink-0" />
          <span>Tambah Akun</span>
        </button>
      </div>

      {/* 4-Column Compact KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white p-4 rounded-xl border border-gray-200/80 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-ink border border-slate-200/80 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xl font-extrabold text-ink tabular-nums block leading-tight">
              {stats.total}
            </span>
            <span className="text-[11px] font-medium text-slate-500 block truncate mt-0.5">
              Total Akun Terdaftar
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-gray-200/80 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-primary-light text-primary border border-primary/15 flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xl font-extrabold text-ink tabular-nums block leading-tight">
              {stats.students}
            </span>
            <span className="text-[11px] font-medium text-slate-500 block truncate mt-0.5">
              Akun Mahasiswa
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-gray-200/80 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-indigo-light text-indigo-brand border border-indigo-brand/15 flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xl font-extrabold text-ink tabular-nums block leading-tight">
              {stats.admins}
            </span>
            <span className="text-[11px] font-medium text-slate-500 block truncate mt-0.5">
              Petugas / Admin
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-gray-200/80 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-700 border border-amber-200/80 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-xl font-extrabold text-ink tabular-nums block leading-tight">
              {stats.borrowingUsers}
            </span>
            <span className="text-[11px] font-medium text-slate-500 block truncate mt-0.5">
              Sedang Meminjam
            </span>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="alert"
          aria-live="polite"
          className={`px-4 py-3 rounded-xl border flex items-center justify-between gap-3 text-xs font-semibold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="truncate sm:whitespace-normal">{feedback.message}</span>
          </div>

          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Tutup pemberitahuan"
            className="p-1.5 rounded-md hover:bg-black/5 text-current transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Data Table Card */}
      <div className="bg-white rounded-xl border border-gray-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.03)] overflow-hidden">
        {/* Toolbar: Underline Tabs + Search */}
        <div className="px-4 sm:px-6 pt-3 border-b border-gray-200/80 flex flex-col md:flex-row md:items-end justify-between gap-3 bg-white">
          <div
            className="flex items-center gap-5 overflow-x-auto"
            role="tablist"
            aria-label="Filter peran pengguna"
          >
            {(
              [
                { id: 'all', label: 'Semua Akun', count: stats.total },
                { id: 'student', label: 'Mahasiswa', count: stats.students },
                { id: 'admin', label: 'Admin', count: stats.admins },
              ] as const
            ).map((tab) => {
              const isActive = roleFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setRoleFilter(tab.id);
                    setCurrentPage(1);
                  }}
                  className={`pb-3 px-1 text-xs transition-colors duration-150 border-b-2 cursor-pointer flex items-center gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                    isActive
                      ? 'border-primary text-ink font-bold'
                      : 'border-transparent text-slate-500 hover:text-ink font-medium'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[11px] font-mono tabular-nums ${
                      isActive
                        ? 'bg-primary-light text-primary font-bold'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search & Reset */}
          <div className="pb-3 flex items-center gap-2 w-full md:w-auto">
            <div className="relative flex-1 md:w-72">
              <label htmlFor="account-search" className="sr-only">
                Cari nama, NIM/NIP, atau email
              </label>
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="account-search"
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari nama, NIM/NIP, atau email..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 bg-surface-soft text-xs text-ink placeholder:text-slate-400 focus:outline-none focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15 transition-colors"
              />
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Active Column Filter / Sort Summary Bar */}
        {(borrowingFilter !== 'all' ||
          actionFilter !== 'all' ||
          sortOption !== 'newest') && (
          <div className="px-4 sm:px-6 py-2 bg-surface-soft/70 border-b border-gray-200/70 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-semibold text-slate-500">Filter &amp; Urutan Aktif:</span>

            {borrowingFilter !== 'all' && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 font-medium">
                <span>
                  Pinjaman:{' '}
                  {borrowingFilter === 'active'
                    ? 'Sedang Meminjam'
                    : borrowingFilter === 'none_active'
                    ? 'Tanpa Pinjaman Aktif'
                    : 'Belum Pernah Pinjam'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setBorrowingFilter('all');
                    setCurrentPage(1);
                  }}
                  aria-label="Hapus filter pinjaman"
                  className="text-slate-400 hover:text-ink cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {actionFilter !== 'all' && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 font-medium">
                <span>
                  Aksi:{' '}
                  {actionFilter === 'deletable'
                    ? 'Dapat Dihapus'
                    : 'Akun Dilindungi'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActionFilter('all');
                    setCurrentPage(1);
                  }}
                  aria-label="Hapus filter status aksi"
                  className="text-slate-400 hover:text-ink cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {sortOption !== 'newest' && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 font-medium">
                <span>
                  Urutan:{' '}
                  {sortOption === 'oldest'
                    ? 'Terlama Terdaftar'
                    : sortOption === 'name_asc'
                    ? 'Nama A → Z'
                    : sortOption === 'name_desc'
                    ? 'Nama Z → A'
                    : sortOption === 'nim_asc'
                    ? 'NIM/NIP Terkecil'
                    : sortOption === 'nim_desc'
                    ? 'NIM/NIP Terbesar'
                    : sortOption === 'loans_active_desc'
                    ? 'Pinjaman Aktif Terbanyak'
                    : 'Total Pinjaman Terbanyak'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSortOption('newest');
                    setCurrentPage(1);
                  }}
                  aria-label="Kembalikan urutan default"
                  className="text-slate-400 hover:text-ink cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>
        )}

        {/* Contextual Bulk Action Bar */}
        {selectedIds.length > 0 && (
          <div className="px-4 sm:px-6 py-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 text-xs">
              <span className="px-2.5 py-1 rounded-md bg-primary-light text-primary border border-primary/20 font-bold tabular-nums">
                {selectedIds.length} dipilih
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-slate-600 hover:text-ink font-semibold underline cursor-pointer transition-colors"
              >
                Batal pilih
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={bulkLoading !== null}
                onClick={() => handleBulkRoleChange('set_student')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 hover:border-slate-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {bulkLoading === 'set_student' && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                )}
                <span>Jadikan Mahasiswa</span>
              </button>

              <button
                type="button"
                disabled={bulkLoading !== null}
                onClick={() => handleBulkRoleChange('set_admin')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 hover:border-slate-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {bulkLoading === 'set_admin' && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                )}
                <span>Jadikan Admin</span>
              </button>

              <button
                type="button"
                disabled={bulkLoading !== null}
                onClick={openBulkDeleteModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white border border-rose-700/20 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Terpilih</span>
              </button>
            </div>
          </div>
        )}

        {/* Data Table */}
        <div className="overflow-x-auto">
          <table className="min-w-[960px] w-full table-fixed text-xs">
            <colgroup>
              <col className="w-11" />
              <col className="w-[26%]" />
              <col className="w-[16%]" />
              <col className="w-[12%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[18%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-gray-200/80 text-slate-500 font-bold uppercase tracking-wider text-[11px] bg-surface-soft">
                <th className="py-2.5 px-3 text-center align-middle">
                  <input
                    type="checkbox"
                    checked={allOnPageSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someOnPageSelected;
                    }}
                    onChange={toggleSelectAllOnPage}
                    disabled={selectableOnPage.length === 0}
                    aria-label="Pilih semua akun di halaman ini"
                    className="rounded accent-primary w-4 h-4 cursor-pointer align-middle disabled:cursor-not-allowed disabled:opacity-40"
                  />
                </th>

                {(
                  [
                    {
                      key: 'pengguna',
                      label: 'Pengguna',
                      active:
                        sortOption === 'name_asc' || sortOption === 'name_desc',
                    },
                    {
                      key: 'nim_nip',
                      label: 'NIM / NIP',
                      active:
                        sortOption === 'nim_asc' || sortOption === 'nim_desc',
                    },
                    {
                      key: 'peran',
                      label: 'Peran',
                      active: roleFilter !== 'all',
                    },
                    {
                      key: 'peminjaman',
                      label: 'Peminjaman',
                      active:
                        borrowingFilter !== 'all' ||
                        sortOption === 'loans_active_desc' ||
                        sortOption === 'loans_total_desc',
                    },
                    {
                      key: 'terdaftar',
                      label: 'Terdaftar',
                      active: sortOption === 'oldest',
                    },
                    {
                      key: 'aksi',
                      label: 'Aksi',
                      active: actionFilter !== 'all',
                    },
                  ] as const
                ).map((col) => {
                  const isOpen = openColumnMenu?.key === col.key;
                  const isHighlighted = isOpen || col.active;
                  return (
                    <th
                      key={col.key}
                      className="py-2.5 px-2 text-center align-middle"
                    >
                      <button
                        type="button"
                        data-column-menu-trigger
                        aria-haspopup="menu"
                        aria-expanded={isOpen}
                        onClick={(e) => toggleColumnMenu(col.key, e.currentTarget)}
                        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md uppercase tracking-wider text-[11px] font-bold transition-colors duration-150 cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                          isHighlighted
                            ? 'bg-primary-light text-primary border-primary/20'
                            : 'text-slate-500 hover:text-ink hover:bg-slate-200/60 border-transparent'
                        }`}
                      >
                        <span>{col.label}</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                            isOpen
                              ? 'rotate-180 text-primary'
                              : col.active
                              ? 'text-primary'
                              : 'text-slate-400'
                          }`}
                        />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {paginatedUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-6 text-center">
                    <div className="max-w-sm mx-auto space-y-3">
                      <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                        <Users className="w-5 h-5" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-ink">
                          {hasActiveFilter
                            ? 'Akun tidak ditemukan'
                            : 'Belum ada data akun pengguna'}
                        </p>
                        <p className="text-xs text-slate-500">
                          {hasActiveFilter
                            ? 'Tidak ada akun yang cocok dengan kombinasi filter atau kata kunci pencarian.'
                            : 'Tambahkan akun mahasiswa atau petugas perpustakaan pertama Anda.'}
                        </p>
                      </div>
                      <div className="pt-1">
                        {hasActiveFilter ? (
                          <button
                            type="button"
                            onClick={handleResetFilters}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reset Filter</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={openCreateModal}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Tambah Akun Pertama</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((account) => {
                  const isSelf = account.id === currentUserId;
                  const isLastAdmin = account.role === 'admin' && stats.admins <= 1;
                  const hasActiveLoans = account.activeBorrowings > 0;
                  const deleteDisabled = isSelf || isLastAdmin || hasActiveLoans;
                  const deleteReason = isSelf
                    ? 'Tidak dapat menghapus akun sendiri'
                    : isLastAdmin
                    ? 'Admin terakhir tidak dapat dihapus'
                    : hasActiveLoans
                    ? `Masih memiliki ${account.activeBorrowings} peminjaman aktif`
                    : `Hapus akun ${account.name}`;
                  const isSelected = selectedIds.includes(account.id);

                  return (
                    <tr
                      key={account.id}
                      className={`transition-colors duration-150 ${
                        isSelected ? 'bg-primary-light/30' : 'hover:bg-surface-soft'
                      }`}
                    >
                      <td className="py-3.5 px-3 text-center align-middle">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isSelf}
                          onChange={() => toggleRowSelection(account.id)}
                          aria-label={
                            isSelf
                              ? 'Akun Anda sendiri tidak dapat dipilih'
                              : `Pilih ${account.name}`
                          }
                          title={
                            isSelf
                              ? 'Akun Anda sendiri tidak dapat dipilih untuk aksi massal'
                              : undefined
                          }
                          className="rounded accent-primary w-4 h-4 cursor-pointer align-middle disabled:cursor-not-allowed disabled:opacity-35"
                        />
                      </td>

                      <td className="py-3.5 px-3 align-middle">
                        <div className="max-w-[236px] w-full mx-auto flex items-center gap-3 text-left">
                          <div
                            className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 border ${
                              account.role === 'admin'
                                ? 'bg-indigo-light text-indigo-brand border-indigo-brand/15'
                                : 'bg-primary-light text-primary border-primary/15'
                            }`}
                          >
                            {getInitials(account.name)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="font-bold text-ink truncate"
                                title={account.name}
                              >
                                {account.name}
                              </span>
                              {isSelf && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                                  Anda
                                </span>
                              )}
                            </div>
                            <span
                              className="text-[11px] text-slate-500 block truncate"
                              title={account.email}
                            >
                              {account.email}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-2 text-center align-middle font-mono text-xs font-semibold text-ink tabular-nums">
                        <span
                          className="block max-w-full truncate px-1"
                          title={account.nim_nip}
                        >
                          {account.nim_nip}
                        </span>
                      </td>

                      <td className="py-3.5 px-2 text-center align-middle whitespace-nowrap">
                        {account.role === 'admin' ? (
                          <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-light/70 text-indigo-brand border border-indigo-brand/20">
                            <Shield className="w-3 h-3" />
                            <span>Admin</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            <GraduationCap className="w-3 h-3" />
                            <span>Mahasiswa</span>
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-2 text-center align-middle whitespace-nowrap tabular-nums">
                        {account.totalBorrowings === 0 ? (
                          <span className="text-slate-400">Belum ada</span>
                        ) : (
                          <div className="inline-flex items-center justify-center gap-1.5">
                            {account.activeBorrowings > 0 ? (
                              <span className="font-semibold text-amber-700">
                                {account.activeBorrowings} aktif
                              </span>
                            ) : (
                              <span className="text-slate-500">0 aktif</span>
                            )}
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-500">
                              {account.totalBorrowings} total
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-2 text-center align-middle text-slate-600 whitespace-nowrap">
                        {formatDate(account.createdAt)}
                      </td>

                      <td className="py-3.5 px-2 text-center align-middle whitespace-nowrap">
                        <div className="inline-flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(account)}
                            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                          >
                            <Pencil className="w-3.5 h-3.5 text-slate-500" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            disabled={deleteDisabled}
                            title={deleteReason}
                            aria-label={deleteReason}
                            onClick={() => openSingleDeleteModal(account)}
                            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium border border-transparent text-rose-700 hover:bg-rose-50 hover:border-rose-200 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:border-transparent"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-gray-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500 bg-white">
          <span className="tabular-nums">
            {filteredUsers.length === 0
              ? 'Menampilkan 0 dari 0 akun'
              : `Menampilkan ${startItemIndex}–${endItemIndex} dari ${filteredUsers.length} akun`}
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safeCurrentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              aria-label="Halaman sebelumnya"
              className="w-8 h-8 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((page) => {
              const isCurrent = page === safeCurrentPage;
              return (
                <button
                  key={page}
                  type="button"
                  onClick={() => setCurrentPage(page)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`w-8 h-8 rounded-md text-xs font-bold tabular-nums flex items-center justify-center transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-primary text-white border border-primary-dark/15 shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {page}
                </button>
              );
            })}

            <button
              type="button"
              disabled={safeCurrentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Halaman berikutnya"
              className="w-8 h-8 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Create / Edit Account Modal */}
      {isAccountModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAccountModal();
          }}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl p-6 max-w-lg w-full shadow-2xl border border-gray-200 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <span className="text-[11px] font-mono font-bold text-primary uppercase tracking-wider">
                  {modalMode === 'create' ? 'Akun Baru' : `ID #${editingUser?.id}`}
                </span>
                <h2
                  id="account-modal-title"
                  className="text-base font-extrabold text-ink mt-0.5"
                >
                  {modalMode === 'create'
                    ? 'Tambah Akun Pengguna'
                    : 'Edit Informasi Akun'}
                </h2>
              </div>

              <button
                type="button"
                onClick={closeAccountModal}
                disabled={formSubmitting}
                aria-label="Tutup modal formulir akun"
                className="p-1.5 rounded-md text-slate-400 hover:text-ink hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleAccountSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="account-name"
                  className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5"
                >
                  Nama Lengkap
                </label>
                <input
                  id="account-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Contoh: Nadia Kusuma"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-200 bg-surface-soft text-xs text-ink placeholder:text-slate-400 focus:outline-none focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15 transition-colors"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="account-nim-nip"
                    className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5"
                  >
                    NIM / NIP
                  </label>
                  <input
                    id="account-nim-nip"
                    type="text"
                    required
                    value={form.nim_nip}
                    onChange={(e) => {
                      setForm({ ...form, nim_nip: e.target.value });
                      if (formErrorField === 'nim_nip') setFormErrorField(null);
                    }}
                    placeholder="Contoh: 220101045"
                    className={`w-full px-3.5 py-2.5 rounded-lg border bg-surface-soft text-xs font-mono text-ink placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 transition-colors ${
                      formErrorField === 'nim_nip'
                        ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20'
                        : 'border-gray-200 focus:border-primary focus:ring-primary/15'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="account-email"
                    className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5"
                  >
                    Email Kampus
                  </label>
                  <input
                    id="account-email"
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => {
                      setForm({ ...form, email: e.target.value });
                      if (formErrorField === 'email') setFormErrorField(null);
                    }}
                    placeholder="nama@kampus.ac.id"
                    className={`w-full px-3.5 py-2.5 rounded-lg border bg-surface-soft text-xs text-ink placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 transition-colors ${
                      formErrorField === 'email'
                        ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20'
                        : 'border-gray-200 focus:border-primary focus:ring-primary/15'
                    }`}
                  />
                </div>
              </div>

              <div>
                <span className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Peran Akses
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={isRoleLocked}
                    onClick={() => setForm({ ...form, role: 'student' })}
                    className={`p-3 rounded-lg border text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-60 disabled:cursor-not-allowed ${
                      form.role === 'student'
                        ? 'border-primary bg-primary-light/50 text-ink'
                        : 'border-gray-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold text-xs">
                      <GraduationCap
                        className={`w-4 h-4 ${
                          form.role === 'student' ? 'text-primary' : 'text-slate-400'
                        }`}
                      />
                      <span>Mahasiswa</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Pinjam buku &amp; lihat riwayat
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={isRoleLocked}
                    onClick={() => setForm({ ...form, role: 'admin' })}
                    className={`p-3 rounded-lg border text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-brand/30 disabled:opacity-60 disabled:cursor-not-allowed ${
                      form.role === 'admin'
                        ? 'border-indigo-brand bg-indigo-light/60 text-ink'
                        : 'border-gray-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold text-xs">
                      <Shield
                        className={`w-4 h-4 ${
                          form.role === 'admin'
                            ? 'text-indigo-brand'
                            : 'text-slate-400'
                        }`}
                      />
                      <span>Admin / Pustakawan</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Kelola buku, ACC &amp; akun
                    </p>
                  </button>
                </div>

                {isRoleLocked && (
                  <p className="text-[11px] text-amber-700 font-medium mt-1.5">
                    {isEditingSelf
                      ? 'Peran akun Anda sendiri tidak dapat diturunkan dari Admin.'
                      : 'Peran admin terakhir di sistem tidak dapat diubah menjadi Mahasiswa.'}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="account-password"
                  className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5"
                >
                  {modalMode === 'create'
                    ? 'Kata Sandi'
                    : 'Kata Sandi Baru (Opsional)'}
                </label>
                <div className="relative">
                  <input
                    id="account-password"
                    type={showPassword ? 'text' : 'password'}
                    required={modalMode === 'create'}
                    minLength={6}
                    value={form.password}
                    onChange={(e) => {
                      setForm({ ...form, password: e.target.value });
                      if (formErrorField === 'password') setFormErrorField(null);
                    }}
                    placeholder={
                      modalMode === 'create'
                        ? 'Minimal 6 karakter'
                        : 'Kosongkan jika tidak ingin mengubah kata sandi'
                    }
                    className={`w-full pl-3.5 pr-10 py-2.5 rounded-lg border bg-surface-soft text-xs text-ink placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 transition-colors ${
                      formErrorField === 'password'
                        ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20'
                        : 'border-gray-200 focus:border-primary focus:ring-primary/15'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? 'Sembunyikan kata sandi'
                        : 'Tampilkan kata sandi'
                    }
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-ink hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {modalMode === 'edit' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Kosongkan kolom ini jika tidak ingin mengganti kata sandi pengguna.
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={formSubmitting}
                  onClick={closeAccountModal}
                  className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={formSubmitting}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold border border-primary-dark/15 shadow-xs transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {formSubmitting && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                  )}
                  <span>
                    {formSubmitting
                      ? 'Menyimpan...'
                      : modalMode === 'create'
                      ? 'Tambah Akun'
                      : 'Simpan Perubahan'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteModal();
          }}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl p-6 max-w-md w-full shadow-2xl border border-gray-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h2
                    id="delete-modal-title"
                    className="text-base font-extrabold text-ink"
                  >
                    {deleteTarget.mode === 'single'
                      ? 'Konfirmasi Hapus Akun'
                      : `Hapus ${deleteTarget.count} Akun Terpilih`}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tindakan ini bersifat permanen dan tidak dapat dibatalkan.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={closeDeleteModal}
                aria-label="Tutup dialog konfirmasi hapus"
                className="p-1.5 rounded-md text-slate-400 hover:text-ink hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteTarget.mode === 'single' ? (
              <div className="p-3.5 rounded-lg bg-surface-soft border border-gray-200 space-y-1 text-xs">
                <p className="font-bold text-ink">{deleteTarget.user.name}</p>
                <p className="font-mono text-slate-600">
                  NIM/NIP: {deleteTarget.user.nim_nip}
                </p>
                <p className="text-slate-500">{deleteTarget.user.email}</p>
              </div>
            ) : (
              <div className="p-3.5 rounded-lg bg-surface-soft border border-gray-200 text-xs text-slate-700">
                Sebanyak <span className="font-bold text-ink">{deleteTarget.count} akun</span>{' '}
                dipilih untuk dihapus. Akun yang masih memiliki transaksi peminjaman aktif atau menjadi admin terakhir akan dilewati secara otomatis.
              </div>
            )}

            <p className="text-xs text-slate-600 leading-relaxed">
              Riwayat notifikasi dan data transaksi peminjaman yang sudah selesai milik akun ini juga akan ikut dihapus dari basis data.
            </p>

            {deleteError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="pt-2 border-t border-gray-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={closeDeleteModal}
                className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold border border-rose-700/20 shadow-xs transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {deleteSubmitting && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                )}
                <span>
                  {deleteSubmitting
                    ? 'Menghapus...'
                    : deleteTarget.mode === 'single'
                    ? 'Hapus Akun'
                    : 'Hapus Terpilih'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Column Header Filter & Sort Dropdown Popover */}
      {openColumnMenu && (
        <div
          role="menu"
          data-column-menu-popover
          style={{
            top: `${openColumnMenu.top}px`,
            left: `${openColumnMenu.left}px`,
          }}
          className="fixed z-40 w-56 bg-white rounded-lg border border-slate-200 shadow-lg p-1.5 text-xs text-ink"
        >
          {openColumnMenu.key === 'pengguna' && (
            <div className="space-y-0.5">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Urutkan Pengguna
              </div>
              {(
                [
                  { id: 'name_asc', label: 'Nama A → Z' },
                  { id: 'name_desc', label: 'Nama Z → A' },
                  { id: 'newest', label: 'Urutan Default (Terbaru)' },
                ] as const
              ).map((opt) => {
                const selected = sortOption === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSortOption(opt.id);
                      setCurrentPage(1);
                      setOpenColumnMenu(null);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary-light/70 text-primary font-semibold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {openColumnMenu.key === 'nim_nip' && (
            <div className="space-y-0.5">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Urutkan NIM / NIP
              </div>
              {(
                [
                  { id: 'nim_asc', label: 'Nomor Terkecil → Terbesar' },
                  { id: 'nim_desc', label: 'Nomor Terbesar → Terkecil' },
                  { id: 'newest', label: 'Urutan Default (Terbaru)' },
                ] as const
              ).map((opt) => {
                const selected = sortOption === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSortOption(opt.id);
                      setCurrentPage(1);
                      setOpenColumnMenu(null);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary-light/70 text-primary font-semibold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {openColumnMenu.key === 'peran' && (
            <div className="space-y-0.5">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Filter Peran
              </div>
              {(
                [
                  { id: 'all', label: `Semua Peran (${stats.total})` },
                  { id: 'student', label: `Mahasiswa (${stats.students})` },
                  { id: 'admin', label: `Admin (${stats.admins})` },
                ] as const
              ).map((opt) => {
                const selected = roleFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setRoleFilter(opt.id);
                      setCurrentPage(1);
                      setOpenColumnMenu(null);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary-light/70 text-primary font-semibold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {openColumnMenu.key === 'peminjaman' && (
            <div className="space-y-1">
              <div className="space-y-0.5">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Filter Status Pinjam
                </div>
                {(
                  [
                    { id: 'all', label: 'Semua Status Pinjam' },
                    { id: 'active', label: 'Sedang Meminjam (Aktif)' },
                    { id: 'none_active', label: 'Tanpa Pinjaman Aktif' },
                    { id: 'never', label: 'Belum Pernah Meminjam' },
                  ] as const
                ).map((opt) => {
                  const selected = borrowingFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setBorrowingFilter(opt.id);
                        setCurrentPage(1);
                        setOpenColumnMenu(null);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-primary-light/70 text-primary font-semibold'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-slate-100 pt-1 space-y-0.5">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Urutkan Pinjaman
                </div>
                {(
                  [
                    { id: 'loans_active_desc', label: 'Pinjaman Aktif Terbanyak' },
                    { id: 'loans_total_desc', label: 'Total Riwayat Terbanyak' },
                  ] as const
                ).map((opt) => {
                  const selected = sortOption === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setSortOption(opt.id);
                        setCurrentPage(1);
                        setOpenColumnMenu(null);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-primary-light/70 text-primary font-semibold'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {openColumnMenu.key === 'terdaftar' && (
            <div className="space-y-0.5">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Urutkan Tanggal Daftar
              </div>
              {(
                [
                  { id: 'newest', label: 'Terbaru Terdaftar' },
                  { id: 'oldest', label: 'Terlama Terdaftar' },
                ] as const
              ).map((opt) => {
                const selected = sortOption === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSortOption(opt.id);
                      setCurrentPage(1);
                      setOpenColumnMenu(null);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary-light/70 text-primary font-semibold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {openColumnMenu.key === 'aksi' && (
            <div className="space-y-0.5">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Filter Status Akun
              </div>
              {(
                [
                  { id: 'all', label: 'Semua Akun' },
                  { id: 'deletable', label: 'Dapat Dihapus' },
                  { id: 'protected', label: 'Akun Dilindungi / Aktif Pinjam' },
                ] as const
              ).map((opt) => {
                const selected = actionFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActionFilter(opt.id);
                      setCurrentPage(1);
                      setOpenColumnMenu(null);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-primary-light/70 text-primary font-semibold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}

              {hasActiveFilter && (
                <div className="border-t border-slate-100 pt-1 mt-1">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleResetFilters}
                    className="w-full px-2.5 py-1.5 rounded-md flex items-center gap-1.5 text-left text-rose-700 hover:bg-rose-50 font-semibold transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Semua Filter</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

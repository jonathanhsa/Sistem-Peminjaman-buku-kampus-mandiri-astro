import type { APIRoute } from 'astro';
import { db, schema } from '../../../db';
import { and, eq, inArray } from 'drizzle-orm';
import { getCurrentUser } from '../../../lib/auth';

type BulkUserAction = 'delete' | 'set_student' | 'set_admin';

const ACTIVE_BORROWING_STATUSES = ['pending', 'borrowed', 'overdue', 'return_pending'] as const;

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request, cookies }) => {
  const currentUser = await getCurrentUser(cookies);
  if (!currentUser || currentUser.role !== 'admin') {
    return jsonResponse({ error: 'Akses hanya untuk petugas perpustakaan.' }, 403);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Format request tidak valid.' }, 400);
  }

  const action = body.action as BulkUserAction;
  const rawIds = Array.isArray(body.ids) ? body.ids : [];
  const ids: number[] = Array.from(
    new Set(
      rawIds
        .map((v) => parseInt(String(v), 10))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  );

  if (!action || ids.length === 0) {
    return jsonResponse({ error: 'Pilih minimal satu akun dan tindakan yang valid.' }, 400);
  }

  try {
    if (action === 'set_admin') {
      const existingRows = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(inArray(schema.users.id, ids))
        .all();

      const validIds = existingRows.map((u) => u.id);
      if (validIds.length === 0) {
        return jsonResponse({ error: 'Akun terpilih tidak ditemukan.' }, 404);
      }

      await db
        .update(schema.users)
        .set({ role: 'admin' })
        .where(inArray(schema.users.id, validIds))
        .run();

      return jsonResponse({
        success: true,
        processedCount: validIds.length,
        skippedCount: ids.length - validIds.length,
        updatedIds: validIds,
        message: `${validIds.length} akun berhasil diubah perannya menjadi Admin.`,
      });
    }

    if (action === 'set_student') {
      const allAdmins = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.role, 'admin'))
        .all();

      const adminIds = new Set(allAdmins.map((a) => a.id));
      const candidateIds = ids.filter((id) => id !== currentUser.id);

      // Protect at least one admin in the system
      const remainingAdmins = allAdmins.filter((a) => !candidateIds.includes(a.id));
      let protectedAdminId: number | null = null;
      if (remainingAdmins.length === 0 && allAdmins.length > 0) {
        const firstSelectedAdmin = candidateIds.find((id) => adminIds.has(id));
        if (firstSelectedAdmin !== undefined) {
          protectedAdminId = firstSelectedAdmin;
        }
      }

      const finalIds = candidateIds.filter((id) => id !== protectedAdminId);
      const skippedCount = ids.length - finalIds.length;

      if (finalIds.length === 0) {
        return jsonResponse(
          {
            error:
              'Tidak ada akun yang dapat diubah ke Mahasiswa (akun Anda sendiri dan admin terakhir dilindungi).',
          },
          400
        );
      }

      await db
        .update(schema.users)
        .set({ role: 'student' })
        .where(inArray(schema.users.id, finalIds))
        .run();

      const message =
        skippedCount > 0
          ? `${finalIds.length} akun diubah menjadi Mahasiswa. ${skippedCount} akun dilindungi/dilewati.`
          : `${finalIds.length} akun berhasil diubah perannya menjadi Mahasiswa.`;

      return jsonResponse({
        success: true,
        processedCount: finalIds.length,
        skippedCount,
        updatedIds: finalIds,
        message,
      });
    }

    if (action === 'delete') {
      const withoutSelf = ids.filter((id) => id !== currentUser.id);

      if (withoutSelf.length === 0) {
        return jsonResponse(
          { error: 'Anda tidak dapat menghapus akun yang sedang digunakan.' },
          400
        );
      }

      const activeLoans = await db
        .select({ userId: schema.borrowings.userId })
        .from(schema.borrowings)
        .where(
          and(
            inArray(schema.borrowings.userId, withoutSelf),
            inArray(schema.borrowings.status, [...ACTIVE_BORROWING_STATUSES])
          )
        )
        .all();

      const blockedByLoans = new Set(activeLoans.map((l) => l.userId));
      let deletableIds = withoutSelf.filter((id) => !blockedByLoans.has(id));

      // Protect at least one admin in the system
      const allAdmins = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.role, 'admin'))
        .all();
      const adminIds = new Set(allAdmins.map((a) => a.id));
      const remainingAdmins = allAdmins.filter((a) => !deletableIds.includes(a.id));

      if (remainingAdmins.length === 0 && allAdmins.length > 0) {
        const adminToKeep = deletableIds.find((id) => adminIds.has(id));
        if (adminToKeep !== undefined) {
          deletableIds = deletableIds.filter((id) => id !== adminToKeep);
        }
      }

      const skippedCount = ids.length - deletableIds.length;

      if (deletableIds.length === 0) {
        return jsonResponse(
          {
            error:
              'Tidak ada akun terpilih yang dapat dihapus karena akun sedang digunakan, admin terakhir, atau masih memiliki peminjaman aktif.',
          },
          400
        );
      }

      await db
        .delete(schema.notifications)
        .where(inArray(schema.notifications.userId, deletableIds))
        .run();
      await db
        .delete(schema.borrowings)
        .where(inArray(schema.borrowings.userId, deletableIds))
        .run();
      await db.delete(schema.users).where(inArray(schema.users.id, deletableIds)).run();

      const message =
        skippedCount > 0
          ? `${deletableIds.length} akun dihapus. ${skippedCount} akun dilewati karena dilindungi atau masih memiliki peminjaman aktif.`
          : `${deletableIds.length} akun berhasil dihapus.`;

      return jsonResponse({
        success: true,
        processedCount: deletableIds.length,
        skippedCount,
        deletedIds: deletableIds,
        message,
      });
    }

    return jsonResponse({ error: 'Aksi massal tidak dikenali.' }, 400);
  } catch (error) {
    console.error('[users/bulk] Unexpected error:', error);
    return jsonResponse({ error: 'Gagal menjalankan aksi massal.' }, 500);
  }
};

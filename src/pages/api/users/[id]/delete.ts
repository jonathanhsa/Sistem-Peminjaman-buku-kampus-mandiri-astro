import type { APIRoute } from 'astro';
import { db, schema } from '../../../../db';
import { and, eq, inArray } from 'drizzle-orm';
import { getCurrentUser } from '../../../../lib/auth';

const ACTIVE_BORROWING_STATUSES = ['pending', 'borrowed', 'overdue', 'return_pending'] as const;

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ params, cookies }) => {
  const currentUser = await getCurrentUser(cookies);
  if (!currentUser || currentUser.role !== 'admin') {
    return jsonResponse({ error: 'Akses hanya untuk petugas perpustakaan.' }, 403);
  }

  const id = parseInt(params.id || '0', 10);
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'ID akun tidak valid.' }, 400);
  }

  try {
    const targetUser = await db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        role: schema.users.role,
      })
      .from(schema.users)
      .where(eq(schema.users.id, id))
      .get();

    if (!targetUser) {
      return jsonResponse({ error: 'Akun tidak ditemukan.' }, 404);
    }

    if (id === currentUser.id) {
      return jsonResponse({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan.' }, 400);
    }

    if (targetUser.role === 'admin') {
      const admins = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.role, 'admin'))
        .all();

      if (admins.length <= 1) {
        return jsonResponse({ error: 'Tidak dapat menghapus satu-satunya akun Admin yang tersisa.' }, 400);
      }
    }

    const activeLoans = await db
      .select({ id: schema.borrowings.id })
      .from(schema.borrowings)
      .where(
        and(
          eq(schema.borrowings.userId, id),
          inArray(schema.borrowings.status, [...ACTIVE_BORROWING_STATUSES])
        )
      )
      .all();

    if (activeLoans.length > 0) {
      return jsonResponse(
        {
          error: `Akun tidak dapat dihapus karena masih memiliki ${activeLoans.length} transaksi peminjaman aktif.`,
        },
        400
      );
    }

    await db.delete(schema.notifications).where(eq(schema.notifications.userId, id)).run();
    await db.delete(schema.borrowings).where(eq(schema.borrowings.userId, id)).run();
    await db.delete(schema.users).where(eq(schema.users.id, id)).run();

    return jsonResponse(
      {
        success: true,
        message: `Akun "${targetUser.name}" berhasil dihapus.`,
      },
      200
    );
  } catch (error) {
    console.error('[users/delete] Unexpected error:', error);
    return jsonResponse({ error: 'Gagal menghapus akun.' }, 500);
  }
};

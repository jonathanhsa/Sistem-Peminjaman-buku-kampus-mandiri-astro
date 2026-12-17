import type { APIRoute } from 'astro';
import { db, schema } from '../../../../db';
import { and, eq, gt, sql } from 'drizzle-orm';
import { getCurrentUser } from '../../../../lib/auth';
import { calculateDueDate } from '../../../../lib/fine';

export const POST: APIRoute = async ({ params, request, cookies, redirect }) => {
  const user = await getCurrentUser(cookies);
  if (!user || user.role !== 'admin') {
    return new Response(JSON.stringify({ error: 'Akses hanya untuk petugas perpustakaan.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const id = parseInt(params.id || '0', 10);
  if (!id) {
    return new Response(JSON.stringify({ error: 'ID peminjaman tidak valid.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const borrowing = await db.select().from(schema.borrowings).where(eq(schema.borrowings.id, id)).get();
  if (!borrowing) {
    return new Response(JSON.stringify({ error: 'Peminjaman tidak ditemukan.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (borrowing.status !== 'pending') {
    return new Response(JSON.stringify({ error: 'Peminjaman sudah diproses sebelumnya.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Check item stock
  const item = await db.select().from(schema.items).where(eq(schema.items.id, borrowing.itemId)).get();
  if (!item || item.stock <= 0) {
    return new Response(JSON.stringify({ error: 'Stok buku tidak mencukupi untuk disetujui.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const now = new Date();
  const borrowDate = now.toISOString();

  // Hitung kembali tanggal jatuh tempo berdasarkan durasi yang diajukan sebelumnya (1 - 10 hari)
  const dDue = new Date(borrowing.dueDate);
  const dBorrow = new Date(borrowing.borrowDate);
  dDue.setHours(0, 0, 0, 0);
  dBorrow.setHours(0, 0, 0, 0);
  const diffTime = dDue.getTime() - dBorrow.getTime();
  const diffDays = Math.max(1, Math.min(10, Math.round(diffTime / (24 * 60 * 60 * 1000)))) || 7;

  const dueDate = calculateDueDate(now, diffDays);

  // Atomic stock reservation (prevents negative stock on concurrent approvals)
  const reservedItem = await db
    .update(schema.items)
    .set({ stock: sql`stock - 1` })
    .where(and(eq(schema.items.id, borrowing.itemId), gt(schema.items.stock, 0)))
    .returning({ id: schema.items.id })
    .get();

  if (!reservedItem) {
    return new Response(JSON.stringify({ error: 'Stok buku tidak mencukupi untuk disetujui.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Atomic state transition: only approve if still 'pending'
  const updatedBorrowing = await db
    .update(schema.borrowings)
    .set({
      status: 'borrowed',
      borrowDate,
      dueDate,
    })
    .where(and(eq(schema.borrowings.id, id), eq(schema.borrowings.status, 'pending')))
    .returning({ id: schema.borrowings.id })
    .get();

  if (!updatedBorrowing) {
    // Roll back stock reservation if another request already processed this borrowing
    await db
      .update(schema.items)
      .set({ stock: sql`stock + 1` })
      .where(eq(schema.items.id, borrowing.itemId))
      .run();

    return new Response(JSON.stringify({ error: 'Peminjaman sudah diproses sebelumnya.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Notify student
  await db.insert(schema.notifications)
    .values({
      userId: borrowing.userId,
      title: 'Peminjaman Disetujui',
      message: `Peminjaman ${item.name} (${borrowing.borrowingCode}) telah disetujui oleh petugas perpustakaan. Silakan ambil buku di loket.`,
      type: 'success',
      isRead: false,
    })
    .run();

  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return new Response(
      JSON.stringify({
        success: true,
        message: 'Peminjaman berhasil disetujui.',
        borrowDate,
        dueDate,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  return redirect('/admin/peminjaman', 302);
};


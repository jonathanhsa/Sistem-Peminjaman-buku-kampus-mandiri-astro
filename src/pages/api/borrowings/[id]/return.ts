import type { APIRoute } from 'astro';
import { db, schema } from '../../../../db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getCurrentUser } from '../../../../lib/auth';
import { calculateFine } from '../../../../lib/fine';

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

  if (borrowing.status === 'returned') {
    return new Response(JSON.stringify({ error: 'Buku sudah dikembalikan sebelumnya.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (
    borrowing.status !== 'borrowed' &&
    borrowing.status !== 'overdue' &&
    borrowing.status !== 'return_pending'
  ) {
    return new Response(
      JSON.stringify({
        error: 'Transaksi ini belum disetujui atau telah ditolak, sehingga tidak dapat diproses sebagai pengembalian.',
      }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  const contentType = request.headers.get('content-type') || '';
  let markFinePaid = false;

  if (contentType.includes('application/json')) {
    const body = await request.json().catch(() => ({}));
    markFinePaid = body.markFinePaid === true || body.finePaid === true;
  } else {
    const formData = await request.formData().catch(() => null);
    if (formData) {
      markFinePaid = formData.get('markFinePaid') === 'on' || formData.get('markFinePaid') === 'true';
    }
  }

  const now = new Date();
  const returnDate = now.toISOString();

  // Calculate fine
  const { fineAmount } = calculateFine(borrowing.dueDate, now);
  const finalFine = Math.max(borrowing.fineAmount, fineAmount);

  // Wajib lunas saat pengembalian jika ada denda keterlambatan
  if (finalFine > 0 && !borrowing.finePaidAt && !markFinePaid) {
    return new Response(
      JSON.stringify({
        error: `Terdapat denda keterlambatan sebesar Rp ${finalFine.toLocaleString('id-ID')}. Denda wajib dilunasi terlebih dahulu kepada petugas sebelum pengembalian dapat diselesaikan.`,
      }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  const finePaidAt = finalFine > 0 ? (borrowing.finePaidAt || returnDate) : borrowing.finePaidAt;

  // 1. Atomic update borrowing to returned (prevents double-return stock inflation)
  const updatedBorrowing = await db
    .update(schema.borrowings)
    .set({
      status: 'returned',
      returnDate,
      fineAmount: finalFine,
      finePaidAt,
    })
    .where(
      and(
        eq(schema.borrowings.id, id),
        inArray(schema.borrowings.status, ['borrowed', 'overdue', 'return_pending'])
      )
    )
    .returning({ id: schema.borrowings.id })
    .get();

  if (!updatedBorrowing) {
    return new Response(JSON.stringify({ error: 'Buku sudah dikembalikan atau diproses sebelumnya.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // 2. Increase item stock by 1
  await db.update(schema.items)
    .set({ stock: sql`stock + 1` })
    .where(eq(schema.items.id, borrowing.itemId))
    .run();

  // 3. Notify student
  const item = await db.select().from(schema.items).where(eq(schema.items.id, borrowing.itemId)).get();
  await db.insert(schema.notifications)
    .values({
      userId: borrowing.userId,
      title: 'Pengembalian Buku Berhasil',
      message: `Buku ${item?.name || ''} (${borrowing.borrowingCode}) telah sukses dikembalikan ke petugas perpustakaan.${
        finalFine > 0 ? ` Denda keterlambatan Rp ${finalFine.toLocaleString('id-ID')} telah lunas.` : ''
      }`,
      type: 'success',
      isRead: false,
    })
    .run();

  if (contentType.includes('application/json')) {
    return new Response(
      JSON.stringify({
        success: true,
        message: 'Pengembalian buku berhasil dicatat.',
        fineAmount: finalFine,
        finePaidAt,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const referer = request.headers.get('referer');
  if (referer && referer.includes('/admin/verifikasi')) {
    return redirect('/admin/verifikasi?status=success', 302);
  }

  return redirect('/admin/peminjaman', 302);
};

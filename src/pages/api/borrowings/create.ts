import type { APIRoute } from 'astro';
import { db, schema } from '../../../db';
import { eq, and, inArray, isNull, gt } from 'drizzle-orm';
import { getCurrentUser } from '../../../lib/auth';
import { calculateFine, calculateDueDate } from '../../../lib/fine';

function generateBorrowingCode(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  for (let i = 0; i < 4; i++) {
    rand += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `PJM-${year}${month}${day}-${rand}`;
}

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    const user = await getCurrentUser(cookies);
    if (!user) {
      return new Response(JSON.stringify({ error: 'Silakan login terlebih dahulu.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    let itemCode = '';
    let notes = '';
    let durationDays = 7;

    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const body = await request.json();
      itemCode = body.itemCode || body.item_code || '';
      notes = body.notes || '';
      if (body.durationDays !== undefined && body.durationDays !== null && body.durationDays !== '') {
        durationDays = parseInt(body.durationDays, 10);
      } else if (body.duration !== undefined && body.duration !== null && body.duration !== '') {
        durationDays = parseInt(body.duration, 10);
      }
    } else {
      const formData = await request.formData();
      itemCode = formData.get('itemCode')?.toString() || formData.get('item_code')?.toString() || '';
      notes = formData.get('notes')?.toString() || '';
      const durVal = formData.get('durationDays') || formData.get('duration');
      if (durVal) {
        durationDays = parseInt(durVal.toString(), 10);
      }
    }

    if (!itemCode.trim()) {
      return new Response(JSON.stringify({ error: 'Kode buku tidak boleh kosong.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (isNaN(durationDays) || durationDays < 1 || durationDays > 10) {
      return new Response(
        JSON.stringify({ error: 'Durasi peminjaman tidak valid (minimal 1 hari dan maksimal 10 hari).' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 1. Find item
    const item = await db
      .select()
      .from(schema.items)
      .where(eq(schema.items.itemCode, itemCode.trim().toUpperCase()))
      .get();

    if (!item) {
      return new Response(JSON.stringify({ error: 'Buku tidak ditemukan dalam katalog perpustakaan.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 2. Check item status & stock
    if (item.status === 'maintenance' || item.stock <= 0) {
      return new Response(
        JSON.stringify({
          error:
            item.status === 'maintenance'
              ? 'Buku ini sedang dalam masa perbaikan/penjilidan.'
              : 'Stok buku ini saat ini sedang habis.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 3. Check unpaid fines in DB
    const unpaidFine = await db
      .select()
      .from(schema.borrowings)
      .where(
        and(
          eq(schema.borrowings.userId, user.id),
          gt(schema.borrowings.fineAmount, 0),
          isNull(schema.borrowings.finePaidAt)
        )
      )
      .get();

    if (unpaidFine) {
      return new Response(
        JSON.stringify({
          error:
            'Anda memiliki denda keterlambatan yang belum lunas. Silakan selesaikan denda di petugas perpustakaan sebelum meminjam buku baru.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 4. Check active borrowings (pending, borrowed, return_pending, overdue)
    const activeBorrowings = await db
      .select()
      .from(schema.borrowings)
      .where(
        and(
          eq(schema.borrowings.userId, user.id),
          inArray(schema.borrowings.status, ['pending', 'borrowed', 'return_pending', 'overdue'])
        )
      )
      .all();

    // Block new borrowing if any active item is currently overdue
    const hasActiveOverdue = activeBorrowings.some(
      (b) => b.status !== 'pending' && (b.status === 'overdue' || calculateFine(b.dueDate).isOverdue)
    );
    if (hasActiveOverdue) {
      return new Response(
        JSON.stringify({
          error:
            'Anda memiliki buku pinjaman yang telah melewati batas waktu pengembalian (terlambat). Silakan kembalikan buku dan lunasi denda di loket perpustakaan terlebih dahulu.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (activeBorrowings.length >= 3) {
      return new Response(
        JSON.stringify({
          error: 'Batas peminjaman tercapai (maksimal 3 peminjaman aktif secara bersamaan).',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 5. Generate dates: user specified duration (1-10 calendar days, end of day 23:59:59)
    const now = new Date();
    const borrowDate = now.toISOString();
    const dueDate = calculateDueDate(now, durationDays);

    let borrowingCode = generateBorrowingCode();
    // Ensure uniqueness
    while (
      await db.select().from(schema.borrowings).where(eq(schema.borrowings.borrowingCode, borrowingCode)).get()
    ) {
      borrowingCode = generateBorrowingCode();
    }

    // Insert borrowing
    const [newBorrowing] = await db
      .insert(schema.borrowings)
      .values({
        borrowingCode,
        userId: user.id,
        itemId: item.id,
        borrowDate,
        dueDate,
        status: 'pending',
        fineAmount: 0,
        notes: notes.trim() || null,
      })
      .returning();

    // Create notification
    await db.insert(schema.notifications)
      .values({
        userId: user.id,
        title: 'Pengajuan Peminjaman Berhasil',
        message: `Pengajuan peminjaman ${item.name} (${borrowingCode}) telah dibuat. Tunjukkan bukti QR ke petugas untuk verifikasi.`,
        type: 'info',
        isRead: false,
      })
      .run();

    if (!contentType.includes('application/json')) {
      return new Response(null, {
        status: 302,
        headers: { Location: `/riwayat/${borrowingCode}` },
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        borrowingCode,
        redirectUrl: `/riwayat/${borrowingCode}`,
        borrowing: newBorrowing,
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('[borrowings/create] Unexpected error:', error);
    return new Response(JSON.stringify({ error: 'Gagal memproses peminjaman. Silakan coba lagi.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

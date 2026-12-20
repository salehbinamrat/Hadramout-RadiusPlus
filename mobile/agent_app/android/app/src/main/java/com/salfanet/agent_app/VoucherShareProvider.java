package com.salfanet.agent_app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;

/** One read-only PDF grant. The unexported provider never stores a file. */
public final class VoucherShareProvider extends ContentProvider {
    private static final String TYPE = "application/pdf";
    private static final long TTL = 120_000;
    private static byte[] content;
    private static Uri live;
    private static long until;

    public static synchronized void clear(Context context) {
        Uri old = live;
        live = null;
        content = null;
        until = 0;
        if (old != null) context.revokeUriPermission(old, Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    public static synchronized void share(Activity activity, byte[] pdf) {
        if (pdf == null || pdf.length < 5 || pdf.length > 8 * 1024 * 1024 ||
            pdf[0] != '%' || pdf[1] != 'P' || pdf[2] != 'D' || pdf[3] != 'F' || pdf[4] != '-')
            throw new IllegalArgumentException("Invalid document");
        Context app = activity.getApplicationContext();
        clear(app);
        Uri uri = new Uri.Builder().scheme("content").authority(activity.getPackageName() + ".vouchers")
            .appendPath(UUID.randomUUID().toString()).appendPath("cards.pdf").build();
        content = pdf;
        live = uri;
        until = SystemClock.elapsedRealtime() + TTL;
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            synchronized (VoucherShareProvider.class) { if (uri.equals(live)) clear(app); }
        }, TTL);
        Intent send = new Intent(Intent.ACTION_SEND).setType(TYPE)
            .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri("PDF", uri));
        try { activity.startActivity(Intent.createChooser(send, "مشاركة الكروت")); }
        catch (RuntimeException e) { clear(app); throw e; }
    }

    private static synchronized byte[] read(Uri uri) {
        return uri.equals(live) && SystemClock.elapsedRealtime() < until ? content : null;
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return read(uri) == null ? null : TYPE; }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String orderBy) {
        byte[] data = read(uri);
        if (data == null) return null;
        String[] fields = projection == null
            ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor cursor = new MatrixCursor(fields, 1);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String field : fields) {
            if (OpenableColumns.DISPLAY_NAME.equals(field)) row.add("cards.pdf");
            else if (OpenableColumns.SIZE.equals(field)) row.add(data.length);
            else row.add(null);
        }
        return cursor;
    }
    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        byte[] data = read(uri);
        if (!"r".equals(mode) || data == null) throw new FileNotFoundException();
        return openPipeHelper(uri, TYPE, null, data, (pipe, id, type, options, bytes) -> {
            try (OutputStream stream = new ParcelFileDescriptor.AutoCloseOutputStream(pipe)) {
                for (int offset=0; offset<bytes.length && read(id)==bytes; offset+=16384)
                    stream.write(bytes, offset, Math.min(16384, bytes.length-offset));
            } catch (IOException ignored) { /* Recipient closed the pipe. */ }
        });
    }
    @Override public int delete(Uri u, String s, String[] args) { throw new UnsupportedOperationException(); }
    @Override public Uri insert(Uri u, ContentValues v) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri u, ContentValues v, String s, String[] args) { throw new UnsupportedOperationException(); }
}

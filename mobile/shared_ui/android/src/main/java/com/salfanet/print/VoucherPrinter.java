package com.salfanet.print;

import android.app.Activity;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;

import io.flutter.plugin.common.BinaryMessenger;
import io.flutter.plugin.common.MethodCall;
import io.flutter.plugin.common.MethodChannel;

/** Android-only admin and agent clients. Templates include all fonts, images and QR data.
 * No web session, network resources or intermediate voucher files are needed. */
public final class VoucherPrinter implements MethodChannel.MethodCallHandler {
    private final Activity activity;
    private final MethodChannel channel;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int sequence;
    private WebView current;
    private MethodChannel.Result pending;

    public VoucherPrinter(Activity activity, BinaryMessenger messenger) {
        this.activity = activity;
        channel = new MethodChannel(messenger, "hadramout/voucher_print");
        channel.setMethodCallHandler(this);
    }

    public void dispose() {
        channel.setMethodCallHandler(null);
        clear();
    }

    private void clear() {
        handler.removeCallbacksAndMessages(null);
        if (current != null) {
            WebView view = current;
            current = null;
            if (view.getParent() instanceof ViewGroup) {
                ((ViewGroup) view.getParent()).removeView(view);
            }
            view.destroy();
        }
        if (pending != null) {
            pending.error("render", "Unable to prepare the document", null);
            pending = null;
        }
    }

    @Override public void onMethodCall(MethodCall call, MethodChannel.Result result) {
        if ("print".equals(call.method) || "discard".equals(call.method)) {
            Integer id = call.argument("job");
            if (current == null || pending != null || id == null || id != sequence) {
                result.error("expired", "Document has expired", null);
                return;
            }
            try {
                if ("print".equals(call.method)) openPrintDialog();
                clear();
                result.success(null);
            } catch (RuntimeException ex) {
                clear();
                result.error("printer", "Unable to open printing", null);
            }
            return;
        }
        if (!"prepare".equals(call.method)) {
            result.notImplemented();
            return;
        }
        String html = call.argument("html");
        String paper = call.argument("paper");
        if (current != null || html == null || html.isEmpty() || html.length() > 24 * 1024 * 1024 ||
                !("a4".equals(paper) || "58".equals(paper) || "80".equals(paper))) {
            result.error("invalid", "Document invalid or printer busy", null);
            return;
        }
        pending = result;
        sequence++;
        handler.postDelayed(this::clear, 60000);
        try {
            load(html, paper);
        } catch (RuntimeException ex) {
            clear();
        }
    }

    private void load(String html, String paper) {
        WebView view = new WebView(activity);
        current = view;
        WebSettings settings = view.getSettings();
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setJavaScriptEnabled(false);
        settings.setBlockNetworkLoads(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setTextZoom(100);
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        boolean a4 = "a4".equals(paper);
        if (!a4) {
            // A visual state callback needs an attached view. Draw it directly to the
            // bitmap, never on the user's screen. One card at a time, up to 300 mm.
            float pxPerMm = activity.getResources().getDisplayMetrics().density * 96 / 25.4f;
            int width = (int) Math.ceil(Integer.parseInt(paper) * pxPerMm);
            int height = (int) Math.ceil(300 * pxPerMm);
            view.setAlpha(0);
            view.setFocusable(false);
            view.setClickable(false);
            view.setTranslationX(-width - 1);
            activity.addContentView(view, new ViewGroup.LayoutParams(width, height));
        }
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest request) {
                return true;
            }
            @Override public void onReceivedError(WebView w, WebResourceRequest req, WebResourceError err) {
                if (w == current) clear();
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (w != current || pending == null) return;
                if (a4) {
                    // Flutter verifies the caller and stock again before opening the dialog.
                    pending.success(sequence);
                    pending = null;
                    return;
                }
                w.postVisualStateCallback(sequence, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long id) {
                        if (w != current || pending == null) return;
                        try {
                            byte[] image = raster(w, "58".equals(paper) ? 384 : 576);
                            pending.success(image);
                            pending = null;
                        } catch (RuntimeException ex) {
                            // Reject a failed or oversized card without opening Bluetooth.
                        } finally {
                            clear();
                        }
                    }
                });
            }
        });
        view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private byte[] raster(WebView view, int dots) {
        if (view.getWidth() <= 0 || view.getHeight() <= 0 || view.canScrollVertically(1)) {
            throw new IllegalStateException("Invalid card height");
        }
        float scale = dots / (float) view.getWidth();
        int height = (int) Math.ceil(view.getHeight() * scale);
        if (height <= 0 || height > 2600) throw new IllegalStateException("Invalid paper");
        Bitmap image = Bitmap.createBitmap(dots, height, Bitmap.Config.ARGB_8888);
        try {
            Canvas canvas = new Canvas(image);
            canvas.drawColor(Color.WHITE);
            canvas.scale(scale, scale);
            view.draw(canvas);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (!image.compress(Bitmap.CompressFormat.PNG, 100, output)) {
                throw new IllegalStateException("Unable to render");
            }
            return output.toByteArray();
        } finally {
            image.recycle();
        }
    }

    private void openPrintDialog() {
        PrintManager manager = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
        String title = "كروت الإنترنت";
        WebView view = current;
        PrintDocumentAdapter delegate = view.createPrintDocumentAdapter(title);
        PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
            @Override public void onStart() { delegate.onStart(); }
            @Override public void onLayout(PrintAttributes old, PrintAttributes next,
                    CancellationSignal signal, LayoutResultCallback callback, Bundle extras) {
                delegate.onLayout(old, next, signal, callback, extras);
            }
            @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor output,
                    CancellationSignal signal, WriteResultCallback callback) {
                delegate.onWrite(pages, output, signal, callback);
            }
            @Override public void onFinish() {
                try { delegate.onFinish(); } finally { view.destroy(); }
            }
        };
        PrintAttributes attrs = new PrintAttributes.Builder()
                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                .setMinMargins(PrintAttributes.Margins.NO_MARGINS).build();
        if (manager.print(title, adapter, attrs) == null) throw new IllegalStateException("No printer");
        current = null; // The print adapter now owns this WebView until job submission or cancellation.
    }
}

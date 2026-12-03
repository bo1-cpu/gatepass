package com.gatepass.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Gate Pass Android app.
 * Shows the hosted Gate Pass web app full-screen and adds what a plain browser frame can't:
 * camera + GPS permissions, the phone's camera for "Take Photo", Android printing, saving CSV files,
 * opening outside links in the browser, and the Back button.
 */
public class MainActivity extends Activity {

    private static final int REQ_FILE = 10;
    private static final int REQ_CAMERA_FOR_PHOTO = 20;
    private static final int REQ_CAMERA_FOR_PAGE = 21;
    private static final int REQ_LOCATION = 22;
    private static final int REQ_STORAGE = 23;
    private static final int BRAND = Color.WHITE;                       // matches the app's white top bar / bottom tabs

    private WebView web;
    private String appUrl;
    private String appHost;

    private ValueCallback<Uri[]> fileCallback;
    private boolean pendingCaptureOnly;
    private File cameraFile;
    private Uri cameraUri;

    private PermissionRequest pendingPagePermission;
    private String geoOrigin;
    private GeolocationPermissions.Callback geoCallback;

    private WebView printView;           // kept alive while Android prepares the print job
    private String pendingSaveName, pendingSaveMime, pendingSaveText;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        appUrl = BuildConfig.APP_URL == null ? "" : BuildConfig.APP_URL.trim();
        Uri u = Uri.parse(appUrl);
        appHost = u.getHost() == null ? "" : u.getHost();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BRAND);
        web = new WebView(this);
        web.setBackgroundColor(Color.WHITE);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        applySystemBarPadding(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setGeolocationEnabled(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " GatePassApp/" + BuildConfig.VERSION_NAME);

        web.addJavascriptInterface(new Bridge(), "AndroidApp");
        web.setWebViewClient(new AppClient());
        web.setWebChromeClient(new AppChrome());

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }

        cleanOldPhotos();
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else loadApp();
    }

    /* ---------------- layout: keep the page clear of the status bar, navigation bar and keyboard ---------------- */
    private void applySystemBarPadding(View root) {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            android.view.WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {   // dark status/navigation icons on the white bars
                int light = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(light, light);
            }
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        } else {
            root.setFitsSystemWindows(true);
        }
    }

    private void loadApp() {
        if (!appUrl.startsWith("https://")) {
            showMessagePage("App not configured", "The app address is missing. Rebuild the app from GitHub after enabling GitHub Pages, or set APP_URL in android/app.properties.", false);
            return;
        }
        web.loadUrl(appUrl);
    }

    private void showMessagePage(String title, String text, boolean retry) {
        String html = "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>" +
                "<body style='font-family:sans-serif;background:#EEF2F5;margin:0;display:flex;align-items:center;justify-content:center;height:100vh'>" +
                "<div style='background:#fff;border-radius:14px;padding:28px;max-width:320px;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.08)'>" +
                "<div style='font-size:42px'>" + (retry ? "&#128246;" : "&#9888;&#65039;") + "</div>" +
                "<h3 style='margin:8px 0;color:#04588A'>" + title + "</h3><p style='color:#475569'>" + text + "</p>" +
                (retry ? "<button onclick='AndroidApp.retry()' style='background:#04588A;color:#fff;border:0;border-radius:8px;padding:12px 28px;font-size:16px'>Try again</button>" : "") +
                "</div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    /* ---------------- Back button ---------------- */
    private void handleBack() {
        web.evaluateJavascript("(window.appBack && window.appBack()) ? '1' : '0'", value -> {
            if (value != null && value.contains("1")) return;          // a window was closed / went to home page
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);                                    // keep the app (and login) in the background
        });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {   // Android 12 and older (13+ uses the callback registered in onCreate)
        handleBack();
    }

    /* ---------------- links ---------------- */
    private boolean isAppUrl(Uri u) {
        return u != null && "https".equals(u.getScheme()) && appHost.equalsIgnoreCase(u.getHost());
    }

    private void openOutside(Uri u) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, u);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app found to open this link", Toast.LENGTH_SHORT).show();
        }
    }

    private class AppClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (isAppUrl(u)) return false;            // stay inside the app
            openOutside(u);                           // maps, Google Sheets exports, phone numbers, email links…
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showMessagePage("No connection", "Check the internet connection and try again.", true);
        }
    }

    /* ---------------- camera, GPS, photo picker, new windows ---------------- */
    private class AppChrome extends WebChromeClient {

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(() -> {
                boolean wantsCamera = false;
                for (String r : request.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) wantsCamera = true;
                if (!wantsCamera || !isAppUrl(request.getOrigin())) { request.deny(); return; }
                if (has(Manifest.permission.CAMERA)) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    pendingPagePermission = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_FOR_PAGE);
                }
            });
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)) {
                callback.invoke(origin, true, false);
            } else {
                geoOrigin = origin;
                geoCallback = callback;
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
            }
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            pendingCaptureOnly = params.isCaptureEnabled();
            if (has(Manifest.permission.CAMERA)) openPhotoPicker(pendingCaptureOnly);
            else requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_FOR_PHOTO);
            return true;
        }

        /** window.open / target="_blank": open in the phone's browser (Google Sheet exports, maps, …) */
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            final WebView popup = new WebView(MainActivity.this);
            popup.setWebViewClient(new WebViewClient() {
                private boolean done;
                private void handle(Uri u) {
                    if (done || u == null || "about".equals(u.getScheme())) return;
                    done = true;
                    if (isAppUrl(u)) web.loadUrl(u.toString()); else openOutside(u);
                    popup.post(popup::destroy);
                }
                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { handle(r.getUrl()); return true; }
                @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) { handle(Uri.parse(url)); }
            });
            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(popup);
            resultMsg.sendToTarget();
            return true;
        }
    }

    private void openPhotoPicker(boolean captureOnly) {
        Intent camera = null;
        if (has(Manifest.permission.CAMERA)) {
            try {
                cameraFile = new File(PhotoProvider.dir(this), "IMG_" + System.currentTimeMillis() + ".jpg");
                cameraUri = PhotoProvider.uriFor(this, cameraFile);
                camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                camera.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                camera.setClipData(ClipData.newRawUri("photo", cameraUri));
                camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Exception e) {
                camera = null;
            }
        }
        Intent target;
        if (captureOnly && camera != null) {
            target = camera;
        } else {
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType("image/*");
            target = Intent.createChooser(pick, "Visitor photo");
            if (camera != null) target.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
        }
        try {
            startActivityForResult(target, REQ_FILE);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No camera app found", Toast.LENGTH_SHORT).show();
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE || fileCallback == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK) {
            if (data != null && (data.getData() != null || data.getClipData() != null)) {
                Uri[] picked = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                // some camera apps echo our own output URI back – accept it only if the photo was written
                if (picked != null && !(picked.length == 1 && picked[0].equals(cameraUri) && (cameraFile == null || cameraFile.length() == 0))) result = picked;
            }
            if (result == null && cameraFile != null && cameraFile.length() > 0) result = new Uri[]{cameraUri};
        }
        fileCallback.onReceiveValue(result);
        fileCallback = null;
    }

    /** Delete camera photos older than one day (they are already uploaded). */
    private void cleanOldPhotos() {
        File[] files = PhotoProvider.dir(this).listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - 24L * 3600 * 1000;
        for (File f : files) if (f.lastModified() < cutoff) //noinspection ResultOfMethodCallIgnored
            f.delete();
    }

    /* ---------------- permissions ---------------- */
    private boolean has(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (requestCode == REQ_CAMERA_FOR_PAGE && pendingPagePermission != null) {
            if (granted) pendingPagePermission.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else pendingPagePermission.deny();
            pendingPagePermission = null;
        } else if (requestCode == REQ_CAMERA_FOR_PHOTO) {
            if (fileCallback != null) openPhotoPicker(pendingCaptureOnly);   // without camera permission: gallery only
        } else if (requestCode == REQ_LOCATION && geoCallback != null) {
            boolean any = false;
            for (int r : grantResults) if (r == PackageManager.PERMISSION_GRANTED) any = true;
            geoCallback.invoke(geoOrigin, any, false);
            geoCallback = null;
        } else if (requestCode == REQ_STORAGE && pendingSaveName != null) {
            boolean ok = granted && writeDownload(pendingSaveName, pendingSaveMime, pendingSaveText);
            Toast.makeText(this, ok ? "Saved to Downloads: " + pendingSaveName : "Could not save the file", Toast.LENGTH_LONG).show();
            pendingSaveName = pendingSaveMime = pendingSaveText = null;
        }
    }

    /* ---------------- printing & files (called from the web page) ---------------- */
    private void printHtml(String html, String title) {
        final String jobName = (title == null || title.trim().isEmpty()) ? "Gate Pass" : title.trim();
        printView = new WebView(this);
        printView.getSettings().setJavaScriptEnabled(false);       // the page's auto-print script is not needed here
        printView.setWebViewClient(new WebViewClient() {
            private boolean started;
            @Override
            public void onPageFinished(WebView view, String url) {
                if (started) return;
                started = true;
                PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
                PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(jobName);
                pm.print(jobName, adapter, new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
            }
        });
        printView.loadDataWithBaseURL("https://" + (appHost.isEmpty() ? "localhost" : appHost) + "/", html, "text/html", "utf-8", null);
    }

    private boolean writeDownload(String name, String mime, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                ContentResolver cr = getContentResolver();
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) return false;
                try (OutputStream os = cr.openOutputStream(uri)) { if (os == null) return false; os.write(bytes); }
            } else {
                @SuppressWarnings("deprecation")
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                try (FileOutputStream os = new FileOutputStream(new File(dir, name))) { os.write(bytes); }
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private class Bridge {
        @JavascriptInterface
        public void printHtml(final String html, final String title) {
            runOnUiThread(() -> MainActivity.this.printHtml(html, title));
        }

        @JavascriptInterface
        public boolean saveFile(String name, String mime, String content) {
            if (Build.VERSION.SDK_INT < 29 && !has(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                pendingSaveName = name; pendingSaveMime = mime; pendingSaveText = content;
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE));
                return true;   // a toast confirms after permission
            }
            return writeDownload(name, mime, content);
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(MainActivity.this::loadApp);
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }
    }

    /* ---------------- lifecycle ---------------- */
    @Override protected void onSaveInstanceState(Bundle outState) { super.onSaveInstanceState(outState); web.saveState(outState); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onDestroy() {
        if (printView != null) printView.destroy();
        web.destroy();
        super.onDestroy();
    }
}

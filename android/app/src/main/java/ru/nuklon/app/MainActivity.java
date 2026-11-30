package ru.nuklon.app;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Единственный экран НУКЛОНа: WebView поверх локальных файлов из assets.
 * Страница отдаётся с https://appassets.androidplatform.net, чтобы localStorage
 * и IndexedDB жили на постоянном origin и не терялись между запусками.
 */
public class MainActivity extends Activity {

  private static final String START_URL =
      "https://appassets.androidplatform.net/assets/nuklon/index.html";
  private static final int REQ_FILE = 1001;

  private WebView web;
  private ValueCallback<Uri[]> fileCallback;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    Window window = getWindow();
    window.setStatusBarColor(Color.parseColor("#07080B"));
    window.setNavigationBarColor(Color.parseColor("#07080B"));

    web = new WebView(this);
    web.setBackgroundColor(Color.parseColor("#07080B"));
    setContentView(web);

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setSupportZoom(false);
    s.setBuiltInZoomControls(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(true);
    s.setSupportMultipleWindows(false);
    s.setJavaScriptCanOpenWindowsAutomatically(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setCacheMode(WebSettings.LOAD_DEFAULT);
    s.setTextZoom(100);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      s.setSafeBrowsingEnabled(true);
    }
    WebView.setWebContentsDebuggingEnabled(true);

    final WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
        .build();

    web.setWebViewClient(new WebViewClient() {
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
        return assets.shouldInterceptRequest(req.getUrl());
      }

      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
        Uri uri = req.getUrl();
        if ("appassets.androidplatform.net".equals(uri.getHost())) return false;
        try {
          startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception ignored) {
          Toast.makeText(MainActivity.this, "Не открылось: " + uri, Toast.LENGTH_SHORT).show();
        }
        return true;
      }
    });

    web.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb,
                                       FileChooserParams params) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = cb;
        try {
          startActivityForResult(params.createIntent(), REQ_FILE);
          return true;
        } catch (Exception e) {
          fileCallback = null;
          return false;
        }
      }
    });

    web.addJavascriptInterface(new NativeBridge(), "NuklonNative");

    // контент не должен заезжать под статус-бар и жестовую полосу
    web.setOnApplyWindowInsetsListener((view, insets) -> {
      int top, bottom, left, right;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
        top = bars.top; bottom = bars.bottom; left = bars.left; right = bars.right;
      } else {
        top = insets.getSystemWindowInsetTop();
        bottom = insets.getSystemWindowInsetBottom();
        left = insets.getSystemWindowInsetLeft();
        right = insets.getSystemWindowInsetRight();
      }
      view.setPadding(left, top, right, bottom);
      return insets;
    });

    if (state == null) {
      web.loadUrl(START_URL);
    } else {
      web.restoreState(state);
    }
  }

  /** Кнопка «назад» сначала спрашивает страницу: закрыть ли окно или связь. */
  @Override
  public void onBackPressed() {
    web.evaluateJavascript(
        "(function(){try{return window.__nuklonBack?window.__nuklonBack():'exit'}catch(e){return 'exit'}})()",
        value -> {
          if (value == null || !value.contains("handled")) {
            finish();
          }
        });
  }

  @Override
  protected void onActivityResult(int req, int res, Intent data) {
    if (req == REQ_FILE) {
      if (fileCallback != null) {
        fileCallback.onReceiveValue(
            WebChromeClient.FileChooserParams.parseResult(res, data));
        fileCallback = null;
      }
      return;
    }
    super.onActivityResult(req, res, data);
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  // Таймеры в Нуклонах должны идти, пока приложение на экране или свёрнуто,
  // поэтому web.onPause() намеренно не вызывается.
  @Override
  protected void onResume() {
    super.onResume();
    web.onResume();
    web.resumeTimers();
  }

  @Override
  protected void onDestroy() {
    if (web != null) {
      web.destroy();
      web = null;
    }
    super.onDestroy();
  }

  /** Мост для сохранения файлов: в WebView blob-скачивание не работает. */
  private class NativeBridge {
    /** Версия оболочки — страница показывает её и сверяет с последним релизом. */
    @JavascriptInterface
    public String getVersion() {
      try {
        return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
      } catch (Exception e) {
        return "";
      }
    }

    @JavascriptInterface
    public String saveFile(String name, String content) {
      try {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          ContentValues cv = new ContentValues();
          cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
          cv.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
          cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
          Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
          if (uri == null) return "error";
          try (OutputStream os = getContentResolver().openOutputStream(uri)) {
            if (os == null) return "error";
            os.write(bytes);
          }
          return "ok";
        }
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!dir.exists() && !dir.mkdirs()) return "error";
        File f = new File(dir, name);
        try (FileOutputStream fos = new FileOutputStream(f)) {
          fos.write(bytes);
        }
        return "ok";
      } catch (Exception e) {
        return "error: " + e.getMessage();
      }
    }
  }
}

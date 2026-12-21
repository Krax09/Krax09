package com.velmora.game;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.Vibrator;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

/**
 * Полноэкранная обёртка для игры «Вельмора».
 * Игра — HTML5/WebGL в assets/www, сохранения — SharedPreferences через AndroidBridge.
 *
 * Сборка идёт через dx без desugaring: только Java 7 синтаксис и API (без лямбд, без java.util.function).
 *
 * Хуки JS, которые вызывает обёртка (все необязательные):
 *   window.onAndroidPause()  — уход в фон: сохранить игру, заглушить звук;
 *   window.onAndroidResume() — возврат из фона;
 *   window.onAndroidBack()   — кнопка «Назад»; вернуть true, если игра её обработала.
 */
public class MainActivity extends Activity {
    private static final String TAG = "Velmora";
    private static final String BRIDGE_NAME = "AndroidBridge";
    private static final String START_URL = "file:///android_asset/www/index.html";
    private static final String ASSET_PREFIX = "file:///android_asset/";

    /** Окно двойного нажатия «Назад» для выхода из главного меню. */
    private static final long EXIT_WINDOW_MS = 2000;
    /** Если JS не ответил на паузу за это время, таймеры всё равно ставим на паузу. */
    private static final long PAUSE_TIMERS_FALLBACK_MS = 500;
    /** Через сколько снова прятать системные панели, если пользователь их вытянул. */
    private static final long REHIDE_UI_MS = 1500;
    /** Сколько падений графического процесса WebView подряд допускаем, прежде чем закрыть игру. */
    private static final int MAX_RENDERER_CRASHES = 3;
    private static final long RENDERER_CRASH_WINDOW_MS = 60000;

    private static final String JS_PAUSE =
            "(function(){try{if(window.onAndroidPause)window.onAndroidPause();}catch(e){}return 1;})()";
    private static final String JS_RESUME =
            "(function(){try{if(window.onAndroidResume)window.onAndroidResume();}catch(e){}return 1;})()";
    /**
     * «Назад»: состояние игры запоминаем ДО вызова обработчика (из окна создания героя игра сама уходит в меню).
     * Ответ: "handled" — игра обработала; "menu" — главное меню, загрузка или игра не загрузилась.
     */
    private static final String JS_BACK = "(function(){"
            + "var st='';"
            + "try{st=(window.V&&window.V.Game&&window.V.Game.state)||'';}catch(e){}"
            + "var r;"
            + "try{if(typeof window.onAndroidBack==='function')r=window.onAndroidBack();}catch(e){}"
            + "if(r===true)return 'handled';"
            + "if(st===''||st==='menu'||st==='loading')return 'menu';"
            + "return 'handled';"
            + "})()";
    /**
     * Страховка поверх CSS игры: без контекстного меню и выделения текста вне полей ввода,
     * без «лупы» долгого нажатия. Ставится один раз после загрузки страницы.
     */
    private static final String JS_GUARD = "(function(){"
            + "if(window.__velmoraGuard)return;window.__velmoraGuard=1;"
            + "function ed(t){return !!t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName||''));}"
            + "document.addEventListener('contextmenu',function(e){if(!ed(e.target))e.preventDefault();},true);"
            + "document.addEventListener('selectstart',function(e){if(!ed(e.target))e.preventDefault();},true);"
            + "var s=document.createElement('style');"
            + "s.textContent='*{-webkit-touch-callout:none}';"
            + "(document.head||document.documentElement).appendChild(s);"
            + "})()";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private WebView web;
    private boolean paused;
    private long lastBackAt;
    private Toast exitToast;
    private int rendererCrashes;
    private long rendererCrashWindowStart;

    private final Runnable pauseTimersTask = new Runnable() {
        @Override
        public void run() {
            if (paused && web != null) web.pauseTimers();
        }
    };

    private final Runnable hideUiTask = new Runnable() {
        @Override
        public void run() {
            hideSystemUi();
        }
    };

    private final Runnable recoverTask = new Runnable() {
        @Override
        public void run() {
            recoverWebView();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        Window win = getWindow();
        win.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN
                | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
        win.setBackgroundDrawable(new ColorDrawable(Color.BLACK));
        if (Build.VERSION.SDK_INT >= 28) {
            // layoutInDisplayCutoutMode = SHORT_EDGES: поле API 28, компилируемся против 23 — ставим через reflection
            try {
                WindowManager.LayoutParams lp = win.getAttributes();
                WindowManager.LayoutParams.class.getField("layoutInDisplayCutoutMode").setInt(lp, 1);
                win.setAttributes(lp);
            } catch (Exception ignored) { }
        }
        // кнопки громкости управляют звуком игры, даже когда сейчас тихо
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);

        win.getDecorView().setOnSystemUiVisibilityChangeListener(new View.OnSystemUiVisibilityChangeListener() {
            @Override
            public void onSystemUiVisibilityChange(int visibility) {
                if ((visibility & View.SYSTEM_UI_FLAG_FULLSCREEN) == 0) {
                    ui.removeCallbacks(hideUiTask);
                    ui.postDelayed(hideUiTask, REHIDE_UI_MS);
                }
            }
        });
        hideSystemUi();

        web = createWebView();
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(START_URL);
    }

    private WebView createWebView() {
        WebView w = new WebView(this);
        // чёрный фон до первой отрисовки страницы — без белой вспышки
        w.setBackgroundColor(Color.BLACK);
        // аппаратное ускорение включено для приложения и окна; отдельный слой (setLayerType) не задаём:
        // для WebGL он добавляет лишнее копирование кадра во внеэкранный буфер
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        w.setVerticalScrollBarEnabled(false);
        w.setHorizontalScrollBarEnabled(false);
        // долгие нажатия: без контекстного меню, выделения и вибрации
        w.setLongClickable(false);
        w.setHapticFeedbackEnabled(false);
        w.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                return true;
            }
        });

        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        // звук WebAudio стартует без отдельного жеста
        s.setMediaPlaybackRequiresUserGesture(false);
        // системный «крупный шрифт» не ломает вёрстку HUD
        s.setTextZoom(100);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setGeolocationEnabled(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);

        w.setWebViewClient(new GameClient());
        w.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.e(TAG, m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                }
                return true;
            }
        });
        w.addJavascriptInterface(new Bridge(this), BRIDGE_NAME);
        return w;
    }

    /** Навигация только внутри assets; при падении графического процесса WebView пересоздаём его. */
    private class GameClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return url == null || !url.startsWith(ASSET_PREFIX);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (url != null && url.startsWith(ASSET_PREFIX)) view.evaluateJavascript(JS_GUARD, null);
        }

        /**
         * API 26+. Без этого метода падение процесса отрисовки WebView (например, нехватка памяти под WebGL)
         * убивает всё приложение. Аннотацию @Override не ставим: в android-23.jar метода нет.
         */
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            Log.e(TAG, "WebView renderer gone, crashed=" + detail.didCrash());
            if (view == web) {
                ui.removeCallbacks(recoverTask);
                ui.post(recoverTask);
            } else {
                destroyWebView(view);
            }
            return true;
        }
    }

    private void recoverWebView() {
        if (isFinishing() || root == null) return;
        long now = SystemClock.uptimeMillis();
        if (now - rendererCrashWindowStart > RENDERER_CRASH_WINDOW_MS) {
            rendererCrashWindowStart = now;
            rendererCrashes = 0;
        }
        rendererCrashes++;
        WebView old = web;
        web = null;
        destroyWebView(old);
        if (rendererCrashes > MAX_RENDERER_CRASHES) {
            Toast.makeText(this, R.string.renderer_failed, Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        web = createWebView();
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (paused) web.onPause();
        web.loadUrl(START_URL);
    }

    private void hideSystemUi() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemUi();
            // часть прошивок сбрасывает флаги сразу после получения фокуса — повторяем чуть позже
            ui.removeCallbacks(hideUiTask);
            ui.postDelayed(hideUiTask, 300);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        paused = true;
        lastBackAt = 0;
        if (web != null) {
            // сначала даём игре сохраниться, потом останавливаем таймеры JS
            web.evaluateJavascript(JS_PAUSE, new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String value) {
                    ui.removeCallbacks(pauseTimersTask);
                    pauseTimersTask.run();
                }
            });
            web.onPause();
            ui.removeCallbacks(pauseTimersTask);
            ui.postDelayed(pauseTimersTask, PAUSE_TIMERS_FALLBACK_MS);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        paused = false;
        ui.removeCallbacks(pauseTimersTask);
        if (web != null) {
            web.onResume();
            web.resumeTimers();
            web.evaluateJavascript(JS_RESUME, null);
        }
        hideSystemUi();
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript(JS_BACK, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                onGameBack(value);
            }
        });
    }

    /** value — JSON-строка ответа JS_BACK: "\"handled\"" или "\"menu\"". */
    private void onGameBack(String value) {
        if (isFinishing()) return;
        if (!"\"menu\"".equals(value)) {
            lastBackAt = 0;
            return;
        }
        long now = SystemClock.uptimeMillis();
        if (lastBackAt != 0 && now - lastBackAt <= EXIT_WINDOW_MS) {
            lastBackAt = 0;
            if (exitToast != null) exitToast.cancel();
            exitToast = null;
            finish();
            return;
        }
        lastBackAt = now;
        if (exitToast != null) exitToast.cancel();
        exitToast = Toast.makeText(this, R.string.exit_hint, Toast.LENGTH_SHORT);
        exitToast.show();
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        if (exitToast != null) {
            exitToast.cancel();
            exitToast = null;
        }
        WebView w = web;
        web = null;
        destroyWebView(w);
        root = null;
        super.onDestroy();
    }

    private static void destroyWebView(WebView w) {
        if (w == null) return;
        try {
            ViewGroup parent = (ViewGroup) w.getParent();
            if (parent != null) parent.removeView(w);
            w.stopLoading();
            w.setOnLongClickListener(null);
            w.setWebChromeClient(null);
            w.removeJavascriptInterface(BRIDGE_NAME);
            w.removeAllViews();
            w.destroy();
        } catch (Exception e) {
            Log.w(TAG, "WebView destroy failed", e);
        }
    }

    /** Мост JS ↔ Android: сохранения, вибрация, версия приложения. Методы вызываются из потока JavaBridge. */
    public static class Bridge {
        private final Context ctx;
        private final SharedPreferences prefs;
        private final String versionName;
        private final int versionCode;

        Bridge(Context c) {
            ctx = c.getApplicationContext();
            prefs = ctx.getSharedPreferences("velmora_save", Context.MODE_PRIVATE);
            String name = "";
            int code = 0;
            try {
                PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
                if (pi.versionName != null) name = pi.versionName;
                code = pi.versionCode;
            } catch (Exception ignored) { }
            versionName = name;
            versionCode = code;
        }

        @JavascriptInterface
        public void save(String key, String value) {
            prefs.edit().putString(key, value).apply();
        }

        @JavascriptInterface
        public String load(String key) {
            return prefs.getString(key, "");
        }

        @JavascriptInterface
        public void remove(String key) {
            prefs.edit().remove(key).apply();
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            if (ms <= 0) return;
            try {
                Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
                if (v != null && v.hasVibrator()) v.vibrate(Math.min(ms, 2000));
            } catch (Exception ignored) { }
        }

        /** versionName из манифеста, например "1.0.0". */
        @JavascriptInterface
        public String appVersion() {
            return versionName;
        }

        /** versionCode из манифеста, например 10000. */
        @JavascriptInterface
        public int appVersionCode() {
            return versionCode;
        }
    }
}

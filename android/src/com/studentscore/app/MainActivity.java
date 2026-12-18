package com.studentscore.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 学生成绩管理 · Android 客户端（最小原生 WebView 壳，无 AndroidX / Gradle 依赖）。
 *
 * <p>首次启动显示原生配置页，用户输入 Windows 电脑端的局域网地址
 * （例如 {@code 192.168.1.20:8787}）。点击“测试连接”会向
 * {@code <base>/api/health} 发起原生 HTTP 请求；成功（ok=true）后保存地址
 * 并进入 WebView 加载 {@code <base>/app/}。连接失败时显示明确的中文提示，
 * 但仍允许“仍然连接”以便在服务稍后启动时重试。</p>
 *
 * <p>WebView 页顶部有原生工具栏（标题 / 服务器 / 刷新），支持返回键优先
 * 网页后退、错误页重试、CSV 文件选择、原生 JS 对话框，以及前端 fetch+blob
 * 导出的 CSV/备份文件的保存（见 assets/download_hook.js）。</p>
 */
public class MainActivity extends Activity {

    private static final String TAG = "StudentScore";
    private static final String PREFS = "student_score_prefs";
    private static final String KEY_BASE = "server_base";
    private static final String BRIDGE_NAME = "StudentScoreAndroid";
    private static final String APP_VERSION = "1.0.0";
    private static final int REQ_FILE_CHOOSER = 1001;

    private static final int MP = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WC = ViewGroup.LayoutParams.WRAP_CONTENT;

    private static final int STATUS_NONE = 0;
    private static final int STATUS_INFO = 1;
    private static final int STATUS_OK = 2;
    private static final int STATUS_ERROR = 3;

    // --- root layout / system bars -----------------------------------------
    private FrameLayout root;
    private View statusBarBackdrop;
    private FrameLayout pageContainer;

    // --- configuration screen ----------------------------------------------
    private View configView;
    private ScrollView configScroll;
    private EditText editAddress;
    private TextView testButton;
    private TextView saveButton;
    private TextView stillConnectButton;
    private TextView statusView;

    // --- web screen ----------------------------------------------------------
    private LinearLayout webContainer;
    private FrameLayout webStack;
    private WebView webView;
    private ProgressBar progressBar;
    private View loadingOverlay;
    private View errorOverlay;
    private TextView errorTitleView;
    private TextView errorMessageView;
    private TextView errorDetailView;
    private TextView toolbarHostView;

    // --- state ---------------------------------------------------------------
    private SharedPreferences prefs;
    private ExecutorService ioExecutor;
    private String currentBase = "";
    private String pendingBase = "";
    private boolean healthTestInFlight = false;
    private int testSeq = 0;
    private boolean configFromWeb = false;
    private boolean mainFrameFailed = false;
    private boolean rendererGone = false;
    private String lastFailedUrl = "";
    private long lastBackPressAt = 0L;
    private ValueCallback<Uri[]> filePathCallback;
    private String downloadHookJs;

    // =========================================================================
    // Lifecycle
    // =========================================================================

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        ioExecutor = Executors.newSingleThreadExecutor();

        buildRootView();
        setContentView(root);
        configureSystemBars();
        registerBackCallback();
        root.post(new Runnable() {
            @Override
            public void run() {
                root.requestApplyInsets();
            }
        });

        // Chrome remote debugging only for debuggable builds (ours is not).
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        String saved = ServerAddress.tryNormalize(prefs.getString(KEY_BASE, ""));
        if (saved != null) {
            currentBase = saved;
            ensureWebView();
            showWebScreen();
            loadServer(saved, false);
        } else {
            showConfigScreen(false);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            try {
                webView.onResume();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            try {
                webView.onPause();
            } catch (Exception ignored) {
            }
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        healthTestInFlight = false;
        testSeq++;
        if (filePathCallback != null) {
            try {
                filePathCallback.onReceiveValue(null);
            } catch (Exception ignored) {
            }
            filePathCallback = null;
        }
        if (ioExecutor != null) {
            ioExecutor.shutdownNow();
        }
        if (webView != null) {
            try {
                webView.stopLoading();
            } catch (Exception ignored) {
            }
            try {
                webView.removeJavascriptInterface(BRIDGE_NAME);
            } catch (Exception ignored) {
            }
            try {
                ViewGroup parent = (ViewGroup) webView.getParent();
                if (parent != null) {
                    parent.removeView(webView);
                }
            } catch (Exception ignored) {
            }
            try {
                webView.destroy();
            } catch (Exception ignored) {
            }
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        // Legacy back path (API < 33, or if the predictive-back callback is unavailable).
        handleBack();
    }

    private void registerBackCallback() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                        OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                        new OnBackInvokedCallback() {
                            @Override
                            public void onBackInvoked() {
                                handleBack();
                            }
                        });
            } catch (Exception e) {
                Log.w(TAG, "Unable to register predictive back callback", e);
            }
        }
    }

    /**
     * Back button priority:
     * 1. configuration overlay -> return to the WebView (if opened from it) or exit;
     * 2. WebView history -> go back inside the web app;
     * 3. otherwise double-press to exit (prevents accidental exits).
     */
    private void handleBack() {
        if (configView != null && configView.getParent() != null) {
            if (configFromWeb && webView != null) {
                showWebScreen();
            } else {
                finish();
            }
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (now - lastBackPressAt < 2000L) {
            finish();
        } else {
            lastBackPressAt = now;
            Toast.makeText(this, "再按一次返回键退出", Toast.LENGTH_SHORT).show();
        }
    }

    // =========================================================================
    // System bars & root layout (edge-to-edge safe on Android 15/16)
    // =========================================================================

    private void configureSystemBars() {
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            // Android 15+ (targetSdk 35+) enforces edge-to-edge; handle insets ourselves.
            window.setDecorFitsSystemWindows(false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            window.setNavigationBarContrastEnforced(false);
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                // White status-bar icons on the blue header; dark navigation-bar icons
                // on the light background.
                controller.setSystemBarsAppearance(
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            }
        } else {
            window.setStatusBarColor(color(R.color.primary_dark));
            window.setNavigationBarColor(color(R.color.bg));
            View decor = window.getDecorView();
            int flags = decor.getSystemUiVisibility();
            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            decor.setSystemUiVisibility(flags);
        }
    }

    private void buildRootView() {
        root = new FrameLayout(this);
        root.setBackgroundColor(color(R.color.bg));

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        root.addView(content, new FrameLayout.LayoutParams(MP, MP));

        // Sits behind the transparent status bar; matches the blue hero / toolbar.
        statusBarBackdrop = new View(this);
        statusBarBackdrop.setBackgroundColor(color(R.color.primary_dark));
        content.addView(statusBarBackdrop, new LinearLayout.LayoutParams(MP, 0));

        pageContainer = new FrameLayout(this);
        content.addView(pageContainer, new LinearLayout.LayoutParams(MP, 0, 1f));

        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                // API 26-29: the system already fits the window (status/nav bars are
                // outside our content, IME resizes us), so there is nothing to pad.
                if (Build.VERSION.SDK_INT < 30) {
                    return insets;
                }
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars()
                                | WindowInsets.Type.ime()
                                | WindowInsets.Type.displayCutout());
                int top = bars.top;
                int bottom = bars.bottom;
                ViewGroup.LayoutParams lp = statusBarBackdrop.getLayoutParams();
                if (lp.height != top) {
                    lp.height = top;
                    statusBarBackdrop.setLayoutParams(lp);
                }
                if (pageContainer.getPaddingBottom() != bottom) {
                    pageContainer.setPadding(0, 0, 0, bottom);
                }
                return insets.consumeSystemWindowInsets();
            }
        });
    }

    // =========================================================================
    // Configuration screen
    // =========================================================================

    private void showConfigScreen(boolean fromWeb) {
        configFromWeb = fromWeb;
        hideKeyboard();
        healthTestInFlight = false;
        testSeq++;
        if (configView == null) {
            configView = buildConfigView();
        }
        if (configView.getParent() != null) {
            ((ViewGroup) configView.getParent()).removeView(configView);
        }
        pageContainer.addView(configView, new FrameLayout.LayoutParams(MP, MP));
        setConfigBusy(false);
        stillConnectButton.setVisibility(View.GONE);
        setStatus("", STATUS_NONE);
        String initial = currentBase;
        if (initial == null || initial.isEmpty()) {
            initial = prefs.getString(KEY_BASE, "");
        }
        editAddress.setText(initial == null ? "" : initial);
        editAddress.setSelection(editAddress.getText().length());
        editAddress.clearFocus();
        configScroll.scrollTo(0, 0);
    }

    private void showWebScreen() {
        configFromWeb = false;
        hideKeyboard();
        if (healthTestInFlight) {
            healthTestInFlight = false;
            testSeq++;
        }
        if (configView != null && configView.getParent() != null) {
            ((ViewGroup) configView.getParent()).removeView(configView);
        }
        if (webContainer != null) {
            if (webContainer.getParent() == null) {
                pageContainer.addView(webContainer, 0, new FrameLayout.LayoutParams(MP, MP));
            }
            webContainer.setVisibility(View.VISIBLE);
        }
    }

    private View buildConfigView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(color(R.color.bg));
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        configScroll = scroll;

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(page, new FrameLayout.LayoutParams(MP, WC));

        // ---- hero -----------------------------------------------------------
        LinearLayout hero = new LinearLayout(this);
        hero.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable heroBg = new GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{color(R.color.hero_start), color(R.color.hero_end)});
        float heroRadius = dpF(28);
        heroBg.setCornerRadii(new float[]{0f, 0f, 0f, 0f, heroRadius, heroRadius, heroRadius, heroRadius});
        hero.setBackground(heroBg);
        hero.setPadding(dp(24), dp(22), dp(24), dp(28));

        TextView badge = new TextView(this);
        badge.setText("ANDROID 客户端 · 局域网连接");
        badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        badge.setLetterSpacing(0.06f);
        badge.setTextColor(0xE6FFFFFF);
        badge.setGravity(Gravity.CENTER);
        badge.setIncludeFontPadding(false);
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setColor(0x33FFFFFF);
        badgeBg.setCornerRadius(dpF(20));
        badge.setBackground(badgeBg);
        badge.setPadding(dp(11), dp(6), dp(11), dp(6));
        LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(WC, WC);
        hero.addView(badge, badgeLp);

        TextView title = new TextView(this);
        title.setText("学生成绩管理");
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28);
        title.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        title.setTextColor(Color.WHITE);
        title.setLetterSpacing(-0.01f);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(WC, WC);
        titleLp.topMargin = dp(14);
        hero.addView(title, titleLp);

        TextView subtitle = new TextView(this);
        subtitle.setText("连接 Windows 电脑端，在手机上查看、录入与分析成绩");
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        subtitle.setTextColor(0xE6FFFFFF);
        subtitle.setLineSpacing(dpF(3), 1.0f);
        LinearLayout.LayoutParams subtitleLp = new LinearLayout.LayoutParams(WC, WC);
        subtitleLp.topMargin = dp(8);
        hero.addView(subtitle, subtitleLp);

        page.addView(hero, new LinearLayout.LayoutParams(MP, WC));

        // ---- connection card -------------------------------------------------
        final LinearLayout connectCard = newCard();
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(MP, WC);
        cardLp.setMargins(dp(16), dp(16), dp(16), 0);
        page.addView(connectCard, cardLp);

        connectCard.addView(buildSectionHeader("连接服务器"));

        TextView desc = new TextView(this);
        desc.setText("输入 Windows 电脑端启动后显示的局域网访问地址。手机与电脑需要连接同一 WiFi。");
        desc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        desc.setTextColor(color(R.color.text_secondary));
        desc.setLineSpacing(dpF(3), 1.0f);
        LinearLayout.LayoutParams descLp = new LinearLayout.LayoutParams(MP, WC);
        descLp.topMargin = dp(10);
        connectCard.addView(desc, descLp);

        TextView addressLabel = new TextView(this);
        addressLabel.setText("服务器地址");
        addressLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        addressLabel.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        addressLabel.setTextColor(color(R.color.text_secondary));
        LinearLayout.LayoutParams labelLp = new LinearLayout.LayoutParams(MP, WC);
        labelLp.topMargin = dp(16);
        connectCard.addView(addressLabel, labelLp);

        editAddress = new EditText(this);
        editAddress.setHint("例如 192.168.1.20:8787");
        editAddress.setHintTextColor(0xFF94A3B8);
        editAddress.setTextColor(color(R.color.text_primary));
        editAddress.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        editAddress.setSingleLine(true);
        editAddress.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        editAddress.setImeOptions(EditorInfo.IME_ACTION_GO);
        editAddress.setSelectAllOnFocus(true);
        editAddress.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        editAddress.setBackground(inputBackground(false));
        editAddress.setPadding(dp(14), dp(12), dp(14), dp(12));
        editAddress.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override
            public void onFocusChange(View v, boolean hasFocus) {
                editAddress.setBackground(inputBackground(hasFocus));
                editAddress.setPadding(dp(14), dp(12), dp(14), dp(12));
                if (hasFocus) {
                    // Keep the field visible above the soft keyboard on small screens.
                    editAddress.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            if (configScroll != null) {
                                configScroll.smoothScrollTo(0, Math.max(0, connectCard.getTop() + editAddress.getTop() - dp(64)));
                            }
                        }
                    }, 280);
                }
            }
        });
        editAddress.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                boolean enter = event != null
                        && event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                        && event.getAction() == KeyEvent.ACTION_DOWN;
                if (actionId == EditorInfo.IME_ACTION_GO
                        || actionId == EditorInfo.IME_ACTION_DONE
                        || actionId == EditorInfo.IME_ACTION_SEND
                        || enter) {
                    performSaveAndConnect();
                    return true;
                }
                return false;
            }
        });
        LinearLayout.LayoutParams editLp = new LinearLayout.LayoutParams(MP, WC);
        editLp.topMargin = dp(8);
        connectCard.addView(editAddress, editLp);

        TextView helper = new TextView(this);
        helper.setText("可省略 http://；自动去除末尾的 / 以及 /app 路径。粘贴完整访问地址也可以。");
        helper.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        helper.setTextColor(color(R.color.text_muted));
        helper.setLineSpacing(dpF(2), 1.0f);
        LinearLayout.LayoutParams helperLp = new LinearLayout.LayoutParams(MP, WC);
        helperLp.topMargin = dp(7);
        connectCard.addView(helper, helperLp);

        statusView = new TextView(this);
        statusView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        statusView.setLineSpacing(dpF(3), 1.0f);
        statusView.setVisibility(View.GONE);
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(MP, WC);
        statusLp.topMargin = dp(12);
        connectCard.addView(statusView, statusLp);

        LinearLayout buttonRow = new LinearLayout(this);
        buttonRow.setOrientation(LinearLayout.HORIZONTAL);
        testButton = makeActionButton("测试连接", false);
        saveButton = makeActionButton("保存并连接", true);
        LinearLayout.LayoutParams testLp = new LinearLayout.LayoutParams(0, WC, 1f);
        testLp.setMargins(0, 0, dp(5), 0);
        LinearLayout.LayoutParams saveLp = new LinearLayout.LayoutParams(0, WC, 1.15f);
        saveLp.setMargins(dp(5), 0, 0, 0);
        buttonRow.addView(testButton, testLp);
        buttonRow.addView(saveButton, saveLp);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(MP, WC);
        rowLp.topMargin = dp(14);
        connectCard.addView(buttonRow, rowLp);

        testButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                performTest();
            }
        });
        saveButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                performSaveAndConnect();
            }
        });

        stillConnectButton = makeWarningButton("仍然连接（跳过检测）");
        stillConnectButton.setVisibility(View.GONE);
        LinearLayout.LayoutParams stillLp = new LinearLayout.LayoutParams(MP, WC);
        stillLp.topMargin = dp(10);
        connectCard.addView(stillConnectButton, stillLp);
        stillConnectButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (healthTestInFlight) {
                    return;
                }
                String candidate = pendingBase == null || pendingBase.isEmpty()
                        ? editAddress.getText().toString()
                        : pendingBase;
                String base = ServerAddress.tryNormalize(candidate);
                if (base == null) {
                    setStatus("服务器地址格式不正确，请修改后重试。", STATUS_ERROR);
                    return;
                }
                saveAndOpen(base);
            }
        });

        TextView note = new TextView(this);
        note.setText("连接成功后，可在页面右上角点击“服务器”随时更换地址。");
        note.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        note.setTextColor(color(R.color.text_muted));
        note.setLineSpacing(dpF(2), 1.0f);
        LinearLayout.LayoutParams noteLp = new LinearLayout.LayoutParams(MP, WC);
        noteLp.topMargin = dp(12);
        connectCard.addView(note, noteLp);

        // ---- FAQ card ---------------------------------------------------------
        LinearLayout faqCard = newCard();
        LinearLayout.LayoutParams faqLp = new LinearLayout.LayoutParams(MP, WC);
        faqLp.setMargins(dp(16), dp(14), dp(16), 0);
        page.addView(faqCard, faqLp);
        faqCard.addView(buildSectionHeader("常见问题"));

        String[] faqs = new String[]{
                "电脑端启动后，终端日志会显示“局域网访问：http://192.168.x.x:8787/”。把其中的地址填入上方即可，可省略 http:// 与末尾的 /。",
                "手机与 Windows 电脑必须连接同一个 WiFi（或同一个手机热点），否则无法互相访问。",
                "连接失败时请检查 Windows 防火墙：允许 Node.js 通过“专用网络”，或手动放行 TCP 8787 端口。",
                "默认管理员账号为 admin，初始密码 admin123；首次登录后系统会要求修改密码。",
                "建议在路由器中为电脑保留固定 IP，避免重启后地址变化；若页面提示 404，请确认电脑端已构建前端（pnpm run build:web）并重启服务。",
                "本应用只是局域网访问入口，不保存成绩数据；所有数据均保存在 Windows 电脑端。"
        };
        for (int i = 0; i < faqs.length; i++) {
            LinearLayout row = buildFaqRow(String.valueOf(i + 1), faqs[i]);
            LinearLayout.LayoutParams faqRowLp = new LinearLayout.LayoutParams(MP, WC);
            faqRowLp.topMargin = dp(12);
            faqCard.addView(row, faqRowLp);
        }

        TextView footer = new TextView(this);
        footer.setText("学生成绩管理 · Android 客户端 v" + APP_VERSION + "\n局域网内使用 · 数据保存于电脑端");
        footer.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        footer.setTextColor(color(R.color.text_muted));
        footer.setGravity(Gravity.CENTER);
        footer.setLineSpacing(dpF(3), 1.0f);
        LinearLayout.LayoutParams footerLp = new LinearLayout.LayoutParams(MP, WC);
        footerLp.setMargins(dp(16), dp(18), dp(16), dp(28));
        page.addView(footer, footerLp);

        return scroll;
    }

    private Drawable inputBackground(boolean focused) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color(R.color.surface));
        bg.setCornerRadius(dpF(13));
        bg.setStroke(Math.max(1, dp(focused ? 2 : 1)), color(focused ? R.color.primary : R.color.border));
        bg.setPadding(dp(14), dp(12), dp(14), dp(12));
        return bg;
    }

    private LinearLayout newCard() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color(R.color.surface));
        bg.setCornerRadius(dpF(20));
        card.setBackground(bg);
        card.setElevation(dpF(3));
        card.setPadding(dp(20), dp(20), dp(20), dp(20));
        return card;
    }

    private LinearLayout buildSectionHeader(String title) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        View bar = new View(this);
        GradientDrawable barBg = new GradientDrawable();
        barBg.setColor(color(R.color.primary));
        barBg.setCornerRadius(dpF(2));
        bar.setBackground(barBg);
        row.addView(bar, new LinearLayout.LayoutParams(dp(4), dp(18)));
        TextView tv = new TextView(this);
        tv.setText(title);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        tv.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        tv.setTextColor(color(R.color.text_primary));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(WC, WC);
        lp.setMargins(dp(9), 0, 0, 0);
        row.addView(tv, lp);
        return row;
    }

    private LinearLayout buildFaqRow(String number, String text) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.TOP);

        TextView num = new TextView(this);
        num.setText(number);
        num.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        num.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        num.setTextColor(color(R.color.info_text));
        num.setGravity(Gravity.CENTER);
        num.setIncludeFontPadding(false);
        GradientDrawable numBg = new GradientDrawable();
        numBg.setShape(GradientDrawable.OVAL);
        numBg.setColor(color(R.color.info_bg));
        num.setBackground(numBg);
        LinearLayout.LayoutParams numLp = new LinearLayout.LayoutParams(dp(20), dp(20));
        numLp.topMargin = dp(1);
        row.addView(num, numLp);

        TextView body = new TextView(this);
        body.setText(text);
        body.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        body.setTextColor(color(R.color.text_secondary));
        body.setLineSpacing(dpF(3), 1.0f);
        LinearLayout.LayoutParams bodyLp = new LinearLayout.LayoutParams(0, WC, 1f);
        bodyLp.setMargins(dp(10), 0, 0, 0);
        row.addView(body, bodyLp);
        return row;
    }

    /** Filled or outlined primary action button (TextView for full styling control). */
    private TextView makeActionButton(String text, boolean filled) {
        TextView button = new TextView(this);
        button.setText(text);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setGravity(Gravity.CENTER);
        button.setIncludeFontPadding(false);
        button.setMinHeight(dp(48));
        button.setPadding(dp(14), dp(13), dp(14), dp(13));
        button.setClickable(true);
        button.setFocusable(true);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dpF(13));
        if (filled) {
            bg.setColor(color(R.color.primary));
            button.setTextColor(Color.WHITE);
            button.setBackground(ripple(bg, 0x66FFFFFF));
        } else {
            bg.setColor(Color.WHITE);
            bg.setStroke(Math.max(1, dp(1)), color(R.color.primary));
            button.setTextColor(color(R.color.primary));
            button.setBackground(ripple(bg, 0x332563EB));
        }
        return button;
    }

    private TextView makeWarningButton(String text) {
        TextView button = new TextView(this);
        button.setText(text);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setGravity(Gravity.CENTER);
        button.setIncludeFontPadding(false);
        button.setMinHeight(dp(44));
        button.setPadding(dp(14), dp(12), dp(14), dp(12));
        button.setClickable(true);
        button.setFocusable(true);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color(R.color.warning_bg));
        bg.setCornerRadius(dpF(13));
        bg.setStroke(Math.max(1, dp(1)), color(R.color.warning_border));
        button.setTextColor(color(R.color.warning_text));
        button.setBackground(ripple(bg, 0x33F59E0B));
        return button;
    }

    private TextView makeToolbarButton(String text) {
        TextView button = new TextView(this);
        button.setText(text);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setGravity(Gravity.CENTER);
        button.setIncludeFontPadding(false);
        button.setTextColor(Color.WHITE);
        button.setMinHeight(dp(36));
        button.setMinWidth(dp(56));
        button.setPadding(dp(12), dp(8), dp(12), dp(8));
        button.setClickable(true);
        button.setFocusable(true);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0x33FFFFFF);
        bg.setCornerRadius(dpF(10));
        button.setBackground(ripple(bg, 0x55FFFFFF));
        return button;
    }

    private Drawable ripple(Drawable content, int rippleColor) {
        return new RippleDrawable(ColorStateList.valueOf(rippleColor), content, null);
    }

    private void setConfigBusy(boolean busy) {
        if (testButton != null) {
            testButton.setEnabled(!busy);
            testButton.setAlpha(busy ? 0.55f : 1f);
        }
        if (saveButton != null) {
            saveButton.setEnabled(!busy);
            saveButton.setAlpha(busy ? 0.55f : 1f);
        }
        if (editAddress != null) {
            editAddress.setEnabled(!busy);
        }
    }

    private void setStatus(String message, int kind) {
        if (statusView == null) {
            return;
        }
        if (message == null || message.isEmpty() || kind == STATUS_NONE) {
            statusView.setVisibility(View.GONE);
            statusView.setText("");
            return;
        }
        int bgRes;
        int fgRes;
        if (kind == STATUS_OK) {
            bgRes = R.color.success_bg;
            fgRes = R.color.success_text;
        } else if (kind == STATUS_ERROR) {
            bgRes = R.color.error_bg;
            fgRes = R.color.error_text;
        } else {
            bgRes = R.color.info_bg;
            fgRes = R.color.info_text;
        }
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color(bgRes));
        bg.setCornerRadius(dpF(12));
        statusView.setBackground(bg);
        statusView.setTextColor(color(fgRes));
        statusView.setText(message);
        statusView.setVisibility(View.VISIBLE);
    }

    // =========================================================================
    // Connection test
    // =========================================================================

    private void performTest() {
        if (healthTestInFlight) {
            return;
        }
        String base;
        try {
            base = ServerAddress.normalize(editAddress.getText() == null ? "" : editAddress.getText().toString());
        } catch (IllegalArgumentException e) {
            setStatus(e.getMessage(), STATUS_ERROR);
            stillConnectButton.setVisibility(View.GONE);
            return;
        }
        beginHealthCheck(base, false);
    }

    private void performSaveAndConnect() {
        if (healthTestInFlight) {
            return;
        }
        String base;
        try {
            base = ServerAddress.normalize(editAddress.getText() == null ? "" : editAddress.getText().toString());
        } catch (IllegalArgumentException e) {
            setStatus(e.getMessage(), STATUS_ERROR);
            stillConnectButton.setVisibility(View.GONE);
            return;
        }
        beginHealthCheck(base, true);
    }

    private void beginHealthCheck(final String base, final boolean saveOnSuccess) {
        if (healthTestInFlight) {
            return;
        }
        healthTestInFlight = true;
        final int seq = ++testSeq;
        pendingBase = base;
        stillConnectButton.setVisibility(View.GONE);
        setConfigBusy(true);
        // Show the normalized address so the user sees exactly what was tested.
        editAddress.setText(base);
        editAddress.setSelection(editAddress.getText().length());
        setStatus("正在测试连接…\n" + ServerAddress.healthUrl(base), STATUS_INFO);

        ioExecutor.execute(new Runnable() {
            @Override
            public void run() {
                final HealthResult result = checkHealth(base);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (seq != testSeq || isFinishing() || isDestroyed()) {
                            return;
                        }
                        healthTestInFlight = false;
                        setConfigBusy(false);
                        if (result.ok) {
                            pendingBase = base;
                            setStatus(result.message + "\n" + result.detail, STATUS_OK);
                            stillConnectButton.setVisibility(View.GONE);
                            if (saveOnSuccess) {
                                saveAndOpen(base);
                            }
                        } else {
                            pendingBase = base;
                            setStatus(result.message + "\n" + result.detail, STATUS_ERROR);
                            stillConnectButton.setVisibility(View.VISIBLE);
                        }
                    }
                });
            }
        });
    }

    private HealthResult checkHealth(String base) {
        String url = ServerAddress.healthUrl(base);
        HttpURLConnection conn = null;
        String body = "";
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(4500);
            conn.setReadTimeout(6000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("User-Agent", "StudentScoreAndroid/" + APP_VERSION);
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            int code = conn.getResponseCode();
            InputStream in = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            body = readStream(in);
            if (body.startsWith("\uFEFF")) {
                body = body.substring(1);
            }
            if (code == 404) {
                return HealthResult.fail(
                        "目标地址不是“学生成绩管理”服务（/api/health 返回 404）。",
                        "请确认地址与端口填写正确（默认 8787）。\n测试地址：" + url);
            }
            if (code == 401 || code == 403) {
                return HealthResult.fail(
                        "服务器返回 HTTP " + code + "，拒绝访问健康检查接口。",
                        "请确认电脑端运行的是本系统服务，且没有额外的访问限制。\n测试地址：" + url);
            }
            if (code < 200 || code >= 300) {
                return HealthResult.fail(
                        "服务器返回异常状态（HTTP " + code + "）。",
                        "请确认电脑端服务正常启动后重试。\n测试地址：" + url);
            }
            JSONObject json = new JSONObject(body);
            if (!json.optBoolean("ok", false)) {
                return HealthResult.fail(
                        "服务尚未就绪：/api/health 未返回 ok=true。",
                        "响应内容：" + snippet(body) + "\n测试地址：" + url);
            }
            String name = json.optString("name", "学生成绩管理");
            String version = json.optString("version", "");
            if (name == null || name.trim().isEmpty()) {
                name = "学生成绩管理";
            }
            String message = "连接成功：" + name + (version.isEmpty() ? "" : " v" + version) + "，服务运行正常。";
            return HealthResult.ok(message, "测试地址：" + url + "\n手机与电脑已连通，可以开始使用。");
        } catch (UnknownHostException e) {
            return HealthResult.fail(
                    "无法解析主机地址，请检查电脑 IP 是否填写正确。",
                    "请确认输入的是电脑在局域网中的 IP（例如 192.168.1.20），而不是 localhost 或 127.0.0.1。\n测试地址：" + url);
        } catch (SocketTimeoutException e) {
            return HealthResult.fail(
                    "连接超时：手机未能连上电脑端服务。",
                    "请确认手机与电脑连接同一 WiFi、电脑端已启动，且 Windows 防火墙已放行 8787 端口。\n测试地址：" + url);
        } catch (ConnectException e) {
            String raw = e.getMessage() == null ? "" : e.getMessage();
            String lower = raw.toLowerCase(Locale.ROOT);
            if (lower.contains("timed out") || lower.contains("timeout") || lower.contains("after ")) {
                return HealthResult.fail(
                        "连接超时：未能连上电脑端服务。",
                        "请确认手机与电脑连接同一 WiFi、电脑端已启动，且 Windows 防火墙已放行 8787 端口。\n测试地址：" + url);
            }
            return HealthResult.fail(
                    "连接被拒绝：电脑端服务可能未启动，或端口填写错误（默认 8787）。",
                    "请先在电脑上启动学生成绩管理服务，再重试。\n测试地址：" + url);
        } catch (MalformedURLException e) {
            return HealthResult.fail(
                    "服务器地址格式不正确，请检查后重试。",
                    "示例：192.168.1.20:8787\n测试地址：" + url);
        } catch (IOException e) {
            String raw = e.getMessage() == null ? "" : e.getMessage();
            String lower = raw.toLowerCase(Locale.ROOT);
            if (lower.contains("network is unreachable") || lower.contains("no route to host")
                    || lower.contains("ehostunreach") || lower.contains("enetunreach")) {
                return HealthResult.fail(
                        "网络不可达：请检查手机是否已连接 WiFi，且与电脑处于同一局域网。",
                        "测试地址：" + url);
            }
            return HealthResult.fail(
                    "网络连接失败：" + (raw.isEmpty() ? e.getClass().getSimpleName() : raw),
                    "请确认电脑端已启动、手机与电脑在同一局域网后重试。\n测试地址：" + url);
        } catch (JSONException e) {
            return HealthResult.fail(
                    "服务器响应格式不正确（不是有效的 JSON），可能不是本系统的服务。",
                    "响应内容：" + snippet(body) + "\n测试地址：" + url);
        } catch (Exception e) {
            return HealthResult.fail(
                    "连接测试失败：" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()),
                    "测试地址：" + url);
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static String readStream(InputStream in) throws IOException {
        if (in == null) {
            return "";
        }
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[4096];
        try {
            int n;
            while ((n = in.read(chunk)) != -1) {
                int room = 64 * 1024 - buffer.size();
                if (room <= 0) {
                    break;
                }
                buffer.write(chunk, 0, Math.min(n, room));
            }
        } finally {
            try {
                in.close();
            } catch (IOException ignored) {
            }
        }
        return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String snippet(String text) {
        if (text == null) {
            return "";
        }
        String t = text.trim().replaceAll("\\s+", " ");
        if (t.length() > 120) {
            return t.substring(0, 120) + "…";
        }
        return t;
    }

    private void saveAndOpen(String base) {
        healthTestInFlight = false;
        testSeq++;
        setConfigBusy(false);
        prefs.edit().putString(KEY_BASE, base).apply();
        currentBase = base;
        ensureWebView();
        showWebScreen();
        loadServer(base, true);
    }

    // =========================================================================
    // WebView screen
    // =========================================================================

    private void ensureWebView() {
        if (webView != null) {
            return;
        }
        webContainer = new LinearLayout(this);
        webContainer.setOrientation(LinearLayout.VERTICAL);
        webContainer.setBackgroundColor(color(R.color.bg));

        // ---- native toolbar ---------------------------------------------------
        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setBackgroundColor(color(R.color.primary_dark));
        toolbar.setPadding(dp(18), dp(8), dp(10), dp(8));
        toolbar.setMinimumHeight(dp(56));
        toolbar.setElevation(dpF(3));

        LinearLayout titleColumn = new LinearLayout(this);
        titleColumn.setOrientation(LinearLayout.VERTICAL);
        TextView titleView = new TextView(this);
        titleView.setText("学生成绩管理");
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        titleView.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        titleView.setTextColor(Color.WHITE);
        titleView.setSingleLine(true);
        titleView.setIncludeFontPadding(false);
        titleColumn.addView(titleView, new LinearLayout.LayoutParams(WC, WC));

        toolbarHostView = new TextView(this);
        toolbarHostView.setText(ServerAddress.displayHost(currentBase));
        toolbarHostView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        toolbarHostView.setTextColor(0xCCFFFFFF);
        toolbarHostView.setSingleLine(true);
        toolbarHostView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        toolbarHostView.setIncludeFontPadding(false);
        LinearLayout.LayoutParams hostLp = new LinearLayout.LayoutParams(WC, WC);
        hostLp.topMargin = dp(2);
        titleColumn.addView(toolbarHostView, hostLp);

        LinearLayout.LayoutParams titleColLp = new LinearLayout.LayoutParams(0, WC, 1f);
        titleColLp.setMargins(0, 0, dp(8), 0);
        toolbar.addView(titleColumn, titleColLp);

        TextView refreshButton = makeToolbarButton("刷新");
        LinearLayout.LayoutParams refreshLp = new LinearLayout.LayoutParams(WC, WC);
        refreshLp.setMargins(dp(4), 0, 0, 0);
        toolbar.addView(refreshButton, refreshLp);
        refreshButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                refreshPage();
            }
        });

        TextView serverButton = makeToolbarButton("服务器");
        LinearLayout.LayoutParams serverLp = new LinearLayout.LayoutParams(WC, WC);
        serverLp.setMargins(dp(6), 0, 0, 0);
        toolbar.addView(serverButton, serverLp);
        serverButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showConfigScreen(true);
            }
        });

        webContainer.addView(toolbar, new LinearLayout.LayoutParams(MP, WC));

        // ---- thin loading progress bar ---------------------------------------
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setIndeterminate(true);
        progressBar.setIndeterminateTintList(ColorStateList.valueOf(color(R.color.primary)));
        progressBar.setVisibility(View.GONE);
        webContainer.addView(progressBar, new LinearLayout.LayoutParams(MP, dp(3)));

        // ---- web stack ---------------------------------------------------------
        webStack = new FrameLayout(this);
        webStack.setBackgroundColor(Color.WHITE);
        webContainer.addView(webStack, new LinearLayout.LayoutParams(MP, 0, 1f));

        webView = createConfiguredWebView();
        webStack.addView(webView, new FrameLayout.LayoutParams(MP, MP));

        loadingOverlay = buildLoadingOverlay();
        webStack.addView(loadingOverlay, new FrameLayout.LayoutParams(MP, MP));

        errorOverlay = buildErrorOverlay();
        errorOverlay.setVisibility(View.GONE);
        webStack.addView(errorOverlay, new FrameLayout.LayoutParams(MP, MP));

        pageContainer.addView(webContainer, 0, new FrameLayout.LayoutParams(MP, MP));
    }

    private WebView createConfiguredWebView() {
        WebView wv = new WebView(this);
        wv.setBackgroundColor(Color.WHITE);
        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        // The LAN server is plain HTTP; allow any mixed content just in case.
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        // Keep file access on so third-party file managers returning file:// URIs
        // can still be read by the CSV file chooser; navigation is restricted to
        // the configured server origin.
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(true);
        String ua = s.getUserAgentString();
        if (ua == null) {
            ua = "";
        }
        s.setUserAgentString(ua + " StudentScoreAndroid/" + APP_VERSION);

        wv.setWebViewClient(new AppWebViewClient());
        wv.setWebChromeClient(new AppWebChromeClient());
        wv.setDownloadListener(new AppDownloadListener());
        wv.addJavascriptInterface(new DownloadBridge(), BRIDGE_NAME);
        return wv;
    }

    private void resetWebView() {
        if (webStack == null) {
            return;
        }
        if (webView != null) {
            try {
                webView.stopLoading();
            } catch (Exception ignored) {
            }
            try {
                ViewGroup parent = (ViewGroup) webView.getParent();
                if (parent != null) {
                    parent.removeView(webView);
                }
            } catch (Exception ignored) {
            }
            try {
                webView.destroy();
            } catch (Exception ignored) {
            }
            webView = null;
        }
        webView = createConfiguredWebView();
        webStack.addView(webView, 0, new FrameLayout.LayoutParams(MP, MP));
        rendererGone = false;
        mainFrameFailed = false;
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
    }

    private View buildLoadingOverlay() {
        FrameLayout overlay = new FrameLayout(this);
        overlay.setBackgroundColor(Color.WHITE);
        overlay.setClickable(true);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);

        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        spinner.setIndeterminateTintList(ColorStateList.valueOf(color(R.color.primary)));
        box.addView(spinner, new LinearLayout.LayoutParams(dp(38), dp(38)));

        TextView label = new TextView(this);
        label.setText("正在加载页面…");
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        label.setTextColor(color(R.color.text_secondary));
        label.setIncludeFontPadding(false);
        LinearLayout.LayoutParams labelLp = new LinearLayout.LayoutParams(WC, WC);
        labelLp.topMargin = dp(14);
        box.addView(label, labelLp);

        FrameLayout.LayoutParams boxLp = new FrameLayout.LayoutParams(WC, WC);
        boxLp.gravity = Gravity.CENTER;
        overlay.addView(box, boxLp);
        return overlay;
    }

    private View buildErrorOverlay() {
        final FrameLayout overlay = new FrameLayout(this);
        overlay.setBackgroundColor(color(R.color.bg));
        overlay.setClickable(true);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        overlay.addView(scroll, new FrameLayout.LayoutParams(MP, MP));

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(dp(28), dp(30), dp(28), dp(28));
        scroll.addView(content, new FrameLayout.LayoutParams(MP, WC));

        TextView icon = new TextView(this);
        icon.setText("!");
        icon.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30);
        icon.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        icon.setTextColor(color(R.color.error));
        icon.setGravity(Gravity.CENTER);
        icon.setIncludeFontPadding(false);
        GradientDrawable iconBg = new GradientDrawable();
        iconBg.setShape(GradientDrawable.OVAL);
        iconBg.setColor(color(R.color.error_bg));
        icon.setBackground(iconBg);
        content.addView(icon, new LinearLayout.LayoutParams(dp(64), dp(64)));

        errorTitleView = new TextView(this);
        errorTitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        errorTitleView.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        errorTitleView.setTextColor(color(R.color.text_primary));
        errorTitleView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(MP, WC);
        titleLp.topMargin = dp(18);
        content.addView(errorTitleView, titleLp);

        errorMessageView = new TextView(this);
        errorMessageView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        errorMessageView.setTextColor(color(R.color.text_secondary));
        errorMessageView.setGravity(Gravity.CENTER);
        errorMessageView.setLineSpacing(dpF(4), 1.0f);
        LinearLayout.LayoutParams msgLp = new LinearLayout.LayoutParams(MP, WC);
        msgLp.topMargin = dp(10);
        content.addView(errorMessageView, msgLp);

        errorDetailView = new TextView(this);
        errorDetailView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        errorDetailView.setTextColor(color(R.color.text_secondary));
        errorDetailView.setLineSpacing(dpF(3), 1.0f);
        GradientDrawable detailBg = new GradientDrawable();
        detailBg.setColor(color(R.color.surface));
        detailBg.setCornerRadius(dpF(14));
        detailBg.setStroke(Math.max(1, dp(1)), color(R.color.border));
        errorDetailView.setBackground(detailBg);
        errorDetailView.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams detailLp = new LinearLayout.LayoutParams(MP, WC);
        detailLp.topMargin = dp(16);
        content.addView(errorDetailView, detailLp);

        TextView retryButton = makeActionButton("重试", true);
        LinearLayout.LayoutParams retryLp = new LinearLayout.LayoutParams(MP, WC);
        retryLp.topMargin = dp(20);
        content.addView(retryButton, retryLp);
        retryButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                retryLoad();
            }
        });

        TextView settingsButton = makeActionButton("修改服务器地址", false);
        LinearLayout.LayoutParams settingsLp = new LinearLayout.LayoutParams(MP, WC);
        settingsLp.topMargin = dp(10);
        content.addView(settingsButton, settingsLp);
        settingsButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showConfigScreen(true);
            }
        });

        return overlay;
    }

    private void loadServer(String base, boolean resetHistory) {
        currentBase = base;
        ensureWebView();
        if (toolbarHostView != null) {
            toolbarHostView.setText(ServerAddress.displayHost(base));
        }
        rendererGone = false;
        mainFrameFailed = false;
        String appUrl = ServerAddress.appUrl(base);
        lastFailedUrl = appUrl;
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
        if (loadingOverlay != null) {
            loadingOverlay.setVisibility(View.VISIBLE);
        }
        if (progressBar != null) {
            progressBar.setVisibility(View.VISIBLE);
        }
        if (webView != null) {
            if (resetHistory) {
                webView.clearHistory();
            }
            webView.loadUrl(appUrl);
        }
    }

    private void refreshPage() {
        if (webView == null) {
            return;
        }
        boolean wasError = errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE;
        if (rendererGone) {
            resetWebView();
            if (webView == null) {
                return;
            }
        }
        mainFrameFailed = false;
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
        if (loadingOverlay != null) {
            loadingOverlay.setVisibility(View.VISIBLE);
        }
        if (progressBar != null) {
            progressBar.setVisibility(View.VISIBLE);
        }
        if (wasError) {
            String target = (lastFailedUrl == null || lastFailedUrl.isEmpty())
                    ? ServerAddress.appUrl(currentBase)
                    : lastFailedUrl;
            lastFailedUrl = target;
            webView.loadUrl(target);
        } else {
            webView.reload();
        }
    }

    private void retryLoad() {
        if (webView == null || webStack == null) {
            showConfigScreen(false);
            return;
        }
        if (rendererGone) {
            resetWebView();
            if (webView == null) {
                return;
            }
        }
        mainFrameFailed = false;
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
        if (loadingOverlay != null) {
            loadingOverlay.setVisibility(View.VISIBLE);
        }
        if (progressBar != null) {
            progressBar.setVisibility(View.VISIBLE);
        }
        String target = (lastFailedUrl == null || lastFailedUrl.isEmpty())
                ? ServerAddress.appUrl(currentBase)
                : lastFailedUrl;
        lastFailedUrl = target;
        webView.loadUrl(target);
    }

    private void showLoadingUi() {
        mainFrameFailed = false;
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
        if (loadingOverlay != null) {
            loadingOverlay.setVisibility(View.VISIBLE);
        }
        if (progressBar != null) {
            progressBar.setVisibility(View.VISIBLE);
        }
    }

    private void hideLoadingUi() {
        if (loadingOverlay != null) {
            loadingOverlay.setVisibility(View.GONE);
        }
        if (progressBar != null) {
            progressBar.setVisibility(View.GONE);
        }
    }

    private void showErrorOverlay(String title, String message, String detail) {
        mainFrameFailed = true;
        hideLoadingUi();
        if (errorTitleView != null) {
            errorTitleView.setText(title == null ? "页面无法打开" : title);
        }
        if (errorMessageView != null) {
            errorMessageView.setText(message == null ? "" : message);
        }
        if (errorDetailView != null) {
            errorDetailView.setText(detail == null ? "" : detail);
        }
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.VISIBLE);
            errorOverlay.bringToFront();
        }
    }

    private String buildErrorDetail(String url, int code, String description) {
        String current = (url == null || url.isEmpty()) ? ServerAddress.appUrl(currentBase) : url;
        StringBuilder sb = new StringBuilder();
        sb.append("当前地址：").append(current);
        if ((description != null && !description.isEmpty()) || code != 0) {
            sb.append("\n错误信息：");
            if (description != null && !description.isEmpty()) {
                sb.append(description);
                if (code != 0) {
                    sb.append("（错误码 ").append(code).append("）");
                }
            } else {
                sb.append("错误码 ").append(code);
            }
        }
        sb.append("\n\n排查建议：\n");
        sb.append("① 电脑端已启动，并在日志中显示了“局域网访问”地址；\n");
        sb.append("② 手机与电脑连接同一 WiFi，且 Windows 防火墙已放行 8787 端口；\n");
        sb.append("③ 服务器地址与端口填写正确（默认端口 8787）；\n");
        sb.append("④ 仍无法连接时，点击“修改服务器地址”重新测试连接。");
        return sb.toString();
    }

    // =========================================================================
    // WebViewClient
    // =========================================================================

    private class AppWebViewClient extends WebViewClient {

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request == null ? null : request.getUrl();
            if (uri == null) {
                return true;
            }
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (scheme.equals("http") || scheme.equals("https")) {
                if (ServerAddress.sameOrigin(currentBase, uri.toString())) {
                    return false;
                }
                // External web links open in the system browser; the WebView only
                // ever trusts the configured server origin.
                openExternal(uri);
                return true;
            }
            if (scheme.equals("about") || scheme.equals("javascript")
                    || scheme.equals("blob") || scheme.equals("data")) {
                return false;
            }
            openExternal(uri);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            if (url != null && !url.isEmpty()) {
                lastFailedUrl = url;
            }
            rendererGone = false;
            showLoadingUi();
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            hideLoadingUi();
            if (!mainFrameFailed) {
                injectDownloadHook(view);
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request == null || !request.isForMainFrame()) {
                return;
            }
            String url = request.getUrl() == null ? "" : request.getUrl().toString();
            if (!url.isEmpty()) {
                lastFailedUrl = url;
            }
            int code = error == null ? 0 : error.getErrorCode();
            CharSequence descCs = error == null ? null : error.getDescription();
            String desc = descCs == null ? "" : descCs.toString();
            // Aborted navigations (e.g. the user pressed back while a page was
            // loading) are not real failures; don't replace the page with an error.
            if (desc.toLowerCase(Locale.ROOT).contains("err_aborted")) {
                return;
            }
            String title;
            String message;
            switch (code) {
                case WebViewClient.ERROR_HOST_LOOKUP:
                    title = "找不到服务器";
                    message = "无法解析服务器地址，请检查电脑 IP 是否填写正确。";
                    break;
                case WebViewClient.ERROR_CONNECT:
                    title = "无法连接服务器";
                    message = "无法连接到电脑端服务，请确认电脑端已启动，并与手机处于同一局域网。";
                    break;
                case WebViewClient.ERROR_TIMEOUT:
                    title = "连接超时";
                    message = "连接电脑端服务超时，请检查 WiFi 与 Windows 防火墙（8787 端口）。";
                    break;
                case WebViewClient.ERROR_FAILED_SSL_HANDSHAKE:
                    title = "安全连接失败";
                    message = "HTTPS 握手失败，局域网连接请使用 http:// 地址。";
                    break;
                case WebViewClient.ERROR_REDIRECT_LOOP:
                    title = "页面无法打开";
                    message = "页面重定向次数过多，请检查服务器地址是否正确。";
                    break;
                case WebViewClient.ERROR_UNSUPPORTED_SCHEME:
                    title = "页面无法打开";
                    message = "不支持的地址协议，请使用 http:// 地址。";
                    break;
                default:
                    title = "无法打开页面";
                    message = desc.isEmpty() ? "页面加载失败，请检查网络后重试。" : "页面加载失败：" + desc + "。";
                    break;
            }
            showErrorOverlay(title, message, buildErrorDetail(url, code, desc));
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            if (request == null || !request.isForMainFrame() || errorResponse == null) {
                return;
            }
            int status = errorResponse.getStatusCode();
            if (status < 400) {
                return;
            }
            String url = request.getUrl() == null ? "" : request.getUrl().toString();
            if (!url.isEmpty()) {
                lastFailedUrl = url;
            }
            String reason = errorResponse.getReasonPhrase() == null ? "" : errorResponse.getReasonPhrase();
            String title;
            String message;
            String hint;
            if (status == 404) {
                title = "页面不存在（HTTP 404）";
                message = "服务器可以连通，但没有找到 /app/ 页面。可能是电脑端前端尚未构建，或服务器地址填写有误。";
                hint = "① 若刚更新电脑端程序，请在项目目录执行 pnpm run build:web 后重启电脑端；\n② 在电脑端日志中核对“局域网访问”地址与端口；\n③ 点击“修改服务器地址”重新填写并测试连接。";
            } else if (status >= 500) {
                title = "服务器内部错误（HTTP " + status + "）";
                message = "电脑端服务处理请求时出错，请查看电脑端终端日志后重试。";
                hint = "① 查看电脑端终端中的错误日志；\n② 确认数据目录可读写、服务未异常退出；\n③ 重启电脑端服务后点击“重试”。";
            } else {
                title = "服务器返回错误（HTTP " + status + "）";
                message = "请求未能完成" + (reason.isEmpty() ? "。" : "：" + reason + "。");
                hint = "① 点击“重试”重新加载；\n② 若持续失败，请检查电脑端服务状态或重新配置服务器地址。";
            }
            String detail = "当前地址：" + url + "\nHTTP " + status + (reason.isEmpty() ? "" : " " + reason) + "\n\n排查建议：\n" + hint;
            showErrorOverlay(title, message, detail);
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            String url = error != null && error.getUrl() != null
                    ? error.getUrl()
                    : (lastFailedUrl == null ? "" : lastFailedUrl);
            showErrorOverlay(
                    "HTTPS 证书校验失败",
                    "服务器证书不受信任，已停止加载以保护数据安全。局域网内请使用 http:// 地址。",
                    "当前地址：" + url + "\n\n排查建议：\n① 本系统局域网部署默认使用 http:// 与 8787 端口；\n② 点击“修改服务器地址”，把 https:// 改为 http:// 后重新测试连接。");
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            boolean crashed = detail != null && detail.didCrash();
            rendererGone = true;
            String url = (lastFailedUrl == null || lastFailedUrl.isEmpty())
                    ? ServerAddress.appUrl(currentBase)
                    : lastFailedUrl;
            showErrorOverlay(
                    "页面渲染进程异常退出",
                    crashed
                            ? "网页渲染进程崩溃，可能是系统内存不足。点击“重试”可重新加载页面。"
                            : "网页渲染进程被系统回收，点击“重试”可重新加载页面。",
                    "当前地址：" + url + "\n\n页面状态可能已丢失，重新加载后请重新登录或继续操作。");
            return true;
        }
    }

    private void openExternal(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "无法打开该链接（未找到可处理的应用）", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "无法打开该链接", Toast.LENGTH_SHORT).show();
        }
    }

    // =========================================================================
    // WebChromeClient: progress, file chooser, JS dialogs
    // =========================================================================

    private class AppWebChromeClient extends WebChromeClient {

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            if (mainFrameFailed || progressBar == null) {
                return;
            }
            if (newProgress >= 100) {
                progressBar.setVisibility(View.GONE);
            } else {
                progressBar.setVisibility(View.VISIBLE);
                progressBar.setProgress(newProgress);
            }
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         WebChromeClient.FileChooserParams params) {
            return handleFileChooser(callback, params);
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            showJsAlert(message, result, false);
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            showJsAlert(message, result, true);
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                                  JsPromptResult result) {
            showJsPrompt(message, defaultValue, result);
            return true;
        }
    }

    private boolean handleFileChooser(ValueCallback<Uri[]> callback,
                                      WebChromeClient.FileChooserParams params) {
        if (filePathCallback != null) {
            try {
                filePathCallback.onReceiveValue(null);
            } catch (Exception ignored) {
            }
            filePathCallback = null;
        }
        filePathCallback = callback;
        try {
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");

            // The web app uses <input type="file" accept=".csv,text/csv,.txt">.
            // CSV files are reported with many different MIME types across file
            // providers, so suggest a generous set plus any explicitly requested.
            LinkedHashSet<String> mimes = new LinkedHashSet<>();
            mimes.add("text/csv");
            mimes.add("text/comma-separated-values");
            mimes.add("text/plain");
            mimes.add("application/csv");
            mimes.add("application/vnd.ms-excel");
            boolean allowAll = false;
            String[] accept = params == null ? null : params.getAcceptTypes();
            if (accept != null) {
                for (String raw : accept) {
                    if (raw == null) {
                        continue;
                    }
                    String a = raw.trim().toLowerCase(Locale.ROOT);
                    if (a.isEmpty()) {
                        continue;
                    }
                    if (a.equals("*/*") || a.equals("*")) {
                        allowAll = true;
                        continue;
                    }
                    if (a.contains("/")) {
                        mimes.add(a);
                        continue;
                    }
                    if (a.startsWith(".")) {
                        a = a.substring(1);
                    }
                    if (a.equals("csv") || a.equals("text")) {
                        // already covered by the base list
                    } else if (a.equals("txt")) {
                        mimes.add("text/plain");
                    } else if (a.equals("json")) {
                        mimes.add("application/json");
                    } else if (a.equals("xlsx")) {
                        mimes.add("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
                    } else if (a.equals("xls")) {
                        mimes.add("application/vnd.ms-excel");
                    } else if (a.equals("zip")) {
                        mimes.add("application/zip");
                    } else if (a.equals("pdf")) {
                        mimes.add("application/pdf");
                    } else if (a.equals("apk")) {
                        mimes.add("application/vnd.android.package-archive");
                    } else {
                        mimes.add("application/octet-stream");
                    }
                }
            }
            if (!allowAll) {
                // Some file managers report CSV as generic binary; keep it selectable.
                mimes.add("application/octet-stream");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
            }
            boolean multiple = params != null
                    && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
            if (multiple) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            startActivityForResult(Intent.createChooser(intent, "选择文件（CSV / 文本）"), REQ_FILE_CHOOSER);
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Unable to open file chooser", e);
            filePathCallback = null;
            if (callback != null) {
                try {
                    callback.onReceiveValue(null);
                } catch (Exception ignored) {
                }
            }
            Toast.makeText(this, "无法打开文件选择器，请确认系统中有文件管理应用。", Toast.LENGTH_LONG).show();
            return false;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            ValueCallback<Uri[]> callback = filePathCallback;
            filePathCallback = null;
            if (callback != null) {
                Uri[] results = null;
                try {
                    results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                } catch (Exception e) {
                    Log.w(TAG, "Unable to parse file chooser result", e);
                    results = null;
                }
                try {
                    callback.onReceiveValue(results);
                } catch (Exception e) {
                    Log.w(TAG, "Unable to deliver file chooser result", e);
                }
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private void showJsAlert(String message, final JsResult result, final boolean confirm) {
        if (isFinishing() || isDestroyed()) {
            if (confirm) {
                result.cancel();
            } else {
                result.confirm();
            }
            return;
        }
        AlertDialog.Builder builder = new AlertDialog.Builder(this);
        builder.setTitle(confirm ? "请确认" : "提示");
        builder.setMessage(message == null ? "" : message);
        builder.setCancelable(true);
        if (confirm) {
            builder.setPositiveButton("确定", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    result.confirm();
                }
            });
            builder.setNegativeButton("取消", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    result.cancel();
                }
            });
        } else {
            builder.setPositiveButton("知道了", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    result.confirm();
                }
            });
        }
        AlertDialog dialog = builder.create();
        dialog.setOnCancelListener(new DialogInterface.OnCancelListener() {
            @Override
            public void onCancel(DialogInterface d) {
                result.cancel();
            }
        });
        dialog.show();
    }

    private void showJsPrompt(String message, String defaultValue, final JsPromptResult result) {
        if (isFinishing() || isDestroyed()) {
            result.cancel();
            return;
        }
        final EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setText(defaultValue == null ? "" : defaultValue);
        input.setSelectAllOnFocus(true);
        input.setTextColor(color(R.color.text_primary));
        input.setHintTextColor(0xFF94A3B8);
        FrameLayout wrap = new FrameLayout(this);
        int pad = dp(20);
        wrap.setPadding(pad, dp(8), pad, 0);
        wrap.addView(input, new FrameLayout.LayoutParams(MP, WC));
        AlertDialog.Builder builder = new AlertDialog.Builder(this);
        builder.setTitle(message == null || message.isEmpty() ? "请输入" : message);
        builder.setView(wrap);
        builder.setCancelable(true);
        builder.setPositiveButton("确定", new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface dialog, int which) {
                result.confirm(input.getText().toString());
            }
        });
        builder.setNegativeButton("取消", new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface dialog, int which) {
                result.cancel();
            }
        });
        AlertDialog dialog = builder.create();
        dialog.setOnCancelListener(new DialogInterface.OnCancelListener() {
            @Override
            public void onCancel(DialogInterface d) {
                result.cancel();
            }
        });
        dialog.show();
    }

    // =========================================================================
    // Downloads: blob/data via JS bridge; http(s) via DownloadManager
    // =========================================================================

    private class AppDownloadListener implements DownloadListener {
        @Override
        public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                    String mimetype, long contentLength) {
            handleDownload(url, userAgent, contentDisposition, mimetype);
        }
    }

    private void handleDownload(final String url, final String userAgent,
                                final String contentDisposition, final String mimetype) {
        if (url == null || url.isEmpty()) {
            return;
        }
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.startsWith("blob:") || lower.startsWith("data:")) {
            // Fallback when the in-page hook did not catch the download. The web
            // app keeps blob URLs alive for 15s, so this normally still works.
            String name = chooseDownloadName(contentDisposition, null, mimetype);
            runDownloadViaJs(url, name, mimetype == null ? "" : mimetype);
            return;
        }
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            try {
                String name = chooseDownloadName(contentDisposition, url, mimetype);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) {
                    openExternal(Uri.parse(url));
                    return;
                }
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                if (mimetype != null && !mimetype.trim().isEmpty()) {
                    request.setMimeType(mimetype);
                }
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null && !cookies.isEmpty()) {
                    request.addRequestHeader("Cookie", cookies);
                }
                request.setTitle(name);
                request.setDescription("学生成绩管理 · 文件下载");
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                if (Build.VERSION.SDK_INT >= 29) {
                    request.setDestinationInExternalPublicDir(
                            Environment.DIRECTORY_DOWNLOADS, "学生成绩管理/" + name);
                } else {
                    request.setDestinationInExternalFilesDir(
                            MainActivity.this, Environment.DIRECTORY_DOWNLOADS, "学生成绩管理/" + name);
                }
                dm.enqueue(request);
                Toast.makeText(this, "开始下载：" + name + "\n可在通知栏或“下载”目录查看", Toast.LENGTH_LONG).show();
            } catch (Exception e) {
                Log.w(TAG, "DownloadManager failed", e);
                Toast.makeText(this,
                        "调用系统下载失败：" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()),
                        Toast.LENGTH_LONG).show();
            }
            return;
        }
        Toast.makeText(this, "暂不支持该类型的下载链接", Toast.LENGTH_SHORT).show();
    }

    private void runDownloadViaJs(final String url, final String fileName, final String mime) {
        final WebView wv = webView;
        if (wv == null) {
            toastOnUi("下载失败：页面尚未就绪，请重试。");
            return;
        }
        final String name = chooseDownloadName(fileName, null, mime);
        final String safeMime = mime == null ? "" : mime;
        String js = "(function(){"
                + "var u=" + JSONObject.quote(url) + ";"
                + "var n=" + JSONObject.quote(name) + ";"
                + "var m=" + JSONObject.quote(safeMime) + ";"
                + "function done(b64,mime,name){try{StudentScoreAndroid.saveBase64(name,mime,b64);}catch(e){}}"
                + "function guess(t){t=String(t||'').toLowerCase();if(t.indexOf('csv')>=0)return '.csv';if(t.indexOf('json')>=0)return '.json';if(t.indexOf('zip')>=0)return '.zip';if(t.indexOf('pdf')>=0)return '.pdf';if(t.indexOf('text')>=0)return '.txt';return '.bin';}"
                + "function finish(b){if(!b){done('',m,n);return;}var realName=n;if(!realName||realName.indexOf('.')<0){realName='download-'+Date.now()+guess(b.type||m);}var fr=new FileReader();fr.onloadend=function(){var d=String(fr.result||'');var i=d.indexOf(',');done(i>=0?d.substring(i+1):'',b.type||m,realName);};fr.onerror=function(){done('',m,realName);};fr.readAsDataURL(b);}"
                + "try{var x=new XMLHttpRequest();x.open('GET',u,true);x.responseType='blob';x.onload=function(){finish(x.response);};x.onerror=function(){done('',m,n);};x.send();}catch(e){done('',m,n);}"
                + "})();";
        wv.evaluateJavascript(js, null);
    }

    /**
     * Native bridge used by assets/download_hook.js (and the blob fallback).
     * Runs on the WebView JavaBridge thread, so blocking file I/O is fine here.
     */
    public final class DownloadBridge {
        @JavascriptInterface
        public void saveBase64(String filename, String mime, String base64) {
            saveDownloadedFile(filename, mime, base64);
        }

        @JavascriptInterface
        public String getVersion() {
            return APP_VERSION;
        }
    }

    private void saveDownloadedFile(String rawName, String rawMime, String base64) {
        final String name = sanitizeFileName(rawName, rawMime);
        if (base64 == null || base64.trim().isEmpty()) {
            toastOnUi("下载失败：未获取到文件内容，请稍后重试。");
            return;
        }
        if (base64.length() > 48 * 1024 * 1024) {
            toastOnUi("文件过大（超过约 35MB），暂不支持在应用内保存。");
            return;
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            toastOnUi("下载失败：文件数据格式不正确。");
            return;
        }
        if (bytes == null || bytes.length == 0) {
            toastOnUi("下载失败：文件内容为空。");
            return;
        }
        String mime = (rawMime == null || rawMime.trim().isEmpty()) ? guessMime(name) : rawMime.trim();
        try {
            String location;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/学生成绩管理");
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri item = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (item == null) {
                    throw new IOException("系统下载目录不可写");
                }
                OutputStream out = null;
                try {
                    out = getContentResolver().openOutputStream(item, "w");
                    if (out == null) {
                        throw new IOException("无法写入下载文件");
                    }
                    out.write(bytes);
                    out.flush();
                } finally {
                    if (out != null) {
                        try {
                            out.close();
                        } catch (IOException ignored) {
                        }
                    }
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContentResolver().update(item, done, null, null);
                location = "下载/学生成绩管理/" + name;
            } else {
                File baseDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (baseDir == null) {
                    baseDir = getFilesDir();
                }
                File dir = new File(baseDir, "学生成绩管理");
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IOException("无法创建下载目录");
                }
                File file = new File(dir, name);
                FileOutputStream fos = new FileOutputStream(file);
                try {
                    fos.write(bytes);
                    fos.flush();
                } finally {
                    try {
                        fos.close();
                    } catch (IOException ignored) {
                    }
                }
                location = file.getAbsolutePath();
            }
            toastOnUi("已保存：" + location + "（" + formatSize(bytes.length) + "）");
        } catch (Exception e) {
            Log.w(TAG, "saveDownloadedFile failed", e);
            toastOnUi("保存失败：" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
        }
    }

    private String chooseDownloadName(String contentDisposition, String url, String mime) {
        String name = parseContentDispositionFilename(contentDisposition);
        if ((name == null || name.trim().isEmpty()) && url != null) {
            try {
                String last = Uri.parse(url).getLastPathSegment();
                if (last != null && !last.trim().isEmpty()) {
                    name = last;
                }
            } catch (Exception ignored) {
            }
        }
        if (name == null || name.trim().isEmpty()) {
            name = "下载-" + System.currentTimeMillis() + guessExtension(mime);
        }
        return sanitizeFileName(name, mime);
    }

    private static String parseContentDispositionFilename(String contentDisposition) {
        if (contentDisposition == null || contentDisposition.isEmpty()) {
            return null;
        }
        try {
            Pattern star = Pattern.compile("filename\\*\\s*=\\s*([^;]+)", Pattern.CASE_INSENSITIVE);
            Matcher m = star.matcher(contentDisposition);
            if (m.find()) {
                String v = m.group(1).trim();
                int idx = v.indexOf("''");
                if (idx >= 0) {
                    v = v.substring(idx + 2);
                }
                try {
                    return URLDecoder.decode(v, "UTF-8");
                } catch (Exception ignored) {
                }
            }
            Pattern quoted = Pattern.compile("filename\\s*=\\s*\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);
            m = quoted.matcher(contentDisposition);
            if (m.find()) {
                return m.group(1);
            }
            Pattern plain = Pattern.compile("filename\\s*=\\s*([^;]+)", Pattern.CASE_INSENSITIVE);
            m = plain.matcher(contentDisposition);
            if (m.find()) {
                return m.group(1).trim();
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static String sanitizeFileName(String raw, String mime) {
        String name = raw == null ? "" : raw.trim();
        if (name.length() >= 2 && name.startsWith("\"") && name.endsWith("\"")) {
            name = name.substring(1, name.length() - 1);
        }
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        name = name.replaceAll("[\\p{Cntrl}<>:\"|?*]", "_").trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) {
            name = "下载-" + System.currentTimeMillis() + guessExtension(mime);
        }
        if (name.length() > 100) {
            int dot = name.lastIndexOf('.');
            String ext = (dot > 0 && name.length() - dot <= 10) ? name.substring(dot) : "";
            name = name.substring(0, 100 - ext.length()) + ext;
        }
        if (name.indexOf('.') < 0) {
            String ext = guessExtension(mime);
            if (!".bin".equals(ext)) {
                name += ext;
            }
        }
        return name;
    }

    private static String guessExtension(String mime) {
        if (mime == null) {
            return ".bin";
        }
        String m = mime.toLowerCase(Locale.ROOT);
        if (m.contains("csv")) {
            return ".csv";
        }
        if (m.contains("json")) {
            return ".json";
        }
        if (m.contains("zip")) {
            return ".zip";
        }
        if (m.contains("pdf")) {
            return ".pdf";
        }
        if (m.contains("plain")) {
            return ".txt";
        }
        if (m.contains("spreadsheet") || m.contains("excel")) {
            return ".csv";
        }
        if (m.contains("apk")) {
            return ".apk";
        }
        return ".bin";
    }

    private static String guessMime(String filename) {
        String n = filename == null ? "" : filename.toLowerCase(Locale.ROOT);
        if (n.endsWith(".csv")) {
            return "text/csv";
        }
        if (n.endsWith(".json")) {
            return "application/json";
        }
        if (n.endsWith(".txt")) {
            return "text/plain";
        }
        if (n.endsWith(".zip")) {
            return "application/zip";
        }
        if (n.endsWith(".pdf")) {
            return "application/pdf";
        }
        if (n.endsWith(".apk")) {
            return "application/vnd.android.package-archive";
        }
        return "application/octet-stream";
    }

    private void injectDownloadHook(WebView view) {
        if (view == null) {
            return;
        }
        try {
            if (downloadHookJs == null) {
                InputStream in = getAssets().open("download_hook.js");
                try {
                    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                    byte[] chunk = new byte[4096];
                    int n;
                    while ((n = in.read(chunk)) != -1) {
                        buffer.write(chunk, 0, n);
                    }
                    downloadHookJs = new String(buffer.toByteArray(), StandardCharsets.UTF_8);
                } finally {
                    try {
                        in.close();
                    } catch (IOException ignored) {
                    }
                }
            }
            view.evaluateJavascript(downloadHookJs, null);
        } catch (Exception e) {
            Log.w(TAG, "Unable to inject download hook", e);
        }
    }

    private void toastOnUi(final String message) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (!isFinishing() && !isDestroyed()) {
                    Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show();
                }
            }
        });
    }

    // =========================================================================
    // Small helpers
    // =========================================================================

    private int color(int resId) {
        return getColor(resId);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private float dpF(float value) {
        return value * getResources().getDisplayMetrics().density;
    }

    private void hideKeyboard() {
        try {
            View focus = getCurrentFocus();
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                if (focus != null) {
                    imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
                } else if (root != null && root.getWindowToken() != null) {
                    imm.hideSoftInputFromWindow(root.getWindowToken(), 0);
                }
            }
            if (focus != null && editAddress != null && focus == editAddress) {
                editAddress.clearFocus();
            }
        } catch (Exception ignored) {
        }
    }

    private static String formatSize(long bytes) {
        if (bytes < 1024) {
            return bytes + " B";
        }
        if (bytes < 1024 * 1024) {
            return String.format(Locale.ROOT, "%.1f KB", bytes / 1024.0);
        }
        return String.format(Locale.ROOT, "%.2f MB", bytes / (1024.0 * 1024.0));
    }

    private static final class HealthResult {
        final boolean ok;
        final String message;
        final String detail;

        HealthResult(boolean ok, String message, String detail) {
            this.ok = ok;
            this.message = message;
            this.detail = detail;
        }

        static HealthResult ok(String message, String detail) {
            return new HealthResult(true, message, detail);
        }

        static HealthResult fail(String message, String detail) {
            return new HealthResult(false, message, detail);
        }
    }
}

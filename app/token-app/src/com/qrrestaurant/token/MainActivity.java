package com.qrrestaurant.token;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 餐厅令牌助手：从局域网内电脑上的抓包服务取最新登录令牌。
 * 电脑端先运行 app/token-service/server.js（默认 3020 端口）。
 */
public class MainActivity extends Activity {

    private static final String PREFS = "token-helper";
    private static final int BG = 0xFF12100E;
    private static final int CARD = 0xFF1B1815;
    private static final int TEXT = 0xFFF5EFE6;
    private static final int MUTED = 0xFFA69C90;
    private static final int ACCENT = 0xFF58B2F0;
    private static final int OK = 0xFF63C08A;
    private static final int ERR = 0xFFE4725F;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newSingleThreadExecutor();

    private EditText hostInput;
    private EditText portInput;
    private TextView resultView;
    private TextView statusView;
    private CheckBox autoBox;
    private Button fetchButton;
    private Button copyButton;

    private String currentToken = "";
    private boolean fetching = false;

    private final Runnable autoTick = new Runnable() {
        @Override
        public void run() {
            if (!autoBox.isChecked()) return;
            fetchToken(true);
            ui.postDelayed(this, 10000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(buildUi());
        restoreSettings();
        fetchToken(false);
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacks(autoTick);
        pool.shutdownNow();
        super.onDestroy();
    }

    private int dp(float value) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics());
    }

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        root.setPadding(dp(20), dp(28), dp(20), dp(20));

        TextView title = new TextView(this);
        title.setText("餐厅令牌助手");
        title.setTextColor(TEXT);
        title.setTextSize(24);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(title);

        TextView hint = new TextView(this);
        hint.setText("从电脑上的抓包服务读取 QQ 经典餐厅最新登录令牌");
        hint.setTextColor(MUTED);
        hint.setTextSize(12);
        hint.setPadding(0, dp(4), 0, dp(18));
        root.addView(hint);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(rounded(CARD, 12));
        card.setPadding(dp(16), dp(14), dp(16), dp(14));
        root.addView(card, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);

        hostInput = new EditText(this);
        hostInput.setHint("电脑 IP，例如 192.168.31.175");
        hostInput.setTextColor(TEXT);
        hostInput.setHintTextColor(MUTED);
        hostInput.setTextSize(14);
        hostInput.setSingleLine(true);
        hostInput.setInputType(InputType.TYPE_CLASS_TEXT);
        LinearLayout.LayoutParams hostLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        row.addView(hostInput, hostLp);

        portInput = new EditText(this);
        portInput.setTextColor(TEXT);
        portInput.setHintTextColor(MUTED);
        portInput.setTextSize(14);
        portInput.setSingleLine(true);
        portInput.setInputType(InputType.TYPE_CLASS_NUMBER);
        LinearLayout.LayoutParams portLp = new LinearLayout.LayoutParams(dp(76), ViewGroup.LayoutParams.WRAP_CONTENT);
        portLp.leftMargin = dp(10);
        row.addView(portInput, portLp);

        card.addView(row);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setPadding(0, dp(12), 0, 0);

        fetchButton = new Button(this);
        fetchButton.setText("获取令牌");
        fetchButton.setAllCaps(false);
        fetchButton.setTextColor(0xFF0B0A09);
        fetchButton.setBackground(rounded(ACCENT, 10));
        fetchButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                fetchToken(false);
            }
        });
        actions.addView(fetchButton, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        copyButton = new Button(this);
        copyButton.setText("复制");
        copyButton.setAllCaps(false);
        copyButton.setTextColor(TEXT);
        copyButton.setBackground(rounded(0xFF2A2520, 10));
        copyButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                copyToken();
            }
        });
        LinearLayout.LayoutParams copyLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        copyLp.leftMargin = dp(10);
        actions.addView(copyButton, copyLp);

        card.addView(actions);

        autoBox = new CheckBox(this);
        autoBox.setText("每 10 秒自动刷新");
        autoBox.setTextColor(MUTED);
        autoBox.setTextSize(12);
        autoBox.setPadding(0, dp(10), 0, 0);
        autoBox.setOnCheckedChangeListener(new android.widget.CompoundButton.OnCheckedChangeListener() {
            @Override
            public void onCheckedChanged(android.widget.CompoundButton buttonView, boolean isChecked) {
                ui.removeCallbacks(autoTick);
                if (isChecked) ui.postDelayed(autoTick, 10000);
            }
        });
        card.addView(autoBox);

        statusView = new TextView(this);
        statusView.setText("等待获取…");
        statusView.setTextColor(MUTED);
        statusView.setTextSize(12);
        statusView.setPadding(0, dp(8), 0, 0);
        card.addView(statusView);

        TextView tokenLabel = new TextView(this);
        tokenLabel.setText("登录令牌");
        tokenLabel.setTextColor(MUTED);
        tokenLabel.setTextSize(12);
        tokenLabel.setPadding(0, dp(20), 0, dp(6));
        root.addView(tokenLabel);

        ScrollView scroll = new ScrollView(this);
        resultView = new TextView(this);
        resultView.setTextColor(TEXT);
        resultView.setTextSize(12);
        resultView.setTypeface(Typeface.MONOSPACE);
        resultView.setTextIsSelectable(true);
        resultView.setBackground(rounded(CARD, 12));
        resultView.setPadding(dp(14), dp(12), dp(14), dp(12));
        resultView.setText("还没有数据，先点「获取令牌」。");
        scroll.addView(resultView, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        root.addView(scroll, scrollLp);

        TextView foot = new TextView(this);
        foot.setText("电脑端先启动 app/token-service/server.js，并确保手机与电脑在同一 Wi-Fi");
        foot.setTextColor(MUTED);
        foot.setTextSize(11);
        foot.setPadding(0, dp(12), 0, 0);
        root.addView(foot);

        return root;
    }

    private GradientDrawable rounded(int color, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        return d;
    }

    private void restoreSettings() {
        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        hostInput.setText(sp.getString("host", "192.168.31.175"));
        portInput.setText(sp.getString("port", "3020"));
    }

    private void saveSettings(String host, String port) {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("host", host).putString("port", port).apply();
    }

    private void setStatus(String text, int color) {
        statusView.setText(text);
        statusView.setTextColor(color);
    }

    private void fetchToken(boolean silent) {
        if (fetching) return;
        String host = hostInput.getText().toString().trim();
        String port = portInput.getText().toString().trim();
        if (host.isEmpty()) {
            setStatus("先填电脑 IP", ERR);
            return;
        }
        if (port.isEmpty()) port = "3020";
        saveSettings(host, port);

        fetching = true;
        if (!silent) setStatus("正在连接 " + host + ":" + port + " …", MUTED);
        fetchButton.setEnabled(false);

        final String url = "http://" + host + ":" + port + "/token";
        pool.execute(new Runnable() {
            @Override
            public void run() {
            String error = null;
            String token = "";
            String account = "";
            String capturedAt = "";
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(4000);
                conn.setReadTimeout(6000);
                conn.setRequestMethod("GET");
                int code = conn.getResponseCode();
                InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String body = readAll(in);
                if (code != 200) {
                    String message = "HTTP " + code;
                    try {
                        message = new JSONObject(body).optString("message", message);
                    } catch (Exception ignored) {
                    }
                    error = message;
                } else {
                    JSONObject json = new JSONObject(body);
                    token = json.optString("token", "");
                    account = json.optString("account", "");
                    capturedAt = json.optString("capturedAt", "");
                    if (token.isEmpty()) error = "服务返回里没有 token";
                }
            } catch (Exception e) {
                error = "连接失败：" + e.getClass().getSimpleName();
            }

            final String fToken = token;
            final String fError = error;
            final String fAccount = account;
            final String fAt = capturedAt;
            ui.post(new Runnable() {
                @Override
                public void run() {
                fetching = false;
                fetchButton.setEnabled(true);
                if (fError != null) {
                    setStatus("获取失败 · " + fError, ERR);
                    if (!silent) resultView.setText("获取失败：" + fError + "\n\n检查：电脑端节点是否启动、手机与电脑是否同一 Wi-Fi、系统防火墙是否放行 3020。");
                    return;
                }
                currentToken = fToken;
                resultView.setText(fToken);
                StringBuilder sb = new StringBuilder();
                sb.append("已获取");
                if (!fAt.isEmpty()) sb.append(" · 抓包时间 ").append(fAt.replace("T", " ").replace("+08:00", ""));
                if (!fAccount.isEmpty()) sb.append(" · 账号 ").append(fAccount);
                setStatus(sb.toString(), OK);
                }
            });
            }
        });
    }

    private void copyToken() {
        if (currentToken == null || currentToken.isEmpty()) {
            setStatus("还没有可复制的令牌", ERR);
            return;
        }
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        cm.setPrimaryClip(ClipData.newPlainText("token", currentToken));
        setStatus("令牌已复制到剪贴板", OK);
    }

    private String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, "UTF-8"))) {
            String line;
            while ((line = reader.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }
}

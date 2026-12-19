package com.amiclaw.remote

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.android.gms.code_scanner.GmsBarcodeScannerOptions
import com.google.android.gms.code_scanner.GmsBarcodeScanning
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * AmiClaw 手機 App：原生配對（貼上連結或掃描 QR）＋ 以 WebView 顯示電腦提供的主控台。
 * token 以 Android Keystore 加密儲存；WebView 只允許載入已配對的那一台主機。
 */
class MainActivity : Activity() {
    private lateinit var prefs: SharedPreferences
    private var web: WebView? = null
    private var injected = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val key = MasterKey.Builder(this).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        prefs = EncryptedSharedPreferences.create(
            this, "amiclaw_secure", key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
        render()
    }

    private fun base(): String? = prefs.getString("base", null)
    private fun token(): String? = prefs.getString("token", null)

    private fun render() {
        if (base() != null && token() != null) showConsole() else showPair(null)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    // ───────── 配對畫面 ─────────
    private fun showPair(message: String?) {
        web = null
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(48), dp(20), dp(20))
            setBackgroundColor(Color.parseColor("#111827"))
        }
        fun label(text: String, size: Float, color: String) = TextView(this).apply {
            this.text = text; textSize = size; setTextColor(Color.parseColor(color))
        }
        root.addView(label("AmiClaw", 26f, "#f3f4f6"))
        root.addView(label("在電腦執行「產生手機配對連結」，然後在這裡掃描 QR 或貼上連結。手機需已連上 Tailscale。", 14f, "#9ca3af").apply { setPadding(0, dp(8), 0, dp(20)) })

        val input = EditText(this).apply {
            hint = "貼上配對連結"; setHintTextColor(Color.parseColor("#6b7280"))
            setTextColor(Color.parseColor("#f3f4f6")); setSingleLine(true)
        }
        val status = label(message ?: "", 14f, "#fca5a5").apply { setPadding(0, dp(12), 0, 0) }
        val pair = Button(this).apply { text = "配對"; setOnClickListener { doPair(input.text.toString().trim(), status) } }
        val scan = Button(this).apply {
            text = "掃描 QR"
            setOnClickListener {
                val opts = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
                GmsBarcodeScanning.getClient(this@MainActivity, opts).startScan()
                    .addOnSuccessListener { code -> doPair(code.rawValue ?: "", status) }
                    .addOnFailureListener { e -> status.text = "掃描失敗：" + (e.message ?: "未知錯誤") }
            }
        }
        root.addView(input); root.addView(pair); root.addView(scan); root.addView(status)
        setContentView(root)
    }

    private fun doPair(link: String, status: TextView) {
        val uri = try { Uri.parse(link) } catch (e: Exception) { null }
        val code = uri?.getQueryParameter("code")
        val scheme = uri?.scheme
        val authority = uri?.authority
        if (code.isNullOrEmpty() || authority.isNullOrEmpty() || (scheme != "http" && scheme != "https")) {
            status.text = "連結格式不正確，請使用電腦產生的配對連結。"; return
        }
        status.setTextColor(Color.parseColor("#9ca3af")); status.text = "配對中…"
        val baseUrl = "$scheme://$authority"
        Thread {
            var err: String? = null
            try {
                val c = URL("$baseUrl/api/pair").openConnection() as HttpURLConnection
                c.requestMethod = "POST"; c.connectTimeout = 8000; c.readTimeout = 8000; c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(JSONObject().put("code", code).toString().toByteArray()) }
                if (c.responseCode == 200) {
                    val t = JSONObject(c.inputStream.bufferedReader().readText()).getString("token")
                    prefs.edit().putString("base", baseUrl).putString("token", t).apply()
                } else err = "配對碼無效、已過期或已使用（${c.responseCode}）。請在電腦重新產生連結。"
            } catch (e: Exception) {
                err = "無法連線到電腦，請確認手機已連上 Tailscale。"
            }
            runOnUiThread {
                if (err == null) { injected = false; render() }
                else { status.setTextColor(Color.parseColor("#fca5a5")); status.text = err }
            }
        }.start()
    }

    // ───────── 主控台（WebView） ─────────
    private fun showConsole() {
        val baseUrl = base()!!
        val tok = token()!!
        val host = Uri.parse(baseUrl).authority

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#1f2937")); setPadding(dp(12), dp(4), dp(8), dp(4))
        }
        bar.addView(TextView(this).apply {
            text = "AmiClaw　$host"; setTextColor(Color.parseColor("#9ca3af")); textSize = 12f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        bar.addView(Button(this).apply { text = "重新整理"; textSize = 12f; setOnClickListener { web?.reload() } })
        bar.addView(Button(this).apply { text = "解除配對"; textSize = 12f; setOnClickListener { unpair() } })

        val w = WebView(this)
        w.settings.javaScriptEnabled = true
        w.settings.domStorageEnabled = true
        w.settings.allowFileAccess = false
        w.settings.allowContentAccess = false
        w.setBackgroundColor(Color.parseColor("#111827"))
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                // 只允許留在已配對的主機；其他一律不開啟
                return request.url.authority != host
            }
            override fun onPageFinished(view: WebView, url: String?) {
                if (injected) return
                injected = true
                val t = JSONObject.quote(tok)
                view.evaluateJavascript(
                    "(function(){try{if(localStorage.getItem('amiClawToken')!==$t){localStorage.setItem('amiClawToken',$t);location.reload();}}catch(e){}})()",
                    null
                )
            }
        }
        web = w

        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(bar)
        root.addView(w, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        w.loadUrl("$baseUrl/")
    }

    private fun unpair() {
        val b = base(); val t = token()
        prefs.edit().clear().apply()
        injected = false
        if (b != null && t != null) {
            Thread {
                try {
                    val c = URL("$b/api/logout").openConnection() as HttpURLConnection
                    c.requestMethod = "POST"; c.connectTimeout = 5000; c.readTimeout = 5000
                    c.setRequestProperty("Authorization", "Bearer $t")
                    c.responseCode
                } catch (_: Exception) { }
            }.start()
        }
        web?.clearCache(true)
        web?.evaluateJavascript("try{localStorage.clear()}catch(e){}", null)
        showPair("已解除配對。")
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val w = web
        if (w != null && w.canGoBack()) w.goBack() else super.onBackPressed()
    }
}

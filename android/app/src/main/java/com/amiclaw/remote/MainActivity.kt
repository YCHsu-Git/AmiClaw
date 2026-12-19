package com.amiclaw.remote

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.security.MessageDigest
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
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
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
        checkUpdate(false)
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
        bar.addView(Button(this).apply { text = "檢查更新"; textSize = 12f; setOnClickListener { checkUpdate(true) } })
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

    // ───────── 自動更新（從本專案 GitHub Release 取得） ─────────
    private val repoApi = "https://api.github.com/repos/YCHsu-Git/AmiClaw/releases/latest"

    private fun versionParts(v: String): List<Int> =
        v.trim().removePrefix("v").split('.', '-').mapNotNull { it.toIntOrNull() }

    private fun isNewer(remote: String, local: String): Boolean {
        val a = versionParts(remote); val b = versionParts(local)
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }; val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }

    /** manual=true 時一定檢查並回報結果；自動檢查最多每 6 小時一次，且失敗時不打擾使用者。 */
    private fun checkUpdate(manual: Boolean) {
        val now = System.currentTimeMillis()
        if (!manual && now - prefs.getLong("lastCheck", 0L) < 6 * 3600_000L) return
        prefs.edit().putLong("lastCheck", now).apply()
        Thread {
            try {
                val c = URL(repoApi).openConnection() as HttpURLConnection
                c.connectTimeout = 8000; c.readTimeout = 8000
                c.setRequestProperty("Accept", "application/vnd.github+json")
                if (c.responseCode != 200) throw RuntimeException("HTTP " + c.responseCode)
                val j = JSONObject(c.inputStream.bufferedReader().readText())
                val tag = j.getString("tag_name")
                val assets = j.getJSONArray("assets")
                var url: String? = null; var digest: String? = null
                for (i in 0 until assets.length()) {
                    val a = assets.getJSONObject(i)
                    if (a.getString("name") == "AmiClaw-Remote.apk") { url = a.getString("browser_download_url"); digest = a.optString("digest", "") }
                }
                val current = BuildConfig.VERSION_NAME
                runOnUiThread {
                    if (url != null && isNewer(tag, current)) askUpdate(tag, url, digest)
                    else if (manual) AlertDialog.Builder(this).setMessage(if (url == null) "最新版本尚未附帶 APK。" else "目前已是最新版本（$current）。").setPositiveButton("確定", null).show()
                }
            } catch (e: Exception) {
                if (manual) runOnUiThread { AlertDialog.Builder(this).setMessage("檢查更新失敗：" + (e.message ?: "請確認網路")).setPositiveButton("確定", null).show() }
            }
        }.start()
    }

    private fun askUpdate(tag: String, url: String, digest: String?) {
        AlertDialog.Builder(this)
            .setTitle("有新版本 $tag")
            .setMessage("是否下載並安裝？安裝時系統會要求您確認。")
            .setPositiveButton("更新") { _, _ -> downloadAndInstall(url, digest) }
            .setNegativeButton("稍後", null)
            .show()
    }

    private fun downloadAndInstall(url: String, digest: String?) {
        if (!packageManager.canRequestPackageInstalls()) {
            AlertDialog.Builder(this).setMessage("請先允許 AmiClaw 安裝未知來源的 App，允許後再按一次「檢查更新」。")
                .setPositiveButton("前往設定") { _, _ ->
                    startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
                }.setNegativeButton("取消", null).show()
            return
        }
        val toast = android.widget.Toast.makeText(this, "下載中…", android.widget.Toast.LENGTH_LONG); toast.show()
        Thread {
            try {
                val dir = File(cacheDir, "updates"); dir.mkdirs(); dir.listFiles()?.forEach { it.delete() }
                val out = File(dir, "update.apk")
                val c = URL(url).openConnection() as HttpURLConnection
                c.instanceFollowRedirects = true; c.connectTimeout = 15000; c.readTimeout = 30000
                if (c.responseCode != 200) throw RuntimeException("HTTP " + c.responseCode)
                val md = MessageDigest.getInstance("SHA-256")
                c.inputStream.use { ins -> out.outputStream().use { os ->
                    val buf = ByteArray(65536); var n: Int
                    while (ins.read(buf).also { n = it } > 0) { os.write(buf, 0, n); md.update(buf, 0, n) }
                } }
                val hex = md.digest().joinToString("") { "%02x".format(it) }
                if (!digest.isNullOrEmpty() && digest.startsWith("sha256:") && digest.removePrefix("sha256:") != hex) {
                    out.delete(); throw RuntimeException("檔案雜湊值不符，已放棄安裝")
                }
                val uri = FileProvider.getUriForFile(this, "$packageName.updates", out)
                runOnUiThread {
                    startActivity(Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    })
                }
            } catch (e: Exception) {
                runOnUiThread { AlertDialog.Builder(this).setMessage("更新失敗：" + (e.message ?: "未知錯誤")).setPositiveButton("確定", null).show() }
            }
        }.start()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val w = web
        if (w != null && w.canGoBack()) w.goBack() else super.onBackPressed()
    }
}

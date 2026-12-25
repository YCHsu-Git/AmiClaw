package com.amiclaw.remote

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.security.MessageDigest
import android.content.Context
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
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
import android.widget.ScrollView
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * AmiClaw 手機 App：可配對多台電腦／同一台電腦的多個 VS Code 視窗（每個視窗是一個 AmiClaw 實例），
 * 清單即時顯示在線、執行中、待核准。token 以 Android Keystore 加密儲存；WebView 只載入被點選的那個實例。
 */
class MainActivity : Activity() {
    private lateinit var prefs: SharedPreferences
    private var web: WebView? = null
    private var injected = false
    private var screen = "list"
    private val ui = Handler(Looper.getMainLooper())
    private var pollRunnable: Runnable? = null

    class Pairing(val id: String, var name: String, val base: String, val token: String)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val key = MasterKey.Builder(this).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        prefs = EncryptedSharedPreferences.create(
            this, "amiclaw_secure", key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
        migrateOld()
        if (loadAll().isEmpty()) showPair(null) else showList()
        checkUpdate(false)
    }

    override fun onDestroy() { stopPolling(); super.onDestroy() }

    // ───────── 儲存 ─────────
    private fun loadAll(): MutableList<Pairing> {
        val out = mutableListOf<Pairing>()
        try {
            val arr = JSONArray(prefs.getString("pairings", "[]"))
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                out.add(Pairing(o.getString("id"), o.getString("name"), o.getString("base"), o.getString("token")))
            }
        } catch (_: Exception) { }
        return out
    }

    private fun saveAll(list: List<Pairing>) {
        val arr = JSONArray()
        for (p in list) arr.put(JSONObject().put("id", p.id).put("name", p.name).put("base", p.base).put("token", p.token))
        prefs.edit().putString("pairings", arr.toString()).apply()
    }

    /** 舊版只存一組 base/token，升級後轉成清單的第一筆。 */
    private fun migrateOld() {
        val b = prefs.getString("base", null); val t = prefs.getString("token", null)
        if (b != null && t != null && loadAll().isEmpty()) {
            saveAll(listOf(Pairing(java.util.UUID.randomUUID().toString(), "AmiClaw", b, t)))
        }
        if (b != null || t != null) prefs.edit().remove("base").remove("token").apply()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun label(text: String, size: Float, color: String) = TextView(this).apply {
        this.text = text; textSize = size; setTextColor(Color.parseColor(color))
    }

    private fun httpJson(url: String, token: String?, method: String = "GET", body: String? = null, timeout: Int = 4000): Pair<Int, String> {
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = method; c.connectTimeout = timeout; c.readTimeout = timeout
        if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
        if (body != null) { c.doOutput = true; c.setRequestProperty("Content-Type", "application/json"); c.outputStream.use { it.write(body.toByteArray()) } }
        val code = c.responseCode
        val text = try { (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: "" } catch (_: Exception) { "" }
        return Pair(code, text)
    }

    // ───────── 實例清單 ─────────
    private fun stopPolling() { pollRunnable?.let { ui.removeCallbacks(it) }; pollRunnable = null }

    private fun showList() {
        screen = "list"; web = null; stopPolling()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(40), dp(16), dp(12)); setBackgroundColor(Color.parseColor("#111827"))
        }
        root.addView(label("AmiClaw", 24f, "#f3f4f6"))
        root.addView(label("已配對的電腦與視窗（每個 VS Code 視窗是一個實例）", 12f, "#9ca3af").apply { setPadding(0, dp(4), 0, dp(10)) })
        val btns = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        btns.addView(Button(this).apply { text = "新增配對"; setOnClickListener { showPair(null) } })
        btns.addView(Button(this).apply { text = "檢查更新"; setOnClickListener { checkUpdate(true) } })
        root.addView(btns)
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(box) }
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)

        val rows = mutableListOf<Triple<Pairing, TextView, TextView>>()
        for (p in loadAll()) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.parseColor("#1f2937")); setPadding(dp(14), dp(12), dp(14), dp(12))
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) }
                setOnClickListener { showConsole(p) }
                setOnLongClickListener { manage(p); true }
            }
            val st = label("連線中…", 14f, "#9ca3af")
            val sub = label(Uri.parse(p.base).authority ?: p.base, 12f, "#9ca3af")
            card.addView(label(p.name, 17f, "#f3f4f6")); card.addView(sub); card.addView(st)
            box.addView(card); rows.add(Triple(p, sub, st))
        }
        box.addView(label("點選進入；長按可重新命名或解除配對。", 12f, "#6b7280").apply { setPadding(0, dp(14), 0, 0) })

        val poll = object : Runnable {
            override fun run() {
                if (screen != "list") return
                for ((p, sub, st) in rows) refreshRow(p, sub, st)
                ui.postDelayed(this, 5000)
            }
        }
        pollRunnable = poll
        poll.run()
    }

    private fun refreshRow(p: Pairing, sub: TextView, st: TextView) {
        Thread {
            var text: String; var color: String; var subText: String? = null
            try {
                val (code, body) = httpJson(p.base + "/api/status", p.token, timeout = 3000)
                if (code == 401) { text = "配對已失效，請解除後重新配對"; color = "#fca5a5" }
                else if (code != 200) { text = "電腦端回應異常（$code）"; color = "#fca5a5" }
                else {
                    val a = JSONObject(body).optJSONObject("agent")
                    if (a == null) { text = "在線"; color = "#86efac" }
                    else {
                        val ws = a.optString("workspace", "")
                        if (ws.isNotEmpty()) subText = (Uri.parse(p.base).authority ?: "") + "　工作區：" + ws
                        if (!a.optBoolean("enabled", false)) { text = "在線　（Agent 控制未啟用）"; color = "#86efac" }
                        else if (a.optJSONObject("permission") != null) { text = "在線　待您核准"; color = "#fcd34d" }
                        else if (a.optBoolean("running", false)) { text = "在線　執行中：" + a.optString("step", ""); color = "#86efac" }
                        else { text = "在線　閒置"; color = "#86efac" }
                    }
                }
            } catch (e: Exception) { text = "離線（請確認電腦開機、VS Code 開啟、手機已連上 Tailscale）"; color = "#9ca3af" }
            runOnUiThread { st.text = text; st.setTextColor(Color.parseColor(color)); if (subText != null) sub.text = subText }
        }.start()
    }

    private fun manage(p: Pairing) {
        AlertDialog.Builder(this).setTitle(p.name)
            .setItems(arrayOf("重新命名", "解除配對")) { _, which ->
                if (which == 0) rename(p) else unpair(p)
            }.show()
    }

    private fun rename(p: Pairing) {
        val input = EditText(this).apply { setText(p.name); setSingleLine(true) }
        AlertDialog.Builder(this).setTitle("名稱").setView(input)
            .setPositiveButton("確定") { _, _ ->
                val n = input.text.toString().trim()
                if (n.isNotEmpty()) {
                    val all = loadAll(); all.firstOrNull { it.id == p.id }?.name = n.take(30); saveAll(all); showList()
                }
            }.setNegativeButton("取消", null).show()
    }

    private fun unpair(p: Pairing) {
        saveAll(loadAll().filter { it.id != p.id })
        Thread { try { httpJson(p.base + "/api/logout", p.token, "POST", "{}", 5000) } catch (_: Exception) { } }.start()
        if (loadAll().isEmpty()) showPair("已解除配對。") else showList()
    }

    // ───────── 配對畫面 ─────────
    private fun showPair(message: String?) {
        screen = "pair"; web = null; stopPolling()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(48), dp(20), dp(20)); setBackgroundColor(Color.parseColor("#111827"))
        }
        root.addView(label("新增配對", 24f, "#f3f4f6"))
        root.addView(label("在電腦的 VS Code 執行「產生手機配對連結」，然後在這裡掃描 QR 或貼上連結。每個 VS Code 視窗各自配對一次。手機需已連上 Tailscale。", 14f, "#9ca3af").apply { setPadding(0, dp(8), 0, dp(20)) })
        val input = EditText(this).apply {
            hint = "貼上配對連結"; setHintTextColor(Color.parseColor("#6b7280"))
            setTextColor(Color.parseColor("#f3f4f6")); setSingleLine(true)
        }
        val status = label(message ?: "", 14f, "#fca5a5").apply { setPadding(0, dp(12), 0, 0) }
        root.addView(input)
        root.addView(Button(this).apply { text = "配對"; setOnClickListener { doPair(input.text.toString().trim(), status) } })
        root.addView(Button(this).apply {
            text = "掃描 QR"
            setOnClickListener {
                val opts = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
                GmsBarcodeScanning.getClient(this@MainActivity, opts).startScan()
                    .addOnSuccessListener { code -> doPair(code.rawValue ?: "", status) }
                    .addOnFailureListener { e -> status.text = "掃描失敗：" + (e.message ?: "未知錯誤") }
            }
        })
        if (loadAll().isNotEmpty()) root.addView(Button(this).apply { text = "返回清單"; setOnClickListener { showList() } })
        root.addView(status)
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
            var newId: String? = null
            var defaultName: String = authority ?: ""
            try {
                val (c, body) = httpJson("$baseUrl/api/pair", null, "POST", JSONObject().put("code", code).toString(), 8000)
                if (c == 200) {
                    val t = JSONObject(body).getString("token")
                    try {
                        val (_, sb) = httpJson("$baseUrl/api/status", t, timeout = 3000)
                        val ws = JSONObject(sb).optJSONObject("agent")?.optString("workspace", "") ?: ""
                        if (ws.isNotEmpty()) defaultName = ws
                    } catch (_: Exception) { }
                    val all = loadAll()
                    val existing = all.firstOrNull { it.base == baseUrl }
                    val id = existing?.id ?: java.util.UUID.randomUUID().toString()
                    val name = existing?.name ?: defaultName.take(30)
                    saveAll(all.filter { it.base != baseUrl } + Pairing(id, name, baseUrl, t))
                    newId = id
                } else err = "配對碼無效、已過期或已使用（$c）。請在電腦重新產生連結。"
            } catch (e: Exception) {
                err = "無法連線到電腦，請確認手機已連上 Tailscale。"
            }
            runOnUiThread {
                if (err == null) { showList(); loadAll().firstOrNull { it.id == newId }?.let { rename(it) } }
                else { status.setTextColor(Color.parseColor("#fca5a5")); status.text = err }
            }
        }.start()
    }

    // ───────── 主控台（WebView） ─────────
    private fun showConsole(p: Pairing) {
        screen = "console"; stopPolling(); injected = false
        val host = Uri.parse(p.base).authority
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#1f2937")); setPadding(dp(12), dp(4), dp(8), dp(4))
        }
        bar.addView(TextView(this).apply {
            text = p.name; setTextColor(Color.parseColor("#e5e7eb")); textSize = 13f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        bar.addView(Button(this).apply { text = "清單"; textSize = 12f; setOnClickListener { showList() } })
        bar.addView(Button(this).apply { text = "重新整理"; textSize = 12f; setOnClickListener { web?.reload() } })

        val w = WebView(this)
        w.settings.javaScriptEnabled = true
        w.settings.domStorageEnabled = true
        w.settings.allowFileAccess = false
        w.settings.allowContentAccess = false
        w.setBackgroundColor(Color.parseColor("#111827"))
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = request.url.authority != host
            override fun onPageFinished(view: WebView, url: String?) {
                if (injected) return
                injected = true
                val t = JSONObject.quote(p.token)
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
        w.loadUrl(p.base + "/")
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
                val mismatch = try { signatureMismatch(out) } catch (e: Exception) { false }
                if (mismatch) {
                    out.delete()
                    runOnUiThread { showSignatureConflict(url) }
                    return@Thread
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

    // ───────── 簽章檢查：簽章不同時 Android 一定拒絕覆蓋安裝，先在這裡明確告知 ─────────
    @Suppress("DEPRECATION")
    private fun certHashes(info: android.content.pm.PackageInfo?): Set<String> {
        if (info == null) return emptySet()
        val sigs: Array<Signature>? =
            if (Build.VERSION.SDK_INT >= 28) {
                val si = info.signingInfo
                if (si == null) null else if (si.hasMultipleSigners()) si.apkContentsSigners else si.signingCertificateHistory
            } else info.signatures
        return (sigs ?: emptyArray()).map { sg ->
            MessageDigest.getInstance("SHA-256").digest(sg.toByteArray()).joinToString("") { b -> "%02x".format(b) }
        }.toSet()
    }

    @Suppress("DEPRECATION")
    private fun signatureMismatch(apk: File): Boolean {
        val flag = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val mine = certHashes(packageManager.getPackageInfo(packageName, flag))
        val theirs = certHashes(packageManager.getPackageArchiveInfo(apk.path, flag))
        if (mine.isEmpty() || theirs.isEmpty()) return false   // 判斷不出來就交給系統安裝程式
        return mine.intersect(theirs).isEmpty()
    }

    private fun showSignatureConflict(apkUrl: String) {
        AlertDialog.Builder(this)
            .setTitle("無法直接更新")
            .setMessage("新版與目前安裝的版本簽章不同（目前版本是用臨時金鑰建置的），Android 不允許覆蓋安裝。\n\n請依序：\n1. 按「下載新版」用瀏覽器下載 APK\n2. 按「解除安裝舊版」\n3. 開啟下載的 APK 安裝，並重新配對\n\n這是最後一次手動安裝，之後的更新會自動完成。")
            .setPositiveButton("下載新版") { _, _ -> startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(apkUrl))) }
            .setNeutralButton("解除安裝舊版") { _, _ -> startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName"))) }
            .setNegativeButton("取消", null)
            .show()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val w = web
        if (screen == "console") { if (w != null && w.canGoBack()) w.goBack() else showList() }
        else if (screen == "pair" && loadAll().isNotEmpty()) showList()
        else super.onBackPressed()
    }
}

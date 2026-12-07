package com.horosmith.host

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.util.Base64
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebChromeClient.FileChooserParams
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewAssetLoader.AssetsPathHandler
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * 极薄 WebView 宿主（ADR-04）：只做「装载本地资产 + SAF 文件桥 + 原生选择器」。
 * 产品逻辑一行都不在这里，全部在 app-web/（TypeScript）。
 */
class MainActivity : Activity() {

    companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        const val START_URL = "$ORIGIN/assets/app/index.html"
        private const val REQ_PICK_DIR = 10
        private const val REQ_SAVE_DOC = 11
        private const val REQ_FILE_CHOOSER = 12
        private const val REQ_PICK_FILES = 13
        private const val REQ_WRITE_STORAGE = 14
    }

    private lateinit var webView: WebView
    private lateinit var bridge: Bridge
    /** data: 下载兜底用的后台线程（大文件解码 + 写盘不能占主线程）。 */
    private val downloadExecutor = Executors.newSingleThreadExecutor()
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPickDirectory: ((Uri?) -> Unit)? = null
    private var pendingSaveDocument: ((Uri?) -> Unit)? = null
    private var pendingPickFiles: ((List<Uri>?) -> Unit)? = null
    private var pendingWritePermission: ((Boolean) -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        setContentView(webView)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        // 修复（dev.11）：Bridge 在 onCreate 就建好，页面不管什么时候调 JS 接口都有实例可用；
        // 之后每次 onPageFinished 只换端口（rebindPort），不再重建 Bridge。
        bridge = Bridge(this, SafFs(this)) { json -> postBridgeMessage(json) }
        configureWebView()
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?,
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = callback
                val accept = params?.acceptTypes?.firstOrNull { it.contains("/") }
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = accept ?: "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params?.mode != FileChooserParams.MODE_OPEN)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivityForResult(Intent.createChooser(intent, "选择素材文件"), REQ_FILE_CHOOSER)
                return true
            }
        }
        webView.loadUrl(START_URL)
    }

    private fun configureWebView() {
        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            // 2026-12-05 修复：文件选择器回传的是 content:// URI，关掉 content 访问会导致
            // <input type=file> 选完拿不到字节（手机上表现为「无法选择手机文件」）。
            allowContentAccess = true
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        // 修复（dev.11）：第二条通道。WebMessagePort 在部分机型/定制内核上收不到，
        // addJavascriptInterface 是 API 17+ 通用能力，页面据此也能调用宿主。
        webView.addJavascriptInterface(VelaNativeChannel(), "VelaNative")
        // 兜底：桥一条都不通时，页面用 data: 链接下载，这里接住并写进「下载/制作表盘导出/」。
        webView.setDownloadListener(DownloadListener { url, _, contentDisposition, mimeType, _ ->
            handleWebDownload(url, mimeType, contentDisposition)
        })
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", AssetsPathHandler(this))
            .build()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? =
                request?.url?.let { loader.shouldInterceptRequest(it) }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                attachBridge()
            }
        }
    }

    /**
     * 页面加载完成后投递 MessagePort。
     *
     * 修复（dev.10）：每次页面加载都重新投递端口（renderer 重载后旧实现拿不到桥）。
     * 修复（dev.11）：只换端口，不重建 Bridge —— 页面重载不再让正在进行的分片传输作废。
     */
    private fun attachBridge() {
        val channel = webView.createWebMessageChannel()
        bridge.rebindPort(channel[0])
        webView.postWebMessage(
            android.webkit.WebMessage("{\"__horosmith_bridge__\":1}", arrayOf(channel[1])),
            Uri.parse(ORIGIN),
        )
    }

    /**
     * 新增（dev.11）：把回包转给页面（JS 接口通道专用）。
     *
     * 用 evaluateJavascript 调 `window.__horosmithBridgeReceive(json)`；JSON 用 JSONObject.quote
     * 包成 JS 字符串字面量，避免内容里的引号/换行把脚本截断。
     */
    private fun postBridgeMessage(json: String) {
        webView.post {
            try {
                webView.evaluateJavascript(
                    "window.__horosmithBridgeReceive&&window.__horosmithBridgeReceive(" + JSONObject.quote(json) + ")",
                    null,
                )
            } catch (_: Exception) {
            }
        }
    }

    /** addJavascriptInterface 通道：方法体运行在 JavaBridge 线程，转发到主线程分发。 */
    private inner class VelaNativeChannel {
        @JavascriptInterface
        fun call(json: String) {
            webView.post { if (::bridge.isInitialized) bridge.dispatchFromInterface(json) }
        }

        @JavascriptInterface
        fun ping(): String = "ok"
    }

    /**
     * 新增（dev.11）：data: URL 下载兜底。
     *
     * 桥彻底不可用时，页面用 `<a href="data:…;base64,…" download>` 交给我们。
     * 这里解码后写进「下载/制作表盘导出/」（MediaStore 免权限），成功/失败都 Toast 出来，
     * 绝不再出现「界面上说保存好了、文件其实没落地」。
     */
    private fun handleWebDownload(url: String, mimeType: String?, contentDisposition: String?) {
        val comma = url.indexOf(',')
        if (!url.startsWith("data:") || comma < 0) {
            toast("这个下载链接不受支持，请用「选择位置保存…」")
            return
        }
        val header = url.substring(5, comma)
        val payload = url.substring(comma + 1)
        val mime = header.substringBefore(';').ifEmpty { mimeType ?: "application/octet-stream" }
        val name = guessDownloadName(contentDisposition)
        toast("正在保存 $name…")
        downloadExecutor.execute {
            try {
                val bytes = if (header.contains("base64")) {
                    Base64.decode(payload, Base64.DEFAULT)
                } else {
                    java.net.URLDecoder.decode(payload, "UTF-8").toByteArray()
                }
                val result = SafFs(this).exportBytes(SafFs.DEFAULT_EXPORT_FOLDER, name, mime, bytes)
                runOnUiThread { toast("已保存到 ${result.path}") }
            } catch (error: Exception) {
                runOnUiThread { toast("保存失败：${error.message ?: "未知错误"}") }
            }
        }
    }

    private fun guessDownloadName(contentDisposition: String?): String {
        val quoted = contentDisposition?.let { Regex("filename\\*?=\"?([^\";]+)\"?").find(it)?.groupValues?.get(1) }
        val fallback = "resource.bin"
        return (quoted ?: fallback).substringAfterLast('/').ifEmpty { fallback }
    }

    fun requestDirectory(mode: String, callback: (Uri?) -> Unit) {
        pendingPickDirectory = callback
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            if (mode == "write") addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        startActivityForResult(intent, REQ_PICK_DIR)
    }

    fun requestSaveDocument(suggestedName: String, mime: String, callback: (Uri?) -> Unit) {
        pendingSaveDocument = callback
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, suggestedName)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        startActivityForResult(intent, REQ_SAVE_DOC)
    }

    /** 多选文件（素材导入）：系统文档选择器 → 读字节由桥层完成。 */
    fun requestPickFiles(mime: String, multiple: Boolean, callback: (List<Uri>?) -> Unit) {
        pendingPickFiles = callback
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime.ifEmpty { "*/*" }
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityForResult(Intent.createChooser(intent, "选择素材文件"), REQ_PICK_FILES)
    }

    /**
     * 新增（HoroSmith 2026-12-06，dev.14）：用系统浏览器打开链接。
     * 关于页的仓库地址需要外部浏览器；WebView 自身没有 INTERNET 权限，也不应联网。
     */
    fun openExternal(url: String): Boolean = try {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
        true
    } catch (error: Exception) {
        toast("没有可打开链接的浏览器")
        false
    }

    fun toast(text: String) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
    }

    /**
     * 新增（dev.8）：Android 10+ 用 MediaStore 写下载目录不需要权限；
     * 只有 Android 8–9 需要 WRITE_EXTERNAL_STORAGE，这里按需申请一次。
     */
    fun ensureLegacyStoragePermission(onResult: (Boolean) -> Unit) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            || checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        ) {
            onResult(true)
            return
        }
        pendingWritePermission = onResult
        requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), REQ_WRITE_STORAGE)
    }

    /**
     * 新增（dev.9）：存储授权状态与申请入口。
     *
     * 用户明确要求「直接申请储存权限」：Android 11+ 只能通过「所有文件访问权限」拿到公共目录写权限
     * （设置页里手动打开），Android 8–9 走运行时 WRITE_EXTERNAL_STORAGE。两者都拿不到时，
     * 导出仍会退到应用专属目录并如实返回路径。
     */
    fun hasPublicStorageAccess(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager()
        else checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    /** 打开系统授权页面；返回 true 表示已经拉起（结果在用户回来后才生效）。 */
    fun requestPublicStorageAccess(onResult: (Boolean) -> Unit) {
        if (hasPublicStorageAccess()) {
            onResult(true)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val appIntent = Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:$packageName"),
            )
            val fallbackIntent = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
            val started = try {
                startActivity(appIntent)
                true
            } catch (_: Exception) {
                try {
                    startActivity(fallbackIntent)
                    true
                } catch (_: Exception) {
                    false
                }
            }
            onResult(started)
            return
        }
        pendingWritePermission = onResult
        requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), REQ_WRITE_STORAGE)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_WRITE_STORAGE) return
        val callback = pendingWritePermission
        pendingWritePermission = null
        callback?.invoke(grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED)
    }

    /**
     * 新增（dev.8）：返回手势先交给 Web 层决定。
     *
     * 旧实现 `if (webView.canGoBack()) goBack() else super.onBackPressed()` 在单页应用里
     * 永远命中 else，于是按一次返回就直接退出 —— 用户反馈「触发返回手势会直接退出应用」。
     * 现在：Web 层能处理（关弹层 / 回到画布）就吃掉这次返回；不能处理时弹「退出编辑？」二次确认。
     */
    private fun handleBackPressed() {
        webView.evaluateJavascript(
            "(function(){try{return String(window.__horosmithHandleBack ? window.__horosmithHandleBack() : false)}catch(e){return 'false'}})()",
        ) { raw ->
            val handled = raw?.trim()?.trim('"') == "true"
            if (!handled) confirmExit()
        }
    }

    private fun confirmExit() {
        webView.evaluateJavascript("window.__horosmithBeforeExit&&window.__horosmithBeforeExit()", null)
        AlertDialog.Builder(this)
            .setTitle("退出编辑")
            .setMessage("当前工程已自动保存到本机。确定退出吗？")
            .setNegativeButton("继续编辑", null)
            .setPositiveButton("退出") { _, _ ->
                webView.postDelayed({ finish() }, 700)
            }
            .show()
    }

    @Deprecated("minSdk 26：文件选择器仍走 onActivityResult，行为在 Android 8–15 一致")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            REQ_PICK_DIR -> {
                val uri = if (resultCode == RESULT_OK) data?.data else null
                uri?.let { takePersistable(it) }
                pendingPickDirectory?.invoke(uri)
                pendingPickDirectory = null
            }
            REQ_SAVE_DOC -> {
                val uri = if (resultCode == RESULT_OK) data?.data else null
                uri?.let { takePersistable(it) }
                pendingSaveDocument?.invoke(uri)
                pendingSaveDocument = null
            }
            REQ_PICK_FILES -> {
                val callback = pendingPickFiles
                pendingPickFiles = null
                if (resultCode != RESULT_OK) {
                    callback?.invoke(null)
                    return
                }
                val clip = data?.clipData
                val uris = if (clip != null) {
                    (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
                } else {
                    listOfNotNull(data?.data)
                }
                uris.forEach { takePersistable(it) }
                callback?.invoke(uris.ifEmpty { null })
            }
            REQ_FILE_CHOOSER -> {
                val callback = fileChooserCallback
                fileChooserCallback = null
                if (resultCode != RESULT_OK || callback == null) {
                    callback?.onReceiveValue(null)
                    return
                }
                val clip = data?.clipData
                val uris = if (clip != null) {
                    Array(clip.itemCount) { clip.getItemAt(it).uri }
                } else {
                    data?.data?.let { arrayOf(it) } ?: emptyArray()
                }
                uris.forEach { takePersistable(it) }
                callback.onReceiveValue(uris)
            }
        }
    }

    private fun takePersistable(uri: Uri) {
        try {
            contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        } catch (_: SecurityException) {
            // 部分 ROM 只给读权限；写入会再次申请，失败由桥回 E_NO_PERMISSION。
        }
    }

    @Deprecated("targetSdk 35 且未开启 enableOnBackInvokedCallback：onBackPressed 仍是返回手势的入口")
    override fun onBackPressed() {
        handleBackPressed()
    }

    /** 退到后台时让 Web 层立刻补一次保存，避免「切走再回来画布空了」。 */
    override fun onStop() {
        webView.evaluateJavascript("window.__horosmithBeforeExit&&window.__horosmithBeforeExit()", null)
        super.onStop()
    }

    override fun onDestroy() {
        downloadExecutor.shutdownNow()
        if (::bridge.isInitialized) bridge.close()
        webView.destroy()
        super.onDestroy()
    }
}

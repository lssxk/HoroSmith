package com.horosmith.host

import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors

/**
 * 桥协议分发（docs/android-host.md §4）：单行 JSON，二进制一律 base64。
 * 壳侧串行执行 SAF 操作，主线程只负责弹窗与回包。
 *
 * 修复（HoroSmith 2026-12-09，dev.11）：**一个 Bridge 实例 + 两条通道**。
 *
 * 真机反馈「原生桥未连接 / 选择位置保存不弹系统选择器」：WebMessagePort 在这台机器的
 * WebView 上没把端口送到页面。现在 Bridge 不再绑死在一条通道上：
 *  - 端口通道（rebindPort，页面每次加载换新端口，旧端口只关不丢弃 Bridge，
 *    所以正在进行的传输会话不会被页面重载打断）；
 *  - `addJavascriptInterface` 通道（dispatchFromInterface，同步入、回包走
 *    window.__horosmithBridgeReceive），任何 WebView 都支持。
 * 回包同时投两条通道，JS 侧按 id 去重，先到的生效。
 */
class Bridge(
    private val activity: MainActivity,
    private val saf: SafFs,
    private val jsSink: (String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var port: WebMessagePort? = null
    /** 页面是否用过 JS 接口通道（见过一次就不再只投端口）。 */
    @Volatile private var interfaceUsed = false

    /**
     * 新增（HoroSmith 2026-12-07，dev.9）：分片传输会话。
     *
     * 旧实现把整个 resource.bin 的 bytes 用 base64 塞进一条 WebMessage；
     * 表盘资源一大（几 MB）消息就发不出去/解析失败，界面只看到「宿主调用超时」或「导出失败」，
     * 这正是用户两次反馈「导不出来」的现场。现在改成 begin → chunk… → finish：
     * 每片 128–256 KB，Kotlin 侧按顺序追加到缓存文件，最后一次性落到下载目录 / SAF 目标。
     */
    private data class TransferSession(
        val mode: String,
        val folder: String,
        val name: String,
        val mime: String,
        val file: File,
        var uri: Uri? = null,
        var chunks: Int = 0,
    )

    private val transfers = HashMap<String, TransferSession>()
    private val transferDirectory: File by lazy {
        File(activity.cacheDir, "horosmith-export").apply {
            mkdirs()
            // 上次异常退出残留的分片文件，启动时清掉
            listFiles()?.forEach { it.delete() }
        }
    }

    private fun newTransfer(mode: String, folder: String, name: String, mime: String): TransferSession {
        val token = UUID.randomUUID().toString().replace("-", "")
        val session = TransferSession(mode, folder, name, mime, File(transferDirectory, "$token.bin"))
        transfers[token] = session
        return session
    }

    private fun tokenOf(session: TransferSession): String =
        transfers.entries.first { it.value === session }.key

    /** 页面加载完成时换上新端口（旧端口关掉，Bridge 与会话保留）。 */
    fun rebindPort(next: WebMessagePort?) {
        try { port?.close() } catch (_: Exception) { }
        port = next
        next?.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
            override fun onMessage(messagePort: WebMessagePort?, message: WebMessage?) {
                dispatch(message?.data ?: return)
            }
        })
    }

    /**
     * JS 接口通道入口（MainActivity.VelaNative.call 转发进来，已在主线程）。
     *
     * 记下「页面确实在用 JS 接口」：只有这种时候（或根本没有端口时）才需要把回包也投给页面侧的
     * `window.__horosmithBridgeReceive`。否则端口活着时每条大回包（`fs.readBytes` 的几 MB base64）
     * 都要再走一次 `evaluateJavascript`，纯属白白多拷一遍、还容易在低端机上卡住。
     */
    fun dispatchFromInterface(text: String) {
        interfaceUsed = true
        dispatch(text)
    }

    private fun dispatch(text: String) {
        try {
            handle(text)
        } catch (error: Exception) {
            Log.w("VelaBridge", "bad message", error)
        }
    }

    /** 回包投给页面：有端口就投端口，页面用过 JS 接口（或没有端口）时再补一次 JS 接口。 */
    private fun send(json: String) {
        val hasPort = port != null
        if (hasPort) {
            try {
                port?.postMessage(WebMessage(json))
            } catch (error: Exception) {
                Log.w("VelaBridge", "port post failed", error)
            }
        }
        if (hasPort && !interfaceUsed) return
        try {
            jsSink(json)
        } catch (error: Exception) {
            Log.w("VelaBridge", "js sink failed", error)
        }
    }

    private fun handle(text: String) {
        val root = JSONObject(text)
        val id = root.optInt("id")
        val method = root.optString("method")
        val params = root.optJSONObject("params") ?: JSONObject()
        when (method) {
            "ui.toast" -> {
                main.post { activity.toast(params.optString("text")) }
                reply(id, JSONObject())
            }
            // 新增（HoroSmith 2026-12-06，dev.14）：关于页「在浏览器打开」。
            // 壳没有 INTERNET 权限，也不该把外链装进 WebView；交给系统浏览器。
            "ui.openExternal" -> {
                val url = params.optString("url")
                if (!url.startsWith("https://") && !url.startsWith("http://")) {
                    fail(id, "E_INVALID", "只允许 http(s) 链接")
                } else if (activity.openExternal(url)) {
                    reply(id, JSONObject().put("opened", true))
                } else {
                    fail(id, "E_NO_ACTIVITY", "没有可打开链接的浏览器")
                }
            }
            "app.info" -> reply(id, JSONObject()
                .put("versionName", BuildConfig.VERSION_NAME)
                .put("versionCode", BuildConfig.VERSION_CODE)
                .put("sdk", Build.VERSION.SDK_INT)
                .put("model", Build.MODEL))
            "fs.pickDirectory" -> main.post {
                activity.requestDirectory(params.optString("mode", "read")) { uri ->
                    if (uri == null) fail(id, "E_CANCELLED", "用户取消选择")
                    else {
                        saf.setTree(uri)
                        reply(id, JSONObject().put("uri", uri.toString()).put("name", saf.displayName(uri)))
                    }
                }
            }
            "fs.pickFiles" -> {
                val mime = params.optString("mime", "image/*")
                val multiple = params.optBoolean("multiple", true)
                main.post {
                    activity.requestPickFiles(mime, multiple) { uris ->
                        if (uris == null) {
                            fail(id, "E_CANCELLED", "用户取消选择")
                            return@requestPickFiles
                        }
                        io.execute {
                            try {
                                val array = JSONArray()
                                for (uri in uris) {
                                    val bytes = saf.readBytes(uri)
                                    array.put(JSONObject()
                                        .put("name", saf.queryName(uri))
                                        .put("mime", saf.queryMime(uri))
                                        .put("size", bytes.size)
                                        .put("bytes", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)))
                                }
                                reply(id, array)
                            } catch (error: Exception) {
                                fail(id, codeOf(error), error.message ?: "读取文件失败")
                            }
                        }
                    }
                }
            }
            "fs.saveDocument" -> {
                val bytes = decode(params.optString("bytes"))
                val name = params.optString("suggestedName", "resource.bin")
                val mime = params.optString("mime", "application/octet-stream")
                main.post {
                    activity.requestSaveDocument(name, mime) { uri ->
                        if (uri == null) {
                            fail(id, "E_CANCELLED", "用户取消保存")
                        } else {
                            io.execute {
                                try {
                                    saf.writeBytes(uri, bytes, truncate = true)
                                    reply(id, JSONObject().put("uri", uri.toString()))
                                } catch (error: Exception) {
                                    fail(id, codeOf(error), error.message ?: "写入失败")
                                }
                            }
                        }
                    }
                }
            }
            // 新增（dev.8）：直接导出到「下载/制作表盘导出/」，不再弹后台保存框。
            "fs.exportToDownloads" -> {
                val bytes = decode(params.optString("bytes"))
                val name = params.optString("name", "resource.bin")
                val mime = params.optString("mime", "application/octet-stream")
                val folder = params.optString("folder", SafFs.DEFAULT_EXPORT_FOLDER)
                main.post {
                    activity.ensureLegacyStoragePermission { granted ->
                        if (!granted) {
                            fail(id, "E_NO_PERMISSION", "需要存储权限才能写入下载目录")
                            return@ensureLegacyStoragePermission
                        }
                        io.execute {
                            try {
                                val path = saf.exportToDownloads(folder, name, mime, bytes)
                                reply(id, JSONObject().put("path", path).put("folder", folder).put("name", name))
                            } catch (error: Exception) {
                                fail(id, codeOf(error), error.message ?: "导出失败")
                            }
                        }
                    }
                }
            }
            // 新增（dev.9）：存储授权状态 / 主动申请（用户在导出面板点「授予存储权限」）。
            "fs.storageStatus" -> reply(id, JSONObject()
                .put("api", Build.VERSION.SDK_INT)
                .put("granted", activity.hasPublicStorageAccess())
                .put("mediaStore", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
                .put("folder", SafFs.DEFAULT_EXPORT_FOLDER)
                .put("publicDir", saf.publicDownloadsPath())
                .put("appDir", saf.appExportPath()))
            "fs.requestStorage" -> main.post {
                activity.requestPublicStorageAccess { started ->
                    reply(id, JSONObject()
                        .put("started", started)
                        .put("granted", activity.hasPublicStorageAccess())
                        .put("api", Build.VERSION.SDK_INT))
                }
            }
            // 新增（dev.9）：分片导出。mode = downloads（直接写下载目录）| document（系统另存为）。
            "fs.transferBegin" -> {
                val mode = params.optString("mode", "downloads")
                val name = params.optString("name", "resource.bin")
                val mime = params.optString("mime", "application/octet-stream")
                val folder = params.optString("folder", SafFs.DEFAULT_EXPORT_FOLDER)
                if (mode == "document") {
                    main.post {
                        activity.requestSaveDocument(name, mime) { uri ->
                            if (uri == null) {
                                fail(id, "E_CANCELLED", "用户取消保存")
                                return@requestSaveDocument
                            }
                            io.execute {
                                val session = newTransfer(mode, folder, name, mime)
                                session.uri = uri
                                reply(id, JSONObject().put("token", tokenOf(session)))
                            }
                        }
                    }
                } else {
                    io.execute {
                        val session = newTransfer(mode, folder, name, mime)
                        reply(id, JSONObject().put("token", tokenOf(session)))
                    }
                }
            }
            "fs.transferChunk" -> io.execute {
                try {
                    val session = transfers[params.optString("token")]
                        ?: throw IllegalStateException("传输会话已失效，请重新导出")
                    val index = params.optInt("index", 0)
                    // 修复（dev.10）：只接受按顺序到达的分片，重试/乱序不会再写出一个坏文件。
                    if (index != session.chunks) {
                        throw IllegalArgumentException("分片顺序错误（期望 ${session.chunks}，收到 $index）")
                    }
                    val bytes = decode(params.optString("bytes"))
                    if (bytes.isEmpty() && session.chunks == 0) throw IllegalArgumentException("分片内容为空")
                    FileOutputStream(session.file, index > 0).use { stream ->
                        stream.write(bytes)
                        stream.flush()
                    }
                    session.chunks += 1
                    reply(id, JSONObject().put("index", index).put("size", bytes.size).put("total", session.file.length()))
                } catch (error: Exception) {
                    fail(id, codeOf(error), error.message ?: "写入分片失败")
                }
            }
            "fs.transferFinish" -> io.execute {
                val token = params.optString("token")
                val session = transfers.remove(token)
                if (session == null) {
                    fail(id, "E_BAD_REQUEST", "传输会话已失效，请重新导出")
                    return@execute
                }
                try {
                    if (session.chunks == 0 || session.file.length() == 0L) {
                        throw IllegalStateException("没有收到任何数据，请重新导出")
                    }
                    if (session.mode == "document") {
                        val uri = session.uri ?: throw IllegalStateException("没有选择保存位置")
                        // 流式拷贝：几 MB 的表盘不再整包进内存。
                        saf.copyToUri(uri, session.file, truncate = true)
                        val written = saf.sizeOf(uri)
                        if (written != null && written != session.file.length()) {
                            throw java.io.IOException("写入不完整（$written/${session.file.length()} 字节）")
                        }
                        reply(id, JSONObject()
                            .put("kind", "document")
                            .put("uri", uri.toString())
                            .put("path", saf.queryName(uri)))
                    } else {
                        val result = saf.exportBytes(session.folder, session.name, session.mime, session.file.readBytes())
                        reply(id, JSONObject()
                            .put("kind", result.kind)
                            .put("path", result.path)
                            .put("note", result.note ?: ""))
                    }
                } catch (error: Exception) {
                    fail(id, codeOf(error), error.message ?: "导出失败")
                } finally {
                    session.file.delete()
                }
            }
            "fs.transferAbort" -> io.execute {
                transfers.remove(params.optString("token"))?.file?.delete()
                reply(id, JSONObject())
            }
            "log.write" -> {
                Log.d("VelaBridge", "${params.optString("tag")}: ${params.optString("message")}")
                reply(id, JSONObject())
            }
            else -> io.execute {
                try {
                    reply(id, run(method, params))
                } catch (error: Exception) {
                    fail(id, codeOf(error), error.message ?: "操作失败")
                }
            }
        }
    }

    private fun run(method: String, params: JSONObject): Any = when (method) {
        "fs.list" -> {
            val array = JSONArray()
            for (entry in saf.list(Uri.parse(params.getString("uri"))) ) {
                array.put(JSONObject()
                    .put("name", entry.name)
                    .put("uri", entry.uri.toString())
                    .put("isDir", entry.isDir)
                    .put("size", entry.size))
            }
            array
        }
        "fs.readBytes" -> {
            val bytes = saf.readBytes(Uri.parse(params.getString("uri")))
            JSONObject().put("bytes", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP))
        }
        "fs.writeBytes" -> {
            saf.writeBytes(
                Uri.parse(params.getString("uri")),
                decode(params.optString("bytes")),
                truncate = params.optString("mode", "create") == "truncate",
            )
            JSONObject()
        }
        "fs.mkdir" -> {
            val type = params.optString("type", "dir")
            JSONObject().put("uri", saf.create(
                Uri.parse(params.getString("parent")),
                params.getString("name"),
                isDir = type != "file",
            ).toString())
        }
        "fs.exists" -> {
            val (exists, size) = saf.exists(Uri.parse(params.getString("uri")))
            JSONObject().put("exists", exists).put("size", size)
        }
        "fs.delete" -> JSONObject().put("deleted", saf.delete(Uri.parse(params.getString("uri"))))
        else -> throw IllegalArgumentException("未知方法：$method")
    }

    private fun decode(base64: String): ByteArray =
        if (base64.isEmpty()) ByteArray(0)
        else android.util.Base64.decode(base64, android.util.Base64.NO_WRAP)

    private fun reply(id: Int, result: Any) {
        main.post {
            val message = JSONObject().put("id", id).put("ok", true).put("result", result)
            send(message.toString())
        }
    }

    private fun fail(id: Int, code: String, message: String) {
        main.post {
            val payload = JSONObject().put("id", id).put("ok", false)
                .put("error", JSONObject().put("code", code).put("message", message))
            send(payload.toString())
        }
    }

    private fun codeOf(error: Exception): String = when (error) {
        is SecurityException -> "E_NO_PERMISSION"
        is java.io.FileNotFoundException -> "E_NOT_FOUND"
        is IllegalArgumentException -> "E_BAD_REQUEST"
        else -> "E_IO"
    }

    fun close() {
        try { port?.close() } catch (_: Exception) { }
        port = null
        io.shutdownNow()
    }
}

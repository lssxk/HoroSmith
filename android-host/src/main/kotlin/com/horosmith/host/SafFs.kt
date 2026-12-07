package com.horosmith.host

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.Log
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.OutputStream

/**
 * SAF 读写（只操作「用户显式选择」的树内 URI，不拼裸路径）。
 * 用 DocumentsContract 直接查询/建文档：DocumentFile 对子目录的 listFiles 不可用，
 * 这里统一用 buildChildDocumentsUriUsingTree，保证任意层级都能列。
 */
class SafFs(private val context: Context) {

    data class Entry(val name: String, val uri: Uri, val isDir: Boolean, val size: Long)

    var treeUri: Uri? = null
        private set

    fun setTree(uri: Uri) {
        treeUri = uri
    }

    private fun documentUri(uri: Uri): Uri {
        val root = treeUri ?: uri
        if (DocumentsContract.isTreeUri(uri)) {
            val docId = DocumentsContract.getTreeDocumentId(uri)
            return DocumentsContract.buildDocumentUriUsingTree(root, docId)
        }
        return uri
    }

    fun list(uri: Uri): List<Entry> {
        val root = treeUri ?: uri
        val parentId = if (DocumentsContract.isTreeUri(uri)) {
            DocumentsContract.getTreeDocumentId(uri)
        } else {
            DocumentsContract.getDocumentId(uri)
        }
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(root, parentId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
        )
        val result = mutableListOf<Entry>()
        context.contentResolver.query(children, projection, null, null, null)?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(projection[0])
            val nameIndex = cursor.getColumnIndexOrThrow(projection[1])
            val typeIndex = cursor.getColumnIndexOrThrow(projection[2])
            val sizeIndex = cursor.getColumnIndexOrThrow(projection[3])
            while (cursor.moveToNext()) {
                val childId = cursor.getString(idIndex)
                val name = cursor.getString(nameIndex) ?: childId
                val mime = cursor.getString(typeIndex) ?: ""
                val size = if (cursor.isNull(sizeIndex)) 0L else cursor.getLong(sizeIndex)
                result.add(Entry(
                    name = name,
                    uri = DocumentsContract.buildDocumentUriUsingTree(root, childId),
                    isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR,
                    size = size,
                ))
            }
        }
        return result
    }

    fun readBytes(uri: Uri): ByteArray =
        context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
            ?: throw java.io.FileNotFoundException("无法读取 $uri")

    /**
     * 修复（HoroSmith 2026-12-08，dev.10）：写入模式兼容链。
     *
     * 旧实现只试 "wt"。部分 DocumentsProvider（厂商文件管理器、网盘、部分 ROM 的下载 provider）
     * 只实现 "w"/"wa"，或直接对 "wt" 抛 IllegalArgumentException / FileNotFoundException，
     * 于是「另存为…」看起来选完了却写不进去 —— 这正是用户反馈的「SAF 无法使用」。
     * 现在依次尝试 wt → rwt → w（不截断时 wa → w），全失败才抛错。
     */
    private fun openForWrite(uri: Uri, truncate: Boolean): OutputStream {
        val modes = if (truncate) arrayOf("wt", "rwt", "w") else arrayOf("wa", "w")
        var lastError: Exception? = null
        for (mode in modes) {
            try {
                val stream = context.contentResolver.openOutputStream(uri, mode)
                if (stream != null) return stream
            } catch (error: Exception) {
                lastError = error
            }
        }
        try {
            context.contentResolver.openOutputStream(uri)?.let { return it }
        } catch (error: Exception) {
            lastError = error
        }
        throw FileNotFoundException("无法写入 $uri" + (lastError?.message?.let { "：$it" } ?: ""))
    }

    fun writeBytes(uri: Uri, bytes: ByteArray, truncate: Boolean) {
        openForWrite(uri, truncate).use { it.write(bytes) }
    }

    /** 新增（dev.10）：把缓存文件流式拷进 SAF 文档，避免整包读进内存（大表盘会 OOM）。 */
    fun copyToUri(uri: Uri, file: File, truncate: Boolean = true) {
        openForWrite(uri, truncate).use { output ->
            file.inputStream().use { input -> input.copyTo(output, DEFAULT_BUFFER_SIZE) }
        }
    }

    /** 文档字节数（校验「另存为」真的写完了）；provider 不支持时返回 null。 */
    fun sizeOf(uri: Uri): Long? = try {
        context.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize }
    } catch (error: Exception) {
        null
    }

    fun create(parent: Uri, name: String, isDir: Boolean): Uri {
        val parentDoc = documentUri(parent)
        val mime = if (isDir) DocumentsContract.Document.MIME_TYPE_DIR else "application/octet-stream"
        return DocumentsContract.createDocument(context.contentResolver, parentDoc, mime, name)
            ?: throw java.io.IOException("创建失败：$name")
    }

    fun exists(uri: Uri): Pair<Boolean, Long> {
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
        )
        context.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val sizeIndex = cursor.getColumnIndexOrThrow(projection[1])
                return Pair(true, if (cursor.isNull(sizeIndex)) 0L else cursor.getLong(sizeIndex))
            }
        }
        return Pair(false, 0L)
    }

    fun delete(uri: Uri): Boolean = DocumentsContract.deleteDocument(context.contentResolver, uri)

    /** 查询显示名（文件选择器返回的单文档 URI 不是 tree URI）。 */
    fun queryName(uri: Uri): String {
        val projection = arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        context.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) return cursor.getString(0) ?: uri.lastPathSegment ?: "file"
        }
        return uri.lastPathSegment ?: "file"
    }

    fun queryMime(uri: Uri): String = context.contentResolver.getType(uri) ?: "application/octet-stream"

    fun displayName(uri: Uri): String =
        DocumentsContract.getDocumentId(uri).substringAfterLast(':').ifEmpty { "已选择目录" }

    /**
     * 重写（HoroSmith 2026-12-07，dev.9）：把字节直接导出到「下载/<folder>/<name>」，不再弹 SAF 保存框。
     * 修复（HoroSmith 2026-12-08，dev.10）：每一级都做「真的写完了」的校验。
     *
     * 用户反馈「未申请储存权限，依旧没法保存」「即便给了权限也导不出」：旧实现只要 MediaStore
     * 的 insert/openOutputStream 没抛异常就当作成功，而部分 ROM 会返回一个 0 字节的 pending 条目，
     * 或者把文件落到应用专属目录后用户根本看不到（Android 11+ 文件管理器不能进 Android/data）。
     * 现在：
     *   1. Android 10+ MediaStore → 写完核对 SIZE，对不上就当失败继续回退；
     *   2. 有「所有文件访问」/旧存储权限时按路径写公共下载目录，写完核对 file.length()；
     *   3. 前两级都不行才退到应用专属目录，并在 note 里如实说明「这里多数文件管理器看不到，
     *      请用系统保存对话框另存」；界面据此自动转 SAF 保存框。
     */
    data class ExportResult(val path: String, val kind: String, val note: String? = null)

    fun exportBytes(folder: String, name: String, mime: String, bytes: ByteArray): ExportResult {
        val safeFolder = folder.trim().trim('/').ifEmpty { DEFAULT_EXPORT_FOLDER }
        val failures = mutableListOf<String>()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val path = exportViaMediaStore(safeFolder, name, mime, bytes)
                return ExportResult(path, "downloads")
            } catch (error: Exception) {
                failures.add("MediaStore 写入失败（${error.message ?: "未知错误"}）")
                Log.w("VelaSaf", "MediaStore export failed", error)
            }
        }

        if (canWritePublicStorage()) {
            try {
                return ExportResult(exportToLegacyDownloads(safeFolder, name, bytes), "downloads")
            } catch (error: Exception) {
                failures.add("公共下载目录写入失败（${error.message ?: "未知错误"}）")
                Log.w("VelaSaf", "legacy downloads export failed", error)
            }
        } else {
            failures.add("未授予存储权限")
        }

        try {
            val file = exportToAppDirectory(safeFolder, name, bytes)
            return ExportResult(
                file.absolutePath,
                "app",
                "系统不允许直接写公共下载目录，文件落在了应用专属目录 —— " +
                    "Android 11+ 的文件管理器看不到这里，请点「选择位置保存…」用系统对话框另存。" +
                    "（${failures.joinToString("；")}）",
            )
        } catch (error: Exception) {
            failures.add("应用专属目录写入失败（${error.message ?: "未知错误"}）")
        }
        throw IOException("无法写入任何可访问的位置：${failures.joinToString("；")}")
    }

    /** 是否具备直接按路径写公共目录的权限（Android 11+ 需要「所有文件访问」，8–9 需要存储权限）。 */
    fun canWritePublicStorage(): Boolean = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        Environment.isExternalStorageManager()
    } else {
        context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
            PackageManager.PERMISSION_GRANTED
    }

    /** 公共下载目录的真实路径，仅用于界面提示/诊断。 */
    fun publicDownloadsPath(): String {
        @Suppress("DEPRECATION")
        val root = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        return File(root, DEFAULT_EXPORT_FOLDER).absolutePath
    }

    fun appExportPath(): String {
        val base = context.getExternalFilesDir(null) ?: context.filesDir
        return File(base, DEFAULT_EXPORT_FOLDER).absolutePath
    }

    fun exportToAppDirectory(folder: String, name: String, bytes: ByteArray): File {
        val base = context.getExternalFilesDir(null) ?: context.filesDir
        val directory = File(base, folder)
        if (!directory.exists() && !directory.mkdirs()) throw IOException("无法创建目录 ${directory.absolutePath}")
        val file = File(directory, name)
        file.writeBytes(bytes)
        if (file.length() != bytes.size.toLong()) throw IOException("写入不完整（${file.length()}/${bytes.size} 字节）")
        return file
    }

    private fun exportViaMediaStore(folder: String, name: String, mime: String, bytes: ByteArray): String {
        val resolver = context.contentResolver
        val relativePath = "${Environment.DIRECTORY_DOWNLOADS}/$folder/"
        val collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val existingId = try {
            resolver.query(
                collection,
                arrayOf(MediaStore.Downloads._ID),
                "${MediaStore.Downloads.RELATIVE_PATH}=? AND ${MediaStore.Downloads.DISPLAY_NAME}=?",
                arrayOf(relativePath, name),
                null,
            )?.use { cursor -> if (cursor.moveToFirst()) cursor.getLong(0) else null }
        } catch (error: Exception) {
            Log.w("VelaSaf", "query existing media row failed", error)
            null
        }

        var created = false
        val uri = if (existingId != null) {
            ContentUris.withAppendedId(collection, existingId)
        } else {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, relativePath)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            created = true
            resolver.insert(collection, values) ?: throw IOException("无法在下载目录创建 $name")
        }

        try {
            // 修复（dev.11）：MediaStore 条目也只支持部分写模式（部分 ROM 对 pending 行拒绝 "wt"），
            // 复用 openForWrite 的 wt → rwt → w → 默认 兼容链，别再因为一个模式名整条导出失败。
            openForWrite(uri, truncate = true).use { it.write(bytes) }
            if (created) {
                resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            }
            val size = mediaStoreSize(uri)
            if (size != null && size != bytes.size.toLong()) {
                throw IOException("MediaStore 写入不完整（$size/${bytes.size} 字节）")
            }
        } catch (error: Exception) {
            // 失败的 pending 条目要清掉，否则下载目录里会留下 0 字节的「幽灵文件」。
            if (created) {
                try {
                    resolver.delete(uri, null, null)
                } catch (_: Exception) {
                }
            }
            throw error
        }
        return "下载/$folder/$name"
    }

    private fun mediaStoreSize(uri: Uri): Long? = try {
        context.contentResolver.query(uri, arrayOf(MediaStore.Downloads.SIZE), null, null, null)
            ?.use { cursor -> if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0) else null }
    } catch (error: Exception) {
        null
    }

    fun exportToLegacyDownloads(folder: String, name: String, bytes: ByteArray): String {
        @Suppress("DEPRECATION")
        val root = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        val directory = File(root, folder)
        if (!directory.exists() && !directory.mkdirs()) throw IOException("无法创建目录 ${directory.absolutePath}")
        val file = File(directory, name)
        file.writeBytes(bytes)
        if (file.length() != bytes.size.toLong()) throw IOException("写入不完整（${file.length()}/${bytes.size} 字节）")
        return "下载/$folder/$name"
    }

    /** 兼容旧调用（dev.8 的 fs.exportToDownloads 只有一个返回值）。 */
    fun exportToDownloads(folder: String, name: String, mime: String, bytes: ByteArray): String =
        exportBytes(folder, name, mime, bytes).path

    companion object {
        const val DEFAULT_EXPORT_FOLDER = "制作表盘导出"
    }
}

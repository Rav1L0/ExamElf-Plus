package local.examelf.syncplus

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

data class NoteMeta(
    val title: String,
    val charCount: Int,
    val partCount: Int,
    val updatedAt: Long,
    val hash: String = "",
)

data class NoteData(
    val title: String,
    val content: String,
)

enum class ImportMode {
    MERGE,
    REPLACE,
}

data class ImportResult(
    val importedCount: Int,
    val skippedCount: Int,
    val format: String,
)

object NaturalOrderComparator : Comparator<String> {
    private val tokenRegex = Regex("(\\d+|\\D+)")

    override fun compare(a: String, b: String): Int {
        val ta = tokenRegex.findAll(a.lowercase()).map { it.value }.toList()
        val tb = tokenRegex.findAll(b.lowercase()).map { it.value }.toList()
        val count = minOf(ta.size, tb.size)
        for (i in 0 until count) {
            val pa = ta[i]
            val pb = tb[i]
            val na = pa.toBigIntegerOrNull()
            val nb = pb.toBigIntegerOrNull()
            val cmp = if (na != null && nb != null) {
                val numCmp = na.compareTo(nb)
                if (numCmp != 0) numCmp else pa.length.compareTo(pb.length)
            } else {
                pa.compareTo(pb)
            }
            if (cmp != 0) return cmp
        }
        return ta.size.compareTo(tb.size)
    }
}

class AppSettings(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("examelf_sync_plus_prefs", Context.MODE_PRIVATE)

    var chunkSize: Int
        get() = prefs.getInt(KEY_CHUNK_SIZE, DEFAULT_CHUNK_SIZE).coerceIn(200, 10000)
        set(value) {
            prefs.edit().putInt(KEY_CHUNK_SIZE, value.coerceIn(200, 10000)).apply()
        }

    var sortEnabled: Boolean
        get() = prefs.getBoolean(KEY_SORT_ENABLED, true)
        set(value) {
            prefs.edit().putBoolean(KEY_SORT_ENABLED, value).apply()
        }

    companion object {
        const val DEFAULT_CHUNK_SIZE = 2000
        private const val KEY_CHUNK_SIZE = "chunk_size"
        private const val KEY_SORT_ENABLED = "sort_enabled"
    }
}

internal fun shortHash(text: String): String {
    val digest = MessageDigest.getInstance("SHA-1").digest(text.toByteArray(Charsets.UTF_8))
    val hex = StringBuilder(12)
    for (i in 0 until 6) {
        val v = digest[i].toInt() and 0xff
        hex.append("0123456789abcdef"[v ushr 4])
        hex.append("0123456789abcdef"[v and 0x0f])
    }
    return hex.toString()
}

internal fun sanitizeNoteTitle(raw: String): String {
    val trimmed = raw.trim()
    val noExt = if (trimmed.endsWith(".txt", ignoreCase = true)) {
        trimmed.dropLast(4)
    } else {
        trimmed
    }
    val cleaned = noExt
        .replace(Regex("[/\\\\:*?\"<>|\\r\\n\\t]+"), " ")
        .replace(Regex("\\s+"), " ")
        .trim { it.isWhitespace() || it == '.' }
    return cleaned.take(120)
}

internal fun atomicWriteText(target: File, content: String) {
    val parent = target.parentFile
    if (parent != null && !parent.exists()) {
        parent.mkdirs()
    }
    val tmp = File(parent, ".${target.name}.tmp")
    tmp.writeText(content, Charsets.UTF_8)
    if (!tmp.renameTo(target)) {
        target.writeText(content, Charsets.UTF_8)
        tmp.delete()
    }
}

class NoteStore(private val dir: File) {
    private val lock = Any()

    fun sanitizeTitle(raw: String): String = sanitizeNoteTitle(raw)

    fun listTitles(sorted: Boolean = true): List<String> = synchronized(lock) {
        val titles = (dir.listFiles() ?: emptyArray())
            .asSequence()
            .filter { it.isFile && it.extension.equals("txt", ignoreCase = true) && !it.name.startsWith(".") }
            .map { it.nameWithoutExtension }
            .toList()
        if (sorted) titles.sortedWith(NaturalOrderComparator) else titles
    }

    fun listNotes(chunkSize: Int, sorted: Boolean = true): List<NoteMeta> = synchronized(lock) {
        val safeChunk = chunkSize.coerceAtLeast(1)
        val files = (dir.listFiles() ?: emptyArray())
            .filter { it.isFile && it.extension.equals("txt", ignoreCase = true) && !it.name.startsWith(".") }
        val ordered = if (sorted) {
            files.sortedWith { a, b -> NaturalOrderComparator.compare(a.nameWithoutExtension, b.nameWithoutExtension) }
        } else {
            files
        }
        ordered.map { file ->
            val content = runCatching { file.readText(Charsets.UTF_8) }.getOrDefault("")
            val len = content.length
            val parts = if (len == 0) 1 else (len + safeChunk - 1) / safeChunk
            NoteMeta(
                title = file.nameWithoutExtension,
                charCount = len,
                partCount = parts,
                updatedAt = file.lastModified(),
                hash = shortHash("${file.nameWithoutExtension}\u0000$content"),
            )
        }
    }

    fun getFile(title: String): File? {
        if (title.isBlank() || title.contains('/') || title.contains('\\') || title == "." || title == "..") {
            return null
        }
        val file = File(dir, "$title.txt")
        val canonicalDir = runCatching { dir.canonicalPath }.getOrNull() ?: return null
        val canonicalFile = runCatching { file.canonicalPath }.getOrNull() ?: return null
        if (!canonicalFile.startsWith(canonicalDir + File.separator)) return null
        return file
    }

    fun readNote(title: String): NoteData? = synchronized(lock) {
        val file = getFile(title) ?: return null
        if (!file.exists() || !file.isFile) return null
        NoteData(
            title = file.nameWithoutExtension,
            content = file.readText(Charsets.UTF_8),
        )
    }

    fun saveNote(oldTitle: String?, rawTitle: String, content: String): Result<String> = synchronized(lock) {
        val cleanTitle = sanitizeTitle(rawTitle)
        if (cleanTitle.isEmpty()) {
            return@synchronized Result.failure(IllegalArgumentException("Название вкладки не может быть пустым"))
        }
        val target = getFile(cleanTitle)
            ?: return@synchronized Result.failure(IllegalArgumentException("Недопустимое название вкладки"))
        if (oldTitle != null && oldTitle != cleanTitle) {
            getFile(oldTitle)?.let { if (it.exists()) it.delete() }
        }
        atomicWriteText(target, content.replace("\r\n", "\n"))
        Result.success(cleanTitle)
    }

    fun replaceAll(entries: Map<String, String>): Int = synchronized(lock) {
        clearAllUnlocked()
        var saved = 0
        entries.forEach { (title, content) ->
            val clean = sanitizeTitle(title)
            val target = getFile(clean)
            if (clean.isNotEmpty() && target != null) {
                atomicWriteText(target, content.replace("\r\n", "\n"))
                saved++
            }
        }
        saved
    }

    fun deleteNote(title: String): Boolean = synchronized(lock) {
        val file = getFile(title) ?: return@synchronized false
        if (file.exists()) file.delete() else false
    }

    fun clearAll(): Int = synchronized(lock) {
        clearAllUnlocked()
    }

    private fun clearAllUnlocked(): Int {
        var deleted = 0
        (dir.listFiles() ?: emptyArray()).forEach { file ->
            if (file.isFile && (file.extension.equals("txt", ignoreCase = true) || file.name.endsWith(".tmp")) && file.delete()) {
                deleted++
            }
        }
        return deleted
    }

    fun buildManifestJson(chunkSize: Int, sorted: Boolean): String = synchronized(lock) {
        val notes = listNotes(chunkSize = chunkSize, sorted = sorted)
        val versionInput = notes.joinToString("\n") { "${it.title}\u0000${it.hash}\u0000${it.partCount}" }
        val version = shortHash(versionInput)
        val arr = JSONArray()
        notes.forEach { n ->
            arr.put(
                JSONObject()
                    .put("title", n.title)
                    .put("hash", n.hash)
                    .put("size", n.charCount)
                    .put("parts", n.partCount)
            )
        }
        JSONObject()
            .put("version", version)
            .put("chunk_size", chunkSize)
            .put("count", notes.size)
            .put("files", arr)
            .toString()
    }
}

class NoteRepository(private val context: Context) {
    private val store = NoteStore(context.filesDir)

    fun sanitizeTitle(raw: String): String = store.sanitizeTitle(raw)

    fun listTitles(sorted: Boolean = true): List<String> = store.listTitles(sorted)

    fun listNotes(chunkSize: Int, sorted: Boolean = true): List<NoteMeta> = store.listNotes(chunkSize, sorted)

    fun getFile(title: String): File? = store.getFile(title)

    fun readNote(title: String): NoteData? = store.readNote(title)

    fun saveNote(oldTitle: String?, rawTitle: String, content: String): Result<String> =
        store.saveNote(oldTitle, rawTitle, content)

    fun deleteNote(title: String): Boolean = store.deleteNote(title)

    fun clearAll(): Int = store.clearAll()

    fun buildManifestJson(chunkSize: Int, sorted: Boolean): String =
        store.buildManifestJson(chunkSize, sorted)

    fun exportJson(output: OutputStream, sorted: Boolean = true): Int {
        val titles = listTitles(sorted = sorted)
        val arr = JSONArray()
        titles.forEach { title ->
            val content = readNote(title)?.content ?: ""
            arr.put(JSONObject().put("title", title).put("content", content))
        }
        val root = JSONObject()
            .put("version", 1)
            .put("app", "ExamElf Sync+")
            .put("notes", arr)
        output.bufferedWriter(Charsets.UTF_8).use { it.write(root.toString(2)) }
        return titles.size
    }

    fun exportZip(output: OutputStream, sorted: Boolean = true): Int {
        val titles = listTitles(sorted = sorted)
        ZipOutputStream(output.buffered()).use { zos ->
            titles.forEach { title ->
                val content = readNote(title)?.content ?: ""
                val entry = ZipEntry("$title.txt")
                zos.putNextEntry(entry)
                zos.write(content.toByteArray(Charsets.UTF_8))
                zos.closeEntry()
            }
        }
        return titles.size
    }

    fun importFromUris(uris: List<Uri>, mode: ImportMode): Result<ImportResult> {
        if (uris.isEmpty()) {
            return Result.failure(IllegalArgumentException("Файлы не выбраны"))
        }
        return runCatching {
            val collected = LinkedHashMap<String, String>()
            var skipped = 0
            var lastFormat = "TXT"

            for (uri in uris) {
                val displayName = resolveDisplayName(uri)
                val mime = context.contentResolver.getType(uri)?.lowercase().orEmpty()
                val lowerName = displayName.lowercase()

                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("Не удалось прочитать файл: $displayName")

                when {
                    isZip(lowerName, mime, bytes) -> {
                        lastFormat = "ZIP"
                        val (items, bad) = parseZip(bytes)
                        skipped += bad
                        items.forEach { collected[it.title] = it.content }
                    }
                    isJson(lowerName, mime, bytes) -> {
                        lastFormat = "JSON"
                        val (items, bad) = parseJson(decodeUtf8(bytes))
                        skipped += bad
                        items.forEach { collected[it.title] = it.content }
                    }
                    else -> {
                        lastFormat = if (uris.size > 1) "TXT (${uris.size})" else "TXT"
                        val title = sanitizeTitle(displayName.ifBlank { "Вкладка ${collected.size + 1}" })
                        if (title.isEmpty()) {
                            skipped++
                        } else {
                            collected[title] = decodeUtf8(bytes)
                        }
                    }
                }
            }

            if (collected.isEmpty()) {
                throw IllegalArgumentException("В выбранных файлах не найдено вкладок")
            }

            val saved = if (mode == ImportMode.REPLACE) {
                store.replaceAll(collected)
            } else {
                var count = 0
                collected.forEach { (title, content) ->
                    val res = store.saveNote(oldTitle = null, rawTitle = title, content = content)
                    if (res.isSuccess) count++ else skipped++
                }
                count
            }

            ImportResult(importedCount = saved, skippedCount = skipped, format = lastFormat)
        }
    }

    private fun isZip(lowerName: String, mime: String, bytes: ByteArray): Boolean {
        if (lowerName.endsWith(".zip") || mime.contains("zip")) return true
        return bytes.size >= 4 &&
            bytes[0] == 'P'.code.toByte() &&
            bytes[1] == 'K'.code.toByte() &&
            bytes[2] == 3.toByte() &&
            bytes[3] == 4.toByte()
    }

    private fun isJson(lowerName: String, mime: String, bytes: ByteArray): Boolean {
        if (lowerName.endsWith(".json") || mime.contains("json")) return true
        val preview = decodeUtf8(bytes).trimStart()
        return preview.startsWith("{") || preview.startsWith("[")
    }

    private fun parseZip(bytes: ByteArray): Pair<List<NoteData>, Int> {
        val result = mutableListOf<NoteData>()
        var skipped = 0
        ZipInputStream(bytes.inputStream()).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                val rawName = entry.name
                val baseName = rawName.substringAfterLast('/').substringAfterLast('\\')
                val shouldSkip = entry.isDirectory ||
                    baseName.isBlank() ||
                    baseName.startsWith(".") ||
                    rawName.contains("__MACOSX/") ||
                    !baseName.endsWith(".txt", ignoreCase = true)
                if (shouldSkip) {
                    if (!entry.isDirectory && !rawName.contains("__MACOSX/")) skipped++
                } else {
                    val title = sanitizeTitle(baseName)
                    if (title.isEmpty()) {
                        skipped++
                    } else {
                        val bos = ByteArrayOutputStream()
                        val buf = ByteArray(4096)
                        while (true) {
                            val read = zis.read(buf)
                            if (read <= 0) break
                            bos.write(buf, 0, read)
                        }
                        result += NoteData(title, decodeUtf8(bos.toByteArray()))
                    }
                }
                zis.closeEntry()
                entry = zis.nextEntry
            }
        }
        return result to skipped
    }

    private fun parseJson(text: String): Pair<List<NoteData>, Int> {
        val trimmed = text.removePrefix("\uFEFF").trim()
        val result = mutableListOf<NoteData>()
        var skipped = 0

        fun addFromObject(obj: JSONObject) {
            val rawTitle = obj.optString("title").ifBlank { obj.optString("name") }
            val content = obj.optString("content", obj.optString("text", ""))
            val title = sanitizeTitle(rawTitle)
            if (title.isEmpty()) {
                skipped++
            } else {
                result += NoteData(title, content.replace("\r\n", "\n"))
            }
        }

        if (trimmed.startsWith("[")) {
            val arr = JSONArray(trimmed)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i)
                if (obj != null) addFromObject(obj) else skipped++
            }
        } else {
            val root = JSONObject(trimmed)
            val arr = root.optJSONArray("notes") ?: root.optJSONArray("tabs") ?: root.optJSONArray("cards")
            when {
                arr != null -> {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i)
                        if (obj != null) addFromObject(obj) else skipped++
                    }
                }
                root.has("title") || root.has("name") -> addFromObject(root)
                else -> {
                    val keys = root.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        val value = root.opt(key)
                        if (value is String) {
                            val title = sanitizeTitle(key)
                            if (title.isEmpty()) skipped++ else result += NoteData(title, value.replace("\r\n", "\n"))
                        } else {
                            skipped++
                        }
                    }
                }
            }
        }
        return result to skipped
    }

    private fun decodeUtf8(bytes: ByteArray): String {
        return bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF").replace("\r\n", "\n")
    }

    private fun resolveDisplayName(uri: Uri): String {
        if (uri.scheme == "content") {
            runCatching {
                context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) return c.getString(idx).orEmpty()
                    }
                }
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/').orEmpty()
    }
}

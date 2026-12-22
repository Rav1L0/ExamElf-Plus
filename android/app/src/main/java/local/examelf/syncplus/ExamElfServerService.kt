package local.examelf.syncplus

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import fi.iki.elonen.NanoHTTPD
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.net.ServerSocket

data class ServerState(
    val onlineRunning: Boolean = false,
    val offlineRunning: Boolean = false,
    val offlineTitle: String? = null,
    val onlinePort: Int = 8081,
    val offlinePort: Int = 8080,
    val lastRequest: String? = null,
    val lastError: String? = null,
)

object ServerStateHolder {
    private val _state = MutableStateFlow(ServerState())
    val state: StateFlow<ServerState> = _state.asStateFlow()

    fun update(transform: (ServerState) -> ServerState) {
        _state.value = transform(_state.value)
    }
}

private class ReusableServerSocketFactory : NanoHTTPD.ServerSocketFactory {
    override fun create(): ServerSocket {
        return ServerSocket().apply {
            reuseAddress = true
        }
    }
}

class OnlineExamElfServer(
    port: Int,
    private val repo: NoteRepository,
    private val settings: AppSettings,
    private val onRequest: (String) -> Unit,
) : NanoHTTPD(port) {

    init {
        serverSocketFactory = ReusableServerSocketFactory()
    }

    override fun serve(session: IHTTPSession): Response {
        val rawUri = session.uri ?: "/"
        val uri = rawUri.trimEnd('/').ifEmpty { "/" }
        val params = session.parameters ?: emptyMap()

        return runCatching {
            when (uri) {
                "/health" -> {
                    val body = JSONObject().put("ok", true).put("version", BuildConfig.VERSION_NAME).toString()
                    jsonResponse(Response.Status.OK, body)
                }

                "/manifest" -> {
                    val json = repo.buildManifestJson(
                        chunkSize = settings.chunkSize,
                        sorted = settings.sortEnabled,
                    )
                    val count = runCatching { JSONObject(json).optInt("count", 0) }.getOrDefault(0)
                    onRequest("GET /manifest ($count шт.)")
                    jsonResponse(Response.Status.OK, json)
                }

                "/files" -> {
                    val titles = repo.listTitles(sorted = settings.sortEnabled)
                    val arr = JSONArray()
                    titles.forEach { arr.put(it) }
                    onRequest("GET /files (${titles.size} шт.)")
                    jsonResponse(Response.Status.OK, arr.toString())
                }

                "/file/part" -> {
                    val name = params["name"]?.firstOrNull()
                    val part = params["part"]?.firstOrNull()?.toIntOrNull()
                    if (name.isNullOrEmpty() || part == null || part <= 0) {
                        onRequest("GET /file/part → 400")
                        return jsonError(Response.Status.BAD_REQUEST, "Missing or invalid parameters")
                    }

                    val note = repo.readNote(name)
                    if (note == null) {
                        onRequest("GET /file/part?name=$name → 404")
                        return jsonError(Response.Status.NOT_FOUND, "File not found")
                    }

                    val chunkSize = settings.chunkSize.coerceAtLeast(1)
                    val chunks = if (note.content.isEmpty()) listOf("") else note.content.chunked(chunkSize)
                    if (part > chunks.size) {
                        onRequest("GET /file/part?name=$name&part=$part → 404")
                        return jsonError(Response.Status.NOT_FOUND, "Part not found")
                    }

                    val hash = shortHash("${note.title}\u0000${note.content}")
                    val payload = JSONObject()
                        .put("title", note.title)
                        .put("hash", hash)
                        .put("current_part", part)
                        .put("total_parts", chunks.size)
                        .put("content", chunks[part - 1])
                        .toString()

                    onRequest("GET /file/part: «${note.title}» [$part/${chunks.size}]")
                    jsonResponse(Response.Status.OK, payload)
                }

                else -> {
                    onRequest("GET $uri → 404")
                    jsonError(Response.Status.NOT_FOUND, "Endpoint not found")
                }
            }
        }.getOrElse { err ->
            onRequest("ERR $uri: ${err.message}")
            jsonError(Response.Status.INTERNAL_ERROR, err.message ?: "Internal server error")
        }
    }
}

class OfflineExamElfServer(
    port: Int,
    private val title: String,
    private val repo: NoteRepository,
    private val onRequest: (String) -> Unit,
) : NanoHTTPD(port) {

    init {
        serverSocketFactory = ReusableServerSocketFactory()
    }

    override fun serve(session: IHTTPSession): Response {
        return runCatching {
            val note = repo.readNote(title)
            if (note != null) {
                val payload = JSONObject()
                    .put("title", note.title)
                    .put("hash", shortHash("${note.title}\u0000${note.content}"))
                    .put("content", note.content)
                    .toString()
                onRequest("Выгрузка (8080): «${note.title}» (${note.content.length} симв.)")
                jsonResponse(Response.Status.OK, payload)
            } else {
                onRequest("Выгрузка (8080): «$title» → 404")
                jsonError(Response.Status.NOT_FOUND, "File not found")
            }
        }.getOrElse { err ->
            onRequest("ERR 8080: ${err.message}")
            jsonError(Response.Status.INTERNAL_ERROR, err.message ?: "Internal server error")
        }
    }
}

private fun jsonResponse(status: NanoHTTPD.Response.Status, json: String): NanoHTTPD.Response {
    val res = NanoHTTPD.newFixedLengthResponse(status, "application/json; charset=utf-8", json)
    res.addHeader("Cache-Control", "no-store, no-cache, must-revalidate")
    res.addHeader("Pragma", "no-cache")
    res.addHeader("Expires", "0")
    res.addHeader("Connection", "close")
    return res
}

private fun jsonError(status: NanoHTTPD.Response.Status, message: String): NanoHTTPD.Response {
    val body = JSONObject().put("error", message).toString()
    return jsonResponse(status, body)
}

class ExamElfServerService : Service() {

    private lateinit var repo: NoteRepository
    private lateinit var settings: AppSettings

    private var onlineServer: OnlineExamElfServer? = null
    private var offlineServer: OfflineExamElfServer? = null
    private var activeOfflineTitle: String? = null

    override fun onCreate() {
        super.onCreate()
        repo = NoteRepository(applicationContext)
        settings = AppSettings(applicationContext)
        createNotificationChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START_ONLINE -> {
                promoteToForeground("Запуск онлайн-сервера…")
                startOnline()
            }

            ACTION_STOP_ONLINE -> {
                stopOnline()
                stopIfIdle()
            }

            ACTION_START_OFFLINE -> {
                val title = intent.getStringExtra(EXTRA_TITLE)
                if (!title.isNullOrBlank()) {
                    promoteToForeground("Подготовка выгрузки…")
                    startOffline(title)
                } else {
                    stopIfIdle()
                }
            }

            ACTION_STOP_OFFLINE -> {
                stopOffline()
                stopIfIdle()
            }

            ACTION_STOP_ALL -> {
                stopOnline()
                stopOffline()
                stopSelf()
            }

            else -> stopIfIdle()
        }
        return START_NOT_STICKY
    }

    private fun startOnline() {
        if (onlineServer?.isAlive == true) {
            publishState()
            updateNotificationOrStop()
            return
        }
        stopOnline()
        runCatching {
            val server = OnlineExamElfServer(
                port = ONLINE_PORT,
                repo = repo,
                settings = settings,
                onRequest = { msg ->
                    ServerStateHolder.update { it.copy(lastRequest = msg, lastError = null) }
                },
            )
            server.start(SOCKET_TIMEOUT_MS, false)
            onlineServer = server
            ServerStateHolder.update { it.copy(lastError = null) }
        }.onFailure { err ->
            onlineServer = null
            ServerStateHolder.update {
                it.copy(lastError = "Не удалось запустить порт $ONLINE_PORT: ${err.message}")
            }
        }
        publishState()
        updateNotificationOrStop()
    }

    private fun stopOnline() {
        runCatching { onlineServer?.stop() }
        onlineServer = null
        publishState()
    }

    private fun startOffline(title: String) {
        stopOffline()
        if (repo.readNote(title) == null) {
            ServerStateHolder.update { it.copy(lastError = "Файл «$title» не найден") }
            publishState()
            stopIfIdle()
            return
        }
        runCatching {
            val server = OfflineExamElfServer(
                port = OFFLINE_PORT,
                title = title,
                repo = repo,
                onRequest = { msg ->
                    ServerStateHolder.update { it.copy(lastRequest = msg, lastError = null) }
                },
            )
            server.start(SOCKET_TIMEOUT_MS, false)
            offlineServer = server
            activeOfflineTitle = title
            ServerStateHolder.update { it.copy(lastError = null) }
        }.onFailure { err ->
            offlineServer = null
            activeOfflineTitle = null
            ServerStateHolder.update {
                it.copy(lastError = "Не удалось запустить порт $OFFLINE_PORT: ${err.message}")
            }
        }
        publishState()
        updateNotificationOrStop()
    }

    private fun stopOffline() {
        runCatching { offlineServer?.stop() }
        offlineServer = null
        activeOfflineTitle = null
        publishState()
    }

    private fun stopIfIdle() {
        if (onlineServer == null && offlineServer == null) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        } else {
            updateNotificationOrStop()
        }
    }

    private fun publishState() {
        ServerStateHolder.update {
            it.copy(
                onlineRunning = onlineServer?.isAlive == true,
                offlineRunning = offlineServer?.isAlive == true,
                offlineTitle = activeOfflineTitle,
                onlinePort = ONLINE_PORT,
                offlinePort = OFFLINE_PORT,
            )
        }
    }

    private fun promoteToForeground(text: String) {
        val notification = buildNotification(text)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun updateNotificationOrStop() {
        val statusText = when {
            onlineServer != null && offlineServer != null ->
                "Онлайн :$ONLINE_PORT • Выгрузка «$activeOfflineTitle» :$OFFLINE_PORT"
            onlineServer != null -> "Онлайн-режим активен (порт $ONLINE_PORT)"
            offlineServer != null -> "Выгрузка «$activeOfflineTitle» (порт $OFFLINE_PORT)"
            else -> {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return
            }
        }
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTIFICATION_ID, buildNotification(statusText))
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val stopIntent = Intent(this, ExamElfServerService::class.java).apply {
            action = ACTION_STOP_ALL
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("ExamElf Sync+")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Остановить", stopPending)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Локальный сервер ExamElf Sync+",
                NotificationManager.IMPORTANCE_LOW,
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        stopOnline()
        stopOffline()
        super.onDestroy()
    }

    companion object {
        const val ONLINE_PORT = 8081
        const val OFFLINE_PORT = 8080
        private const val SOCKET_TIMEOUT_MS = 15_000

        private const val CHANNEL_ID = "examelf_sync_plus_server"
        private const val NOTIFICATION_ID = 1001

        const val ACTION_START_ONLINE = "local.examelf.syncplus.START_ONLINE"
        const val ACTION_STOP_ONLINE = "local.examelf.syncplus.STOP_ONLINE"
        const val ACTION_START_OFFLINE = "local.examelf.syncplus.START_OFFLINE"
        const val ACTION_STOP_OFFLINE = "local.examelf.syncplus.STOP_OFFLINE"
        const val ACTION_STOP_ALL = "local.examelf.syncplus.STOP_ALL"
        const val EXTRA_TITLE = "extra_title"

        fun startOnline(context: Context) {
            val intent = Intent(context, ExamElfServerService::class.java).apply {
                action = ACTION_START_ONLINE
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stopOnline(context: Context) {
            val intent = Intent(context, ExamElfServerService::class.java).apply {
                action = ACTION_STOP_ONLINE
            }
            context.startService(intent)
        }

        fun startOffline(context: Context, title: String) {
            val intent = Intent(context, ExamElfServerService::class.java).apply {
                action = ACTION_START_OFFLINE
                putExtra(EXTRA_TITLE, title)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stopOffline(context: Context) {
            val intent = Intent(context, ExamElfServerService::class.java).apply {
                action = ACTION_STOP_OFFLINE
            }
            context.startService(intent)
        }
    }
}

package local.examelf.syncplus

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.FileOpen
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

class MainActivity : ComponentActivity() {

    private val incomingUrisFlow = MutableStateFlow<List<Uri>>(emptyList())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        captureIncomingIntent(intent)

        setContent {
            ExamElfSyncPlusTheme {
                val incomingUris by incomingUrisFlow.collectAsState()
                ExamElfApp(
                    incomingUris = incomingUris,
                    onConsumeIncomingUris = { incomingUrisFlow.value = emptyList() },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureIncomingIntent(intent)
    }

    private fun captureIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val uris = mutableListOf<Uri>()
        when (intent.action) {
            Intent.ACTION_VIEW -> intent.data?.let { uris.add(it) }
            Intent.ACTION_SEND -> {
                val stream = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                (stream ?: intent.data)?.let { uris.add(it) }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                }
                list?.let { uris.addAll(it) }
            }
        }
        if (uris.isNotEmpty()) {
            incomingUrisFlow.value = uris
        }
    }
}

@Composable
private fun ExamElfSyncPlusTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val dark = isSystemInDarkTheme()
    val scheme = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ->
            if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        dark -> darkColorScheme()
        else -> lightColorScheme()
    }
    MaterialTheme(colorScheme = scheme, content = content)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ExamElfApp(
    incomingUris: List<Uri>,
    onConsumeIncomingUris: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val repo = remember { NoteRepository(context.applicationContext) }
    val settings = remember { AppSettings(context.applicationContext) }
    val snackbarHostState = remember { SnackbarHostState() }
    val serverState by ServerStateHolder.state.collectAsState()

    var selectedTab by remember { mutableIntStateOf(0) }
    var notes by remember { mutableStateOf<List<NoteMeta>>(emptyList()) }
    var searchQuery by remember { mutableStateOf("") }
    var chunkSize by remember { mutableIntStateOf(settings.chunkSize) }
    var sortEnabled by remember { mutableStateOf(settings.sortEnabled) }

    // Редактор
    var showEditor by remember { mutableStateOf(false) }
    var editingOldTitle by remember { mutableStateOf<String?>(null) }
    var editingInitialTitle by remember { mutableStateOf("") }
    var editingInitialContent by remember { mutableStateOf("") }

    // Диалоги
    var deleteCandidate by remember { mutableStateOf<String?>(null) }
    var showClearAllDialog by remember { mutableStateOf(false) }
    var pendingImportUris by remember { mutableStateOf<List<Uri>?>(null) }

    fun reloadNotes() {
        scope.launch {
            val loaded = withContext(Dispatchers.IO) {
                repo.listNotes(chunkSize = chunkSize, sorted = sortEnabled)
            }
            notes = loaded
        }
    }

    fun showMessage(msg: String) {
        scope.launch { snackbarHostState.showSnackbar(msg) }
    }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { }

    fun ensureNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    val importPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        if (uris.isNotEmpty()) {
            pendingImportUris = uris
        }
    }

    val exportJsonLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("application/json"),
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val res = withContext(Dispatchers.IO) {
                    runCatching {
                        context.contentResolver.openOutputStream(uri)?.use { out ->
                            repo.exportJson(out, sorted = sortEnabled)
                        } ?: throw IllegalStateException("Не удалось открыть файл для записи")
                    }
                }
                res.onSuccess { count -> showMessage("Экспортировано в JSON: $count шт.") }
                    .onFailure { err -> showMessage("Ошибка экспорта: ${err.message}") }
            }
        }
    }

    val exportZipLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("application/zip"),
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val res = withContext(Dispatchers.IO) {
                    runCatching {
                        context.contentResolver.openOutputStream(uri)?.use { out ->
                            repo.exportZip(out, sorted = sortEnabled)
                        } ?: throw IllegalStateException("Не удалось открыть файл для записи")
                    }
                }
                res.onSuccess { count -> showMessage("Экспортировано в ZIP: $count шт.") }
                    .onFailure { err -> showMessage("Ошибка экспорта: ${err.message}") }
            }
        }
    }

    LaunchedEffect(Unit) { reloadNotes() }

    LaunchedEffect(incomingUris) {
        if (incomingUris.isNotEmpty()) {
            pendingImportUris = incomingUris
            onConsumeIncomingUris()
            selectedTab = 0
        }
    }

    if (showEditor) {
        NoteEditorScreen(
            initialTitle = editingInitialTitle,
            initialContent = editingInitialContent,
            chunkSize = chunkSize,
            isEditing = editingOldTitle != null,
            onCancel = { showEditor = false },
            onSave = { title, content ->
                scope.launch {
                    val res = withContext(Dispatchers.IO) {
                        repo.saveNote(editingOldTitle, title, content)
                    }
                    res.onSuccess { savedTitle ->
                        showEditor = false
                        reloadNotes()
                        showMessage("Сохранено: «$savedTitle»")
                    }.onFailure { err ->
                        Toast.makeText(context, err.message ?: "Ошибка сохранения", Toast.LENGTH_SHORT).show()
                    }
                }
            },
        )
        return
    }

    val filteredNotes = remember(notes, searchQuery) {
        val q = searchQuery.trim()
        if (q.isEmpty()) notes else notes.filter { it.title.contains(q, ignoreCase = true) }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        if (selectedTab == 0) "ExamElf Sync+" else "Настройки",
                        fontWeight = FontWeight.SemiBold,
                    )
                },
                actions = {
                    if (selectedTab == 0) {
                        IconButton(
                            onClick = {
                                importPickerLauncher.launch(
                                    arrayOf(
                                        "application/json",
                                        "application/zip",
                                        "application/x-zip-compressed",
                                        "text/plain",
                                        "application/octet-stream",
                                    )
                                )
                            },
                        ) {
                            Icon(Icons.Default.FileOpen, contentDescription = "Импорт")
                        }
                        if (notes.isNotEmpty()) {
                            IconButton(onClick = { showClearAllDialog = true }) {
                                Icon(Icons.Default.DeleteSweep, contentDescription = "Очистить всё")
                            }
                        }
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Default.Home, contentDescription = null) },
                    label = { Text("Вкладки") },
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                    label = { Text("Настройки") },
                )
            }
        },
        floatingActionButton = {
            if (selectedTab == 0) {
                FloatingActionButton(
                    onClick = {
                        editingOldTitle = null
                        editingInitialTitle = ""
                        editingInitialContent = ""
                        showEditor = true
                    },
                ) {
                    Icon(Icons.Default.Add, contentDescription = "Добавить вкладку")
                }
            }
        },
    ) { innerPadding ->
        if (selectedTab == 0) {
            HomeTabContent(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
                notes = filteredNotes,
                totalNotesCount = notes.size,
                searchQuery = searchQuery,
                onSearchChange = { searchQuery = it },
                serverState = serverState,
                chunkSize = chunkSize,
                onToggleOnline = { enable ->
                    if (enable) {
                        ensureNotificationPermission()
                        ExamElfServerService.startOnline(context)
                    } else {
                        ExamElfServerService.stopOnline(context)
                    }
                },
                onStopOffline = { ExamElfServerService.stopOffline(context) },
                onImportClick = {
                    importPickerLauncher.launch(
                        arrayOf(
                            "application/json",
                            "application/zip",
                            "application/x-zip-compressed",
                            "text/plain",
                            "application/octet-stream",
                        )
                    )
                },
                onEditNote = { title ->
                    scope.launch {
                        val note = withContext(Dispatchers.IO) { repo.readNote(title) }
                        if (note != null) {
                            editingOldTitle = note.title
                            editingInitialTitle = note.title
                            editingInitialContent = note.content
                            showEditor = true
                        } else {
                            showMessage("Не удалось открыть «$title»")
                        }
                    }
                },
                onUploadNote = { title ->
                    if (serverState.offlineRunning && serverState.offlineTitle == title) {
                        ExamElfServerService.stopOffline(context)
                    } else {
                        ensureNotificationPermission()
                        ExamElfServerService.startOffline(context, title)
                    }
                },
                onDeleteNote = { title -> deleteCandidate = title },
            )
        } else {
            SettingsTabContent(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
                notesCount = notes.size,
                chunkSize = chunkSize,
                onChunkSizeChange = { value ->
                    chunkSize = value
                    settings.chunkSize = value
                    reloadNotes()
                },
                sortEnabled = sortEnabled,
                onSortEnabledChange = { enabled ->
                    sortEnabled = enabled
                    settings.sortEnabled = enabled
                    reloadNotes()
                },
                onExportJson = { exportJsonLauncher.launch("examelf_tabs.json") },
                onExportZip = { exportZipLauncher.launch("examelf_tabs.zip") },
                onClearAll = { showClearAllDialog = true },
            )
        }
    }

    pendingImportUris?.let { uris ->
        AlertDialog(
            onDismissRequest = { pendingImportUris = null },
            title = { Text("Импорт вкладок") },
            text = {
                Text(
                    "Выбрано файлов: ${uris.size}.\n" +
                        "Добавить вкладки к текущему списку или полностью заменить его?"
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        pendingImportUris = null
                        scope.launch {
                            val res = withContext(Dispatchers.IO) {
                                repo.importFromUris(uris, ImportMode.REPLACE)
                            }
                            res.onSuccess { info ->
                                reloadNotes()
                                val extra = if (info.skippedCount > 0) " (пропущено: ${info.skippedCount})" else ""
                                showMessage("Заменено (${info.format}): ${info.importedCount} шт.$extra")
                            }.onFailure { err ->
                                showMessage("Ошибка импорта: ${err.message}")
                            }
                        }
                    },
                ) {
                    Text("Заменить всё")
                }
            },
            dismissButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { pendingImportUris = null }) {
                        Text("Отмена")
                    }
                    FilledTonalButton(
                        onClick = {
                            pendingImportUris = null
                            scope.launch {
                                val res = withContext(Dispatchers.IO) {
                                    repo.importFromUris(uris, ImportMode.MERGE)
                                }
                                res.onSuccess { info ->
                                    reloadNotes()
                                    val extra = if (info.skippedCount > 0) " (пропущено: ${info.skippedCount})" else ""
                                    showMessage("Добавлено (${info.format}): ${info.importedCount} шт.$extra")
                                }.onFailure { err ->
                                    showMessage("Ошибка импорта: ${err.message}")
                                }
                            }
                        },
                    ) {
                        Text("Добавить")
                    }
                }
            },
        )
    }

    deleteCandidate?.let { title ->
        AlertDialog(
            onDismissRequest = { deleteCandidate = null },
            title = { Text("Удалить вкладку?") },
            text = { Text("Вкладка «$title» будет удалена без возможности восстановления.") },
            confirmButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                    onClick = {
                        deleteCandidate = null
                        if (serverState.offlineRunning && serverState.offlineTitle == title) {
                            ExamElfServerService.stopOffline(context)
                        }
                        scope.launch {
                            withContext(Dispatchers.IO) { repo.deleteNote(title) }
                            reloadNotes()
                            showMessage("Удалено: «$title»")
                        }
                    },
                ) {
                    Text("Удалить")
                }
            },
            dismissButton = {
                TextButton(onClick = { deleteCandidate = null }) {
                    Text("Отмена")
                }
            },
        )
    }

    if (showClearAllDialog) {
        AlertDialog(
            onDismissRequest = { showClearAllDialog = false },
            title = { Text("Очистить все вкладки?") },
            text = { Text("Будут удалены все ${notes.size} вкладок на телефоне.") },
            confirmButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                    onClick = {
                        showClearAllDialog = false
                        ExamElfServerService.stopOffline(context)
                        scope.launch {
                            val deleted = withContext(Dispatchers.IO) { repo.clearAll() }
                            reloadNotes()
                            showMessage("Удалено вкладок: $deleted")
                        }
                    },
                ) {
                    Text("Очистить")
                }
            },
            dismissButton = {
                TextButton(onClick = { showClearAllDialog = false }) {
                    Text("Отмена")
                }
            },
        )
    }
}

@Composable
private fun HomeTabContent(
    modifier: Modifier,
    notes: List<NoteMeta>,
    totalNotesCount: Int,
    searchQuery: String,
    onSearchChange: (String) -> Unit,
    serverState: ServerState,
    chunkSize: Int,
    onToggleOnline: (Boolean) -> Unit,
    onStopOffline: () -> Unit,
    onImportClick: () -> Unit,
    onEditNote: (String) -> Unit,
    onUploadNote: (String) -> Unit,
    onDeleteNote: (String) -> Unit,
) {
    Column(modifier = modifier.padding(horizontal = 16.dp)) {
        ServerControlCard(
            serverState = serverState,
            notesCount = totalNotesCount,
            chunkSize = chunkSize,
            onToggleOnline = onToggleOnline,
            onStopOffline = onStopOffline,
        )

        Spacer(modifier = Modifier.height(12.dp))

        if (totalNotesCount > 0) {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = onSearchChange,
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                placeholder = { Text("Поиск по названию…") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                trailingIcon = {
                    if (searchQuery.isNotEmpty()) {
                        IconButton(onClick = { onSearchChange("") }) {
                            Icon(Icons.Default.Close, contentDescription = "Очистить")
                        }
                    }
                },
            )
            Spacer(modifier = Modifier.height(10.dp))
        }

        if (notes.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                contentAlignment = Alignment.Center,
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        if (totalNotesCount == 0) {
                            "Вкладок пока нет"
                        } else {
                            "Ничего не найдено по «$searchQuery»"
                        },
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        if (totalNotesCount == 0) {
                            "Импортируйте .json / .zip / .txt или нажмите + ниже."
                        } else {
                            "Попробуйте другой запрос."
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (totalNotesCount == 0) {
                        Spacer(modifier = Modifier.height(16.dp))
                        FilledTonalButton(onClick = onImportClick) {
                            Icon(Icons.Default.FileOpen, contentDescription = null)
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Импортировать пакет")
                        }
                    }
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(bottom = 88.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(notes, key = { it.title }) { note ->
                    val isUploadingThis = serverState.offlineRunning && serverState.offlineTitle == note.title
                    NoteCard(
                        note = note,
                        isUploading = isUploadingThis,
                        onEdit = { onEditNote(note.title) },
                        onUpload = { onUploadNote(note.title) },
                        onDelete = { onDeleteNote(note.title) },
                    )
                }
            }
        }
    }
}

@Composable
private fun ServerControlCard(
    serverState: ServerState,
    notesCount: Int,
    chunkSize: Int,
    onToggleOnline: (Boolean) -> Unit,
    onStopOffline: () -> Unit,
) {
    val active = serverState.onlineRunning
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = if (active) {
                MaterialTheme.colorScheme.primaryContainer
            } else {
                MaterialTheme.colorScheme.surfaceVariant
            },
        ),
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        if (active) "Онлайн-сервер включён" else "Онлайн-сервер выключен",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "Порт ${serverState.onlinePort} • Вкладок: $notesCount • Часть: $chunkSize симв.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Switch(
                    checked = active,
                    onCheckedChange = onToggleOnline,
                )
            }

            if (serverState.offlineRunning) {
                Spacer(modifier = Modifier.height(8.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        "Порт ${serverState.offlinePort}: «${serverState.offlineTitle.orEmpty()}»",
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = onStopOffline) {
                        Text("Стоп")
                    }
                }
            }

            serverState.lastRequest?.let { req ->
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    "Последний запрос: $req",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            serverState.lastError?.let { err ->
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    err,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                )
            }
        }
    }
}

@Composable
private fun NoteCard(
    note: NoteMeta,
    isUploading: Boolean,
    onEdit: () -> Unit,
    onUpload: () -> Unit,
    onDelete: () -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        onClick = onEdit,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = note.title,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Medium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "${note.charCount} симв. • ${note.partCount} ч.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            IconButton(onClick = onEdit) {
                Icon(Icons.Default.Edit, contentDescription = "Редактировать")
            }
            IconButton(onClick = onUpload) {
                Icon(
                    imageVector = if (isUploading) Icons.Default.Stop else Icons.Default.Upload,
                    contentDescription = if (isUploading) "Остановить выгрузку" else "Выгрузить (порт 8080)",
                    tint = if (isUploading) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            IconButton(onClick = onDelete) {
                Icon(
                    Icons.Default.Delete,
                    contentDescription = "Удалить",
                    tint = MaterialTheme.colorScheme.error,
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NoteEditorScreen(
    initialTitle: String,
    initialContent: String,
    chunkSize: Int,
    isEditing: Boolean,
    onCancel: () -> Unit,
    onSave: (String, String) -> Unit,
) {
    var title by remember(initialTitle) { mutableStateOf(initialTitle) }
    var content by remember(initialContent) { mutableStateOf(initialContent) }
    val parts = if (content.isEmpty()) 1 else (content.length + chunkSize - 1) / chunkSize

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (isEditing) "Редактирование" else "Новая вкладка") },
                navigationIcon = {
                    IconButton(onClick = onCancel) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Назад")
                    }
                },
                actions = {
                    TextButton(
                        enabled = title.isNotBlank(),
                        onClick = { onSave(title, content) },
                    ) {
                        Text("Сохранить")
                    }
                },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .imePadding()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Название вкладки") },
                singleLine = true,
            )

            OutlinedTextField(
                value = content,
                onValueChange = { content = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                label = { Text("Содержимое") },
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Символов: ${content.length} • Частей по $chunkSize: $parts",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            if (content.length > chunkSize) {
                Text(
                    "Текст больше $chunkSize символов — в онлайн-режиме (порт 8081) он автоматически передастся по частям.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
    }
}

@Composable
private fun SettingsTabContent(
    modifier: Modifier,
    notesCount: Int,
    chunkSize: Int,
    onChunkSizeChange: (Int) -> Unit,
    sortEnabled: Boolean,
    onSortEnabledChange: (Boolean) -> Unit,
    onExportJson: () -> Unit,
    onExportZip: () -> Unit,
    onClearAll: () -> Unit,
) {
    Column(
        modifier = modifier
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Surface(
            tonalElevation = 1.dp,
            shape = MaterialTheme.shapes.medium,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Синхронизация с часами", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Естественная сортировка", style = MaterialTheme.typography.bodyLarge)
                        Text(
                            "1, 2, …, 10 вместо случайного порядка файлов",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(checked = sortEnabled, onCheckedChange = onSortEnabledChange)
                }

                HorizontalDivider()

                Text("Размер части (Онлайн, порт 8081): $chunkSize символов", style = MaterialTheme.typography.bodyLarge)
                Slider(
                    value = chunkSize.toFloat(),
                    onValueChange = { onChunkSizeChange((it / 100f).roundToInt() * 100) },
                    valueRange = 500f..4000f,
                    steps = 34,
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(
                        "В оригинале ExamElf Sync — 2000 символов",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (chunkSize != AppSettings.DEFAULT_CHUNK_SIZE) {
                        TextButton(onClick = { onChunkSizeChange(AppSettings.DEFAULT_CHUNK_SIZE) }) {
                            Text("Сбросить")
                        }
                    }
                }
            }
        }

        Surface(
            tonalElevation = 1.dp,
            shape = MaterialTheme.shapes.medium,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Экспорт и управление", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(
                    "Сейчас сохранено вкладок: $notesCount",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(
                    modifier = Modifier.fillMaxWidth(),
                    enabled = notesCount > 0,
                    onClick = onExportJson,
                ) {
                    Icon(Icons.Default.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Экспортировать в JSON")
                }
                OutlinedButton(
                    modifier = Modifier.fillMaxWidth(),
                    enabled = notesCount > 0,
                    onClick = onExportZip,
                ) {
                    Icon(Icons.Default.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Экспортировать в ZIP (.txt)")
                }
                OutlinedButton(
                    modifier = Modifier.fillMaxWidth(),
                    enabled = notesCount > 0,
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                    onClick = onClearAll,
                ) {
                    Icon(Icons.Default.DeleteSweep, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Удалить все вкладки")
                }
            }
        }

        Surface(
            tonalElevation = 1.dp,
            shape = MaterialTheme.shapes.medium,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("О приложении", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(
                    "ExamElf Sync+ v${BuildConfig.VERSION_NAME}",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    "Совместимо с оригинальным приложением ExamElf на Xiaomi Smart Band 7:\n" +
                        "• Онлайн-режим: порт 8081 (/files, /file/part)\n" +
                        "• Офлайн-выгрузка карточки: порт 8080\n" +
                        "• Импорт: .json, .zip с .txt, отдельные .txt (можно открывать прямо из Telegram)",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

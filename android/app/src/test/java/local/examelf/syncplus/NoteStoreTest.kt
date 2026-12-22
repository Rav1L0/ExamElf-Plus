package local.examelf.syncplus

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class NoteStoreTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun naturalOrderSortsNumbersProperly() {
        val input = listOf("10 тест", "2 тест", "1 тест", "80 XML", "09 БД", "01 БД")
        val sorted = input.sortedWith(NaturalOrderComparator)
        assertEquals(listOf("1 тест", "01 БД", "2 тест", "09 БД", "10 тест", "80 XML"), sorted)
    }

    @Test
    fun sanitizeRemovesInvalidCharsAndCaseInsensitiveExt() {
        assertEquals("01 что так бд", sanitizeNoteTitle("  01 что так бд?.TXT  "))
        assertEquals("a b c", sanitizeNoteTitle("a/b\\c:*?\"<>|."))
        assertEquals("", sanitizeNoteTitle("..."))
    }

    @Test
    fun saveReadOverwriteDeleteWorkAtomically() {
        val store = NoteStore(tempFolder.root)
        val saved = store.saveNote(null, "01 Тест", "Очень длинный исходный текст 1234567890")
        assertTrue(saved.isSuccess)
        assertEquals("Очень длинный исходный текст 1234567890", store.readNote("01 Тест")?.content)

        // Перезапись более коротким текстом не оставляет хвоста
        store.saveNote("01 Тест", "01 Тест", "Коротко")
        assertEquals("Коротко", store.readNote("01 Тест")?.content)

        // Переименование удаляет старый файл
        store.saveNote("01 Тест", "02 Новое", "Текст 2")
        assertNull(store.readNote("01 Тест"))
        assertEquals("Текст 2", store.readNote("02 Новое")?.content)

        // Path traversal блокируется
        assertNull(store.getFile("../secret"))
        assertNull(store.getFile("a/b"))
        assertFalse(store.deleteNote("../secret"))
    }

    @Test
    fun replaceAllClearsOldTestTabsAndChangesManifestHash() {
        val store = NoteStore(tempFolder.root)
        store.saveNote(null, "01 Тест короткий", "старый тест 1")
        store.saveNote(null, "02 Тест длинный", "старый тест 2")
        store.saveNote(null, "10 Проверка сортировки", "старый тест 3")

        val m1 = JSONObject(store.buildManifestJson(chunkSize = 2000, sorted = true))
        val v1 = m1.getString("version")
        assertEquals(3, m1.getInt("count"))

        val replacement = linkedMapOf(
            "01 что так бд" to "БД — совокупность взаимосвязанных данных",
            "02 что так субд" to "СУБД — программная реализация...",
            "03 что так реляц бд" to "Набор двумерных таблиц",
        )
        val count = store.replaceAll(replacement)
        assertEquals(3, count)

        val titles = store.listTitles(sorted = true)
        assertEquals(listOf("01 что так бд", "02 что так субд", "03 что так реляц бд"), titles)
        assertNull(store.readNote("01 Тест короткий"))
        assertNull(store.readNote("10 Проверка сортировки"))
        assertEquals("БД — совокупность взаимосвязанных данных", store.readNote("01 что так бд")?.content)

        val m2 = JSONObject(store.buildManifestJson(chunkSize = 2000, sorted = true))
        val v2 = m2.getString("version")
        assertNotEquals(v1, v2)
        val firstHash = m2.getJSONArray("files").getJSONObject(0).getString("hash")
        assertNotNull(firstHash)
        assertTrue(firstHash.isNotBlank())
    }
}

package com.bora.budget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth

/** Les 4 grands types d'opérations. sign = effet sur l'argent disponible. */
enum class Kind(val label: String, val plural: String, val sign: Int, val color: Int) {
    REVENU("Revenu", "Revenus", +1, C.GREEN),
    DEPENSE("Dépense", "Dépenses", -1, C.RED),
    EPARGNE("Épargne", "Épargne", -1, C.BLUE),
    DON("Don", "Dons", -1, C.PURPLE);

    val categories: List<String>
        get() = when (this) {
            REVENU -> listOf("Salaire", "Aides", "Bourse", "Vente / commerce", "Cadeau reçu", "Autre revenu")
            DEPENSE -> listOf(
                "Loyer", "Nourriture", "Carburant", "Études", "Forfait internet",
                "Transport", "Électricité / eau", "Santé", "Vêtements", "Loisirs", "Autre dépense"
            )
            EPARGNE -> listOf("Épargne", "Tontine", "Projet")
            DON -> listOf("Don", "Famille", "Lieu de culte", "Association", "Aide à un proche")
        }
}

data class Transaction(
    val id: Long,
    val kind: Kind,
    val category: String,
    val amount: Double,
    val date: LocalDate,
    val person: String,
    val note: String
) {
    val signed: Double get() = kind.sign * amount
}

data class Task(
    val id: Long,
    val date: LocalDate,
    val time: String,      // "08:30" ou "" (sans heure)
    val title: String,
    var done: Boolean
)

data class Visit(
    val id: Long,
    val date: LocalDate,
    val time: String,
    val friend: String,
    val note: String
)

const val ME = "Moi"

object Store {
    private lateinit var prefs: SharedPreferences
    private var counter = 0L

    val transactions = mutableListOf<Transaction>()
    val tasks = mutableListOf<Task>()
    val visits = mutableListOf<Visit>()
    val people = mutableListOf<String>()
    var currency = "FCFA"

    /** Mois affiché sur l'accueil et dans les opérations. */
    var month: YearMonth = YearMonth.now()

    fun init(ctx: Context) {
        prefs = ctx.getSharedPreferences("bora_budget", Context.MODE_PRIVATE)
        load()
    }

    fun newId(): Long = System.currentTimeMillis() * 100 + (counter++ % 100)

    // ---------- Personnes ----------
    val allPeople: List<String> get() = listOf(ME) + people

    // ---------- Opérations ----------
    fun upsert(t: Transaction) {
        transactions.removeAll { it.id == t.id }
        transactions.add(t)
        save()
    }

    fun delete(t: Transaction) {
        transactions.removeAll { it.id == t.id }
        save()
    }

    fun inMonth(ym: YearMonth): List<Transaction> =
        transactions.filter { YearMonth.from(it.date) == ym }
            .sortedWith(compareByDescending<Transaction> { it.date }.thenByDescending { it.id })

    fun totals(list: List<Transaction>): Map<Kind, Double> =
        Kind.values().associateWith { k -> list.filter { it.kind == k }.sumOf { it.amount } }

    /** Argent disponible à la fin du jour [d] (revenus − dépenses − épargne − dons). */
    fun balanceAt(d: LocalDate): Double = transactions.filter { !it.date.isAfter(d) }.sumOf { it.signed }

    /** Épargne accumulée jusqu'au jour [d]. */
    fun savingsAt(d: LocalDate): Double =
        transactions.filter { it.kind == Kind.EPARGNE && !it.date.isAfter(d) }.sumOf { it.amount }

    fun firstMonth(): YearMonth = transactions.minOfOrNull { YearMonth.from(it.date) } ?: YearMonth.now()

    // ---------- Tâches ----------
    fun upsert(t: Task) {
        tasks.removeAll { it.id == t.id }; tasks.add(t); save()
    }

    fun delete(t: Task) {
        tasks.removeAll { it.id == t.id }; save()
    }

    fun tasksOn(d: LocalDate): List<Task> =
        tasks.filter { it.date == d }.sortedWith(compareBy<Task> { it.time.ifEmpty { "99" } }.thenBy { it.id })

    // ---------- Visites ----------
    fun upsert(v: Visit) {
        visits.removeAll { it.id == v.id }; visits.add(v); save()
    }

    fun delete(v: Visit) {
        visits.removeAll { it.id == v.id }; save()
    }

    fun visitsOn(d: LocalDate): List<Visit> = visits.filter { it.date == d }.sortedBy { it.time.ifEmpty { "99" } }

    fun upcomingVisits(from: LocalDate, max: Int): List<Visit> =
        visits.filter { !it.date.isBefore(from) }
            .sortedWith(compareBy<Visit> { it.date }.thenBy { it.time.ifEmpty { "99" } })
            .take(max)

    fun friendNames(): List<String> = visits.map { it.friend }.distinct().sorted()

    // ---------- Sauvegarde (JSON dans le téléphone) ----------
    fun save() {
        val tr = JSONArray()
        transactions.forEach {
            tr.put(JSONObject().put("id", it.id).put("k", it.kind.name).put("c", it.category)
                .put("a", it.amount).put("d", it.date.toEpochDay()).put("p", it.person).put("n", it.note))
        }
        val ta = JSONArray()
        tasks.forEach {
            ta.put(JSONObject().put("id", it.id).put("d", it.date.toEpochDay()).put("h", it.time)
                .put("t", it.title).put("ok", it.done))
        }
        val vi = JSONArray()
        visits.forEach {
            vi.put(JSONObject().put("id", it.id).put("d", it.date.toEpochDay()).put("h", it.time)
                .put("f", it.friend).put("n", it.note))
        }
        prefs.edit()
            .putString("transactions", tr.toString())
            .putString("tasks", ta.toString())
            .putString("visits", vi.toString())
            .putString("people", JSONArray(people).toString())
            .putString("currency", currency)
            .apply()
    }

    private fun load() {
        currency = prefs.getString("currency", "FCFA") ?: "FCFA"
        transactions.clear(); tasks.clear(); visits.clear(); people.clear()
        runCatching {
            val a = JSONArray(prefs.getString("transactions", "[]"))
            for (i in 0 until a.length()) {
                val o = a.getJSONObject(i)
                transactions.add(
                    Transaction(
                        o.getLong("id"), Kind.valueOf(o.getString("k")), o.getString("c"), o.getDouble("a"),
                        LocalDate.ofEpochDay(o.getLong("d")), o.optString("p", ME), o.optString("n", "")
                    )
                )
            }
        }
        runCatching {
            val a = JSONArray(prefs.getString("tasks", "[]"))
            for (i in 0 until a.length()) {
                val o = a.getJSONObject(i)
                tasks.add(Task(o.getLong("id"), LocalDate.ofEpochDay(o.getLong("d")), o.optString("h", ""),
                    o.getString("t"), o.optBoolean("ok", false)))
            }
        }
        runCatching {
            val a = JSONArray(prefs.getString("visits", "[]"))
            for (i in 0 until a.length()) {
                val o = a.getJSONObject(i)
                visits.add(Visit(o.getLong("id"), LocalDate.ofEpochDay(o.getLong("d")), o.optString("h", ""),
                    o.getString("f"), o.optString("n", "")))
            }
        }
        runCatching {
            val a = JSONArray(prefs.getString("people", "[]"))
            for (i in 0 until a.length()) people.add(a.getString(i))
        }
    }
}

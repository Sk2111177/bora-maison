package com.bora.budget

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.MenuItem
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.bottomnavigation.BottomNavigationView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton
import com.google.android.material.navigation.NavigationBarView
import com.google.android.material.snackbar.Snackbar
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth

class MainActivity : AppCompatActivity() {

    lateinit var content: FrameLayout
        private set
    private lateinit var toolbar: MaterialToolbar
    private lateinit var nav: BottomNavigationView
    private var fab: View? = null
    private var tab = TAB_HOME

    /** Page secondaire ouverte depuis le menu ⋮ (null = un des 5 onglets). */
    var page: Int? = null
    private var renderedKey = -1

    // État partagé par les écrans
    var planningDay: LocalDate = LocalDate.now()
    var selectedVisitDay: LocalDate = LocalDate.now()
        set(v) { field = v; visitMonth = YearMonth.from(v) }
    var visitMonth: YearMonth = YearMonth.now()
    var opsFilter: Kind? = null
    var opsPerson: String? = null
    var chartMonths = 6
    var searchQuery = ""

    // Verrouillage par code
    private var unlocked = false
    private var inPicker = false
    private var lockDialog: AlertDialog? = null

    // ---------- Sauvegarde / restauration (sélecteur de fichiers Android) ----------
    private val exportJson = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        inPicker = false
        if (uri == null) return@registerForActivityResult
        runCatching {
            contentResolver.openOutputStream(uri)?.use { it.write(Store.toJson().toString(2).toByteArray()) }
        }.onSuccess { snack("✅ Sauvegarde enregistrée") }.onFailure { snack("Échec de la sauvegarde") }
    }
    private val exportCsv = registerForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri ->
        inPicker = false
        if (uri == null) return@registerForActivityResult
        runCatching {
            contentResolver.openOutputStream(uri)?.use { it.write(Store.toCsv().toByteArray()) }
        }.onSuccess { snack("✅ Fichier Excel (CSV) enregistré") }.onFailure { snack("Échec de l'export") }
    }
    private val importJson = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        inPicker = false
        if (uri == null) return@registerForActivityResult
        val o = runCatching {
            JSONObject(contentResolver.openInputStream(uri)!!.bufferedReader().use { it.readText() })
        }.getOrNull()
        if (o == null || !o.has("transactions")) { snack("Ce fichier n'est pas une sauvegarde HVN GESTION"); return@registerForActivityResult }
        MaterialAlertDialogBuilder(this)
            .setTitle("Restaurer la sauvegarde ?")
            .setMessage("Toutes les données actuelles seront remplacées par celles du fichier.")
            .setPositiveButton("Restaurer") { _, _ -> Store.fromJson(o); Store.save(); refresh(); snack("✅ Données restaurées") }
            .setNegativeButton("Annuler", null).show()
    }

    fun launchExportJson() { inPicker = true; exportJson.launch("hvn-gestion-${LocalDate.now()}.json") }
    fun launchExportCsv() { inPicker = true; exportCsv.launch("hvn-gestion-${LocalDate.now()}.csv") }
    fun launchImport() { inPicker = true; importJson.launch(arrayOf("application/json", "application/octet-stream", "text/plain", "*/*")) }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Le thème de couleurs choisi doit être appliqué avant la création de l'écran
        Store.init(this)
        val palette = Palettes.get(Store.theme)
        Palettes.apply(palette)
        setTheme(palette.style)
        super.onCreate(savedInstanceState)
        Reminders.ensureChannel(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(C.BG)
        }
        toolbar = MaterialToolbar(this).apply {
            setBackgroundColor(C.BG)
            setTitleTextColor(C.TEXT)
            setNavigationIconTint(C.TEXT)
            menu.add(0, M_SEARCH, 0, "Rechercher").setIcon(android.R.drawable.ic_menu_search)
                .setShowAsActionFlags(MenuItem.SHOW_AS_ACTION_ALWAYS)
            menu.add(0, M_CONVERT, 1, "💱 Dollar ⇄ Franc congolais")
            menu.add(0, M_BUDGETS, 1, "🎯 Budgets")
            menu.add(0, M_GOALS, 2, "🐷 Objectifs d'épargne")
            menu.add(0, M_DEBTS, 3, "🤝 Dettes et prêts")
            menu.add(0, M_RECUR, 4, "🔁 Opérations automatiques")
            menu.add(0, M_REMIND, 5, "🔔 Rappels")
            menu.add(0, M_BACKUP, 6, "💾 Sauvegarde et export")
            menu.add(0, M_PIN, 7, "🔒 Code de verrouillage")
            menu.add(0, M_COLORS, 8, "🎨 Couleurs de l'appli")
            menu.add(0, M_SETTINGS, 9, "⚙ Paramètres")
            setOnMenuItemClickListener { onMenu(it.itemId); true }
            setNavigationOnClickListener { closePage() }
        }
        root.addView(toolbar, lp())

        content = FrameLayout(this)
        root.addView(content, lp(MATCH, 0, 1f))

        nav = BottomNavigationView(this).apply {
            setBackgroundColor(C.CARD)
            labelVisibilityMode = NavigationBarView.LABEL_VISIBILITY_LABELED
            menu.add(0, TAB_HOME, 0, "Accueil").setIcon(android.R.drawable.ic_menu_view)
            menu.add(0, TAB_OPS, 1, "Opérations").setIcon(android.R.drawable.ic_menu_sort_by_size)
            menu.add(0, TAB_CHARTS, 2, "Graphiques").setIcon(android.R.drawable.ic_menu_gallery)
            menu.add(0, TAB_PLAN, 3, "Planning").setIcon(android.R.drawable.ic_menu_agenda)
            menu.add(0, TAB_VISITS, 4, "Visites").setIcon(android.R.drawable.ic_menu_my_calendar)
            setOnItemSelectedListener { tab = it.itemId; page = null; refresh(); true }
            setOnItemReselectedListener { if (page != null) { page = null; refresh() } }
        }
        root.addView(nav, lp())

        // Android 15 affiche l'appli « bord à bord » : on laisse la place aux barres système et au clavier.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    page != null -> closePage()
                    tab != TAB_HOME -> goTo(TAB_HOME)
                    else -> { isEnabled = false; onBackPressedDispatcher.onBackPressed(); isEnabled = true }
                }
            }
        })

        setContentView(root)
        tab = savedInstanceState?.getInt("tab", TAB_HOME) ?: TAB_HOME
        unlocked = savedInstanceState?.getBoolean("unlocked", false) ?: false
        nav.selectedItemId = tab
        refresh()

        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
        }
        Reminders.scheduleAll(this)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt("tab", tab)
        outState.putBoolean("unlocked", unlocked)
    }

    override fun onStart() {
        super.onStart()
        if (Store.hasPin() && !unlocked) showLock()
    }

    override fun onResume() {
        super.onResume()
        // Ajoute automatiquement le loyer, le forfait, le salaire… arrivés à échéance
        val created = Store.applyRecurring()
        if (created.isNotEmpty()) {
            refresh()
            snack("🔁 ${created.size} opération(s) automatique(s) ajoutée(s) : " +
                created.map { it.category }.distinct().joinToString(", "))
        }
    }

    override fun onStop() {
        super.onStop()
        if (!inPicker && !isChangingConfigurations) unlocked = false
    }

    // ---------------------------------------------------------------- Code de verrouillage
    private fun showLock() {
        if (lockDialog?.isShowing == true) return
        content.visibility = View.INVISIBLE
        val box = vbox(20)
        box.addView(label("🔒 Entrez votre code", 16f, C.TEXT, true))
        val pin = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            gravity = Gravity.CENTER
            textSize = 24f
        }
        box.addView(pin)
        val dlg = MaterialAlertDialogBuilder(this)
            .setView(box)
            .setCancelable(false)
            .setPositiveButton("Déverrouiller", null)
            .create()
        dlg.setOnShowListener {
            dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (Store.checkPin(pin.text.toString())) {
                    unlocked = true
                    content.visibility = View.VISIBLE
                    dlg.dismiss()
                } else {
                    pin.setText("")
                    pin.error = "Code incorrect"
                }
            }
        }
        dlg.show()
        lockDialog = dlg
    }

    // ---------------------------------------------------------------- Navigation
    private fun onMenu(id: Int) {
        when (id) {
            M_SETTINGS -> Dialogs.settings(this)
            M_PIN -> Dialogs.pin(this)
            M_COLORS -> Dialogs.colors(this)
            else -> { page = id; refresh() }
        }
    }

    fun openPage(p: Int) { page = p; refresh() }

    private fun closePage() { page = null; refresh() }

    fun goTo(t: Int) {
        tab = t
        page = null
        nav.selectedItemId = t
        refresh()
    }

    /** Date proposée par défaut pour une nouvelle opération. */
    fun defaultDate(): LocalDate =
        if (Store.month == YearMonth.now()) LocalDate.now() else Store.month.atDay(1)

    fun snack(msg: String, action: String? = null, onAction: (() -> Unit)? = null) {
        val s = Snackbar.make(content, msg, if (action != null) 6000 else Snackbar.LENGTH_LONG)
        if (action != null && onAction != null) s.setAction(action) { onAction() }
        fab?.let { if (it.parent != null) s.anchorView = it }
        s.show()
    }

    fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()

    /** Redessine l'écran courant (appelé après chaque modification) en gardant la position de défilement. */
    fun refresh() {
        val key = page ?: tab
        val oldScroll = (content.getChildAt(0) as? ScrollView)?.scrollY ?: 0
        content.removeAllViews()
        fab = null

        val (title, screen) = when (page) {
            M_SEARCH -> "Rechercher" to searchPage()
            M_CONVERT -> "Dollar ⇄ Franc congolais" to converterPage()
            M_BUDGETS -> "Budgets du mois" to budgetsPage()
            M_GOALS -> "Objectifs d'épargne" to goalsPage()
            M_DEBTS -> "Dettes et prêts" to debtsPage()
            M_RECUR -> "Opérations automatiques" to recurringPage()
            M_REMIND -> "Rappels" to remindersPage()
            M_BACKUP -> "Sauvegarde et export" to backupPage()
            else -> when (tab) {
                TAB_OPS -> "Mes opérations" to opsScreen()
                TAB_CHARTS -> "Mon évolution 📊" to chartsScreen()
                TAB_PLAN -> "Planning de la journée" to planningScreen()
                TAB_VISITS -> "Visites des amis" to visitsScreen()
                else -> "HVN GESTION" to homeScreen()
            }
        }
        toolbar.title = title
        if (page != null) toolbar.setNavigationIcon(androidx.appcompat.R.drawable.abc_ic_ab_back_material)
        else toolbar.navigationIcon = null
        toolbar.menu.findItem(M_SEARCH)?.isVisible = page != M_SEARCH
        content.addView(screen, FrameLayout.LayoutParams(MATCH, MATCH))
        if (key == renderedKey && screen is ScrollView && oldScroll > 0) screen.post { screen.scrollTo(0, oldScroll) }
        renderedKey = key

        val fabText: String? = when (page) {
            M_GOALS -> "Objectif"
            M_DEBTS -> "Dette / prêt"
            M_RECUR -> "Automatique"
            M_BUDGETS -> null
            null -> when (tab) {
                TAB_CHARTS -> null
                TAB_PLAN -> "Tâche"
                TAB_VISITS -> "Visite"
                else -> "Ajouter"
            }
            else -> null
        }
        if (fabText != null) {
            val f = ExtendedFloatingActionButton(this).apply {
                text = fabText
                setIconResource(android.R.drawable.ic_input_add)
                setOnClickListener {
                    when (page) {
                        M_GOALS -> Dialogs.goal(this@MainActivity, null)
                        M_DEBTS -> Dialogs.debt(this@MainActivity, null)
                        M_RECUR -> Dialogs.transaction(this@MainActivity, null, Kind.DEPENSE, repeat = true)
                        else -> when (tab) {
                            TAB_PLAN -> Dialogs.task(this@MainActivity, planningDay, null)
                            TAB_VISITS -> Dialogs.visit(this@MainActivity, selectedVisitDay, null)
                            else -> Dialogs.transaction(this@MainActivity, null, opsFilter ?: Kind.DEPENSE)
                        }
                    }
                }
            }
            content.addView(f, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.BOTTOM or Gravity.END).apply {
                setMargins(dp(16), dp(16), dp(16), dp(16))
            })
            fab = f
        }
    }

    companion object {
        const val TAB_HOME = 1
        const val TAB_OPS = 2
        const val TAB_CHARTS = 3
        const val TAB_PLAN = 4
        const val TAB_VISITS = 5

        const val M_SEARCH = 20
        const val M_BUDGETS = 21
        const val M_GOALS = 22
        const val M_DEBTS = 23
        const val M_RECUR = 24
        const val M_REMIND = 25
        const val M_BACKUP = 26
        const val M_PIN = 27
        const val M_SETTINGS = 28
        const val M_CONVERT = 29
        const val M_COLORS = 30
    }
}

/** Espace vide en bas des listes pour que le bouton « Ajouter » ne cache rien. */
fun MainActivity.bottomSpace(): View = View(this).apply { layoutParams = lp(MATCH, dp(96)) }

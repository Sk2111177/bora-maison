package com.bora.budget

import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.bottomnavigation.BottomNavigationView
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton
import com.google.android.material.navigation.NavigationBarView
import java.time.LocalDate
import java.time.YearMonth

class MainActivity : AppCompatActivity() {

    private lateinit var content: FrameLayout
    private lateinit var toolbar: MaterialToolbar
    private lateinit var nav: BottomNavigationView
    private var tab = TAB_HOME

    // État partagé par les écrans
    var planningDay: LocalDate = LocalDate.now()
    var selectedVisitDay: LocalDate = LocalDate.now()
        set(v) { field = v; visitMonth = YearMonth.from(v) }
    var visitMonth: YearMonth = YearMonth.now()
    var opsFilter: Kind? = null
    var opsPerson: String? = null
    var chartMonths = 6

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Store.init(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(C.BG)
        }
        toolbar = MaterialToolbar(this).apply {
            setBackgroundColor(C.BG)
            setTitleTextColor(C.TEXT)
            menu.add("Paramètres").setIcon(android.R.drawable.ic_menu_preferences)
                .setShowAsActionFlags(android.view.MenuItem.SHOW_AS_ACTION_ALWAYS)
                .setOnMenuItemClickListener { Dialogs.settings(this@MainActivity); true }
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
            setOnItemSelectedListener { tab = it.itemId; refresh(); true }
        }
        root.addView(nav, lp())

        // Android 15 affiche l'appli « bord à bord » : on laisse la place aux barres système.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        setContentView(root)
        tab = savedInstanceState?.getInt("tab", TAB_HOME) ?: TAB_HOME
        nav.selectedItemId = tab
        refresh()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt("tab", tab)
    }

    fun goTo(t: Int) {
        tab = t
        nav.selectedItemId = t
        refresh()
    }

    /** Date proposée par défaut pour une nouvelle opération. */
    fun defaultDate(): LocalDate =
        if (Store.month == YearMonth.now()) LocalDate.now() else Store.month.atDay(1)

    /** Redessine l'écran courant (appelé après chaque modification). */
    fun refresh() {
        content.removeAllViews()
        val (title, screen) = when (tab) {
            TAB_OPS -> "Mes opérations" to opsScreen()
            TAB_CHARTS -> "Mon évolution 📊" to chartsScreen()
            TAB_PLAN -> "Planning de la journée" to planningScreen()
            TAB_VISITS -> "Visites des amis" to visitsScreen()
            else -> "BORA Budget" to homeScreen()
        }
        toolbar.title = title
        content.addView(screen, FrameLayout.LayoutParams(MATCH, MATCH))

        val fabText = when (tab) {
            TAB_CHARTS -> null
            TAB_PLAN -> "Tâche"
            TAB_VISITS -> "Visite"
            else -> "Ajouter"
        }
        if (fabText != null) {
            val fab = ExtendedFloatingActionButton(this).apply {
                text = fabText
                setIconResource(android.R.drawable.ic_input_add)
                setOnClickListener {
                    when (tab) {
                        TAB_PLAN -> Dialogs.task(this@MainActivity, planningDay, null)
                        TAB_VISITS -> Dialogs.visit(this@MainActivity, selectedVisitDay, null)
                        else -> Dialogs.transaction(this@MainActivity, null, opsFilter ?: Kind.DEPENSE)
                    }
                }
            }
            content.addView(fab, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.BOTTOM or Gravity.END).apply {
                setMargins(dp(16), dp(16), dp(16), dp(16))
            })
        }
    }

    companion object {
        const val TAB_HOME = 1
        const val TAB_OPS = 2
        const val TAB_CHARTS = 3
        const val TAB_PLAN = 4
        const val TAB_VISITS = 5
    }
}

/** Espace vide en bas des listes pour que le bouton « Ajouter » ne cache rien. */
fun MainActivity.bottomSpace(): View = View(this).apply { layoutParams = lp(MATCH, dp(96)) }

package com.bora.budget

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

/** Programme les notifications : visites, tâches avec heure, rappel du soir. */
object Reminders {
    private const val CHANNEL = "rappels"
    private const val ACTION = "com.bora.budget.RAPPEL"
    private const val DAILY_CODE = 999
    private const val BACKUP_CODE = 998
    private const val FIRST_CODE = 1000
    private const val MAX = 30

    fun ensureChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT >= 26) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, T("Rappels"), NotificationManager.IMPORTANCE_DEFAULT))
        }
    }

    private fun intent(ctx: Context, title: String, text: String, daily: Boolean) =
        Intent(ctx, ReminderReceiver::class.java).setAction(ACTION)
            .putExtra("title", title).putExtra("text", text).putExtra("daily", daily)

    private fun pi(ctx: Context, code: Int, i: Intent, flags: Int = PendingIntent.FLAG_UPDATE_CURRENT): PendingIntent? =
        PendingIntent.getBroadcast(ctx, code, i, flags or PendingIntent.FLAG_IMMUTABLE)

    private fun parseTime(s: String): LocalTime? = runCatching { LocalTime.parse(s) }.getOrNull()

    fun scheduleAll(ctx: Context) {
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        // On efface les anciens rappels
        for (c in listOf(DAILY_CODE, BACKUP_CODE) + (FIRST_CODE until FIRST_CODE + MAX)) {
            pi(ctx, c, Intent(ctx, ReminderReceiver::class.java).setAction(ACTION), PendingIntent.FLAG_NO_CREATE)
                ?.let { am.cancel(it); it.cancel() }
        }
        val zone = ZoneId.systemDefault()
        val now = LocalDateTime.now()
        val today = LocalDate.now()
        val events = mutableListOf<Triple<LocalDateTime, String, String>>()

        if (Store.remindVisits) {
            Store.visits.filter { !it.date.isBefore(today) && !it.date.isAfter(today.plusDays(60)) }.forEach { v ->
                val t = parseTime(v.time)
                events.add(Triple(v.date.minusDays(1).atTime(19, 0), T("Demain : visite 🏡"),
                    ((if (t != null) TF("{0} vient demain à {1}.", v.friend, v.time) else TF("{0} vient demain.", v.friend)) +
                        " " + v.note).trim()))
                val dayOf = if (t != null && t.isBefore(LocalTime.of(10, 0))) v.date.atTime(t).minusHours(1) else v.date.atTime(8, 0)
                events.add(Triple(dayOf, T("Visite aujourd'hui 🏡"),
                    ((if (t != null) TF("{0} à {1}.", v.friend, v.time) else TF("{0} passe aujourd'hui.", v.friend)) +
                        " " + v.note).trim()))
                if (t != null && !t.isBefore(LocalTime.of(10, 0))) {
                    events.add(Triple(v.date.atTime(t).minusHours(1), T("Dans 1 heure 🏡"), TF("{0} arrive à {1}", v.friend, v.time)))
                }
            }
        }
        if (Store.remindTasks) {
            Store.tasks.filter { !it.done && !it.date.isBefore(today) && it.time.isNotEmpty() }.forEach { t ->
                parseTime(t.time)?.let { tm -> events.add(Triple(t.date.atTime(tm), T("⏰ À faire maintenant"), t.title)) }
            }
        }
        events.filter { it.first.isAfter(now) }.sortedBy { it.first }.take(MAX).forEachIndexed { i, (at, title, text) ->
            pi(ctx, FIRST_CODE + i, intent(ctx, title, text, false))?.let {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.atZone(zone).toInstant().toEpochMilli(), it)
            }
        }

        if (Store.remindDaily) {
            val tm = parseTime(Store.remindDailyTime) ?: LocalTime.of(20, 0)
            var at = today.atTime(tm)
            if (!at.isAfter(now)) at = at.plusDays(1)
            pi(ctx, DAILY_CODE, intent(ctx, "", "", true))?.let {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.atZone(zone).toInstant().toEpochMilli(), it)
            }
        }

        // Rappel de sauvegarde : le 1er de chaque mois à 10 h
        if (Store.remindBackup) {
            var at = today.withDayOfMonth(1).atTime(10, 0)
            if (!at.isAfter(now)) at = at.plusMonths(1)
            pi(ctx, BACKUP_CODE, intent(ctx, "", "", false).putExtra("backup", true))?.let {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.atZone(zone).toInstant().toEpochMilli(), it)
            }
        }
    }

    fun notify(ctx: Context, id: Int, title: String, text: String) {
        ensureChannel(ctx)
        val open = PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        val nm = NotificationManagerCompat.from(ctx)
        if (nm.areNotificationsEnabled()) {
            try { nm.notify(id, n) } catch (_: SecurityException) { }
        }
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        Store.init(ctx)
        if (intent.action == "com.bora.budget.RAPPEL") {
            if (intent.getBooleanExtra("daily", false)) {
                val today = LocalDate.now()
                val list = Store.transactions.filter { it.date == today }
                val out = list.filter { it.kind == Kind.DEPENSE || it.kind == Kind.DON }.sumOf { it.amount }
                val text = if (list.isEmpty()) T("Tu n'as rien noté aujourd'hui. Ajoute tes dépenses en 10 secondes 💸")
                else TF("Aujourd'hui : {0} dépensés en {1} opération(s). Rien oublié ?", Fmt.money(out), list.size.toString())
                Reminders.notify(ctx, 1, T("Mon budget du jour"), text)
            } else if (intent.getBooleanExtra("backup", false)) {
                val last = Store.lastBackup
                if (Store.transactions.isNotEmpty() && (last == null || last.isBefore(LocalDate.now().minusDays(20)))) {
                    Reminders.notify(ctx, 2, T("💾 Pense à ta sauvegarde"),
                        T("Un nouveau mois commence : sauvegarde tes données HVN GESTION pour ne rien perdre (menu ⋮ > Sauvegarde)."))
                }
            } else {
                Reminders.notify(ctx, (System.currentTimeMillis() % 100000).toInt() + 10,
                    intent.getStringExtra("title").orEmpty(), intent.getStringExtra("text").orEmpty())
            }
        }
        // Après chaque rappel (et au redémarrage du téléphone) : on reprogramme la suite.
        Reminders.scheduleAll(ctx)
    }
}

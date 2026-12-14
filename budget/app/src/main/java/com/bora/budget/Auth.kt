package com.bora.budget

import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import com.google.android.material.button.MaterialButton
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * Compte utilisateur enregistré sur le téléphone : e-mail ou numéro + mot de passe.
 * Le mot de passe n'est jamais stocké : seulement une empreinte (PBKDF2, avec sel).
 * Un code de secours (donné à la création) permet de choisir un nouveau mot de passe en cas d'oubli.
 */
object Auth {
    private val rnd = SecureRandom()
    private const val ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
    private fun unhex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    private fun hash(password: String, saltHex: String): String {
        val spec = PBEKeySpec(password.toCharArray(), unhex(saltHex), 20000, 256)
        return hex(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded)
    }

    private fun newSalt(): String = ByteArray(16).also { rnd.nextBytes(it) }.let(::hex)

    /** E-mail en minuscules, ou numéro réduit à ses 9 derniers chiffres (0812… = +243812…). */
    fun normalize(login: String): String {
        val t = login.trim()
        return if (t.contains("@")) t.lowercase() else t.filter { it.isDigit() }.takeLast(9)
    }

    fun isValidLogin(login: String): Boolean {
        val t = login.trim()
        return if (t.contains("@")) Regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$").matches(t) else t.count { it.isDigit() } >= 9
    }

    /** Crée le compte et renvoie le code de secours à noter (ex. K7QM-3XRA-PZ9T). */
    fun create(name: String, login: String, password: String): String {
        Store.accName = name.trim()
        Store.accLogin = login.trim()
        Store.accSalt = newSalt()
        Store.accHash = hash(password, Store.accSalt)
        val code = (1..12).map { ALPHA[rnd.nextInt(ALPHA.length)] }.joinToString("").chunked(4).joinToString("-")
        Store.accRecSalt = newSalt()
        Store.accRecHash = hash(code.replace("-", ""), Store.accRecSalt)
        Store.loggedIn = true
        Store.save()
        return code
    }

    fun check(login: String, password: String): Boolean =
        Store.hasAccount && normalize(login) == normalize(Store.accLogin) && hash(password, Store.accSalt) == Store.accHash

    fun checkRecovery(code: String): Boolean =
        Store.accRecHash.isNotEmpty() && hash(code.uppercase().filter { it.isLetterOrDigit() }, Store.accRecSalt) == Store.accRecHash

    fun setPassword(password: String) {
        Store.accSalt = newSalt()
        Store.accHash = hash(password, Store.accSalt)
        Store.save()
    }
}

// ======================================================================= ÉCRAN DE CONNEXION / CRÉATION DE COMPTE

/** Écran plein affiché avant l'appli. onDone est appelé une fois connecté. */
fun MainActivity.authScreen(onDone: () -> Unit): View {
    val creating = !Store.hasAccount
    val root = vbox(24)
    root.gravity = Gravity.CENTER_HORIZONTAL
    root.setBackgroundColor(C.BG)

    root.addView(label("HVN GESTION", 30f, C.ACCENT, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(24), 0, 0) })
    root.addView(label(T("Budget · Mobile Money · Entreprise · Trading"), 13f, C.MUTED).apply { gravity = Gravity.CENTER })

    val box = vbox()
    box.addView(label(if (creating) T("👋 Créer mon compte") else TF("👋 Bon retour, {0}", Store.accName.ifEmpty { "" }).trim(),
        20f, C.TEXT, true))
    box.addView(label(if (creating) T("Votre compte protège vos données sur ce téléphone. Rien n'est envoyé sur internet.")
        else T("Connectez-vous avec votre e-mail ou numéro de téléphone."), 13f, C.MUTED).apply { setPadding(0, dp(4), 0, dp(8)) })

    fun input(hint: String, type: Int) = EditText(this).apply { this.hint = hint; inputType = type; setSingleLine() }
    val name = input(T("Votre nom"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
    val login = input(T("E-mail ou numéro de téléphone"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
    val pass = input(T("Mot de passe (6 caractères minimum)"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
    val pass2 = input(T("Confirmer le mot de passe"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
    if (creating) box.addView(name)
    box.addView(login)
    box.addView(pass)
    if (creating) box.addView(pass2)

    val go = MaterialButton(this).apply { text = if (creating) T("Créer mon compte") else T("Se connecter") }
    box.addView(go, lp().apply { topMargin = dp(16) })
    if (!creating) {
        box.addView(textButton(T("Mot de passe oublié ?")) { forgotPassword(onDone) }.apply { setTextColor(C.ACCENT) },
            lp(WRAP, WRAP).apply { gravity = Gravity.CENTER_HORIZONTAL })
    }
    root.addView(card(box), lp().apply { topMargin = dp(24) })

    go.setOnClickListener {
        if (creating) {
            when {
                name.text.isBlank() -> { name.error = T("Entrez votre nom"); return@setOnClickListener }
                !Auth.isValidLogin(login.text.toString()) -> { login.error = T("E-mail ou numéro invalide"); return@setOnClickListener }
                pass.text.length < 6 -> { pass.error = T("6 caractères minimum"); return@setOnClickListener }
                pass.text.toString() != pass2.text.toString() -> { pass2.error = T("Les mots de passe ne correspondent pas"); return@setOnClickListener }
            }
            val code = Auth.create(name.text.toString(), login.text.toString(), pass.text.toString())
            showRecoveryCode(code, onDone)
        } else {
            if (Auth.check(login.text.toString(), pass.text.toString())) {
                Store.loggedIn = true
                onDone()
            } else pass.error = T("E-mail/numéro ou mot de passe incorrect")
        }
    }
    return scroll(root).apply { setBackgroundColor(C.BG) }
}

private fun MainActivity.showRecoveryCode(code: String, onDone: () -> Unit) {
    val box = vbox(20)
    box.addView(label(T("Notez ce code et gardez-le en lieu sûr (papier, WhatsApp à vous-même…). Il vous permettra de choisir un nouveau mot de passe si vous l'oubliez."), 14f))
    box.addView(label(code, 26f, C.ACCENT, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(16), 0, dp(8)) })
    MaterialAlertDialogBuilder(this)
        .setTitle(T("🔑 Votre code de secours"))
        .setView(box)
        .setCancelable(false)
        .setNeutralButton(T("📋 Copier")) { _, _ ->
            val cm = getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            cm.setPrimaryClip(android.content.ClipData.newPlainText("HVN", code))
            toast(T("Code copié")); onDone()
        }
        .setPositiveButton(T("Je l'ai noté")) { _, _ -> onDone() }
        .show()
}

private fun MainActivity.forgotPassword(onDone: () -> Unit) {
    val box = vbox(20)
    box.addView(label(T("Entrez le code de secours reçu à la création du compte, puis votre nouveau mot de passe."), 13f, C.MUTED))
    val code = EditText(this).apply {
        hint = T("Code de secours (ex. K7QM-3XRA-PZ9T)")
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
    }
    val p1 = EditText(this).apply { hint = T("Nouveau mot de passe"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
    val p2 = EditText(this).apply { hint = T("Confirmer le mot de passe"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
    box.addView(code); box.addView(p1); box.addView(p2)
    box.addView(label(T("Code perdu ? Désinstallez puis réinstallez l'appli et restaurez une sauvegarde (le compte de la sauvegarde sera repris)."), 11f, C.MUTED)
        .apply { setPadding(0, dp(8), 0, 0) })
    val dlg = MaterialAlertDialogBuilder(this)
        .setTitle(T("Mot de passe oublié"))
        .setView(scroll(box))
        .setPositiveButton(T("Valider"), null)
        .setNegativeButton(T("Annuler"), null)
        .show()
    dlg.getButton(android.content.DialogInterface.BUTTON_POSITIVE).setOnClickListener {
        when {
            !Auth.checkRecovery(code.text.toString()) -> code.error = T("Code de secours incorrect")
            p1.text.length < 6 -> p1.error = T("6 caractères minimum")
            p1.text.toString() != p2.text.toString() -> p2.error = T("Les mots de passe ne correspondent pas")
            else -> {
                Auth.setPassword(p1.text.toString())
                Store.loggedIn = true
                dlg.dismiss(); toast(T("✅ Nouveau mot de passe enregistré")); onDone()
            }
        }
    }
}

/** Fenêtre « Mon compte » (menu ⋮). */
fun MainActivity.accountDialog() {
    val box = vbox(20)
    box.addView(label(Store.accName, 18f, C.TEXT, true))
    box.addView(label(Store.accLogin, 14f, C.MUTED))
    val p0 = EditText(this).apply { hint = T("Mot de passe actuel"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
    val p1 = EditText(this).apply { hint = T("Nouveau mot de passe"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
    val p2 = EditText(this).apply { hint = T("Confirmer le mot de passe"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
    val change = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
    change.addView(p0); change.addView(p1); change.addView(p2)
    box.addView(textButton(T("🔒 Changer le mot de passe")) { change.visibility = View.VISIBLE }.apply { setTextColor(C.ACCENT) })
    box.addView(change)
    val dlg = MaterialAlertDialogBuilder(this)
        .setTitle(T("👤 Mon compte"))
        .setView(scroll(box))
        .setPositiveButton(T("Enregistrer"), null)
        .setNeutralButton(T("Se déconnecter"), null)
        .setNegativeButton(T("Fermer"), null)
        .show()
    dlg.getButton(android.content.DialogInterface.BUTTON_POSITIVE).setOnClickListener {
        if (change.visibility != View.VISIBLE) { dlg.dismiss(); return@setOnClickListener }
        when {
            !Auth.check(Store.accLogin, p0.text.toString()) -> p0.error = T("Mot de passe incorrect")
            p1.text.length < 6 -> p1.error = T("6 caractères minimum")
            p1.text.toString() != p2.text.toString() -> p2.error = T("Les mots de passe ne correspondent pas")
            else -> { Auth.setPassword(p1.text.toString()); dlg.dismiss(); toast(T("✅ Nouveau mot de passe enregistré")) }
        }
    }
    dlg.getButton(android.content.DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
        dlg.dismiss()
        Store.loggedIn = false
        recreate()
    }
}

// ======================================================================= CONNEXION EN LIGNE (Firebase)

/** Écran de connexion / création de compte en ligne. onDone(created) est appelé une fois connecté. */
fun MainActivity.cloudAuthScreen(startCreate: Boolean? = null, onDone: (Boolean) -> Unit): View {
    val creating = startCreate ?: Store.hasAccount   // ancien compte local : on propose de le créer en ligne
    val root = vbox(24)
    root.gravity = Gravity.CENTER_HORIZONTAL
    root.setBackgroundColor(C.BG)
    root.addView(label("HVN GESTION", 30f, C.ACCENT, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(24), 0, 0) })
    root.addView(label(T("Budget · Mobile Money · Entreprise · Trading"), 13f, C.MUTED).apply { gravity = Gravity.CENTER })

    val box = vbox()
    val tabs = hbox()
    tabs.addView(outlinedButton(T("Se connecter")) { setContentView(wrapInsets(cloudAuthScreen(false, onDone))) }
        .apply { if (!creating) setBackgroundColor(C.CARD2) }, lp(0, WRAP, 1f).apply { rightMargin = dp(6) })
    tabs.addView(outlinedButton(T("Créer un compte")) { setContentView(wrapInsets(cloudAuthScreen(true, onDone))) }
        .apply { if (creating) setBackgroundColor(C.CARD2) }, lp(0, WRAP, 1f))
    box.addView(tabs)
    box.addView(label(if (creating) T("👋 Créer mon compte") else T("👋 Se connecter"), 20f, C.TEXT, true).apply { setPadding(0, dp(10), 0, 0) })
    box.addView(label(if (creating) T("Votre compte en ligne garde vos données à l'abri et vous permet de les retrouver sur tous vos appareils.")
        else T("Connectez-vous avec votre e-mail ou numéro de téléphone."), 13f, C.MUTED).apply { setPadding(0, dp(4), 0, dp(8)) })
    if (creating && Store.hasAccount) box.addView(label(T("Nouveau : les comptes sont maintenant en ligne. Créez-le une fois (même e-mail ou numéro) : vos données de ce téléphone y seront envoyées."), 12f, C.GOLD))

    fun input(hint: String, type: Int, v: String = "") = EditText(this).apply { this.hint = hint; inputType = type; setSingleLine(); setText(v) }
    val name = input(T("Votre nom"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS, Store.profileName.ifEmpty { Store.accName })
    val login = input(T("E-mail ou numéro de téléphone"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, Store.accLogin)
    val pass = input(T("Mot de passe (6 caractères minimum)"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
    val pass2 = input(T("Confirmer le mot de passe"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
    if (creating) box.addView(name)
    box.addView(login); box.addView(pass)
    if (creating) box.addView(pass2)
    val go = MaterialButton(this).apply { text = if (creating) T("Créer mon compte") else T("Se connecter") }
    box.addView(go, lp().apply { topMargin = dp(16) })
    if (!creating) box.addView(textButton(T("Mot de passe oublié ?")) { cloudForgot(login.text.toString()) }.apply { setTextColor(C.ACCENT) },
        lp(WRAP, WRAP).apply { gravity = Gravity.CENTER_HORIZONTAL })
    else box.addView(label(T("Avec un numéro de téléphone, le mot de passe ne pourra pas être réinitialisé par e-mail : préférez votre e-mail si vous en avez un."), 11f, C.MUTED))
    root.addView(card(box), lp().apply { topMargin = dp(24) })

    go.setOnClickListener {
        when {
            creating && name.text.isBlank() -> { name.error = T("Entrez votre nom"); return@setOnClickListener }
            !Auth.isValidLogin(login.text.toString()) -> { login.error = T("E-mail ou numéro invalide"); return@setOnClickListener }
            pass.text.length < 6 -> { pass.error = T("6 caractères minimum"); return@setOnClickListener }
            creating && pass.text.toString() != pass2.text.toString() -> { pass2.error = T("Les mots de passe ne correspondent pas"); return@setOnClickListener }
        }
        go.isEnabled = false; go.text = T("Connexion…")
        val l = login.text.toString(); val p = pass.text.toString()
        Sync.background({ if (creating) Cloud.signUp(l, p) else Cloud.signIn(l, p) }) { r ->
            r.onSuccess {
                Store.sp.edit().remove("s_base").remove("s_dirty").apply()
                if (creating) { Store.profileName = name.text.toString().trim(); Store.save() }
                onDone(creating)
            }.onFailure { e ->
                go.isEnabled = true; go.text = if (creating) T("Créer mon compte") else T("Se connecter")
                toast(Cloud.errorText((e as? CloudError)?.code))
            }
        }
    }
    return scroll(root).apply { setBackgroundColor(C.BG) }
}

private fun MainActivity.cloudForgot(prefill: String) {
    val box = vbox(20)
    box.addView(label(T("Vous allez recevoir un e-mail avec un lien pour choisir un nouveau mot de passe."), 13f, C.MUTED))
    val mail = EditText(this).apply {
        hint = T("Votre e-mail"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        setText(if (prefill.contains("@")) prefill else "")
    }
    box.addView(mail)
    box.addView(label(T("Compte créé avec un numéro de téléphone : la réinitialisation par e-mail n'est pas possible."), 11f, C.MUTED))
    val dlg = MaterialAlertDialogBuilder(this)
        .setTitle(T("Mot de passe oublié"))
        .setView(box)
        .setPositiveButton(T("Envoyer le lien"), null)
        .setNegativeButton(T("Annuler"), null)
        .show()
    dlg.getButton(android.content.DialogInterface.BUTTON_POSITIVE).setOnClickListener {
        if (!mail.text.contains("@")) { mail.error = T("E-mail ou numéro invalide"); return@setOnClickListener }
        Sync.background({ Cloud.resetPassword(mail.text.toString()) }) { r ->
            r.onSuccess { dlg.dismiss(); toast(T("📧 E-mail envoyé. Pensez à regarder dans les spams.")) }
                .onFailure { e -> toast(Cloud.errorText((e as? CloudError)?.code)) }
        }
    }
}

/** « Mon compte » quand le compte est en ligne. */
fun MainActivity.cloudAccountDialog() {
    val box = vbox(20)
    box.addView(label("☁️ " + Store.profileName, 18f, C.TEXT, true))
    box.addView(label(Cloud.displayLogin(Cloud.email), 14f, C.MUTED))
    val st = label(Sync.statusText() + (if (Sync.lastOk > 0) " · " + java.text.SimpleDateFormat("HH:mm", L.locale).format(java.util.Date(Sync.lastOk)) else ""), 14f, C.ACCENT, true)
    box.addView(st.apply { setPadding(0, dp(10), 0, dp(4)) })
    box.addView(label(T("Vos données sont enregistrées dans votre compte en ligne et sur ce téléphone. Connectez-vous avec le même e-mail ou numéro sur un autre appareil pour les retrouver."), 12f, C.MUTED))
    box.addView(outlinedButton(T("Synchroniser maintenant")) { Sync.start { st.text = Sync.statusText() } }, lp().apply { topMargin = dp(10) })
    val p1 = EditText(this).apply { hint = T("Nouveau mot de passe"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
    val p2 = EditText(this).apply { hint = T("Confirmer le mot de passe"); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
    val change = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
    change.addView(p1); change.addView(p2)
    box.addView(textButton(T("🔒 Changer le mot de passe")) { change.visibility = View.VISIBLE }.apply { setTextColor(C.ACCENT) })
    box.addView(change)
    val dlg = MaterialAlertDialogBuilder(this)
        .setTitle(T("☁️ Compte en ligne"))
        .setView(scroll(box))
        .setPositiveButton(T("Enregistrer"), null)
        .setNeutralButton(T("Se déconnecter"), null)
        .setNegativeButton(T("Fermer"), null)
        .show()
    dlg.getButton(android.content.DialogInterface.BUTTON_POSITIVE).setOnClickListener {
        if (change.visibility != View.VISIBLE) { dlg.dismiss(); return@setOnClickListener }
        when {
            p1.text.length < 6 -> p1.error = T("6 caractères minimum")
            p1.text.toString() != p2.text.toString() -> p2.error = T("Les mots de passe ne correspondent pas")
            else -> Sync.background({ Cloud.changePassword(p1.text.toString()) }) { r ->
                r.onSuccess { dlg.dismiss(); toast(T("✅ Nouveau mot de passe enregistré")) }
                    .onFailure { e ->
                        val c = (e as? CloudError)?.code ?: ""
                        toast(if (c.contains("CREDENTIAL_TOO_OLD") || c.contains("TOKEN_EXPIRED"))
                            T("Par sécurité, déconnectez-vous puis reconnectez-vous avant de changer le mot de passe.") else Cloud.errorText(c))
                    }
            }
        }
    }
    dlg.getButton(android.content.DialogInterface.BUTTON_NEUTRAL).setOnClickListener { dlg.dismiss(); Sync.signOut(this) }
}

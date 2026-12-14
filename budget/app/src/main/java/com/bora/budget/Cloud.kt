package com.bora.budget

import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

/**
 * Compte en ligne et synchronisation (Firebase, par simples appels internet, comme la version web).
 * Identifiants PUBLICS du projet Firebase : ils ne sont pas secrets, la sécurité vient des règles Firestore.
 * Tant qu'ils sont vides, l'appli garde l'ancien compte enregistré sur le téléphone.
 */
object CloudConfig {
    const val API_KEY = "AIzaSyClYpEQZYm_2nZrr92KMlVHJnyxsyrWRvA"
    const val PROJECT_ID = "heaven-sarl"
    /** Passer à true une fois Authentication (e-mail) et Firestore (avec les règles) activés dans Firebase. */
    const val READY = false
}

class CloudError(val code: String) : Exception(code)

object Cloud {
    val enabled: Boolean get() = CloudConfig.READY && CloudConfig.API_KEY.isNotEmpty() && CloudConfig.PROJECT_ID.isNotEmpty()

    // ---------- Session (on reste connecté, même hors ligne)
    val signedIn: Boolean get() = enabled && uid.isNotEmpty()
    val uid: String get() = Store.sp.getString("c_uid", "") ?: ""
    val email: String get() = Store.sp.getString("c_email", "") ?: ""
    private fun keep(uid: String, email: String, idToken: String, refresh: String, expiresIn: Int) {
        Store.sp.edit().putString("c_uid", uid).putString("c_email", email).putString("c_id", idToken)
            .putString("c_refresh", refresh).putLong("c_exp", System.currentTimeMillis() + expiresIn * 1000L).apply()
    }
    fun clearSession() {
        Store.sp.edit().remove("c_uid").remove("c_email").remove("c_id").remove("c_refresh").remove("c_exp")
            .remove("s_base").remove("s_dirty").apply()
    }

    /** E-mail tel quel ; un numéro devient « 243XXXXXXXXX@tel.hvn-gestion.app » (même règle que la version web). */
    fun loginToEmail(login: String): String {
        val t = login.trim()
        return if (t.contains("@")) t.lowercase() else "243" + t.filter { it.isDigit() }.takeLast(9) + "@tel.hvn-gestion.app"
    }
    fun isPhone(email: String) = email.endsWith("@tel.hvn-gestion.app")
    fun displayLogin(email: String) = if (isPhone(email)) "+" + email.substringBefore("@") else email

    fun errorText(code: String?): String {
        val c = code ?: ""
        return when {
            c.startsWith("EMAIL_EXISTS") -> T("Un compte existe déjà avec cet e-mail ou ce numéro. Connectez-vous.")
            Regex("INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND").containsMatchIn(c) -> T("E-mail/numéro ou mot de passe incorrect")
            c.startsWith("WEAK_PASSWORD") -> T("6 caractères minimum")
            c.startsWith("INVALID_EMAIL") -> T("E-mail ou numéro invalide")
            c.startsWith("TOO_MANY_ATTEMPTS") -> T("Trop d'essais. Réessayez dans quelques minutes.")
            c.startsWith("USER_DISABLED") -> T("Ce compte a été désactivé.")
            c.startsWith("OPERATION_NOT_ALLOWED") -> T("La connexion par e-mail n'est pas activée dans Firebase.")
            c == "NETWORK" -> T("Pas de connexion internet")
            else -> T("Erreur du service en ligne") + " ($c)"
        }
    }

    // ---------- Appels internet (à faire hors du fil principal)
    private class Resp(val code: Int, val body: JSONObject)

    private fun http(method: String, url: String, body: String?, contentType: String = "application/json", auth: String? = null): Resp {
        val c = try { URL(url).openConnection() as HttpURLConnection } catch (e: Exception) { throw CloudError("NETWORK") }
        try {
            c.connectTimeout = 12000; c.readTimeout = 15000
            // HttpURLConnection ne connaît pas PATCH : les API Google acceptent cet en-tête à la place.
            if (method == "PATCH") { c.requestMethod = "POST"; c.setRequestProperty("X-HTTP-Method-Override", "PATCH") }
            else c.requestMethod = method
            auth?.let { c.setRequestProperty("Authorization", "Bearer $it") }
            if (body != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", contentType)
                c.outputStream.use { it.write(body.toByteArray()) }
            }
            val code = c.responseCode
            val txt = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            return Resp(code, runCatching { JSONObject(txt) }.getOrDefault(JSONObject()))
        } catch (e: CloudError) { throw e }
        catch (e: Exception) { throw CloudError("NETWORK") }
        finally { c.disconnect() }
    }

    private fun errCode(r: Resp) = r.body.optJSONObject("error")?.let { it.optString("message").ifEmpty { it.optString("status") } } ?: "HTTP_${r.code}"

    private fun authCall(method: String, payload: JSONObject): JSONObject {
        val r = http("POST", "https://identitytoolkit.googleapis.com/v1/accounts:$method?key=${CloudConfig.API_KEY}", payload.toString())
        if (r.code !in 200..299) throw CloudError(errCode(r))
        return r.body
    }

    private fun keepFrom(j: JSONObject, fallbackUid: String = "", fallbackEmail: String = "") {
        keep(j.optString("localId", fallbackUid).ifEmpty { fallbackUid }, j.optString("email", fallbackEmail).ifEmpty { fallbackEmail },
            j.getString("idToken"), j.getString("refreshToken"), j.optString("expiresIn", "3600").toIntOrNull() ?: 3600)
    }

    fun signUp(login: String, password: String) =
        keepFrom(authCall("signUp", JSONObject().put("email", loginToEmail(login)).put("password", password).put("returnSecureToken", true)))

    fun signIn(login: String, password: String) =
        keepFrom(authCall("signInWithPassword", JSONObject().put("email", loginToEmail(login)).put("password", password).put("returnSecureToken", true)))

    fun resetPassword(mail: String) { authCall("sendOobCode", JSONObject().put("requestType", "PASSWORD_RESET").put("email", mail.trim().lowercase())) }

    fun changePassword(newPassword: String) =
        keepFrom(authCall("update", JSONObject().put("idToken", token()).put("password", newPassword).put("returnSecureToken", true)), uid, email)

    /** Jeton valide (renouvelé automatiquement toutes les heures). */
    fun token(): String {
        if (!signedIn) throw CloudError("SIGNED_OUT")
        val id = Store.sp.getString("c_id", "") ?: ""
        if (System.currentTimeMillis() < Store.sp.getLong("c_exp", 0) - 60000 && id.isNotEmpty()) return id
        val refresh = Store.sp.getString("c_refresh", "") ?: ""
        val r = http("POST", "https://securetoken.googleapis.com/v1/token?key=${CloudConfig.API_KEY}",
            "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refresh, "UTF-8"), "application/x-www-form-urlencoded")
        if (r.code !in 200..299) throw CloudError(errCode(r))
        keep(uid, email, r.body.getString("id_token"), r.body.getString("refresh_token"), r.body.optString("expires_in", "3600").toIntOrNull() ?: 3600)
        return r.body.getString("id_token")
    }

    private fun docUrl() = "https://firestore.googleapis.com/v1/projects/${CloudConfig.PROJECT_ID}/databases/(default)/documents/users/$uid"

    class Remote(val data: JSONObject, val updateTime: String)

    /** Données en ligne, ou null s'il n'y a encore rien en ligne. */
    fun pull(): Remote? {
        val r = http("GET", docUrl(), null, auth = token())
        if (r.code == 404) return null
        if (r.code !in 200..299) throw CloudError(errCode(r))
        val data = r.body.getJSONObject("fields").getJSONObject("data").getString("stringValue")
        return Remote(JSONObject(data), r.body.getString("updateTime"))
    }

    /** Envoie les données ; base = version en ligne connue (sinon le document ne doit pas encore exister). */
    fun push(json: String, base: String?): String {
        val pre = if (base.isNullOrEmpty()) "currentDocument.exists=false" else "currentDocument.updateTime=" + URLEncoder.encode(base, "UTF-8")
        val body = JSONObject().put("fields", JSONObject()
            .put("data", JSONObject().put("stringValue", json))
            .put("updatedAt", JSONObject().put("integerValue", System.currentTimeMillis().toString()))
            .put("app", JSONObject().put("stringValue", "android")))
        val r = http("PATCH", docUrl() + "?" + pre, body.toString(), auth = token())
        if (r.code == 409 || (r.code == 400 && r.body.optJSONObject("error")?.optString("status") == "FAILED_PRECONDITION")) throw CloudError("CONFLICT")
        if (r.code !in 200..299) throw CloudError(errCode(r))
        return r.body.getString("updateTime")
    }
}

// ======================================================================= SYNCHRONISATION

object Sync {
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    var activity: MainActivity? = null
    var applying = false
    private var busy = false
    var status = "idle"     // idle, pending, syncing, ok, offline, error
        private set
    var lastOk = 0L
        private set

    private var base: String?
        get() = Store.sp.getString("s_base", null)
        set(v) { Store.sp.edit().putString("s_base", v).apply() }
    private var dirty: Boolean
        get() = Store.sp.getBoolean("s_dirty", false)
        set(v) { Store.sp.edit().putBoolean("s_dirty", v).apply() }

    fun statusText(): String = when (status) {
        "ok" -> T("Synchronisé")
        "pending" -> T("Envoi en attente")
        "syncing" -> T("Synchronisation…")
        "offline" -> T("Hors ligne : envoi dès le retour d'internet")
        "error" -> T("Problème de synchronisation")
        else -> ""
    }

    private fun setStatus(s: String) {
        status = s
        if (s == "ok") lastOk = System.currentTimeMillis()
        activity?.showSyncStatus()
    }

    private val pushLater = Runnable { push() }

    /** Appelé après chaque enregistrement local. */
    fun changed() {
        if (!Cloud.signedIn || applying) return
        dirty = true
        setStatus("pending")
        main.removeCallbacks(pushLater)
        main.postDelayed(pushLater, 2500)
    }

    fun push(after: (() -> Unit)? = null) {
        if (!Cloud.signedIn || busy) { after?.invoke(); return }
        if (!dirty) { setStatus("ok"); after?.invoke(); return }
        busy = true
        setStatus("syncing")
        val json = Store.toJson().toString()
        val b = base
        io.execute {
            val result = runCatching { Cloud.push(json, b) }
            main.post {
                busy = false
                result.onSuccess { t -> base = t; dirty = false; setStatus("ok") }
                    .onFailure { e ->
                        val code = (e as? CloudError)?.code
                        if (code == "CONFLICT") start(true) else setStatus(if (code == "NETWORK") "offline" else "error")
                    }
                after?.invoke()
            }
        }
    }

    /** À l'ouverture et au retour sur l'appli : récupère la version en ligne et décide quoi garder. */
    fun start(conflict: Boolean = false, then: (() -> Unit)? = null) {
        if (!Cloud.signedIn || busy) { then?.invoke(); return }
        busy = true
        setStatus("syncing")
        io.execute {
            val result = runCatching { Cloud.pull() }
            main.post {
                busy = false
                result.onFailure { e ->
                    setStatus(if ((e as? CloudError)?.code == "NETWORK") "offline" else "error"); then?.invoke(); return@post
                }
                val remote = result.getOrNull()
                when {
                    remote == null -> { base = null; dirty = true; push(then) }
                    remote.updateTime == base -> if (dirty) push(then) else { setStatus("ok"); then?.invoke() }
                    !dirty || !localHasData() -> { apply(remote); then?.invoke() }
                    else -> { ask(remote, conflict); then?.invoke() }
                }
            }
        }
    }

    private fun localHasData() = Store.transactions.isNotEmpty() || Store.sales.isNotEmpty() || Store.tasks.isNotEmpty() || Store.visits.isNotEmpty()

    private fun ask(remote: Cloud.Remote, conflict: Boolean) {
        val a = activity ?: return
        com.google.android.material.dialog.MaterialAlertDialogBuilder(a)
            .setTitle(T("☁️ Quelles données garder ?"))
            .setMessage((if (conflict) T("Vos données ont été modifiées sur un autre appareil pendant que vous les modifiiez ici.")
                else T("Ce téléphone et votre compte en ligne contiennent des données différentes.")) + "\n\n" +
                T("« Celles en ligne » remplace les données de ce téléphone. « Celles de ce téléphone » remplace les données en ligne."))
            .setCancelable(false)
            .setPositiveButton(T("Celles en ligne")) { _, _ -> apply(remote) }
            .setNegativeButton(T("Celles de ce téléphone")) { _, _ -> base = remote.updateTime; dirty = true; push() }
            .show()
    }

    private fun apply(remote: Cloud.Remote) {
        applying = true
        val lang = Store.lang
        Store.fromJson(remote.data)
        if (!remote.data.has("lang")) Store.lang = lang
        Store.onboarded = true
        Store.save()
        applying = false
        base = remote.updateTime; dirty = false
        setStatus("ok")
        activity?.let { a ->
            val p = Palettes.get(Store.theme)
            if (C.ACCENT != p.accent) a.recreate() else a.refresh()
        }
    }

    /** Déconnexion : envoie ce qui reste, puis efface les données de ce téléphone. */
    fun signOut(a: MainActivity) {
        fun wipe() {
            main.removeCallbacks(pushLater)
            Cloud.clearSession()
            applying = true
            Store.fromJson(JSONObject())
            Store.onboarded = false
            Store.save()
            applying = false
            a.recreate()
        }
        push {
            if (dirty) com.google.android.material.dialog.MaterialAlertDialogBuilder(a)
                .setMessage(T("Certaines modifications ne sont pas encore en ligne (pas d'internet). Elles seront perdues si vous vous déconnectez maintenant."))
                .setPositiveButton(T("Se déconnecter")) { _, _ -> wipe() }
                .setNegativeButton(T("Annuler"), null).show()
            else wipe()
        }
    }

    /** Lance un appel en ligne en arrière-plan, puis revient sur l'écran. */
    fun <R> background(work: () -> R, done: (Result<R>) -> Unit) {
        io.execute { val r = runCatching(work); main.post { done(r) } }
    }
}

package com.maison.lampes

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Communication Wi-Fi avec l'ESP32 (requêtes HTTP sur le réseau local, sans Internet).
 * - Les requêtes passent toujours par le Wi-Fi, même si ce Wi-Fi n'a pas Internet
 *   (sinon Android les enverrait sur les données mobiles).
 * - Si l'adresse habituelle ne répond pas, on essaie le réseau propre de l'ESP32
 *   « BORA-Maison » (adresse 192.168.4.1).
 */
class EspLink(
    private val context: Context,
    private val onOk: (String) -> Unit,
    private val onError: (String) -> Unit,
    private val onLine: (String) -> Unit,
    /** Appelé quand l'ESP32 a été trouvé à une autre adresse (pour la mémoriser). */
    private val onAddressFound: (String) -> Unit = {},
) {
    companion object { const val AP_ADDRESS = "192.168.4.1" }

    var address: String = AP_ADDRESS

    /** Mode démo : pas d'ESP32, l'appli simule les lampes et l'alarme (pour tester sans matériel). */
    var demo = false
    private val demoLevels = IntArray(4)
    private var demoAlarm = false
    private val ui = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()

    fun refresh() = request("/etat")

    fun setLevel(lamp: Int, level: Int) = request("/set?l=$lamp&v=$level")

    fun alarm(on: Boolean) = request("/alarme?on=${if (on) 1 else 0}")

    @Suppress("DEPRECATION")
    private fun open(url: URL): HttpURLConnection {
        val cm = context.getSystemService(ConnectivityManager::class.java)
        val wifi = cm?.allNetworks?.firstOrNull {
            cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        }
        return (wifi?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
    }

    private fun get(base: String, path: String): String {
        val c = open(URL("http://$base$path"))
        c.connectTimeout = 3000
        c.readTimeout = 3000
        try {
            return c.inputStream.bufferedReader().use { it.readText() }
        } finally {
            c.disconnect()
        }
    }

    /** Répond comme le ferait l'ESP32 : "L1:75" … "A:1". */
    private fun demoAnswer(path: String): String {
        Regex("^/set\\?l=([1-4])&v=(\\d+)").find(path)?.let {
            demoLevels[it.groupValues[1].toInt() - 1] = it.groupValues[2].toInt().coerceIn(0, 100)
        }
        Regex("^/alarme\\?on=([01])").find(path)?.let { demoAlarm = it.groupValues[1] == "1" }
        return demoLevels.mapIndexed { i, v -> "L${i + 1}:$v" }.joinToString("\n") + "\nA:${if (demoAlarm) 1 else 0}\n"
    }

    private fun request(path: String) {
        if (demo) {
            val body = demoAnswer(path)
            ui.post {
                onOk("MODE DÉMO (sans ESP32)")
                body.lines().filter { it.isNotBlank() }.forEach(onLine)
            }
            return
        }
        val base = address.trim().removePrefix("http://").trimEnd('/')
        worker.execute {
            val (used, body) = try {
                base to get(base, path)
            } catch (e: Exception) {
                if (base == AP_ADDRESS) null to null
                else try { AP_ADDRESS to get(AP_ADDRESS, path) } catch (e2: Exception) { null to null }
            }
            ui.post {
                if (body == null) {
                    onError("ESP32 injoignable ($base)")
                } else {
                    if (used == AP_ADDRESS && base != AP_ADDRESS && address.trim() == base) {
                        address = AP_ADDRESS            // les prochaines commandes iront directement au bon endroit
                        onAddressFound(AP_ADDRESS)
                    }
                    onOk(if (used == AP_ADDRESS) "réseau BORA-Maison" else used!!)
                    body.lines().map { it.trim() }.filter { it.isNotEmpty() }.forEach(onLine)
                }
            }
        }
    }

    fun close() = worker.shutdownNow()
}

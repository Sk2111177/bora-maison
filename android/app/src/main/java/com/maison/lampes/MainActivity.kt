package com.maison.lampes

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.materialswitch.MaterialSwitch
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private val names = arrayOf("Salon", "Balcon", "Cuisine", "Chambre")
    private val withArticle = arrayOf("le salon", "le balcon", "la cuisine", "la chambre")
    private val levels = IntArray(4)                 // 0..100 (0 = éteint)
    private val lastOnLevel = IntArray(4) { 100 }    // niveau rétabli par "allumer"
    private var alarmOn = false

    private lateinit var txtStatus: TextView
    private lateinit var txtHeard: TextView
    private lateinit var btnConnect: Button
    private lateinit var btnAlarm: Button
    private lateinit var switchHandsFree: MaterialSwitch
    private val rows = mutableListOf<Row>()
    private val ui = Handler(Looper.getMainLooper())

    private class Row(val indicator: View, val seek: SeekBar, val percent: TextView)

    private val esp = EspLink(
        onOk = { addr -> txtStatus.text = "Connecté : $addr" },
        onError = { msg -> txtStatus.text = msg },
        onLine = ::onEspLine,
    )

    // ---------- Voix de BORA (synthèse vocale) ----------
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speaking = false

    // ---------- Mode mains libres ----------
    private var recognizer: SpeechRecognizer? = null
    private var handsFree = false
    private var listening = false
    private var resumed = false
    /** Après « BORA » tout seul, la phrase suivante est acceptée sans le nom, pendant 8 s. */
    private var awaitingUntil = 0L

    // ---------- Permissions ----------
    private var afterMicPermission: (() -> Unit)? = null
    private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) afterMicPermission?.invoke() else {
            toast("Permission micro refusée")
            switchHandsFree.isChecked = false
        }
    }

    // ---------- Bouton micro : fenêtre de reconnaissance Google ----------
    private val speech = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val results = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) ?: return@registerForActivityResult
        handleResults(results, requireWakeWord = false)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        txtStatus = findViewById(R.id.txtStatus)
        txtHeard = findViewById(R.id.txtHeard)
        btnConnect = findViewById(R.id.btnConnect)
        btnAlarm = findViewById(R.id.btnAlarm)
        switchHandsFree = findViewById(R.id.switchHandsFree)

        val container = findViewById<LinearLayout>(R.id.lampContainer)
        names.forEachIndexed { i, name ->
            val v = layoutInflater.inflate(R.layout.item_lamp, container, false)
            v.findViewById<TextView>(R.id.txtName).text = name
            val row = Row(v.findViewById(R.id.indicator), v.findViewById(R.id.seekBrightness), v.findViewById(R.id.txtPercent))
            v.findViewById<Button>(R.id.btnOn).setOnClickListener { setLevel(i, lastOnLevel[i]) }
            v.findViewById<Button>(R.id.btnOff).setOnClickListener { setLevel(i, 0) }
            row.seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(s: SeekBar, p: Int, fromUser: Boolean) {
                    if (fromUser) row.percent.text = "$p %"
                }
                override fun onStartTrackingTouch(s: SeekBar) {}
                override fun onStopTrackingTouch(s: SeekBar) = setLevel(i, s.progress)
            })
            rows += row
            container.addView(v)
            refresh(i)
        }

        val prefs = getSharedPreferences("config", MODE_PRIVATE)
        esp.address = prefs.getString("adresse", "192.168.1.50")!!
        btnConnect.setOnClickListener { askAddress() }
        findViewById<Button>(R.id.btnAllOn).setOnClickListener { execute(VoiceCommand.On(listOf(0, 1, 2, 3))) }
        findViewById<Button>(R.id.btnAllOff).setOnClickListener { execute(VoiceCommand.Off(listOf(0, 1, 2, 3))) }
        btnAlarm.setOnClickListener { execute(VoiceCommand.Alarm(!alarmOn)) }
        findViewById<View>(R.id.btnMic).setOnClickListener { withMic { startVoicePopup() } }

        switchHandsFree.setOnCheckedChangeListener { _, checked ->
            if (checked) withMic { setHandsFree(true) } else setHandsFree(false)
        }

        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                tts?.language = Locale.FRANCE
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onDone(id: String?) { ui.post { speaking = false; listenIfNeeded() } }
                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String?) { ui.post { speaking = false; listenIfNeeded() } }
                })
                ttsReady = true
            }
        }
    }

    private fun withMic(action: () -> Unit) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) action()
        else { afterMicPermission = action; micPermission.launch(Manifest.permission.RECORD_AUDIO) }
    }

    // ---------- Adresse de l'ESP32 ----------
    private fun askAddress() {
        val input = EditText(this).apply {
            setText(esp.address)
            hint = "192.168.1.50 ou lampes.local"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        AlertDialog.Builder(this)
            .setTitle("Adresse de l'ESP32")
            .setMessage("L'adresse IP s'affiche dans le Moniteur série de l'ESP32 au démarrage.")
            .setView(input)
            .setPositiveButton("OK") { _, _ ->
                esp.address = input.text.toString().trim()
                getSharedPreferences("config", MODE_PRIVATE).edit().putString("adresse", esp.address).apply()
                txtStatus.text = "Connexion…"
                esp.refresh()
            }
            .setNegativeButton("Annuler", null)
            .show()
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        esp.refresh()   // synchronise l'affichage avec l'état réel
        listenIfNeeded()
    }

    override fun onPause() {
        resumed = false
        stopListening()
        super.onPause()
    }

    // ---------- Bouton micro ----------
    private fun startVoicePopup() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR")
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            putExtra(RecognizerIntent.EXTRA_PROMPT, "BORA vous écoute…")
        }
        try {
            speech.launch(intent)
        } catch (e: ActivityNotFoundException) {
            toast("Installez/activez l'application Google pour la reconnaissance vocale")
        }
    }

    // ---------- Mode mains libres : écoute continue, réagit à « BORA » ----------
    private fun setHandsFree(on: Boolean) {
        handsFree = on
        if (on) {
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                toast("Reconnaissance vocale indisponible (installez l'application Google)")
                switchHandsFree.isChecked = false
                handsFree = false
                return
            }
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            txtHeard.text = "Mains libres : dites « BORA, allume le salon »"
            listenIfNeeded()
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            stopListening()
            recognizer?.destroy(); recognizer = null
            txtHeard.text = "Mains libres désactivé"
        }
    }

    private fun listenIfNeeded() {
        if (!handsFree || !resumed || speaking || listening) return
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(this).also {
            it.setRecognitionListener(listener)
            recognizer = it
        }
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR")
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
        }
        listening = true
        r.startListening(intent)
    }

    private fun stopListening() {
        listening = false
        recognizer?.cancel()
    }

    private fun restartSoon(delayMs: Long = 300) {
        listening = false
        ui.postDelayed({ listenIfNeeded() }, delayMs)
    }

    private val listener = object : RecognitionListener {
        override fun onResults(results: Bundle?) {
            listening = false
            val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
            if (list.isNotEmpty()) handleResults(list, requireWakeWord = true)
            restartSoon()
        }
        override fun onError(error: Int) {
            // Silence / rien compris : on relance simplement l'écoute
            val delay = if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ||
                error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_SERVER) 2000L else 300L
            if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) recognizer?.cancel()
            restartSoon(delay)
        }
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onPartialResults(partialResults: Bundle?) {}
        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    // ---------- Traitement d'une phrase ----------
    private fun handleResults(results: List<String>, requireWakeWord: Boolean) {
        val first = results.first()
        val awaiting = SystemClock.elapsedRealtime() < awaitingUntil
        val woken = results.any { VoiceParser.hasWakeWord(it) }

        // En mains libres, on ignore les conversations qui ne s'adressent pas à BORA
        if (requireWakeWord && !woken && !awaiting) return

        // « BORA » tout seul -> BORA répond « Oui ? » et attend l'ordre
        if (results.any { VoiceParser.isOnlyWakeWord(it) }) {
            txtHeard.text = "« $first »"
            awaitingUntil = SystemClock.elapsedRealtime() + 8000
            say("Oui ?")
            return
        }

        val match = results.asSequence().map { it to VoiceParser.parse(it) }.firstOrNull { it.second != null }
        if (match == null) {
            txtHeard.text = "« $first » — commande non comprise"
            say("Désolé, je n'ai pas compris.")
            return
        }
        awaitingUntil = 0
        txtHeard.text = "« ${match.first} »"
        val cmd = match.second!!
        execute(cmd)
        say(reply(cmd))
    }

    private fun say(text: String) {
        if (!ttsReady) return
        speaking = true
        stopListening()   // BORA ne doit pas s'écouter parler
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "bora")
    }

    private fun lampsText(lamps: List<Int>): String = when {
        lamps.size == 4 -> "toutes les lampes"
        lamps.size == 1 -> withArticle[lamps[0]]
        else -> lamps.dropLast(1).joinToString(", ") { withArticle[it] } + " et " + withArticle[lamps.last()]
    }

    private fun reply(cmd: VoiceCommand): String = when (cmd) {
        is VoiceCommand.On -> "J'allume ${lampsText(cmd.lamps)}."
        is VoiceCommand.Off -> "J'éteins ${lampsText(cmd.lamps)}."
        is VoiceCommand.SetLevel -> "${lampsText(cmd.lamps).replaceFirstChar { it.uppercase() }} à ${cmd.level} pour cent."
        is VoiceCommand.Change ->
            (if (cmd.delta < 0) "Je baisse " else "J'augmente ") + "la lumière : ${lampsText(cmd.lamps)}."
        is VoiceCommand.Alarm -> if (cmd.on) "Alarme déclenchée !" else "Alarme arrêtée."
    }

    // ---------- Logique des lampes et de l'alarme ----------
    private fun execute(cmd: VoiceCommand) {
        when (cmd) {
            is VoiceCommand.Alarm -> { esp.alarm(cmd.on); setAlarmUi(cmd.on) }
            is VoiceCommand.On -> cmd.lamps.forEach { setLevel(it, lastOnLevel[it]) }
            is VoiceCommand.Off -> cmd.lamps.forEach { setLevel(it, 0) }
            is VoiceCommand.SetLevel -> cmd.lamps.forEach { setLevel(it, cmd.level) }
            is VoiceCommand.Change -> cmd.lamps.forEach { i ->
                // en baissant, on ne descend pas sous 10 % (pour éteindre, dire « éteins »)
                val min = if (cmd.delta < 0 && levels[i] > 0) 10 else 0
                setLevel(i, (levels[i] + cmd.delta).coerceIn(min, 100))
            }
        }
    }

    private fun setLevel(i: Int, level: Int) {
        val l = level.coerceIn(0, 100)
        esp.setLevel(i + 1, l)
        levels[i] = l
        if (l > 0) lastOnLevel[i] = l
        refresh(i)
    }

    private fun setAlarmUi(on: Boolean) {
        alarmOn = on
        btnAlarm.text = if (on) "🔕 Arrêter l'alarme" else "🔔 Faire sonner l'alarme"
    }

    /** Réponses de l'ESP32 : "L1:75" (lampe 1 à 75 %) et "A:1" (alarme en marche). */
    private fun onEspLine(line: String) {
        Regex("^A:([01])$").find(line)?.let { setAlarmUi(it.groupValues[1] == "1"); return }
        val m = Regex("^L([1-4]):(\\d{1,3})$").find(line) ?: return
        val i = m.groupValues[1].toInt() - 1
        val l = m.groupValues[2].toInt().coerceIn(0, 100)
        levels[i] = l
        if (l > 0) lastOnLevel[i] = l
        refresh(i)
    }

    private fun refresh(i: Int) {
        val r = rows.getOrNull(i) ?: return
        r.seek.progress = levels[i]
        r.percent.text = "${levels[i]} %"
        val l = levels[i]
        r.indicator.setBackgroundColor(
            if (l == 0) Color.parseColor("#9E9E9E")
            else Color.rgb(255, 160 + l * 95 / 200, (l * 1.2).toInt().coerceAtMost(120))
        )
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    override fun onDestroy() {
        recognizer?.destroy()
        tts?.shutdown()
        esp.close()
        super.onDestroy()
    }
}

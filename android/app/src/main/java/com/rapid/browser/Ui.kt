package com.rapid.browser

import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.zIndex
import kotlin.math.roundToInt
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebExtension

/** A link or picture that was pressed for long. */
class Held(val link: String, val src: String, val type: Int, val text: String)
class Say(val text: String, val action: String, val run: () -> Unit)
class PinAsk(val why: String, val then: () -> Unit)

/** What is on the screen now. */
object Ui {
    var activity: MainActivity? = null
    var visible = false
    var pip by mutableStateOf(false)
    var videoShape by mutableStateOf<Pair<Int, Int>?>(null)
    /** Pages opened on top of the browser, the last one in front. */
    val pages = mutableStateListOf<String>()
    var sheet by mutableStateOf("")
    var typing by mutableStateOf(false)
    var finding by mutableStateOf(false)
    var privateOpen by mutableStateOf(false)
    var look by mutableStateOf<Look?>(null)
    var held by mutableStateOf<Held?>(null)
    var asks = mutableStateListOf<Ask>(); private set
    var pinAsk by mutableStateOf<PinAsk?>(null)
    var says by mutableStateOf<Say?>(null)
    var popup by mutableStateOf<Pair<WebExtension, GeckoSession>?>(null)

    fun go(p: String) { onMain { sheet = ""; typing = false; look = null; pages.remove(p); pages.add(p) } }
    fun home() { pages.clear(); sheet = ""; typing = false; look = null }
    fun ask(a: Ask) = onMain { asks.add(a) }
    fun say(text: String, action: String = "", run: () -> Unit = {}) = onMain { says = Say(text, action, run) }
    /** Runs [then] after the PIN was given in the last few minutes, or asks for it, or for a new one. */
    fun pin(why: String, then: () -> Unit) { if (Vault.hasPin && Vault.unlocked) then() else pinAsk = PinAsk(why, then) }
    fun system(p: List<String>, f: (Boolean) -> Unit) = activity?.ask(p, f) ?: f(p.all { Permissions.has(it) })
    fun files(types: List<String>, many: Boolean, camera: Boolean, f: (List<Uri>) -> Unit) = activity?.files(types, many, camera, f) ?: f(emptyList())
    fun showExtension(x: WebExtension, s: GeckoSession) { onMain { popup = x to s } }
}

// ---- Colours. Teal and amber come from the logo.
class Paint(val ground: Color, val card: Color, val field: Color, val text: Color, val dim: Color, val line: Color, val accent: Color, val onAccent: Color, val warm: Color, val bad: Color, val good: Color)
private val LIGHT = Paint(Color(0xFFF7F9FA), Color.White, Color(0xFFE9EEF1), Color(0xFF17212A), Color(0xFF56636E), Color(0xFFDFE5E9), Color(0xFF0B7285), Color.White, Color(0xFFB36A00), Color(0xFFC0392B), Color(0xFF2B7A3E))
private val DARK = Paint(Color(0xFF14181B), Color(0xFF1D2327), Color(0xFF283036), Color(0xFFE6EAED), Color(0xFFA2ADB6), Color(0xFF2E373D), Color(0xFF5CC3D6), Color(0xFF06242B), Color(0xFFFFB648), Color(0xFFFF8A7A), Color(0xFF7FD08F))
private val PRIVATE = Paint(Color(0xFF1C1727), Color(0xFF272034), Color(0xFF332A44), Color(0xFFECE8F3), Color(0xFFB3A9C4), Color(0xFF3A304D), Color(0xFFB79CFF), Color(0xFF1D1033), Color(0xFFFFB648), Color(0xFFFF8A7A), Color(0xFF7FD08F))
val paintNow = androidx.compose.runtime.staticCompositionLocalOf { LIGHT }
val P: Paint @Composable get() = paintNow.current

@Composable fun Theme(private: Boolean, f: @Composable () -> Unit) {
    val dark = private || when (Prefs.theme) { "light" -> false; "dark" -> true; else -> androidx.compose.foundation.isSystemInDarkTheme() }
    val p = if (private) PRIVATE else if (dark) DARK else LIGHT
    val c = (if (dark) darkColorScheme() else lightColorScheme()).copy(primary = p.accent, onPrimary = p.onAccent, secondary = p.accent, background = p.ground, onBackground = p.text, surface = p.card, onSurface = p.text, onSurfaceVariant = p.dim, surfaceVariant = p.field, outline = p.dim, outlineVariant = p.line, surfaceContainer = p.card, surfaceContainerLow = p.card, surfaceContainerHigh = p.card, surfaceContainerHighest = p.field, error = p.bad, secondaryContainer = p.field, onSecondaryContainer = p.text, primaryContainer = p.field, onPrimaryContainer = p.text)
    val a = Ui.activity
    LaunchedEffect(dark, a) { a?.window?.let { w -> androidx.core.view.WindowCompat.getInsetsController(w, w.decorView).apply { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark } } }
    androidx.compose.runtime.CompositionLocalProvider(paintNow provides p) { MaterialTheme(colorScheme = c, content = f) }
}

// ---- Icons
private val drawn = HashMap<String, ImageVector>()
fun iconOf(n: String) = drawn.getOrPut(n) { ImageVector.Builder(n, 24.dp, 24.dp, 24f, 24f).addPath(PathParser().parsePathString(ICONS[n] ?: ICONS.getValue("info")).toNodes(), stroke = SolidColor(Color.Black), strokeLineWidth = 1.7f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build() }
@Composable fun Ico(n: String, size: Dp = 22.dp, tint: Color = P.text) = Icon(iconOf(n), null, Modifier.size(size), tint)
/** A button that is only an icon; the label is read aloud. */
@Composable fun Tap(icon: String, label: String, modifier: Modifier = Modifier, size: Dp = 22.dp, tint: Color = P.text, enabled: Boolean = true, hold: (() -> Unit)? = null, run: () -> Unit) =
    Box(modifier.size(46.dp).clip(CircleShape).combinedClickable(enabled = enabled, role = Role.Button, onLongClick = hold, onClick = run).semantics { contentDescription = label }, Alignment.Center) { Ico(icon, size, if (enabled) tint else tint.copy(alpha = .35f)) }

/** A site's icon from an earlier visit, or its first letter. */
@Composable fun Mark(host: String, size: Dp = 24.dp) {
    val b = Store.icons[host]
    if (b == null) androidx.compose.runtime.LaunchedEffect(host) { Icons.want(host) }
    if (b != null) Image(b.asImageBitmap(), null, Modifier.size(size).clip(RoundedCornerShape(size / 5)).then(if (P.ground.luminance() < .5f) Modifier.background(Color(0xFFF1F3F4)).padding(size / 14) else Modifier))
    else Box(Modifier.size(size).clip(RoundedCornerShape(size / 4)).background(P.field), Alignment.Center) { Text((host.firstOrNull() ?: 'R').uppercase(), color = P.accent, fontSize = (size.value * .5f).sp, fontWeight = FontWeight.SemiBold) }
}

// ---- Rows used by every list and setting
/** Hold and drag up or down to move an entry in a list. `moved` gets how many entries it went by. */
@Composable fun Modifier.holdToMove(key: Any, moved: (Int) -> Unit): Modifier {
    var y by remember(key) { mutableFloatStateOf(0f) }; var on by remember(key) { mutableStateOf(false) }; val go by rememberUpdatedState(moved); val touch = LocalHapticFeedback.current
    return zIndex(if (on) 1f else 0f).graphicsLayer { translationY = y }.then(if (on) Modifier.background(P.field) else Modifier).pointerInput(key) {
        detectDragGesturesAfterLongPress({ on = true; touch.performHapticFeedback(HapticFeedbackType.LongPress) }, { val n = (y / size.height).roundToInt(); y = 0f; on = false; if (n != 0) go(n) }, { y = 0f; on = false }) { c, d -> c.consume(); y += d.y }
    }
}
@Composable fun Line(icon: String = "", title: String, sub: String = "", modifier: Modifier = Modifier, tint: Color = P.dim, lines: Int = 1, mark: String? = null, hold: (() -> Unit)? = null, run: (() -> Unit)? = null, end: @Composable RowScope.() -> Unit = {}) =
    Row((if (run != null) modifier.combinedClickable(role = Role.Button, onLongClick = hold, onClick = run) else modifier).fillMaxWidth().heightIn(min = 54.dp).padding(horizontal = 18.dp, vertical = 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        if (mark != null) Mark(mark) else if (icon.isNotEmpty()) Ico(icon, tint = tint)
        Column(Modifier.weight(1f)) {
            Text(title, color = P.text, fontSize = 15.sp, maxLines = maxOf(1, lines), overflow = TextOverflow.Ellipsis)
            if (sub.isNotEmpty()) Text(sub, color = P.dim, fontSize = 13.sp, lineHeight = 17.sp, maxLines = if (lines > 1) 4 else if (run == null || lines == 0) 5 else 2, overflow = TextOverflow.Ellipsis)
        }
        end()
    }
@Composable fun Flip(icon: String, title: String, sub: String, on: Boolean, set: (Boolean) -> Unit) = Line(icon, title, sub, lines = 2, run = { set(!on) }) { Switch(on, { set(it) }) }
@Composable fun Head(t: String) = Text(t, Modifier.padding(start = 18.dp, top = 20.dp, bottom = 4.dp), color = P.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
@Composable fun Solid(text: String, modifier: Modifier = Modifier, icon: String = "", quiet: Boolean = false, enabled: Boolean = true, run: () -> Unit) =
    Row(modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(12.dp)).background((if (quiet) P.field else P.accent).copy(alpha = if (enabled) 1f else .4f)).clickable(enabled, role = Role.Button, onClick = run).padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        val c = if (quiet) P.text else P.onAccent
        if (icon.isNotEmpty()) Ico(icon, 18.dp, c); Text(text, color = c, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
@Composable fun Empty(icon: String, title: String, text: String) = Column(Modifier.fillMaxSize().padding(36.dp), Arrangement.Center, Alignment.CenterHorizontally) { Ico(icon, 40.dp, P.dim); Text(title, Modifier.padding(top = 14.dp), color = P.text, fontSize = 17.sp, fontWeight = FontWeight.Medium); Text(text, Modifier.padding(top = 4.dp), color = P.dim, fontSize = 14.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center) }

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Sheet(close: () -> Unit, f: @Composable ColumnScope.() -> Unit) = ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(true), containerColor = P.card, contentColor = P.text) { Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 14.dp), content = f) }

// ---- Questions
@Composable fun Questions() {
    Ui.asks.firstOrNull()?.let { a -> androidx.compose.runtime.key(a) { Question(a) } }
    Ui.pinAsk?.let { p -> androidx.compose.runtime.key(p) { PinBox(p) } }
}
@Composable private fun Question(a: Ask) {
    val texts = remember { mutableStateListOf<String>().apply { addAll(a.fields.map { it.value }) } }
    val picked = remember { mutableStateListOf<String>().apply { addAll(a.choices.filter { it.on }.map { it.id }) } }
    fun end(f: () -> Unit) { Ui.asks.remove(a); f() }
    AlertDialog(onDismissRequest = { end(a.dismiss) }, containerColor = P.card,
        icon = if (a.icon.isEmpty()) null else ({ Ico(a.icon, 26.dp, P.accent) }),
        title = { Text(a.title, fontSize = 18.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                if (a.text.isNotEmpty()) Text(a.text, color = P.dim, fontSize = 14.sp, lineHeight = 20.sp)
                a.fields.forEachIndexed { n, f -> OutlinedTextField(texts[n], { texts[n] = it }, Modifier.fillMaxWidth().padding(top = 10.dp), label = if (f.label.isEmpty()) null else ({ Text(f.label) }), singleLine = true, visualTransformation = if (f.secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None, keyboardOptions = KeyboardOptions(keyboardType = if (f.secret) KeyboardType.Password else if (f.digits) KeyboardType.Number else KeyboardType.Text)) }
                a.choices.forEach { c ->
                    if (c.header) Text(c.label, Modifier.padding(top = 10.dp), color = P.accent, fontSize = 13.sp)
                    else Row(Modifier.fillMaxWidth().heightIn(min = 46.dp).clickable(c.enabled) { if (a.many) { if (!picked.remove(c.id)) picked.add(c.id) } else { end { a.done(Ask.Answer(texts, listOf(c.id))) } } }, verticalAlignment = Alignment.CenterVertically) {
                        if (a.many) Checkbox(c.id in picked, null) else RadioButton(c.id in picked, null)
                        Text(c.label, Modifier.padding(start = 10.dp), color = if (c.enabled) P.text else P.dim, fontSize = 15.sp)
                    }
                }
            }
        },
        confirmButton = { if (a.choices.isEmpty() || a.many) TextButton({ end { a.done(Ask.Answer(texts.toList(), picked.toList())) } }) { Text(a.yes, fontWeight = FontWeight.SemiBold) } },
        dismissButton = { if (a.noText.isNotEmpty()) TextButton({ end(a.no) }) { Text(a.noText) } })
}

@Composable private fun PinBox(p: PinAsk) {
    var one by remember { mutableStateOf("") }; var two by remember { mutableStateOf("") }; var wrong by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    val new = remember { !Vault.hasPin }
    fun end(ok: Boolean) { Ui.pinAsk = null; if (ok) p.then() }
    LaunchedEffect(Unit) { if (!new && Prefs.finger) Ui.activity?.finger(p.why) { Vault.opened(); end(true) } }
    fun go() {
        if (busy) return
        if (new) {
            if (one.length < 4) { wrong = "Use 4 to 12 digits."; return }
            if (one != two) { wrong = "The two PINs are not the same."; return }
        }
        busy = true
        background { val r = if (new) null.also { val c = Vault.setPin(one); onMain { code = c } } else Vault.tryPin(one); onMain { busy = false; if (r != null) { wrong = r; one = "" } else if (!new) end(true) } }
    }
    AlertDialog(onDismissRequest = { if (code.isEmpty()) end(false) }, containerColor = P.card, icon = { Ico("lock", 26.dp, P.accent) },
        title = { Text(if (code.isNotEmpty()) "Write this code down" else p.why, fontSize = 18.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column {
                if (code.isNotEmpty()) { Text("If you forget the PIN, this is the only way in. It is not shown again.", color = P.dim, fontSize = 14.sp); Text(code, Modifier.padding(top = 14.dp), color = P.text, fontSize = 19.sp, fontWeight = FontWeight.SemiBold) }
                else {
                    val keys = KeyboardOptions(keyboardType = KeyboardType.NumberPassword)
                    OutlinedTextField(one, { one = it.take(24); wrong = "" }, Modifier.fillMaxWidth(), label = { Text(if (new) "New PIN, 4 to 12 digits" else "PIN") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), keyboardOptions = keys)
                    if (new) OutlinedTextField(two, { two = it.take(24); wrong = "" }, Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("The same PIN again") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), keyboardOptions = keys)
                    if (wrong.isNotEmpty()) Text(wrong, Modifier.padding(top = 8.dp), color = P.bad, fontSize = 13.sp)
                    if (!new) TextButton({ Ui.ask(Ask("Recovery code", "Type the code you wrote down.", fields = listOf(Ask.Field("Code"))) { a -> background { val r = Vault.tryPin(a.texts[0]); onMain { if (r == null) end(true) else wrong = r } } }) }) { Text("Forgot the PIN") }
                }
            }
        },
        confirmButton = { TextButton({ if (code.isNotEmpty()) end(true) else go() }, enabled = !busy) { Text(if (code.isNotEmpty()) "I wrote it down" else "Continue", fontWeight = FontWeight.SemiBold) } },
        dismissButton = { if (code.isEmpty()) TextButton({ end(false) }) { Text("Cancel") } })
}

/** The note at the top right when a new version is downloaded: install now, later, or close. */
@Composable fun UpdateNote() {
    val v = Updater.ready ?: return
    if (Updater.dismissed) return
    Row(Modifier.padding(10.dp).widthIn(max = 380.dp).clip(RoundedCornerShape(12.dp)).background(P.card).padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f, fill = false).padding(vertical = 8.dp)) {
            Text("Rapid $v is ready", color = P.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text("Install the new version now?", color = P.dim, fontSize = 13.sp)
        }
        TextButton({ Updater.install() }) { Text("Install", color = P.accent, fontWeight = FontWeight.SemiBold) }
        TextButton({ Updater.dismissed = true }) { Text("Later", color = P.dim) }
    }
}

@Composable fun Notice() {
    val s = Ui.says ?: return
    LaunchedEffect(s) { kotlinx.coroutines.delay(if (s.action.isEmpty()) 2600 else 4500); if (Ui.says === s) Ui.says = null }
    Row(Modifier.padding(14.dp).widthIn(max = 520.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color(0xFF263038)).padding(start = 16.dp, end = 8.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(s.text, Modifier.weight(1f).padding(vertical = 10.dp), color = Color.White, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (s.action.isNotEmpty()) TextButton({ Ui.says = null; s.run() }) { Text(s.action, color = Color(0xFF7FD6E6), fontWeight = FontWeight.SemiBold) } else Spacer(Modifier.width(8.dp))
    }
}

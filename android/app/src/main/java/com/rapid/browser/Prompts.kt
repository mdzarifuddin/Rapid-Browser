package com.rapid.browser

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Intent
import android.net.Uri
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.PromptDelegate
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse
import org.mozilla.geckoview.SlowScriptResponse

/** A question on the screen. [fields] are text boxes; [choices] are a list to pick from. */
class Ask(
    val title: String, val text: String = "", val yes: String = "OK", val noText: String = "Cancel", val icon: String = "",
    val fields: List<Field> = emptyList(), val choices: List<Choice> = emptyList(), val many: Boolean = false,
    val no: () -> Unit = {}, val dismiss: () -> Unit = no, val done: (Answer) -> Unit = {},
) {
    class Field(val label: String, val value: String = "", val secret: Boolean = false, val digits: Boolean = false)
    class Choice(val label: String, val id: String, val on: Boolean = false, val enabled: Boolean = true, val header: Boolean = false)
    class Answer(val texts: List<String>, val picked: List<String>)
}

/** Questions a page asks: messages, sign-in boxes, lists, dates and files. */
class Prompts(private val tab: Tab) : PromptDelegate {
    private fun ask(p: PromptDelegate.BasePrompt, make: (GeckoResult<PromptResponse>) -> Ask): GeckoResult<PromptResponse> { val r = GeckoResult<PromptResponse>(); Ui.ask(make(r)); return r }
    private val from get() = "${tab.host} says"

    override fun onAlertPrompt(session: GeckoSession, p: PromptDelegate.AlertPrompt) = ask(p) { r -> Ask(from, p.message.orEmpty(), noText = "", no = { r.complete(p.dismiss()) }) { r.complete(p.dismiss()) } }
    override fun onButtonPrompt(session: GeckoSession, p: PromptDelegate.ButtonPrompt) = ask(p) { r -> Ask(from, p.message.orEmpty(), dismiss = { r.complete(p.dismiss()) }, no = { r.complete(p.confirm(PromptDelegate.ButtonPrompt.Type.NEGATIVE)) }) { r.complete(p.confirm(PromptDelegate.ButtonPrompt.Type.POSITIVE)) } }
    override fun onTextPrompt(session: GeckoSession, p: PromptDelegate.TextPrompt) = ask(p) { r -> Ask(from, p.message.orEmpty(), fields = listOf(Ask.Field("", p.defaultValue.orEmpty())), no = { r.complete(p.dismiss()) }) { r.complete(p.confirm(it.texts[0])) } }
    override fun onAuthPrompt(session: GeckoSession, p: PromptDelegate.AuthPrompt) = ask(p) { r ->
        val only = p.authOptions.flags and PromptDelegate.AuthPrompt.AuthOptions.Flags.ONLY_PASSWORD != 0
        Ask("Sign in to ${shortHost(p.authOptions.uri.orEmpty()).ifEmpty { tab.host }}", p.message.orEmpty(), yes = "Sign in", icon = "key", fields = listOfNotNull(if (only) null else Ask.Field("User name", p.authOptions.username.orEmpty()), Ask.Field("Password", secret = true)), no = { r.complete(p.dismiss()) }) { r.complete(if (only) p.confirm(it.texts[0]) else p.confirm(it.texts[0], it.texts[1])) }
    }
    override fun onBeforeUnloadPrompt(session: GeckoSession, p: PromptDelegate.BeforeUnloadPrompt) = ask(p) { r -> Ask("Leave this page?", "What you typed may be lost.", yes = "Leave", noText = "Stay", no = { r.complete(p.confirm(AllowOrDeny.DENY)) }) { r.complete(p.confirm(AllowOrDeny.ALLOW)) } }
    override fun onRepostConfirmPrompt(session: GeckoSession, p: PromptDelegate.RepostConfirmPrompt) = ask(p) { r -> Ask("Send again?", "This page was made from what you sent. Reloading sends it once more.", yes = "Send again", no = { r.complete(p.confirm(AllowOrDeny.DENY)) }) { r.complete(p.confirm(AllowOrDeny.ALLOW)) } }
    override fun onPopupPrompt(session: GeckoSession, p: PromptDelegate.PopupPrompt): GeckoResult<PromptResponse> { Ui.say("A pop-up was blocked", "Open") { p.targetUri?.let { Tabs.open(it, tab.isPrivate) } }; return GeckoResult.fromValue(p.confirm(AllowOrDeny.DENY)) }
    override fun onRedirectPrompt(session: GeckoSession, p: PromptDelegate.RedirectPrompt): GeckoResult<PromptResponse> = GeckoResult.fromValue(p.confirm(AllowOrDeny.DENY))
    override fun onChoicePrompt(session: GeckoSession, p: PromptDelegate.ChoicePrompt) = ask(p) { r ->
        val many = p.type == PromptDelegate.ChoicePrompt.Type.MULTIPLE
        val all = p.choices.flatMap { c -> c.items?.let { listOf(Ask.Choice(c.label, c.id, header = true)) + it.map { x -> Ask.Choice(x.label, x.id, x.selected, !x.disabled) } } ?: listOf(Ask.Choice(c.label, c.id, c.selected, !c.disabled && !c.separator)) }
        Ask(p.title.orEmpty().ifEmpty { "Choose" }, p.message.orEmpty(), yes = "Done", choices = all, many = many, no = { r.complete(p.dismiss()) }) { a -> r.complete(if (many) p.confirm(a.picked.toTypedArray()) else a.picked.firstOrNull()?.let { p.confirm(it) } ?: p.dismiss()) }
    }
    override fun onColorPrompt(session: GeckoSession, p: PromptDelegate.ColorPrompt) = ask(p) { r -> Ask("Choose a colour", "Type it as #RRGGBB.", fields = listOf(Ask.Field("Colour", p.defaultValue.orEmpty())), no = { r.complete(p.dismiss()) }) { a -> r.complete(if (Regex("^#[0-9a-fA-F]{6}$").matches(a.texts[0])) p.confirm(a.texts[0]) else p.dismiss()) } }
    override fun onDateTimePrompt(session: GeckoSession, p: PromptDelegate.DateTimePrompt): GeckoResult<PromptResponse>? {
        val a = Ui.activity ?: return null; val r = GeckoResult<PromptResponse>(); val now = java.util.Calendar.getInstance()
        val had = Regex("\\d+").findAll(p.defaultValue.orEmpty()).map { it.value.toInt() }.toList(); var ended = false
        fun end(v: String?) { if (!ended) { ended = true; r.complete(if (v == null) p.dismiss() else p.confirm(v)) } }
        fun time(f: (String) -> Unit) = TimePickerDialog(a, { _, h, m -> f("%02d:%02d".format(h, m)) }, had.getOrNull(if (p.type == PromptDelegate.DateTimePrompt.Type.TIME) 0 else 3) ?: now[11], had.getOrNull(if (p.type == PromptDelegate.DateTimePrompt.Type.TIME) 1 else 4) ?: now[12], true).apply { setOnCancelListener { end(null) } }.show()
        fun date(f: (Int, Int, Int) -> Unit) = DatePickerDialog(a, { _, y, m, d -> f(y, m + 1, d) }, had.getOrNull(0) ?: now[1], (had.getOrNull(1) ?: (now[2] + 1)) - 1, had.getOrNull(2) ?: now[5]).apply { setOnCancelListener { end(null) } }.show()
        when (p.type) {
            PromptDelegate.DateTimePrompt.Type.TIME -> time { end(it) }
            PromptDelegate.DateTimePrompt.Type.DATETIME_LOCAL -> date { y, m, d -> time { end("%04d-%02d-%02dT%s".format(y, m, d, it)) } }
            PromptDelegate.DateTimePrompt.Type.MONTH -> date { y, m, _ -> end("%04d-%02d".format(y, m)) }
            PromptDelegate.DateTimePrompt.Type.WEEK -> date { y, m, d -> val x = java.time.LocalDate.of(y, m, d); end("%04d-W%02d".format(x.get(java.time.temporal.IsoFields.WEEK_BASED_YEAR), x.get(java.time.temporal.IsoFields.WEEK_OF_WEEK_BASED_YEAR))) }
            else -> date { y, m, d -> end("%04d-%02d-%02d".format(y, m, d)) }
        }
        return r
    }
    override fun onFilePrompt(session: GeckoSession, p: PromptDelegate.FilePrompt): GeckoResult<PromptResponse> {
        val r = GeckoResult<PromptResponse>(); val types = p.mimeTypes.orEmpty().filter { '/' in it }
        Ui.files(types, p.type == PromptDelegate.FilePrompt.Type.MULTIPLE, p.capture != PromptDelegate.FilePrompt.Capture.NONE && types.any { it.startsWith("image") }) { l: List<Uri> -> r.complete(when { l.isEmpty() -> p.dismiss(); l.size == 1 -> p.confirm(app, l[0]); else -> p.confirm(app, l.toTypedArray()) }) }
        return r
    }
    override fun onSharePrompt(session: GeckoSession, p: PromptDelegate.SharePrompt): GeckoResult<PromptResponse> {
        Ui.activity?.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, listOfNotNull(p.text, p.uri).filter { it.isNotEmpty() }.joinToString("\n")), null))
        return GeckoResult.fromValue(p.confirm(PromptDelegate.SharePrompt.Result.SUCCESS))
    }
}

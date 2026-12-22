package com.rapid.browser

import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.IBinder
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.mozilla.geckoview.MediaSession
import org.mozilla.geckoview.WebNotification
import org.mozilla.geckoview.WebNotificationDelegate

/** Keeps sound playing with the screen off, with controls on the lock screen and in the notification. */
class MediaService : Service() {
    private lateinit var s: MediaSessionCompat
    override fun onBind(i: Intent?): IBinder? = null
    override fun onCreate() {
        super.onCreate(); here = this
        s = MediaSessionCompat(this, "rapid")
        s.setCallback(object : MediaSessionCompat.Callback() {
            override fun onPlay() { tab?.media?.play() }
            override fun onPause() { tab?.media?.pause() }
            override fun onStop() { tab?.media?.pause() }
            override fun onSkipToNext() { tab?.media?.nextTrack() }
            override fun onSkipToPrevious() { tab?.media?.previousTrack() }
            override fun onSeekTo(pos: Long) { tab?.media?.seekTo(pos / 1000.0, false) }
        })
        s.isActive = true
    }
    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        when (i?.action) { "play" -> tab?.media?.play(); "pause" -> tab?.media?.pause(); "next" -> tab?.media?.nextTrack(); "previous" -> tab?.media?.previousTrack() }
        show(); return START_NOT_STICKY
    }
    override fun onDestroy() { here = null; s.isActive = false; s.release(); super.onDestroy() }
    override fun onTaskRemoved(i: Intent?) { tab?.media?.pause(); stopSelf() }

    fun show() {
        val t = tab
        if (t?.media == null) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); return }
        // A private page is not named on the lock screen.
        val name = if (t.isPrivate) "Private tab" else title.ifBlank { t.name }; val by = if (t.isPrivate) "" else artist.ifBlank { t.host }
        s.setMetadata(MediaMetadataCompat.Builder().putString(MediaMetadataCompat.METADATA_KEY_TITLE, name).putString(MediaMetadataCompat.METADATA_KEY_ARTIST, by).putLong(MediaMetadataCompat.METADATA_KEY_DURATION, length).apply { if (!t.isPrivate) picture?.let { putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it) } }.build())
        s.setPlaybackState(PlaybackStateCompat.Builder().setActions(PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_SKIP_TO_NEXT or PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or PlaybackStateCompat.ACTION_SEEK_TO)
            .setState(if (t.playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED, position, rate, positionAt).build())
        fun tap(a: String, icon: Int, text: String) = NotificationCompat.Action(icon, text, PendingIntent.getService(this, a.hashCode(), Intent(this, MediaService::class.java).setAction(a), PendingIntent.FLAG_IMMUTABLE))
        val n = NotificationCompat.Builder(this, "media").setSmallIcon(R.drawable.note).setContentTitle(name).setContentText(by).setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setOngoing(t.playing)
            .setContentIntent(PendingIntent.getActivity(this, 3, Intent(this, MainActivity::class.java).setAction("playing"), PendingIntent.FLAG_IMMUTABLE))
            .addAction(tap("previous", android.R.drawable.ic_media_previous, "Previous")).addAction(if (t.playing) tap("pause", android.R.drawable.ic_media_pause, "Pause") else tap("play", android.R.drawable.ic_media_play, "Play")).addAction(tap("next", android.R.drawable.ic_media_next, "Next"))
            .setStyle(androidx.media.app.NotificationCompat.MediaStyle().setMediaSession(s.sessionToken).setShowActionsInCompactView(0, 1, 2)).build()
        if (t.playing) { try { ServiceCompat.startForeground(this, 12, n, if (Build.VERSION.SDK_INT >= 29) android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0) } catch (e: Exception) { note("Playing notice", e) } }
        else { stopForeground(STOP_FOREGROUND_DETACH); getSystemService(NotificationManager::class.java).notify(12, n) }
    }

    companion object {
        private var here: MediaService? = null
        var tab: Tab? = null; private set
        private var title = ""; private var artist = ""; private var picture: Bitmap? = null
        private var length = -1L; private var position = 0L; private var rate = 1f; private var positionAt = 0L
        private val sound get() = app.getSystemService(AudioManager::class.java)
        private var stoppedForCall = false; private var held = false
        private val focus by lazy {
            AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
                .setOnAudioFocusChangeListener({ c ->
                    when (c) {
                        AudioManager.AUDIOFOCUS_LOSS -> { held = false; stoppedForCall = false; tab?.media?.pause() }
                        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> if (tab?.playing == true) { stoppedForCall = true; tab?.media?.pause() }
                        AudioManager.AUDIOFOCUS_GAIN -> if (stoppedForCall) { stoppedForCall = false; tab?.media?.play() }
                    }
                }, main).build()
        }

        fun of(t: Tab) {
            if (tab !== t) { title = ""; artist = ""; picture = null; length = -1; position = 0 }
            tab = t
            if (t.playing && !held) held = sound.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            refresh()
        }
        fun about(t: Tab, m: MediaSession.Metadata) {
            if (tab !== t) return
            title = m.title.orEmpty(); artist = m.artist.orEmpty(); refresh()
            m.artwork?.getBitmap(320)?.accept({ if (tab === t) { picture = it; refresh() } }, {})
        }
        fun at(t: Tab, p: MediaSession.PositionState) { if (tab !== t) return; length = if (p.duration.isFinite()) (p.duration * 1000).toLong() else -1; position = (p.position * 1000).toLong(); rate = p.playbackRate.toFloat(); positionAt = android.os.SystemClock.elapsedRealtime(); here?.show() }
        fun refresh() {
            val t = tab
            if (t?.media == null) { tab = Tabs.all.find { it.media != null && it.playing }; if (tab == null) { here?.show(); if (held) { sound.abandonAudioFocusRequest(focus); held = false }; return } }
            if (here != null) here?.show() else if (tab?.playing == true) runCatching { app.startForegroundService(Intent(app, MediaService::class.java)) }.onFailure { note("Playing without a notice", it) }
        }
    }
}

/** Notifications from sites that were allowed to send them. */
object Notices : WebNotificationDelegate {
    private val shown = HashMap<String, WebNotification>()
    private fun key(n: WebNotification) = n.tag.ifEmpty { n.source.orEmpty() + n.title }
    override fun onShowNotification(n: WebNotification) {
        val k = key(n); shown[k] = n
        val open = PendingIntent.getActivity(app, k.hashCode(), Intent(app, MainActivity::class.java).setAction("notice").putExtra("key", k), PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(app, "finished").setSmallIcon(R.drawable.note).setContentTitle(n.title).setContentText(n.text).setSubText(shortHost(n.source.orEmpty())).setContentIntent(open).setAutoCancel(true)
        (app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(k, 20, b.build())
        n.show()
    }
    override fun onCloseNotification(n: WebNotification) { val k = key(n); shown.remove(k); app.getSystemService(NotificationManager::class.java).cancel(k, 20) }
    fun tapped(k: String) { shown.remove(k)?.click() }
}

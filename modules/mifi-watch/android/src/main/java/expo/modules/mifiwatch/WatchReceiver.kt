package expo.modules.mifiwatch

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.util.Log
import kotlin.concurrent.thread

private const val TAG = "MifiWatch"
private const val WAKE_LOCK_MS = 20_000L

class WatchReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    val state = WatchState(app)
    val baseUrl = state.baseUrl ?: return
    if (!isUnrestricted(app)) return

    val pending = goAsync()
    val wakeLock = app.getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "$TAG:check")
    wakeLock.acquire(WAKE_LOCK_MS)
    thread(name = TAG) {
      var launched = false
      try {
        launched = check(app, state, baseUrl)
      } catch (e: Exception) {
        Log.w(TAG, "Check failed", e)
      } finally {
        // After a launch it times out instead, covering the service's own start.
        if (!launched && wakeLock.isHeld) wakeLock.release()
        pending.finish()
      }
    }
  }

  private fun check(context: Context, state: WatchState, baseUrl: String): Boolean {
    val network = runCatching { findMifi(context, baseUrl) }
      .onFailure { Log.w(TAG, "Couldn't look for the MiFi", it) }
      .getOrNull()
    if (network == null) {
      WatchAlarm.scheduleAway(context)
      return false
    }
    WatchAlarm.schedule(context, state.minutes)

    val counts = readSmsCounts(network, baseUrl) ?: return false
    val run = state.nextRun(counts)
    if (run != null) {
      WatchService.start(context, counts, run)
      state.markLaunched(counts)
    }
    state.markChecked()
    return run != null
  }
}
